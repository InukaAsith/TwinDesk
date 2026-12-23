// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files from the other computer (copy of windows/filerecv.js): `file.offer {drop:'release'}`
// waits in a temp folder until the other computer's left button comes up here, then goes to the
// file manager folder under the pointer (fm.js), else Downloads — never overwriting — and is shown
// in the file manager. `drop:'send'` / `'paste'` batches (Send files, the paste shortcut): every file
// with its `rel` path straight into Downloads or the folder chosen at paste time, then `files.done`.
const { app, shell } = require('electron');
const fm = require('./fm');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const P = require('../shared/protocol.js');
const { streamPressure, receiverHook } = require('../shared/fastfile.js');
const { receivedDir, uniquePath, placeFile, batchPath, sweepLater } = require('../shared/received.js');

const T = P.T;

class FileRecv {
  // opts: link, helper, settings (shared), onChange()
  constructor(opts) {
    Object.assign(this, opts);
    this.recent = [];       // newest first; Activity indexes this. Not saved, never a renderer path.
    this.dir = path.join(app.getPath('userData'), 'incoming');
    sweepLater(this.dir, receivedDir(this.settings, app.getPath('downloads')));
    // Fast files (shared/fastfile.js) wait while a file's bytes wait for the disk.
    if (this.link && this.link.fx) this.link.fx.pressure((id) => { const f = this.files.get(id) || (this.bfiles && this.bfiles.get(id)); return streamPressure(f && f.out); });
    // Fast files v2 (shared/fx2.js): the files engine writes the file into its tmp; we finish it.
    if (this.link && this.link.fx && this.link.fx.receiver) {
      this.link.fx.receiver(receiverHook({
        find: (id) => { const f = this.files.get(id) || this.bfiles.get(id); return f && !f.done ? f : null; },
        open: (f) => !!f.out || (openOut(f), true),
        progress: (f, n) => {
          const b = f.batch && this.batches.get(f.batch);
          if (!b) return;
          b.got += n;
          if (this.onBatchProgress) this.onBatchProgress(b);
        },
        end: (f) => this._end({ t: T.FILE_END, id: f.id, sha256: '' }),
        fail: (f, why) => (f.batch ? this._batchFail(f, why) : this._finish(f, false, why)),
      }));
    }
    this.files = new Map(); // id → {name, size, got, seq, hash, out, tmp, done, released}
    this.target = null;     // folder chosen at release time for this drag
    this.last = null;       // {name, ok, text, at} for the Files tab
    this.batches = new Map(); // Batch → {kind, dir, count, done, ok, tops: Map, placed: []}
    this.bfiles = new Map();  // id → batch file {id, batch, name, size, final, tmp, got, seq, hash, out}
    this.expected = new Map(); // batch (fclip id) → {dir, bytes} chosen when this PC pasted
    // Send files batches that didn't finish (paused, cut off): their folders, so the rest (file.offer
    // cont: the first batch's id, shared/outbox.js) goes into them, not into "Photos 2".
    this.kept = new Map(); // first batch id → {dir, tops, placed, at}
    const link = this.link;
    link.on(T.FILE_OFFER, (m) => this._offer(m));
    link.on(T.FILE_CHUNK, (m) => this._chunk(m));
    link.on(T.FILE_END, (m) => this._end(m));
    link.on(T.FILE_CANCEL, (m) => {
      const f = this.bfiles.get(m.id);
      if (!f) return this._drop(m.id);
      if (m.pause) this._paused(f.batch); // the sender paused it: the batch ends here quietly
      this._batchFail(f, null);
    });
    link.on('closed', () => {
      for (const [batch, b] of this.batches) this._keep(batch, b);
      for (const id of [...this.files.keys()]) this._drop(id);
      for (const f of [...this.bfiles.values()]) this._batchFail(f, null);
      this.batches.clear();
      this.target = null;
    });
    // Leftovers of an earlier run, once: Multi-device has a FileRecv per device (shared/files-mesh.js),
    // made when each one comes, and their parts share this folder.
    if (!FileRecv.cleaned) {
      FileRecv.cleaned = true;
      try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch (_) { /* leftovers */ }
    }
  }

  // Receive files from this link's device: its pair's switch (opts.accepts, shared/consent.js), else the settings'.
  _accepts() {
    return this.accepts ? !!this.accepts() : !!this.settings.files.acceptFromMac;
  }

  // The phone was asked for files here (Photos › Save, Files › Save: PhoneHub 'asked'): a Send batch
  // starting in the next 2 minutes is taken whatever Take files from says (#239).
  askedSends(ms = 120000) {
    this.askedUntil = Date.now() + ms;
  }

  _offer(m) {
    if (typeof m.id !== 'string' || this.files.has(m.id) || this.bfiles.has(m.id) || m.drop === 'drag') return; // drags: dragrecv.js
    if (this.claims && this.claims(m)) return; // a paste Windows copies itself (dragrecv.js)
    const refuse = (why) => this.link.send({ t: T.FILE_REFUSE, id: m.id, why });
    if (m.drop === 'send' || m.drop === 'paste' || m.drop === 'rezume' || m.drop === 'backup') return this._offerBatch(m, refuse); // rezume: a document taken here (shared/rezume.js); backup: Photo backup's (shared/photo-backup.js)
    if (!this._accepts()) return refuse('not_allowed');
    if (!(m.size >= 0) || m.size > P.FILE_MAX_BYTES) return refuse('too_big');
    const name = safeName(m.name);
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = path.join(this.dir, P.randomHex(16) + '.part'); // not m.id: the other computer's string
    const f = { id: m.id, name, size: m.size, got: 0, seq: 0, hash: crypto.createHash('sha256'), out: fs.createWriteStream(tmp), tmp, done: false };
    f.out.on('error', (e) => { f.error = f.error || e; }); // told at file.end
    if (this.files.size === 0) this.target = null; // a new drag
    this.files.set(m.id, f);
    this.link.send({ t: T.FILE_ACCEPT, id: m.id });
    this.onChange();
  }

  _chunk(m) {
    const f = this.files.get(m.id) || this.bfiles.get(m.id);
    if (!f || f.done || m.seq !== f.seq || (typeof m.data !== 'string' && !Buffer.isBuffer(m.data))) return;
    if (!f.out) openOut(f);
    const buf = (typeof m.data === 'string' ? Buffer.from(m.data, 'base64') : m.data); // a Buffer from fast files (shared/fastfile.js)
    if (f.got + buf.length > f.size) { // more than it offered: not written (it could fill the disk)
      if (f.batch) return this._batchFail(f, 'size mismatch');
      this._drop(f.id);
      return this.link.send({ t: T.FILE_DONE, id: f.id, ok: false, error: 'size mismatch' });
    }
    f.seq++;
    f.got += buf.length;
    f.hash.update(buf);
    f.out.write(buf);
    const b = f.batch && this.batches.get(f.batch);
    if (b) { // Copy/paste and Send files show progress like a drag
      b.got += buf.length;
      if (this.onBatchProgress) this.onBatchProgress(b);
    }
  }

  _end(m) {
    if (this.bfiles.has(m.id)) return this._batchEnd(this.bfiles.get(m.id), m);
    const f = this.files.get(m.id);
    if (!f || f.done) return;
    f.done = true;
    f.out.end((err) => {
      if (f.error || err) return this._finish(f, false, (f.error || err).message); // a full disk: part of it is missing
      const ok = f.got === f.size && (f.verified || f.hash.digest('hex') === m.sha256);
      if (!ok) {
        this._finish(f, false, 'checksum mismatch');
        return;
      }
      f.complete = true;
      if (this.target) this._place(f); // released already: put it where the drop was
    });
  }

  // The Mac's left button came up on this PC: decide the folder once, place what's complete.
  async onRelease() {
    if (!this.files.size || this.target) return;
    const r = await fm.at(this.helper);
    const folder = (r && r.folder) || '';
    this.target = folder && fs.existsSync(folder) ? folder : receivedDir(this.settings, app.getPath('downloads'));
    this.revealed = this.target === folder; // dropped on a folder that's on screen: nothing to show
    for (const f of this.files.values()) if (f.complete) this._place(f);
  }

  _place(f) {
    try {
      const dest = uniquePath(this.target, f.name);
      placeFile(f.tmp, dest);
      this._finish(f, true, dest);
      if (!this.revealed) { this.revealed = true; shell.showItemInFolder(dest); }
    } catch (e) {
      this._finish(f, false, e.message);
    }
  }

  _finish(f, ok, pathOrError) {
    this.files.delete(f.id);
    try { if (!ok) fs.unlinkSync(f.tmp); } catch (_) { /* gone */ }
    this.link.send(ok ? { t: T.FILE_DONE, id: f.id, ok: true, path: pathOrError } : { t: T.FILE_DONE, id: f.id, ok: false, error: pathOrError });
    this.last = { name: f.name, ok, text: ok ? 'Saved to ' + path.dirname(pathOrError) : pathOrError, at: Date.now() };
    this._remember({ name: f.name, path: ok ? pathOrError : '', ok });
    if (!this.files.size) this.target = null;
    this.onChange();
  }

  _drop(id) {
    const f = this.files.get(id);
    if (!f) return;
    this.files.delete(id);
    f.out.destroy();
    try { fs.unlinkSync(f.tmp); } catch (_) { /* not written yet */ }
    if (!this.files.size) this.target = null;
    this.onChange();
  }

  // ---- Send files / paste batches ----

  // This computer pressed paste: the files of that batch go to `dir`. bytes: the batch's size from
  // fclip.offer, for the progress popup. reveal: show them afterwards (not when `dir` is the file
  // manager window in front, where they appear anyway).
  // Photo backup asked the phone for one file (shared/photo-backup.js): it goes straight into `dir`,
  // without a window, Recent or a notification, and onBackup({batch, ok, placed}) tells it.
  // on: the phone window's tray asked (shared/phonetray.js); it is told instead.
  expectBackup(batch, dir, on = null) {
    const e = { dir, bytes: 0, backup: true, on };
    this.expected.set(batch, e);
    setTimeout(() => { if (this.expected.get(batch) === e) this.expected.delete(batch); }, 10 * 60 * 1000).unref();
  }

  // The tray's: how far that one file is, or null; and Stop (a batch not offered yet is refused then).
  progress(batch) {
    const b = this.batches.get(batch);
    return b ? { got: b.got, total: b.total } : null;
  }

  stopBatch(batch) {
    this.expected.delete(batch);
    for (const f of [...this.bfiles.values()]) if (f.batch === batch) this._batchFail(f, 'stopped');
  }

  // What came from this device, newest first (the tray).
  recentOf(id) {
    return this.recent.filter((r) => r.ok && r.path && r.from === id);
  }

  // Files of the person's own moving now (Photo backup waits for them).
  busy() {
    return this.files.size > 0 || [...this.batches.values()].some((b) => b.kind !== 'backup');
  }

  expectBatch(batch, dir, bytes = 0, reveal = false) {
    this.expected.set(batch, { dir, bytes, reveal });
    setTimeout(() => this.expected.delete(batch), 10 * 60 * 1000);
  }

  _offerBatch(m, refuse) {
    const size = Number(m.size);
    const count = Number(m.count);
    if (typeof m.batch !== 'string' || !m.batch || !Number.isInteger(count) || count < 1) return refuse('bad_message');
    if (!(size >= 0) || size > P.FILE_MAX_BYTES) return refuse('too_big');
    const rel = safeRel(m.rel || m.name);
    if (!rel) return refuse('bad_message');
    let b = this.batches.get(m.batch);
    if (!b) {
      const pasted = this.expected.get(m.batch);
      if ((m.drop === 'paste' || m.drop === 'rezume') && !pasted) return refuse('not_allowed'); // we never asked for it
      if (m.drop === 'backup' && !(pasted && pasted.backup)) return refuse('not_allowed'); // only the file Photo backup asked for
      if (m.drop !== 'backup' && pasted && pasted.backup) return refuse('not_allowed');
      if (m.drop === 'send' && !this._accepts() && !(Date.now() < this.askedUntil)) return refuse('not_allowed');
      // total: the whole batch's bytes (file.offer `bytes`, or what fclip.offer said); 0 = unknown.
      const total = Number(m.bytes) > 0 ? Number(m.bytes) : pasted ? pasted.bytes : 0;
      const was = m.drop === 'send' && typeof m.cont === 'string' ? this.kept.get(m.cont) : null; // the rest of an earlier one
      // A phone's batch for another device of the mesh (shared/files-relay.js): into a folder of its own, passed on.
      const relay = m.drop === 'send' && !was && typeof m.to === 'string' && m.to && this.relayDir ? this.relayDir(m.to.slice(0, 64), m.batch) : '';
      b = { kind: m.drop, to: relay ? m.to.slice(0, 64) : '', dir: relay || (was ? was.dir : pasted ? pasted.dir : receivedDir(this.settings, app.getPath('downloads'))), reveal: pasted ? pasted.reveal : true, count, done: 0, ok: 0, on: (pasted && pasted.on) || null, tops: was ? was.tops : new Map(), placed: was ? was.placed : [], cont: was ? m.cont : '', total, got: 0, at: Date.now() };
      this.batches.set(m.batch, b);
      this.expected.delete(m.batch);
    }
    const segs = rel.split('/');
    // The rest of a paused or cut-off batch resends only files that never arrived, so a file of its
    // own name here now is another one (sent meanwhile): this one gets a new name, nothing is replaced.
    if (b.cont && segs.length === 1 && b.tops.has(segs[0])) {
      const old = path.join(b.dir, b.tops.get(segs[0]));
      if (fs.existsSync(old)) { b.tops.delete(segs[0]); const i = b.placed.indexOf(old); if (i >= 0) b.placed.splice(i, 1); }
    }
    if (!b.tops.has(segs[0])) { // "Photos 2" when Photos is already there
      // Not a name another batch is still writing (two "IMG_1.jpg" at once would share one .part).
      const reserved = new Set([...this.batches.values()].filter((o) => o !== b).flatMap((o) => o.placed));
      const top = uniquePath(b.dir, segs[0], reserved);
      b.tops.set(segs[0], path.basename(top));
      b.placed.push(top);
    }
    b.seen = b.seen || new Set();
    const final = segs.length > 1 ? batchPath(path.join(b.dir, b.tops.get(segs[0])), segs.slice(1), b.seen) : path.join(b.dir, b.tops.get(segs[0]));
    const tmp = final + '.macshare-part';
    try {
      fs.mkdirSync(path.dirname(tmp), { recursive: true });
    } catch (e) {
      this._batchStep(m.batch, false);
      return refuse('not_allowed');
    }
    // The Mac offers a whole folder at once: the file is opened with its first chunk.
    this.bfiles.set(m.id, { id: m.id, batch: m.batch, name: segs[segs.length - 1], size, final, tmp, got: 0, seq: 0, hash: crypto.createHash('sha256'), out: null, done: false });
    this.link.send({ t: T.FILE_ACCEPT, id: m.id });
    this.onChange();
  }

  _batchEnd(f, m) {
    if (f.done) return;
    f.done = true;
    if (!f.out) openOut(f); // an empty file
    f.out.end((err) => {
      if (f.error || err) return this._batchFail(f, (f.error || err).message); // a full disk: part of it is missing
      if (f.got !== f.size || (!f.verified && f.hash.digest('hex') !== m.sha256)) return this._batchFail(f, f.got !== f.size ? 'size mismatch' : 'checksum mismatch');
      try {
        fs.renameSync(f.tmp, f.final);
      } catch (e) {
        return this._batchFail(f, e.message);
      }
      this.bfiles.delete(f.id);
      this.link.send({ t: T.FILE_DONE, id: f.id, ok: true, path: f.final });
      this._batchStep(f.batch, true);
    });
  }

  // A Send files batch not finished: its folders, for the rest.
  _keep(batch, b) {
    if (b.kind !== 'send') return;
    this.kept.set(b.cont || batch, { dir: b.dir, tops: b.tops, placed: b.placed, at: Date.now() });
    for (const [k, v] of this.kept) if (this.kept.size > 20 || Date.now() - v.at > 7 * 86400000) this.kept.delete(k);
  }

  // file.cancel {pause}: the batch ends here without a files.done (the sender let it go), its
  // folders kept; the files on their way are dropped by the caller.
  _paused(batch) {
    const b = this.batches.get(batch);
    if (!b) return;
    this.batches.delete(batch);
    this._keep(batch, b);
    this.last = { name: b.placed.length === 1 ? path.basename(b.placed[0]) : b.placed.length + ' items', ok: true, text: 'Paused', at: Date.now() };
    if (b.ok > 0 && b.placed[0]) this._remember({ name: this.last.name, path: b.placed[0], ok: true, files: b.placed.length });
    this.onChange();
  }

  // error null: cancelled or disconnected (nothing to tell the sender).
  _batchFail(f, error) {
    if (!this.bfiles.delete(f.id)) return;
    if (f.out) f.out.destroy();
    try { fs.unlinkSync(f.tmp); } catch (_) { /* not written */ }
    if (error) this.link.send({ t: T.FILE_DONE, id: f.id, ok: false, error });
    this._batchStep(f.batch, false);
  }

  // A batch file finished (or failed); after the last one: files.done, show them, popup.
  _batchStep(batch, ok) {
    const b = this.batches.get(batch);
    if (!b) return;
    b.done++;
    if (ok) b.ok++;
    if (b.done < b.count) return this.onChange();
    this.batches.delete(batch);
    if (b.ok < b.count) this._keep(batch, b);
    else if (b.cont) this.kept.delete(b.cont);
    this.link.send({ t: T.FILES_DONE, batch, ok: b.ok === b.count, where: b.dir, files: b.ok });
    if (b.kind === 'backup') { if (b.on) b.on({ batch, ok: b.ok === b.count, placed: b.placed }); else if (this.onBackup) this.onBackup({ batch, ok: b.ok === b.count, placed: b.placed }); return this.onChange(); } // quiet: Photo backup files it
    const name = b.placed.length === 1 ? path.basename(b.placed[0]) : b.placed.length + ' items';
    this.last = { name, ok: b.ok > 0, text: b.ok === b.count ? 'Saved to ' + b.dir : (b.count - b.ok) + ' of ' + b.count + ' failed', at: Date.now() };
    if (b.ok > 0 && b.placed[0]) this._remember({ name, path: b.placed[0], ok: true, files: b.placed.length });
    else this._remember({ name, ok: false });
    if (b.ok && b.reveal && !b.to) fm.showItems(b.placed);
    // Files › Put received files on the clipboard: Send files and shares, ready for Ctrl+V.
    if (b.ok && !b.to && b.kind === 'send' && this.settings.files.clipReceived) require('../shared/pastefiles.js').toClipboard(b.placed).catch(() => {});
    if (this.onBatch) this.onBatch({ kind: b.kind, files: b.ok, count: b.count, ok: b.ok === b.count, placed: b.placed, to: b.to });
    this.onChange();
  }

  // Newest first. Activity indexes this list. Never written to disk.
  _remember(r) {
    const name = typeof r.name === 'string' ? r.name : '';
    const filePath = r.ok !== false && typeof r.path === 'string' ? r.path : '';
    if (!name && !filePath) return;
    const files = typeof r.files === 'number' && r.files > 1 ? Math.round(r.files) : 0;
    const from = this.peerId ? this.peerId() : this.link.id; // the device it came from
    this.recent.unshift({ name, path: filePath, at: Date.now(), ok: r.ok !== false, ...(from ? { from } : {}), ...(files > 1 ? { files } : {}) });
    if (this.recent.length > 30) this.recent.length = 30;
    if (this.onRecent) this.onRecent(); // an open tray (shared/phonetray.js)
  }

  clearRecent() {
    this.recent.length = 0;
  }

  // Index only. The path is one this process saved, and only while it is still a file or a folder.
  reveal(index) {
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= this.recent.length) return;
    const r = this.recent[index];
    if (!r || r.ok === false || typeof r.path !== 'string' || !r.path) return;
    let st;
    try { st = fs.statSync(r.path); } catch (_) { return; }
    if (!st.isFile() && !st.isDirectory()) return;
    try {
      const { shell } = require('electron');
      if (shell && typeof shell.showItemInFolder === 'function') shell.showItemInFolder(r.path);
    } catch (_) {}
  }

  view() {
    let backup = 0; // Photo backup's files aren't shown
    for (const f of this.bfiles.values()) if ((this.batches.get(f.batch) || {}).kind === 'backup') backup++;
    return { receiving: this.files.size + this.bfiles.size - backup, last: this.last };
  }
}

// A plain base name: no folders, no characters Windows forbids (the other side may be a PC), no reserved device names.
function safeName(name) {
  let n = path.basename(String(name || 'file')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '');
  if (!n || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n)) n = '_' + (n || 'file');
  return n.slice(0, 200);
}

function openOut(f) {
  f.out = fs.createWriteStream(f.tmp);
  f.out.on('error', (e) => { f.error = f.error || e; }); // told at file.end (the checksum is of what came, not what was written)
}

// "Photos/2024/a.jpg" → safe Windows segments joined by '/', or null (.., empty, too deep).
function safeRel(rel) {
  if (typeof rel !== 'string' || !rel || rel.length > 4000) return null;
  const segs = rel.split('/');
  if (segs.length > 32) return null;
  const out = [];
  for (const s of segs) {
    if (!s || s === '.' || s === '..') return null;
    out.push(safeName(s));
  }
  return out.join('/');
}

module.exports = FileRecv;
