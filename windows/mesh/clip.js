// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Clipboard text sharing across every connected device (docs/mesh.md, one pool): a copy goes to
// the devices that accept clipboard from us, a clip from any device is applied once and relayed by
// the Pool. Switch/instant modes, concealed filter, size limit, clip.policy per device and the
// in-memory Recent list (never on disk). Pictures (Clipboard › Pictures) go straight to each
// connected device that takes them (shared/clipimage.js MeshClipImages), not relayed.
const electron = require('electron');
const P = require('../../shared/protocol.js');
const { Pool } = require('../../shared/mesh.js');
const { Latest } = require('../../shared/clipsync.js');
const { MeshClipImages, trimPictures, itemView } = require('../../shared/clipimage.js');
const Recent = require('../../shared/cliprecent.js');

const electronClipboard = electron.clipboard; // undefined under plain node (tests inject one)
const POLL_MS = 500; // instant mode: how often the clipboard is checked for a new copy
const IMAGE_POLL_EVERY = 6; // … and, without the helper's word on a copy, for a new picture (every 3 s)
const PREVIEW = 300; // characters kept per history item for the UI

// Password managers mark secrets so clipboard tools leave them alone: shared/eclip.js (Electron 44
// has no readBuffer).
const { isConcealed, formats } = require('../../shared/eclip.js');

// The Pool's view of the mesh for the clipboard. Items from a device are always applied (its
// clip.policy says what it wants from us, not what it sends); items go only to devices whose
// clip.policy accepted (mesh entry .pool) and that our pair with sends to (consent), checked in send().
// One we don't send to stays in the item's `d`, so no device relays it there either.
function clipPeers(mesh, clip) {
  return mesh.peers().map((e) => ({
    id: e.id,
    mesh: e.mesh,
    pool: true,
    send: (msg) => e.pool !== false && clip._sendsTo(e.id) && e.send(msg),
  }));
}

class Clip {
  // opts:
  //   bus      { on(type, fn(msg, fromId)), onPeer(event, fn(peerId, info)), send(peerId, msg) -> bool,
  //              selectedId() -> string|null, connectedIds() -> string[] }
  //   mesh     shared/mesh.js Mesh (entries: {id, name, send, mesh, pool})
  //   getSettings()  -> settings.clipboard
  //   consent        optional shared/consent.js: each device's own Send / Receive (else the settings' for all)
  //   onChange()     the view changed
  //   clipboard      optional; default Electron's clipboard
  //   session(id)    optional: hub.js's session of a device (bufferedAmount, transport), for pictures
  //   popup(kind, text)  optional: "Picture from … copied"
  constructor(opts) {
    this.bus = opts.bus;
    this.mesh = opts.mesh;
    this.getSettings = opts.getSettings;
    this.onChange = opts.onChange;
    this.frontExe = opts.frontExe || null; // → the program in front's .exe name (Leave out these apps)
    this.clipboard = opts.clipboard || electronClipboard;
    this.consent = opts.consent || null;
    this.pool = new Pool({ name: 'clip', selfId: this.mesh.selfId, peers: () => clipPeers(this.mesh, this) });
    this.latest = new Latest({ selfId: this.mesh.selfId }); // the latest copy wins (shared/clipsync.js)
    this.lastSync = { sent: null, received: null };
    this.history = []; // newest first: {dir: 'out'|'in', at, text, size, from}
    this.lastSkip = '';
    this.poll = null;
    this.seen = null; // last clipboard text the instant poll saw
    this.formats = ''; // the clipboard's formats at the last poll: a picture is looked at when they change
    this.watched = false; // the helper says when anything is copied (useHelper: Windows' ClipWatch.cs)
    this.copied = false; // … and it did since the last poll
    this.ticks = 0;
    const sess = (id) => (opts.session ? opts.session(id) : null);
    this.images = new MeshClipImages({
      cfg: () => this.cfg, clipboard: this.clipboard,
      ids: () => this.bus.connectedIds().filter((id) => this._accepts(id)),
      sendsTo: (id) => this._sendsTo(id), takes: (id) => this._takes(id),
      send: (id, m) => this.bus.send(id, m),
      backlog: (id) => { const x = sess(id); return (x && x.bufferedAmount) || 0; },
      ble: (id) => { const x = sess(id); return !!x && x.transport === 'ble'; },
      peerName: (id) => { const e = this.mesh.get(id); return (e && e.name) || ''; },
      remember: (dir, item, from) => this._remember(dir, item, from),
      popup: (kind, text, presentation) => opts.popup && opts.popup(kind, presentation || text),
      log: (line) => console.log(line),
      copied: () => this.latest.copied('image'), // a picture is a copy as text is: the latest wins
      newest: (pic) => this.latest.accept(pic, 'image'),
      onChange: () => this.onChange(),
      pasteKeys: 'Ctrl+V',
    });

    // Copies made while a device is away go to its Recent when it's back (shared/clipqueue.js).
    this.away = new (require('../../shared/clipqueue.js').MeshClipQueue)(this, { concealed: () => isConcealed(this.clipboard), nameOf: (id) => { const e = this.mesh.get(id); return (e && e.name) || id; } });
    const bus = this.bus;
    bus.on(P.T.CLIP, (m, from) => this._onClip(m, from));
    bus.on(P.T.CLIP_QUEUE, (m, from) => this.away.receive(m, from));
    bus.on(P.T.CLIP_IMAGE, (m, from) => this.images.header(m, from));
    bus.on(P.T.CLIP_IMAGE_PART, (m, from) => this.images.part(m, from));
    bus.on(P.T.CLIP_POLICY, (m, from) => {
      const e = this.mesh.get(from);
      if (e) e.pool = m.accept !== false;
      console.log(`[clip] ${this._name(from)} takes ${m.accept !== false ? 'the clipboard' : 'no clipboard'}, ${m.images === true ? 'pictures too' : 'no pictures'}`);
      this.images.policy(m, from);
      this.away.policy(from, m);
      this.onChange();
    });
    bus.on(P.T.CLIP_REQUEST, () => this.sendIfChanged('request'));
    bus.onPeer('welcome', (id) => {
      this.away.welcome(id);
      const e = this.mesh.get(id);
      if (e) e.pool = true; // until its clip.policy says otherwise
      this.images.reset(id);
      this._sendPolicy(id);
      this._applyPoll();
      this.onChange();
    });
    bus.onPeer('closed', (id) => {
      this.images.reset(id);
      if (!this._othersConnected(id)) this._stopPoll();
      this.onChange();
    });
  }

  // The Clipboard plugin off (setOff, shared/feature-off.js): enabled reads false, so nothing is read, sent or taken.
  get cfg() {
    const c = this.getSettings();
    return this.switchedOff ? { ...c, enabled: false } : c;
  }

  // Our pair with that device: our clipboard goes there / theirs is taken here (shared/consent.js).
  _sendsTo(id) {
    const c = this.cfg;
    return !!c.enabled && (this.consent ? this.consent.get(id, 'clipboard', 'out') : !!c.send);
  }

  _takes(id) {
    const c = this.cfg;
    return !!c.enabled && (this.consent ? this.consent.get(id, 'clipboard', 'in') : !!c.receive);
  }

  _anySend() {
    return this.bus.connectedIds().some((id) => this._sendsTo(id));
  }

  _name(id) {
    const e = this.mesh.get(id);
    return (e && e.name) || String(id).slice(0, 8);
  }

  // Windows' helper says when anything is copied (pictures too: ClipWatch.cs), so a picture copied
  // after another one, whose formats are the same, still goes. Without it the poll looks now and then.
  useHelper(helper) {
    helper.on('exit', () => { this.watched = false; });
    // Its watch is up from the start (ready says so): no picture re-read on a timer until the first copy.
    // That re-read (every 3 s, all on the main thread) held it 26 s at a start with a big picture copied.
    helper.on('ready', (m) => { if (m && m.clipWatch === true) this.watched = true; });
    helper.on('event', (name) => {
      if (name !== 'clipboard') return;
      this.watched = true;
      this.copied = true;
    });
  }

  // True when some connected device accepts clipboard from us (true with nobody connected, as before).
  get peerAccepts() {
    const ids = this.bus.connectedIds();
    if (!ids.length) return true;
    return ids.some((id) => this._accepts(id));
  }

  _accepts(id) {
    const e = this.mesh.get(id);
    return !!e && e.pool !== false && this._sendsTo(id);
  }

  _othersConnected(id) {
    return this.bus.connectedIds().some((x) => x !== id);
  }

  // Call after settings.clipboard changed.
  applySettings() {
    const c = this.cfg;
    this.history = Recent.trim(this.history, c.historySize); // pinned ones stay
    this._applyPoll();
    this.sendPolicy();
    this.onChange();
  }

  _applyPoll() {
    const c = this.cfg;
    if (c.mode === 'instant' && this._anySend()) this._startPoll();
    else this._stopPoll();
  }

  // Our clip.policy to every connected device.
  sendPolicy() {
    for (const id of this.bus.connectedIds()) this._sendPolicy(id);
  }

  _sendPolicy(id) {
    this.bus.send(id, { t: P.T.CLIP_POLICY, accept: this._takes(id), images: !!(this.images.on && this._takes(id)), queue: true }); // queue: clip.queue understood here
  }

  _startPoll() {
    if (this.poll) return;
    // New copies only: what is already on the clipboard when instant mode starts stays here.
    this._readText().then((t) => { this.seen = t; });
    this.poll = setInterval(() => { this.pollOnce(); }, POLL_MS);
  }

  _stopPoll() {
    clearInterval(this.poll);
    this.poll = null;
  }

  // One instant-mode check: a new clipboard text is published to the pool; with no text, a new
  // picture (the clipboard's formats changed) goes to the devices that take pictures.
  // A picture is looked at when the helper saw a copy, the formats changed, or (no helper) every 3 s:
  // the formats alone miss a picture copied after another. offerClipboard() sends
  // each picture once (sigOf), so looking again costs a read, nothing more.
  async pollOnce() {
    const t = await this._readText();
    const copied = this.copied;
    this.copied = false;
    let picture = false;
    if (!t) {
      const list = await formats(this.clipboard).catch(() => []);
      const f = list.join();
      picture = list.some((x) => /^image\//.test(x)) && (copied || f !== this.formats || (this.images.canSend && !this.watched && ++this.ticks % IMAGE_POLL_EVERY === 0));
      this.formats = f;
    }
    if (t === this.seen && !picture) return;
    this.seen = t;
    await this.sendIfChanged('instant');
  }

  destroy() {
    this._stopPoll();
    this.away.destroy();
  }

  async _readText() {
    return String((await this.clipboard.readText()) || '');
  }

  // item: the text, or a picture (shared/clipimage.js).
  _remember(dir, item, from, at = Date.now()) {
    // What went out last is no longer on the other side once something came in, and the other way
    // round: copying it again must send it again (#223).
    if (dir === 'in') this.lastSync.sent = null; else this.lastSync.received = null;
    // Pause, Move to the top, pinned items: shared/cliprecent.js
    this.history = Recent.add(this.history, dir, item, { cfg: this.cfg, at, extra: { from: from || '' } });
    trimPictures(this.history);
  }

  // Name of the device where an item started: the mesh entry, else the sender's own name.
  _nameOf(origin, on, from) {
    const o = this.mesh.get(origin);
    if (o && o.name) return o.name;
    if (typeof on === 'string' && on) return on.slice(0, 100);
    const f = this.mesh.get(from);
    return (f && f.name) || from;
  }

  async _onClip(m, from) {
    const c = this.cfg;
    if (!c.enabled || !this._takes(from) || !m || !P.clipAllowed(m.text)) return;
    const r = this.pool.receive(from, m);
    if (!r.fresh) return;
    if (r.msg.o && r.msg.o !== from && !this._takes(r.msg.o)) return; // relayed from a device whose clipboard we don't take
    // An older copy than the newest this device knows (its own last copy counts): not applied. The pool
    // relayed it anyway, so each device decides for itself.
    const name = this._nameOf(r.msg.o, m.on, from);
    if (!this.latest.accept(r.msg, 'text')) return void console.log(`[clip] text from ${name} (${m.text.length} characters, by ${this._name(from)}) is older than the newest copy here: not applied`);
    const text = m.text;
    console.log(`[clip] text from ${name} (${text.length} characters, by ${this._name(from)}): on the clipboard`);
    this.images.text(); // a picture still on its way either way is out of date
    this.lastSync.received = text;
    this.seen = text; // so instant mode doesn't publish it back
    if ((await this._readText()) !== text) this.clipboard.writeText(text);
    this._remember('in', text, name);
    this.onChange();
  }

  // Send this device's clipboard text to the pool if allowed and changed since it was last sent or
  // received. An answer to clip.request is the same thing: a copy, published to every device that
  // accepts it (the requester included). A targeted, unstamped answer would collide with this
  // device's pool sequence numbers at the receiver, so there is none.
  async sendIfChanged(why) {
    const c = this.cfg;
    if (!this._anySend()) return;
    if (!this.peerAccepts) return this._skip("{name} doesn't accept {me}’s clipboard");
    // Read together: one await before the checks below, so no other copy or clip runs in between.
    const [text, concealed] = await Promise.all([this._readText(), c.skipConcealed && isConcealed(this.clipboard)]);
    if (require('../../shared/otp.js').isQuiet(text)) { this.lastSync.sent = text; return; } // a code copied by itself (Notifications): kept here only
    if (text !== this.lastSync.sent && text !== this.lastSync.received && (await this._fromSkippedApp(c))) {
      this.lastSync.sent = text; // don't retry this item
      return this._skip('skipped a copy from a program left out');
    }
    if (!text) return this._picture(concealed);
    if (text === this.lastSync.sent || text === this.lastSync.received) return;
    if (concealed) {
      this.lastSync.sent = text; // don't retry this item
      return this._skip('skipped a password (concealed item)');
    }
    const size = Buffer.byteLength(text, 'utf8');
    if (size > c.maxKB * 1024 || !P.clipAllowed(text)) {
      this.lastSync.sent = text;
      return this._skip('skipped ' + Math.round(size / 1024) + ' KB (over ' + c.maxKB + ' KB)');
    }
    this.images.text();
    const stamp = this.latest.copied('text'); // when the copy happened; the pool adds where (o)
    const { sent } = this.pool.publish({ t: P.T.CLIP, text, ts: stamp.ts });
    console.log(`[clip] text copied here (${text.length} characters, ${why}): ${sent.length ? 'to ' + sent.map((id) => this._name(id)).join(', ') : 'nobody took it'}`);
    if (!sent.length) return;
    this.lastSync.sent = text;
    this._remember('out', text);
    this.lastSkip = '';
    this.onChange();
  }

  // Clipboard › Leave out these apps: the program in front made this copy (the helper's frontActivity).
  async _fromSkippedApp(c) {
    const list = (c && c.skipApps) || [];
    if (!list.length || !this.frontExe) return false;
    let exe = '';
    try { exe = String((await this.frontExe()) || '').toLowerCase(); } catch (_) { return false; }
    return !!exe && list.includes(exe);
  }

  // No text on the clipboard: its picture, if any, to the devices that take pictures.
  async _picture(concealed) {
    const r = await this.images.offerClipboard(!!concealed);
    if (r === 'sent') {
      this.lastSkip = '';
      this.onChange();
    } else if (r) {
      this._skip(r);
    }
  }

  // Monitor 2 lost focus: ask the selected device for its text (it answers only if it changed).
  request() {
    const id = this.bus.selectedId();
    if (id) this.bus.send(id, { t: P.T.CLIP_REQUEST });
  }

  _skip(why) {
    if (this.lastSkip === why) return;
    this.lastSkip = why;
    console.log('[clip] not sent:', why.replace('{name}', 'no connected device').replace('{me}', 'this computer'));
    this.onChange();
  }

  // Put a Recent item back on the clipboard (it then goes out by the normal rules).
  copyHistory(index) {
    const h = this.history[index];
    if (!h) return;
    if (h.image) return void this.images.copy(h, h.dir).catch((e) => console.error('[clip] picture not copied:', e.message));
    this.clipboard.writeText(h.text);
    this.seen = h.text;
    if (h.dir === 'out') this.lastSync.sent = null;
  }

  clearHistory() {
    this.history = Recent.clear(this.history); // pinned ones stay
    this.onChange();
  }

  pinHistory(index, on) {
    if (Recent.pin(this.history, index, on)) this.onChange();
  }

  get view() {
    return {
      peerAccepts: this.peerAccepts,
      peerImages: this.images.peerImages,
      // The connected devices that take our clipboard but not pictures (the Pictures hint names them).
      noPictures: this.bus.connectedIds().filter((id) => this._accepts(id) && !(this.images.peers.get(id) || {}).images).map((id) => this._name(id)),
      imageSupport: true,
      lastSkip: this.lastSkip,
      queued: this.away.size,
      history: this.history.map((h) => ({ ...itemView(h, PREVIEW), from: h.from || '' })),
    };
  }
}

require('../../shared/feature-off.js').withOffSwitch(Clip); // the Clipboard plugin's switch

module.exports = Clip;
