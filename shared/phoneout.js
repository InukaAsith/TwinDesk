// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Photos and Phone Files, main process: a photo, video, file or folder dragged straight off the page, and
// a video played in Photos' viewer (their page side: UI.dragOut and UI.phoneOut in shared/ui-hub.js). The phone sends the item
// quietly into a temp folder (as the phone window's tray does, shared/phonetray.js), then Electron's
// startDrag takes it, or the page plays it. Loaded by PhoneHub with the first drag or video; between
// them it has no timers.
//   act({a: 'drag', what: 'media'|'files', items, thumb?}) | {a: 'up'} | {a: 'play'|'open', what, items: [one]} | {a: 'stop'}
//   items: {id, name, size, video} (media) or {path, size, at, dir} (files)
// It answers the page through PhoneHub's 'data': {t: 'phone.out', a, state: 'wait'|'ready'|'failed', …},
// and asks for the native drag with its 'drag' event ({file, files?, icon}).
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const P = require('./protocol.js');
const { safeName, sweep } = require('./phonetray.js');

const T = P.T;
const MOST = 100; // items in one drag
const AT_ONCE = 3;
const TICK_MS = 500, NO_ANSWER_MS = 60000, STALLED_MS = 60000; // a video in iCloud is downloaded by the phone first
const KEEP_BYTES = 2e9, KEEP_MS = 5 * 60000; // copies past this much go, oldest first, once an app has had time to read them
const VIDEO = /\.(mp4|m4v|mov|3gp|3g2|mkv|webm|avi|mts|m2ts|ts|mpg|mpeg|wmv)$/i; // the only names Open hands to the system

class PhoneOut {
  constructor(hub, { root, openPath, icon }) {
    Object.assign(this, { hub, root, openPath, icon });
    this.items = new Map(); // key → {key, what, id|path, name, size, state, file, batch, to, got, total, at, moved}
    this.old = []; // copies of an earlier session: only their room counts
    this.held = null; // {keys, thumb}: a drag waiting for its files, the button still down
    this.want = null; // {a: 'play' | 'open', key}: the viewer's video
    this.queue = [];
    this.dir = '';
    this.n = 0;
    this.tick = null;
    hub.taps.add((m) => this._answer(m));
  }

  act(r) {
    switch (r.a) {
      case 'drag': return this._drag(r);
      case 'up': return this._up();
      case 'play': case 'open': return this._play(r);
      case 'stop': this.want = null; return this._trim();
      default:
    }
  }

  say(m) { this.hub.emit('data', { t: 'phone.out', ...m }); }

  // Why it can't be fetched, for the page to say ('' : it can).
  why(what, items) {
    const { phone, state, settings } = this.hub;
    if (!phone || !state || !settings[what] || phone.transport === 'ble') return 'off';
    if (what === 'media') return state.media.backup ? '' : 'old';
    return state.files.one && (state.files.folders || !items.some((x) => x.dir)) ? '' : 'old';
  }

  // What the page named → this side's items. Its paths and ids are checked as Save's are.
  _take(r) {
    const what = r.what === 'files' ? 'files' : 'media';
    const out = [];
    for (const x of (Array.isArray(r.items) ? r.items : []).slice(0, MOST)) {
      if (!x || typeof x !== 'object') continue;
      const size = Math.max(0, Number(x.size) || 0);
      const it = { what, size, name: '', dir: false };
      if (what === 'media') {
        if (typeof x.id !== 'string' || !/^[a-z]?\d{1,18}$/.test(x.id)) continue;
        Object.assign(it, { id: x.id, name: safeName(x.name || 'photo') });
      } else {
        const p = this.hub.constructor.phonePath(x.path);
        if (!p) continue;
        Object.assign(it, { path: p, name: safeName(p), dir: !!x.dir });
      }
      it.key = [what, it.id || it.path, size, Number(x.at) || 0].join('\n');
      const was = this.items.get(it.key);
      // A folder's own date says nothing of what's inside it: fetched again each time.
      if (was && (was.state === 'wait' || this.queue.includes(was) || (was.state === 'ready' && !was.dir && fs.existsSync(was.file)))) { out.push(was); continue; }
      if (was && was.state === 'ready') this.old.push(was);
      Object.assign(it, { state: '', file: '', batch: '', got: 0, total: size, at: 0 });
      this.items.set(it.key, it);
      out.push(it);
    }
    return { what, items: out };
  }

  // ---- drag ----

  _drag(r) {
    const { what, items } = this._take(r);
    if (!items.length) return;
    this.held = null;
    const why = this.why(what, items);
    if (why) return this.say({ a: 'drag', state: 'failed', why });
    this.held = { keys: items.map((x) => x.key), thumb: typeof r.thumb === 'string' ? r.thumb : '', down: true };
    this._trim(); // an earlier one let go of, still coming: this one first
    this._fetch(items);
    this._look();
  }

  // Let go before everything was here: what's on its way still comes, so the next drag starts at once.
  _up() {
    if (this.held) this.held.down = false;
  }

  _look() {
    const h = this.held;
    if (h) {
      const list = h.keys.map((k) => this.items.get(k)).filter(Boolean);
      if (list.some((x) => x.state === 'failed') || list.length < h.keys.length) {
        this.held = null;
        this.say({ a: 'drag', state: 'failed' });
      } else if (list.every((x) => x.state === 'ready')) {
        this.held = null;
        this.say({ a: 'drag', state: 'ready', dragging: h.down });
        if (h.down) this._start(list, h.thumb);
      } else this.say({ a: 'drag', state: 'wait', ...this._sum(list) });
    }
    const w = this.want;
    const it = w && this.items.get(w.key);
    if (!w) return;
    if (!it || it.state === 'failed') { this.want = null; return this.say({ a: w.a, id: w.id, state: 'failed' }); }
    if (it.state !== 'ready') return this.say({ a: w.a, id: w.id, state: 'wait', ...this._sum([it]) });
    this.want = null;
    if (w.a === 'play') return this.say({ a: 'play', id: w.id, state: 'ready', url: pathToFileURL(it.file).href });
    if (!VIDEO.test(it.file)) return this.say({ a: 'open', id: w.id, state: 'failed' }); // never a program
    this.say({ a: 'open', id: w.id, state: 'ready' });
    this.openPath(it.file);
  }

  _sum(list) {
    return { got: list.reduce((a, x) => a + (x.state === 'ready' ? x.total : x.got), 0), total: list.every((x) => x.total > 0) ? list.reduce((a, x) => a + x.total, 0) : 0 };
  }

  _start(list, thumb) {
    const files = list.map((x) => x.file);
    for (const x of list) x.at = Date.now();
    this.hub.emit('drag', { file: files[0], ...(files.length > 1 ? { files } : {}), icon: this.icon(thumb) });
  }

  // ---- a video ----

  _play(r) {
    const { what, items: [it] } = this._take(r);
    if (!it) return;
    const why = this.why(what, [it]);
    if (why) return this.say({ a: r.a, id: it.id, state: 'failed', why });
    this.want = { a: r.a, key: it.key, id: it.id };
    this._trim(); // the video before it, still coming: not wanted any more
    this._fetch([it]);
    this._look();
  }

  // Stops what nothing waits for.
  _trim() {
    const keep = new Set([...(this.held ? this.held.keys : []), ...(this.want ? [this.want.key] : [])]);
    this.queue = this.queue.filter((x) => keep.has(x.key));
    for (const x of this.items.values()) if (x.state === 'wait' && !keep.has(x.key)) this._stop(x, '');
    this._next();
  }

  // ---- fetching ----

  _fetch(items) {
    for (const x of items) if ((x.state === '' || x.state === 'failed') && !this.queue.includes(x)) { x.state = ''; this.queue.push(x); }
    this._next();
  }

  _next() {
    while (this.queue.length && [...this.items.values()].filter((x) => x.state === 'wait').length < AT_ONCE) this._ask(this.queue.shift());
  }

  _ask(it) {
    const recv = this.hub.backupOpts && this.hub.backupOpts.receiver();
    if (!recv || !recv.stopBatch || !this.hub.phone) { it.state = 'failed'; return; }
    try {
      this._room();
      if (!this.dir) {
        sweep(this.root);
        fs.mkdirSync(this.root, { recursive: true });
        this.dir = fs.mkdtempSync(path.join(this.root, `${process.pid}-`));
      }
      it.to = path.join(this.dir, String(++this.n)); // a folder of its own: two "IMG_1.jpg" both keep their name
      fs.mkdirSync(it.to);
    } catch (e) {
      console.warn('[phoneout]', e.message);
      it.state = 'failed';
      return;
    }
    const batch = crypto.randomUUID();
    Object.assign(it, { state: 'wait', batch, got: 0, moved: Date.now(), at: Date.now() });
    recv.expectBackup(batch, it.to, (r) => it.batch === batch && this._done(it, r.ok, r.placed && r.placed[0]));
    this.hub.server.sendToClient(it.what === 'media' ? { t: T.MEDIA_BACKUP, id: it.id, batch } : { t: T.FS_SAVE, paths: [it.path], batch });
    if (!this.tick) this.tick = setInterval(() => this._tick(), TICK_MS);
  }

  _tick() {
    const recv = this.hub.backupOpts.receiver();
    let any = false, news = false;
    for (const it of this.items.values()) {
      if (it.state !== 'wait') continue;
      any = true;
      const p = recv && recv.progress(it.batch);
      if (p && p.total) it.total = p.total;
      if (p && p.got !== it.got) { it.got = p.got; it.moved = Date.now(); news = true; }
      if (Date.now() - it.moved > (it.got ? STALLED_MS : NO_ANSWER_MS)) { this._stop(it, 'failed'); news = true; }
    }
    if (!any) { clearInterval(this.tick); this.tick = null; }
    if (news) { this._next(); this._look(); }
  }

  // The phone couldn't read it (PhoneHub.taps): true → this one's, not the window's.
  _answer(m) {
    const batch = m.t === T.MEDIA_BACKUP ? m.batch : m.t === T.FS_DONE ? m.ref : '';
    const it = batch && [...this.items.values()].find((x) => x.batch === batch);
    if (!it) return false;
    if (m.ok === false) { this._stop(it, 'failed'); this._next(); this._look(); }
    return true;
  }

  _done(it, ok, file) {
    it.batch = '';
    const inside = ok && file && path.resolve(file).startsWith(path.resolve(it.to) + path.sep) && fs.existsSync(file);
    Object.assign(it, inside ? { state: 'ready', file, at: Date.now() } : { state: 'failed', file: '' });
    if (!inside) this._rm(it.to);
    this._next();
    this._look();
  }

  _stop(it, state) {
    const { batch, to } = it;
    Object.assign(it, { batch: '', state, got: 0 });
    const recv = this.hub.backupOpts && this.hub.backupOpts.receiver();
    if (batch && recv && recv.stopBatch) recv.stopBatch(batch);
    if (to) setTimeout(() => this._rm(to), 500).unref(); // its writer lets go first
  }

  // ---- the copies ----

  _rm(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* in use: the next sweep's */ } }

  // Room for the next one: the oldest copies go once they're past KEEP_BYTES together.
  _room() {
    const have = [...this.old, ...[...this.items.values()].filter((x) => x.state === 'ready')].filter((x) => x.to).sort((a, b) => a.at - b.at);
    let sum = have.reduce((a, x) => a + (x.total || 0), 0);
    for (const x of have) {
      if (sum <= KEEP_BYTES || Date.now() - x.at < KEEP_MS) return;
      if (this.held && this.held.keys.includes(x.key)) continue;
      this._rm(x.to);
      sum -= x.total || 0;
      this.old = this.old.filter((y) => y !== x);
      if (this.items.get(x.key) === x) this.items.delete(x.key);
    }
  }

  // A session began or ended: an iPhone numbers its photos anew, so nothing is known by its id any more.
  // The copies stay (an app may be reading one).
  reset() {
    this.queue = [];
    for (const x of this.items.values()) if (x.state === 'wait') this._stop(x, 'failed'); else if (x.state === 'ready') this.old.push(x);
    this._look();
    this.items.clear();
  }

  // Dropped back on the phone's own page: it came from there.
  owns(p) { return !!this.dir && path.resolve(String(p)).startsWith(path.resolve(this.dir) + path.sep); }

  close() {
    clearInterval(this.tick);
    this.tick = null;
    if (this.dir) this._rm(this.dir);
    this.dir = '';
  }
}

function create(hub) {
  const { app, nativeImage, shell } = require('electron');
  const imgsize = require('./imgsize.js');
  const plain = path.join(__dirname, '..', process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux', 'assets', 'sidebar-icon@2x.png');
  const out = new PhoneOut(hub, {
    root: path.join(app.getPath('temp'), 'TwinDesk Pages'), // its name is known to ui-pfiles.js too
    openPath: (f) => shell.openPath(f).then((err) => err && console.warn('[phoneout] open:', err), () => {}),
    icon: (thumb) => {
      let icon = null;
      if (/^data:image\/(jpeg|png|webp);base64,/.test(thumb) && thumb.length < 4e6) try { icon = imgsize.fromDataURL(nativeImage, thumb, imgsize.PIXELS.PHOTO); } catch (_) { /* the plain one */ }
      if (!icon || icon.isEmpty()) icon = nativeImage.createFromPath(plain); // macOS refuses a drag without one
      return icon.resize({ width: 64 });
    },
  });
  app.once('will-quit', () => out.close());
  return out;
}

module.exports = { PhoneOut, create };
