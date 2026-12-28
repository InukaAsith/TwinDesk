// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files from the PC: receive file.* chunks, check size + SHA-256, save where
// they were dropped — the Finder window under the point, else the Desktop if dropped on it, else
// the Files folder — never overwriting, then reveal in Finder.
//   drop:'point'   (Monitor 2) x,y normalized over the shared display
//   drop:'release' (dragged across the edge) wait in a temp folder until the PC's left button comes
//                  up while it drives this Mac (release()), then go where the pointer is.
//   drop:'drag' part of a native drag here: dragin.js says where it lands.
//   drop:'send' / 'paste' a batch with folders by `rel`: Send files goes to the Files
//                  folder, a paste to the folder chosen when the paste shortcut was pressed.
//
// Events: 'change' — this.view changed (at most 4 times a second: 10,000 small files are 20,000
//   changes, and each one redrew the window), 'batch' — a Send files / paste batch ended.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { shell, screen } = require('electron');
const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');
const { receiverHook } = require('../shared/fastfile.js');
const { AskedSends } = require('../shared/asked-send.js');
const Received = require('../shared/received.js');
const { Partials, big, whyFailed } = require('../shared/partials.js');
const { Transfers } = require('../shared/transfers.js');
const { RecvBatches } = require('../shared/recv-batches.js');
const { FlickLand, isFlick, refused } = require('../shared/flick-land.js');
const { DragIn } = require('./dragin');

const DESKTOP = path.join(os.homedir(), 'Desktop');
const DOWNLOADS = path.join(os.homedir(), 'Downloads');
const MAX_RECENT = 20;
// Received bytes are written in order but off the main thread's way (a write chain per file);
// fast files (shared/fastfile.js) pause the transfer while more than this waits for the disk.
const HIGH_WATER = 8 * 1024 * 1024;
const writes = () => ({ q: Promise.resolve(), pending: 0, err: null, wake: null });

// All of buf at the file's current end.
function writeAll(fd, buf) {
  return new Promise((resolve, reject) => {
    const go = (off) => fs.write(fd, buf, off, buf.length - off, null, (err, n) => {
      if (err) return reject(err);
      if (off + n < buf.length) return go(off + n);
      resolve();
    });
    go(0);
  });
}
const INCOMING = path.join(os.tmpdir(), 'macshare-incoming');

function cleanName(name) {
  let n = path.basename(String(name || '')).replace(/[\u0000-\u001f/:\\]/g, '_').trim();
  if (!n || n === '.' || n === '..') n = 'file';
  if (n.length > 200) {
    const ext = path.extname(n).slice(0, 20);
    n = n.slice(0, 200 - ext.length) + ext;
  }
  return n;
}

// "name.ext", "name 2.ext", "name 3.ext"…
// reserved (lower case: the Mac's disk ignores case): paths other batches haven't finished.
function uniquePath(dir, name, reserved = new Set()) {
  return Received.uniquePath(dir, name, reserved, true);
}

// Finder windows with their bounds {left, top, right, bottom} and folder.
function finderWindows() {
  const script = 'tell application "Finder" to set out to ""\n'
    + 'tell application "Finder" to repeat with w in (every Finder window)\n'
    + '  try\n    set b to bounds of w\n'
    + '    set out to out & (item 1 of b) & "," & (item 2 of b) & "," & (item 3 of b) & "," & (item 4 of b) & "," & (POSIX path of (target of w as alias)) & linefeed\n'
    + '  end try\nend repeat\nreturn out';
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-e', script], { timeout: 3000 }, (err, out) => {
      if (err) return resolve([]);
      resolve(out.split('\n').filter(Boolean).map((l) => {
        const [x1, y1, x2, y2, ...rest] = l.split(',');
        return { x1: +x1, y1: +y1, x2: +x2, y2: +y2, dir: rest.join(',') };
      }));
    });
  });
}

class Drop extends EventEmitter {
  // accepts(): Receive files from this device, its pair's switch (shared/consent.js); else the settings'
  // relayDir(to, batch): Multi-device, a phone's batch for another device (shared/files-relay.js), else none.
  constructor({ server, helper, displays, getSettings, accepts = null, relayDir = null, partials = null, tx = null }) {
    super();
    Object.assign(this, { server, helper, displays, getSettings, accepts, relayDir });
    // What goes on later (shared/partials.js) and how far everything is (shared/transfers.js): one of each
    // for every device in Multi-device.
    this.partials = partials || new Partials();
    this.tx = tx || new Transfers();
    this.active = new Map(); // id -> transfer
    this.recent = []; // newest first: {name, size, path, at, ok, error}
    this.drag = null; // { dest: null|dir, waiting: [transfer] } while files are dragged in (drop:'release')
    this.batches = new Map(); // Batch -> { kind, dir, count, done, ok, tops: Map, placed: [] }
    // Send files batches that didn't finish (paused, cut off): their folders, so the rest (file.offer
    // cont: the first batch's id, shared/outbox.js) goes into them, not into "Photos 2" (shared/partials.js).
    this.rb = new RecvBatches(this);
    const front = async () => (await this.helper.request('fileSource')).front || '';
    this.land = new FlickLand({ // flicked files into what's open (shared/flick-land.js)
      on: () => this.cfg.flickOpen === true,
      front: async () => {
        const f = await front();
        if (f === 'com.apple.finder') return { dir: (await require('./fclip.js').finderFolder()).replace(/\/$/, '') };
        return f && !f.startsWith('org.macshare.') ? { app: f } : null;
      },
      into: async (paths, to) => { if (await front() === to) await require('../shared/pastefiles.js').pasteInto(this.helper, paths); }, // another one is in front by now: they stay where they were saved
      show: null,
    });
    try { if (!Drop.cleaned) Received.sweepLater('', this.cfg.folder || require('electron').app.getPath('downloads'), this.partials); } catch (_) { /* tests: no app */ }
    Drop.cleaned = true;
    if (server.fx) server.fx.pressure((id) => this.pressure(id)); // fast files wait for our disk
    // Fast files v2 (shared/fx2.js): the files engine writes the file into its tmp; we finish it.
    if (server.fx && server.fx.receiver) {
      server.fx.receiver(receiverHook({
        find: (id) => { const t = this.active.get(id); return t && !t.ending ? t : null; },
        held: (t) => { // what was here from before
          const b = this.batches.get(t.batch);
          if (b) this.rb.file(b, t);
        },
        progress: (t, n) => {
          if (t.batch) this.rb.add(t, n);
          if (t.got - (t.shown || 0) < 4 * 1024 * 1024) return;
          t.shown = t.got;
          this._changed();
        },
        end: (t) => this._end({ id: t.id, sha256: '' }),
        fail: (t, why) => (t.rs ? this._rsFail(t, why) : this._abort(t.id, why, true)),
      }));
    }
    this.expected = new Map(); // batch (fclip id) -> dir chosen when this Mac pasted
    // Photos › Save / Files › Save (#239): one Send from the session that was asked, with Accept files off.
    this.asked = new AskedSends();
    this.dragIn = new DragIn({ server, helper, getSettings, remember: (r) => this._remember(r) });
    this.dragIn.replayOffer = (m) => this._offer(m);
    this.dragIn.onAbort = (drag) => {
      for (const t of [...this.active.values()]) if (t.drag === drag) this._abort(t.id, 'cancelled', false);
    };

    const on = (t, fn) => server.on(`t:${t}`, fn);
    on(P.T.FILE_OFFER, (m, ctx, ws) => this._offer(m, ctx, ws));
    on(P.T.FILE_CHUNK, (m) => this._chunk(m));
    on(P.T.FILE_END, (m) => this._end(m));
    on(P.T.FILE_CANCEL, (m) => {
      const t = this.active.get(m.id);
      if (!t) return void this.rb.about(m); // the batch: paused, over, or one file of it that isn't coming
      if (m.hold && t.batch) return this._hold(t); // it goes on later, in this batch
      if (m.pause && t.batch) this._paused(t.batch, !!m.stop); // the sender paused it: the batch ends here quietly
      if (m.end && t.batch) this.rb.over(t.batch);
      this._abort(m.id, m.pause ? 'paused' : 'cancelled', false, !m.pause);
    });
    server.on('closed', (ctx) => {
      this.asked.release(ctx); // Stop / Forget / the session replaced: this Save is over
      if (!server.current) {
        for (const [batch, b] of this.batches) { this._keep(batch, b); this.rb.stopped(batch); }
        for (const id of [...this.active.keys()]) this._abort(id, 'disconnected', false);
        this.batches.clear();
      }
    });
  }

  get cfg() {
    return this.getSettings().files;
  }

  _accepts() {
    return this.accepts ? !!this.accepts() : !!this.cfg.acceptDrops;
  }

  // Where a drop at normalized (x, y) on the shared display should land.
  async _destination(m) {
    const t = this.displays.target();
    if (!t || typeof m.x !== 'number' || typeof m.y !== 'number') return this.cfg.folder || DOWNLOADS;
    return this._destAt(t.bounds.x + m.x * t.bounds.width, t.bounds.y + m.y * t.bounds.height);
  }

  // Folder for a drop at a global point: Finder window under it, the desktop, or the Files folder.
  async _destAt(gx, gy) {
    const fallback = this.cfg.folder || DOWNLOADS;
    try {
      const w = await this.helper.request('windowAt', { x: gx, y: gy });
      if (!w.owner) return DESKTOP; // dropped on the desktop itself
      if (w.owner === 'Finder') {
        const hit = (await finderWindows()).find((f) => Math.abs(f.x1 - w.bounds.x) < 6 && Math.abs(f.y1 - w.bounds.y) < 30 && Math.abs(f.x2 - (w.bounds.x + w.bounds.width)) < 6);
        if (hit && fs.existsSync(hit.dir)) return hit.dir;
      }
    } catch { /* fall back */ }
    return fallback;
  }

  // The phone was asked for files here (PhoneHub 'asked'): one Send from that session.
  allowAsked(session, ms) {
    const ws = typeof this.server.outbound === 'function' ? this.server.outbound(session) : undefined;
    return this.asked.grant(session, ms, ws);
  }

  clearAsked() {
    this.asked.clear();
  }

  async _offer(m, ctx, ws) {
    const refuse = (why) => this.server.sendToClient({ t: P.T.FILE_REFUSE, id: m.id, why });
    if (typeof m.id !== 'string' || this.active.has(m.id)) return;
    if (m.drop === 'send' || m.drop === 'paste' || m.drop === 'rezume' || m.drop === 'backup') return this._offerBatch(m, refuse, ctx, ws); // rezume: a document taken here (shared/rezume.js); backup: Photo backup's (shared/photo-backup.js)
    if (!this._accepts()) return refuse('not_allowed');
    const size = Number(m.size);
    if (!Number.isFinite(size) || size < 0 || size > P.FILE_MAX_BYTES) return refuse('too_big');
    const name = cleanName(m.name);
    if (m.drop === 'drag') return this._offerDrag(m, size, name);
    const release = m.drop === 'release';
    if (release && !this.drag) this.drag = { dest: null, waiting: [] }; // offer before kvm.take: fine
    const dir = release ? INCOMING : await this._destination(m);
    const tmp = path.join(dir, `.${name}.${P.randomHex(4)}.macshare-part`); // not m.id: the PC's string
    let fd;
    try {
      fs.mkdirSync(dir, { recursive: true });
      fd = fs.openSync(tmp, 'w', 0o644);
    } catch (e) {
      console.error(`[drop] ${tmp}: ${e.message}`);
      return refuse('not_allowed');
    }
    this.active.set(m.id, { id: m.id, name, size, dir, tmp, fd, release, got: 0, seq: 0, hash: crypto.createHash('sha256'), at: Date.now(), ...writes() });
    this.server.sendToClient({ t: P.T.FILE_ACCEPT, id: m.id });
    this._changed();
  }

  // This Mac pressed paste: files of that batch go to `dir`. app: they're for an app in front
  // (fclip.js puts them on the clipboard), so Finder doesn't show them.
  expectBatch(batch, dir, app = false) {
    this.expected.set(batch, { dir, app });
    setTimeout(() => this.expected.delete(batch), 10 * 60 * 1000);
  }

  // Photo backup asked the phone for one file (shared/photo-backup.js): it goes straight into `dir`,
  // without Finder, Recent or a notification, and 'backup' {batch, ok, placed} tells it.
  // on: the phone window's tray asked (shared/phonetray.js); it is told instead.
  expectBackup(batch, dir, on = null) {
    this.expected.set(batch, { dir, app: false, backup: true, on });
    setTimeout(() => { const e = this.expected.get(batch); if (e && e.backup) this.expected.delete(batch); }, 10 * 60 * 1000).unref();
  }

  // The tray's: how far that one file is, or null; and Stop (a batch not offered yet is refused then).
  progress(batch) {
    const b = this.batches.get(batch);
    if (!b) return null;
    let got = b.doneBytes;
    for (const t of this.active.values()) if (t.batch === batch) got += t.got;
    return { got, total: b.bytes };
  }

  stopBatch(batch) {
    this.expected.delete(batch);
    for (const t of [...this.active.values()]) if (t.batch === batch) this._abort(t.id, 'stopped', true);
  }

  // What came from this device, newest first (the tray).
  recentOf(id) {
    return this.recent.filter((r) => r.ok && r.path && r.from === id);
  }

  // Files of the person's own moving now (Photo backup waits for them).
  busy() {
    return [...this.batches.values()].some((b) => b.kind !== 'backup') || [...this.active.values()].some((t) => !t.batch);
  }

  // One file of a Send files / paste batch.
  _offerBatch(m, refuse, ctx, ws) {
    const size = Number(m.size);
    const count = Number(m.count);
    if (this.rb.refused.has(m.batch)) return refuse('cancelled'); // cancelled here: the rest of it too
    if (refused(m)) return refuse('not_allowed'); // Flick is off in General › Modules
    if (typeof m.batch !== 'string' || !m.batch || !Number.isInteger(count) || count < 1) return refuse('bad_message');
    if (!Number.isFinite(size) || size < 0 || size > P.FILE_MAX_BYTES) return refuse('too_big');
    let b = this.batches.get(m.batch);
    const land = !b && this._accepts() ? this.land.wait(m, this.expected) : null;
    if (land) { const p = this.rb.from(); return void land.then(() => { if (this.rb.from() === p) this._offerBatch(m, refuse, ctx, ws); }); }
    if (!b) {
      const pasted = this.expected.get(m.batch);
      if ((m.drop === 'paste' || m.drop === 'rezume') && !pasted) return refuse('not_allowed'); // we never asked for it
      if (m.drop === 'backup' && !(pasted && pasted.backup)) return refuse('not_allowed'); // only the file Photo backup asked for
      if (m.drop !== 'backup' && pasted && pasted.backup) return refuse('not_allowed');
      const asked = m.drop === 'send' && this.asked.allow(ctx, m, ws);
      if (m.drop === 'send' && !this._accepts() && !asked) return refuse('not_allowed');
      const was = m.drop === 'send' && typeof m.cont === 'string' ? this.rb.kept(m.cont) : null; // the rest of an earlier one
      // A phone's batch for another device of the mesh (shared/files-relay.js): into a folder of its own, passed on.
      const relay = m.drop === 'send' && !was && typeof m.to === 'string' && m.to && this.relayDir ? this.relayDir(m.to.slice(0, 64), m.batch) : '';
      b = { kind: m.drop, to: relay ? m.to.slice(0, 64) : '', dir: relay || (was ? was.dir : (pasted && pasted.dir) || this.cfg.folder || DOWNLOADS), app: !!(pasted && pasted.app), flick: isFlick(m.batch), on: (pasted && pasted.on) || null, count, done: 0, ok: 0, tops: was ? was.tops : new Map(), placed: was ? was.placed : [],
        bytes: Number(m.bytes) > 0 ? Number(m.bytes) : 0, doneBytes: 0, at: Date.now(), cont: was ? m.cont : '', root: m.drop === 'send' && typeof m.cont === 'string' && m.cont ? m.cont.slice(0, 128) : m.batch, ctl: m.q === 1,
        askedGrant: !this._accepts() && asked ? this.asked.open : null }; // bytes: the batch's total, when the sender says
      this.batches.set(m.batch, b);
      this.expected.delete(m.batch);
      if (asked) this.asked.take(m.batch);
      this.rb.started(m.batch, b, m, String(m.rel || m.name || 'file').split('/').filter(Boolean).map(cleanName).join('/') || 'file');
    }
    if (b.askedGrant && (this.asked.open !== b.askedGrant || !this.asked.allow(ctx, m, ws))) return refuse('not_allowed');
    if (this.rb.whole(m, b, size)) return;
    const segs = String(m.rel || m.name).split('/').filter(Boolean).map(cleanName);
    if (!segs.length) segs.push(cleanName(m.name));
    // The rest of a paused or cut-off batch resends only files that never arrived, so a file of its
    // own name here now is another one (sent meanwhile): this one gets a new name, nothing is replaced.
    if (b.cont && segs.length === 1 && b.tops.has(segs[0])) {
      const old = path.join(b.dir, b.tops.get(segs[0]));
      if (fs.existsSync(old)) { b.tops.delete(segs[0]); const i = b.placed.indexOf(old); if (i >= 0) b.placed.splice(i, 1); }
    }
    if (!b.tops.has(segs[0])) {
      // "Photos 2" when Photos is already there, or another batch is still writing it (one .part for two)
      const reserved = new Set([...this.batches.values()].filter((o) => o !== b).flatMap((o) => o.placed).map((x) => x.toLowerCase()));
      const top = uniquePath(b.dir, segs[0], reserved);
      b.tops.set(segs[0], path.basename(top));
      b.placed.push(top);
    }
    b.seen = b.seen || new Set();
    const final = segs.length > 1 ? Received.batchPath(path.join(b.dir, b.tops.get(segs[0])), segs.slice(1), b.seen, true) : path.join(b.dir, b.tops.get(segs[0]));
    const rs = b.kind === 'send' && !b.to ? this.partials.offer(this.rb.from(), m.rs, size, { final, name: segs[segs.length - 1], root: b.root }) : null;
    const tmp = rs ? rs.tmp : `${final}.macshare-part`;
    let fd = null;
    try {
      fs.mkdirSync(path.dirname(tmp), { recursive: true });
      if (big(size) && !this.partials.fits(path.dirname(tmp), rs ? rs.need : size, rs && rs.key)) {
        if (rs) rs.keep();
        b.error = 'Not enough space here';
        refuse('no_space');
        return this._batchStep(m.batch, false);
      }
      if (!rs) fd = fs.openSync(tmp, 'w', 0o644); // the other kind is made when its bytes come
    } catch (e) {
      console.error(`[drop] ${tmp}: ${e.message}`);
      if (rs) rs.keep();
      this._batchStep(m.batch, false);
      return refuse('not_allowed');
    }
    const t = { id: m.id, name: segs[segs.length - 1], size, tmp, final, fd, batch: m.batch, got: 0, seq: 0, hash: crypto.createHash('sha256'), at: Date.now(), ...writes(), rs, src: b.kind === 'send' && !b.to ? m.rs : null };
    this.active.set(m.id, t);
    if (!rs || !rs.held) this.rb.file(b, t);
    this.server.sendToClient({ t: P.T.FILE_ACCEPT, id: m.id, ...(rs ? { rs: rs.accept } : {}) });
    this._changed();
  }

  // For shared/recv-batches.js and the Files page's list (shared/transfers.js).
  peer() { const c = this.server.current; return c ? { id: c.deviceId || c.name || '', name: c.name || '' } : null; }
  send(m) { return this.server.sendToClient(m); }
  from() { return this.rb.from(); }
  ctl(root, op) { return this.rb.ctl(root, op); }
  cancelIn(root) { return this.rb.cancel(root); }
  filesOf(batch) { return [...this.active.values()].filter((t) => t.batch === batch); }
  connected() { return !!this.server.current; }
  _batchFail(t, error, drop) { this._abort(t.id, error, true, drop); }

  // A file with a part that can go on, whose bytes come the old way after all: a temp file of its own.
  _plain(t) {
    if (!t.rs) return true;
    t.rs.keep();
    t.rs = null;
    t.tmp = `${t.final}.macshare-part`;
    try { t.fd = fs.openSync(t.tmp, 'w', 0o644); } catch (e) { this._abort(t.id, e.message, true); return false; }
    return true;
  }

  // A file that can go on stopped. The connection, or segments that didn't match: the sender offers it
  // again in this batch (file.done again). This disk: it failed, and with a full one its part goes.
  _rsFail(t, why) {
    if (this.active.get(t.id) !== t) return;
    const how = whyFailed(why);
    if (how) return this._abort(t.id, how === 'full' ? 'Not enough space here' : why, true, how === 'full');
    this.server.sendToClient({ t: P.T.FILE_DONE, id: t.id, ok: false, again: true, error: why });
    this._hold(t);
  }

  // … it isn't one of the batch's until it's offered again.
  _hold(t) {
    if (this.active.get(t.id) !== t) return;
    if (!t.rs) return this._abort(t.id, 'cancelled', false);
    this.active.delete(t.id);
    t.rs.keep();
    this.rb.fileEnd(t, false);
    const b = this.batches.get(t.batch);
    if (b && b.seen) { b.seen.delete(t.final); b.seen.delete(t.final.toLowerCase()); }
    this._changed();
  }

  // A batch file finished (or failed); after the last one: files.done, reveal, popup.
  _batchStep(batch, ok) {
    const b = this.batches.get(batch);
    if (!b) return;
    b.done++;
    if (ok) b.ok++;
    if (b.done < b.count) return this._changed();
    this.batches.delete(batch);
    if (b.ok === b.count) this.asked.finish(batch, b.cont); // the asked-for transfer is in: the exception ends
    this.rb.ended(batch, b);
    const where = b.dir.replace(os.homedir(), '~');
    this.server.sendToClient({ t: P.T.FILES_DONE, batch, ok: b.ok === b.count, where, files: b.ok });
    if (this.rb.quiet(b)) return this._changed();
    if (b.kind === 'backup') { this._changed(); if (b.on) return b.on({ batch, ok: b.ok === b.count, placed: b.placed }); return this.emit('backup', { batch, ok: b.ok === b.count, placed: b.placed }); } // quiet: Photo backup files it
    const name = b.placed.length === 1 ? path.basename(b.placed[0]) : `${b.placed.length} items`;
    this._remember({ name, size: 0, path: b.placed[0] || null, all: b.placed, ok: b.ok > 0, ...(b.ok === b.count ? {} : { error: `${b.count - b.ok} of ${b.count} failed` }) });
    if (b.ok && !b.app && !b.to && (this.cfg.reveal || b.kind === 'paste')) shell.showItemInFolder(b.placed[0]);
    // Files › Put received files on the clipboard: Send files and shares, ready for ⌘V.
    if (b.ok && !b.to && b.kind === 'send' && this.cfg.clipReceived) require('../shared/pastefiles.js').toClipboard(b.placed).catch(() => {});
    if (b.flick) this.land.landed(batch, b.placed);
    this.emit('batch', { flick: b.flick, kind: b.kind, files: b.ok, count: b.count, ok: b.ok === b.count, placed: b.placed, to: b.to });
  }

  // A file of a native drag (dragin.js): streamed into the drag's temp tree.
  _offerDrag(m, size, name) {
    if (this.dragIn.holdOffer(m)) return;
    const final = this.dragIn.tmpFor(m);
    if (!final) return this.server.sendToClient({ t: P.T.FILE_REFUSE, id: m.id, why: 'not_allowed' });
    const tmp = `${final}.macshare-part`;
    let fd;
    try {
      fs.mkdirSync(path.dirname(tmp), { recursive: true });
      fd = fs.openSync(tmp, 'w', 0o644);
    } catch (e) {
      console.error(`[drop] ${tmp}: ${e.message}`);
      this.dragIn.arrived({ drag: m.drag, rel: m.rel, id: m.id }, false);
      return this.server.sendToClient({ t: P.T.FILE_REFUSE, id: m.id, why: 'not_allowed' });
    }
    this.active.set(m.id, { id: m.id, name, size, tmp, final, fd, drag: m.drag, rel: m.rel, got: 0, seq: 0, hash: crypto.createHash('sha256'), at: Date.now(), ...writes() });
    this.server.sendToClient({ t: P.T.FILE_ACCEPT, id: m.id });
    this._changed();
  }

  _chunk(m) {
    const t = this.active.get(m.id);
    if (!t) return;
    if (m.seq !== t.seq || (typeof m.data !== 'string' && !Buffer.isBuffer(m.data))) return this._abort(m.id, 'chunks out of order', true);
    const buf = (typeof m.data === 'string' ? Buffer.from(m.data, 'base64') : m.data); // a Buffer from fast files (shared/fastfile.js)
    if (t.got + buf.length > t.size) return this._abort(m.id, 'more data than offered', true);
    if (!this._plain(t)) return;
    this._write(t, buf);
    t.hash.update(buf);
    t.got += buf.length;
    t.seq++;
    if (t.batch) this.rb.add(t, buf.length);
    if (t.got - (t.shown || 0) >= 4 * 1024 * 1024) { // progress, every 4 MB
      t.shown = t.got;
      this._changed();
    }
  }

  // Queued after the writes before it; a failed write fails the file at its end.
  _write(t, buf) {
    t.pending += buf.length;
    t.q = t.q.then(() => (t.err || t.fd === null ? null : writeAll(t.fd, buf).catch((e) => { t.err = e; }))).then(() => {
      t.pending -= buf.length;
      if (t.pending <= HIGH_WATER / 2) this._wake(t);
    });
  }

  _wake(t) {
    const w = t.wake;
    t.wake = null;
    if (w) w();
  }

  // shared/fastfile.js asks after each chunk: a promise while the disk is behind (the transfer
  // waits for it), else null.
  pressure(id) {
    const t = this.active.get(id);
    if (!t || t.pending <= HIGH_WATER) return null;
    return new Promise((resolve) => {
      const prev = t.wake;
      t.wake = () => { if (prev) prev(); resolve(); };
    });
  }

  // file.end: once every byte before it is on the disk.
  _end(m) {
    const t = this.active.get(m.id);
    if (!t || t.ending) return;
    if (t.rs && !t.verified) return this._rsFail(t, 'the transfer stopped'); // its bytes didn't come
    t.ending = true;
    t.q.then(() => this._ended(t, m));
  }

  _ended(t, m) {
    if (this.active.get(t.id) !== t) return; // aborted meanwhile
    const digest = t.hash.digest('hex');
    if (t.fd !== null) try { fs.closeSync(t.fd); } catch (e) { t.err = t.err || e; }
    t.fd = null;
    if (t.err) return this._abort(t.id, t.err.message, true);
    if (t.got !== t.size || (!t.verified && String(m.sha256).toLowerCase() !== digest)) {
      return this._abort(t.id, t.got !== t.size ? 'size mismatch' : 'checksum mismatch', true);
    }
    this.active.delete(t.id);
    if (t.batch) {
      const b = this.batches.get(t.batch);
      if (b) b.doneBytes += t.size;
      try {
        if (t.rs) { Received.placeFile(t.tmp, t.final); t.rs.done(t.final); } else { fs.renameSync(t.tmp, t.final); this.partials.arrived(this.rb.from(), t.src, t.size, t.final); }
        this.rb.fileEnd(t, true);
        this.server.sendToClient({ t: P.T.FILE_DONE, id: t.id, ok: true, path: t.final.replace(os.homedir(), '~') });
      } catch (e) {
        if (t.rs) t.rs.keep(); else fs.rmSync(t.tmp, { force: true });
        this.rb.fileEnd(t, false);
        if (b) b.error = e.message;
        this.server.sendToClient({ t: P.T.FILE_DONE, id: t.id, ok: false, error: e.message });
        return this._batchStep(t.batch, false);
      }
      return this._batchStep(t.batch, true);
    }
    if (t.drag) {
      try {
        fs.renameSync(t.tmp, t.final);
      } catch (e) {
        return this._abort(t.id, e.message, true);
      }
      this.dragIn.arrived(t, true);
      return this._changed();
    }
    if (t.release && !(this.drag && this.drag.dest)) {
      // Not dropped yet: wait for the release (kept complete in the temp folder).
      if (!this.drag) this.drag = { dest: null, waiting: [] };
      this.drag.waiting.push(t);
      return this._changed();
    }
    this._place(t, t.release ? this.drag.dest : t.dir);
  }

  _place(t, dir) {
    let final;
    try {
      fs.mkdirSync(dir, { recursive: true });
      final = uniquePath(dir, t.name);
      Received.placeFile(t.tmp, final); // a copy when the temp folder is on another volume
    } catch (e) {
      fs.rmSync(t.tmp, { force: true });
      this.server.sendToClient({ t: P.T.FILE_DONE, id: t.id, ok: false, error: e.message });
      return this._remember({ name: t.name, size: t.size, path: null, ok: false, error: e.message });
    }
    this.server.sendToClient({ t: P.T.FILE_DONE, id: t.id, ok: true, path: final.replace(os.homedir(), '~') });
    this._remember({ name: path.basename(final), size: t.size, path: final, ok: true });
    if (this.cfg.reveal) shell.showItemInFolder(final);
  }

  // kvm.take with `drag`: files are about to be dragged in.
  armDrag() {
    if (!this.drag) this.drag = { dest: null, waiting: [] };
  }

  // The PC's left button came up while it drives this Mac: drop here.
  async release() {
    if (!this.drag || this.drag.dest) return;
    if (!this.drag.waiting.length && ![...this.active.values()].some((t) => t.release)) {
      this.drag = null; // a drag (dragin.js) or nothing sent: nothing to place
      return;
    }
    const p = screen.getCursorScreenPoint();
    const dest = await this._destAt(p.x, p.y);
    if (!this.drag) return;
    this.drag.dest = dest;
    for (const t of this.drag.waiting.splice(0)) this._place(t, dest);
    // Later files of this drag go straight there; forget the drag once nothing is in flight.
    setTimeout(() => {
      if (this.drag && this.drag.dest === dest && ![...this.active.values()].some((t) => t.release)) this.drag = null;
    }, 30000);
  }

  // The PC went home without dropping: throw the waiting files away.
  cancelDrag() {
    if (!this.drag || this.drag.dest) return;
    for (const t of this.drag.waiting.splice(0)) fs.rmSync(t.tmp, { force: true });
    this.drag = null;
    this._changed();
  }

  // A Send files batch not finished: its folders, for the rest.
  _keep(batch, b, state) {
    if (b.kind === 'send') this.rb.keep(b, state);
  }

  // file.cancel {pause}: the sender paused its batch (shared/outbox.js): the batch ends here quietly, its
  // folders kept for the rest; the files on their way are dropped by the caller.
  _paused(batch, stop = false) {
    const b = this.batches.get(batch);
    if (!b) return;
    this.batches.delete(batch);
    this._keep(batch, b, stop ? 'stopped' : 'paused');
    this.rb.stopped(batch);
    if (b.ok) this._remember({ name: b.placed.length === 1 ? path.basename(b.placed[0]) : `${b.placed.length} items`, size: 0, path: b.placed[0] || null, ok: true });
    this._changed();
  }

  // drop: a part that could go on goes too (cancelled, a full disk).
  _abort(id, error, tell, drop = false) {
    const t = this.active.get(id);
    if (!t) return;
    this.active.delete(id);
    this._wake(t);
    // After the writes in flight: closing the fd under them could hand its number to another file.
    t.q.then(() => {
      if (t.fd !== null) try { fs.closeSync(t.fd); } catch { /* already closed */ }
      t.fd = null;
      if (!t.rs) fs.rmSync(t.tmp, { force: true });
    });
    if (t.rs) { if (drop) t.rs.discard(); else t.rs.keep(); }
    if (tell) this.server.sendToClient({ t: P.T.FILE_DONE, id, ok: false, error });
    if (t.batch) {
      this.rb.fileEnd(t, false);
      const b = this.batches.get(t.batch);
      if (b && tell) b.error = error;
      return this._batchStep(t.batch, false);
    }
    if (t.drag) {
      this.dragIn.arrived(t, false);
      return this._changed();
    }
    this._remember({ name: t.name, size: t.size, path: null, ok: false, error });
  }

  // 'change', at most every 250 ms (the last one always goes).
  _changed() {
    if (this._changeTimer) return void (this._changeLater = true);
    this.emit('change');
    this._changeTimer = setTimeout(() => {
      this._changeTimer = null;
      if (this._changeLater) { this._changeLater = false; this._changed(); }
    }, 250);
    if (this._changeTimer.unref) this._changeTimer.unref();
  }

  _remember({ all, ...r }) {
    const from = this.server.current && this.server.current.deviceId; // the device it came from
    this.recent.unshift({ ...r, at: Date.now(), ...(from ? { from } : {}) });
    require('../shared/received.js').keepAll(this.recent[0], all); // Files › Recent: a batch dragged out whole
    this.recent.length = Math.min(this.recent.length, MAX_RECENT);
    if (this.onRecent) this.onRecent(); // an open tray (shared/phonetray.js)
    this._changed();
  }

  // Files › Recent › Clear: only the list; the files stay where they are.
  clearRecent() {
    this.recent.length = 0;
    this._changed();
  }

  reveal(index) {
    const r = this.recent[index];
    if (r && r.path && fs.existsSync(r.path)) shell.showItemInFolder(r.path);
  }

  // Files on their way: a batch (Send files, a paste) as one entry, {count, done, bytes, got, at}; the
  // others one by one (the first few: a drag of 10,000 files isn't 10,000 lines).
  get view() {
    const batches = new Map([...this.batches].filter(([, b]) => b.kind !== 'backup').map(([id, b]) => [id, { flick: b.flick, kind: b.kind, count: b.count, done: b.done, bytes: b.bytes, got: b.doneBytes, at: b.at }]));
    const receiving = [];
    let more = 0;
    for (const t of this.active.values()) {
      const b = t.batch && batches.get(t.batch);
      if (b) b.got += t.got;
      else if (t.batch) continue; // Photo backup's, not shown
      else if (receiving.length < 5) receiving.push({ name: t.name, size: t.size, got: t.got });
      else more++;
    }
    return {
      receiving,
      receivingMore: more,
      inBatches: [...batches.values()],
      recent: this.recent,
      defaultFolder: DOWNLOADS,
    };
  }
}

module.exports = { Drop };
