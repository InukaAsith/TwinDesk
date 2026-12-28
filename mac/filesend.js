// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Sends files to the PC: a drag
// of files and folders is planned (every folder and file by relative path), announced with
// `drag.start`, then each file is offered (`drop:'drag'`, `rel`) and sent one at a time in order —
// chunks with backpressure on the socket (so input and pings never wait behind a big file), then
// `file.end` with the SHA-256. The PC answers `drag.end` (dropped / cancelled / failed).
//
// With an app that can, on the network or a cable, the bytes go over HTTPS instead, up to four files
// at once (shared/fastfile.js, this.server.fx; in Multi-device the selected device's, shared/meshfx.js).
//
// `drag.policy {accept}` both ways: our Files switch "Drag files across the screen edge" and the PC's.
//
// Events: 'change' — this.view changed; 'dragEnd' (drag id) — the PC finished or dropped a drag;
//         'policy' — the PC's drag.policy changed.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');
const awake = require('../shared/awake.js');
const { Outbox } = require('../shared/outbox.js');
const { Transfers, CTL } = require('../shared/transfers.js');
const { isFlick } = require('../shared/flick-land.js');
const { fileId, unpack, big, segBytes } = require('../shared/partials.js');

const HIGH_WATER = 1024 * 1024; // pause reading while the socket has more than this queued
const TRIES = 4; // a file that can go on, cut off without the session ending: offered again this often without getting further
const MAX_FILES = 10000;
const MAX_DEPTH = 32;

// A name as one protocol path segment (no `:`, `\` or control characters).
const segment = (n) => String(n).replace(/[\u0000-\u001f:\\]/g, '_');

// Files and folders as a drag: items (top level), dirs and list (every file, sending order) by
// relative path. Symlinks are skipped; a package (.app…) goes as the folder it is.
function planDrag(paths) {
  const items = [], dirs = [], list = [];
  const walk = (abs, rel, depth) => {
    let st;
    try { st = fs.lstatSync(abs); } catch { return null; }
    if (st.isFile()) {
      if (list.length >= MAX_FILES) return null;
      list.push({ rel, size: st.size, path: abs });
      return st.size;
    }
    if (!st.isDirectory() || depth > MAX_DEPTH) return null;
    dirs.push(rel);
    let total = 0;
    let names = [];
    try { names = fs.readdirSync(abs).sort(); } catch { /* unreadable: sent empty */ }
    for (const n of names) {
      if (n === '.DS_Store') continue;
      total += walk(path.join(abs, n), `${rel}/${segment(n)}`, depth + 1) || 0;
    }
    return total;
  };
  const seen = new Set();
  for (const p of paths) {
    const name = segment(path.basename(p));
    if (!name || name === '.' || name === '..' || seen.has(name)) continue;
    let dir;
    try { dir = fs.lstatSync(p).isDirectory(); } catch { continue; }
    const size = walk(p, name, 1);
    if (size === null) continue;
    seen.add(name);
    items.push({ name, dir, size });
  }
  if (!items.length) return null;
  return { items, dirs, list, files: list.length, bytes: list.reduce((s, f) => s + f.size, 0) };
}

// When a file was changed (ms), null when it can't be read.
function mtimeOf(p) {
  try { return Math.round(fs.statSync(p).mtimeMs); } catch { return null; }
}

class FileSend extends EventEmitter {
  // outboxFile: where Send files keeps what waits for the other device (shared/outbox.js).
  // outbox: given in Multi-device, each device's FileSend a view of one list (mac/mesh/sendset.js).
  constructor(server, getSettings, { outboxFile = null, outbox = null, tx = null } = {}) {
    super();
    this.tx = tx || new Transfers(); // how far each batch is, for the Files page (shared/transfers.js); one for every device
    this.server = server;
    this.getSettings = getSettings;
    this.outbox = outbox || new Outbox({
      file: outboxFile,
      hours: () => (getSettings().files || {}).outboxHours,
      peer: () => (server.current && server.current.authed !== false ? { id: server.current.deviceId || server.current.name || '', name: server.current.name || '' } : null),
      send: (e) => !!server.current && !!(e.list ? this.sendList(e.list, 'send', crypto.randomUUID(), { cont: e.cont, name: e.name }) : this.sendBatch(e.paths, 'send')),
    });
    this.outbox.on('change', () => this._changed());
    this.peerDrag = true; // the PC takes drags across the edge (assumed until it says otherwise)
    server.on('client', () => {
      this.peerDrag = true;
      this.sendPolicy();
      this.emit('policy');
      setImmediate(() => this.outbox.connected()); // after the other 'client' handlers: the session is set up
    });
    server.on(`t:${P.T.DRAG_POLICY}`, (m) => {
      this.peerDrag = m.accept !== false;
      this.emit('policy');
      this._changed();
    });
    this.outgoing = new Map(); // id -> { id, name, size, path, sent, state, drag? } in sending order
    this.recent = []; // newest first: { name, size, at, ok, where|error }
    this.drags = new Map(); // drag id -> { name, bytes }
    this.batches = new Map(); // Batch id -> { kind: 'send'|'paste', name, files, bytes }
    this.pumping = 0; // files being sent
    this.ready = []; // ids accepted and not sending yet, in the order they were accepted (= offered)
    server.on(`t:${P.T.FILE_ACCEPT}`, (m) => {
      const f = this.outgoing.get(m.id);
      if (f && f.state === 'offered') {
        f.state = 'accepted';
        this._accepted(f, m);
      }
      this._next();
    });
    server.on(`t:${CTL}`, (m) => this._ctl(m));
    server.on(`t:${P.T.DRAG_END}`, (m) => this._dragEnd(m));
    server.on(`t:${P.T.FILES_DONE}`, (m) => this._batchDone(m));
    server.on(`t:${P.T.FILE_REFUSE}`, (m) => {
      const f = this.outgoing.get(m.id);
      const b = f && f.batch && this.batches.get(f.batch);
      if (b) b.error = m.why === 'no_space' ? 'Not enough space there' : `refused (${m.why || 'no reason'})`;
      this._finish(m.id, false, `refused (${m.why || 'no reason'})`);
    });
    server.on(`t:${P.T.FILE_DONE}`, (m) => {
      const f = this.outgoing.get(m.id);
      const b = f && f.batch && this.batches.get(f.batch);
      if (b && m.ok) this._arrived(f, b);
      else if (b && m.again && f.rs) { // what's still going of it stops; it goes again
        if (this.server.fx) this.server.fx.cancel(f.id);
        return void this._again(f, m.error || 'the transfer stopped', false);
      } else if (b && m.error) b.error = String(m.error).slice(0, 300);
      this._finish(m.id, !!m.ok, m.ok ? m.path : m.error);
    });
    server.on(`t:${P.T.FILE_CANCEL}`, (m) => this._finish(m.id, false, `cancelled on ${this.server.current ? this.server.current.name : 'the other computer'}`));
    server.on('closed', () => {
      if (!server.current) {
        // Send files cut off: what hadn't arrived goes again when the device is back (shared/outbox.js).
        for (const [batch, b] of [...this.batches]) if (b.kind === 'send' && this._keepRest(batch, 'cut')) { this._forgetBatch(batch); this.tx.stop(batch); }
        for (const id of [...this.outgoing.keys()]) this._finish(id, false, 'the other computer disconnected');
        for (const drag of [...this.drags.keys()]) this._dragEnd({ drag, result: 'failed' });
        for (const batch of [...this.batches.keys()]) this._batchDone({ batch, ok: false });
      }
    });
  }

  // Our "Drag files across the screen edge" switch (both directions).
  get dragOn() {
    return this.getSettings().files.dragEdge !== false;
  }

  sendPolicy() {
    this.server.sendToClient({ t: P.T.DRAG_POLICY, accept: this.dragOn });
  }

  planDrag(paths) {
    return planDrag(paths);
  }

  // drag.start + one offer per file (call right after kvm.take). Returns the drag id.
  startDrag(plan) {
    const drag = crypto.randomUUID();
    const one = plan.items.length === 1;
    this.drags.set(drag, { name: one ? plan.items[0].name : `${plan.items.length} items`, bytes: plan.bytes });
    this.server.sendToClient({
      t: P.T.DRAG_START, drag, items: plan.items, dirs: plan.dirs,
      list: plan.list.map((f) => ({ rel: f.rel, size: f.size })), files: plan.files, bytes: plan.bytes,
    });
    plan.list.forEach((f, index) => {
      const id = crypto.randomUUID();
      const name = f.rel.slice(f.rel.lastIndexOf('/') + 1);
      this.outgoing.set(id, { id, name, size: f.size, path: f.path, sent: 0, state: 'offered', drag });
      this.server.sendToClient({ t: P.T.FILE_OFFER, id, name, size: f.size, drop: 'drag', drag, rel: f.rel, index, count: plan.files });
    });
    this._changed();
    return drag;
  }

  // Send files (kind 'send') or a paste the peer asked for (kind 'paste', batch = the
  // fclip id). Every file is offered in order with its relative path; the peer answers files.done.
  sendBatch(paths, kind, batch = crypto.randomUUID()) {
    const plan = planDrag(paths);
    if (!plan || !plan.files) return null;
    const one = plan.items.length === 1;
    return this._offerAll(plan.list, kind, batch, { name: one ? plan.items[0].name : `${plan.items.length} items`, items: plan.items.length });
  }

  // The rest of a batch (shared/outbox.js): list [{path, rel, size}] as it was planned; sizes read
  // again (a file may have changed meanwhile). cont: the first batch's id, for the receiver's folders.
  sendList(list, kind, batch, { cont, name } = {}) {
    const files = [];
    for (const f of list) {
      try { const st = fs.statSync(f.path); if (st.isFile()) files.push({ path: f.path, rel: f.rel, size: st.size }); } catch { /* gone */ }
    }
    if (!files.length) return null;
    const tops = new Set(files.map((f) => f.rel.split('/')[0]));
    return this._offerAll(files, kind, batch, { name: name || (tops.size === 1 ? [...tops][0] : `${tops.size} items`), items: tops.size, cont });
  }

  _offerAll(list, kind, batch, { name, items, cont }) {
    const bytes = list.reduce((s, f) => s + f.size, 0);
    this.batches.set(batch, { flick: isFlick(batch), kind, name, items, files: list.length, bytes, at: Date.now(), list, arrived: new Set(), cont });
    const c = this.server.current;
    const to = { id: (c && (c.deviceId || c.name)) || '', name: (c && c.name) || '' };
    const e = kind === 'send' && this.outbox.began ? this.outbox.began(batch, { list, cont, name, peer: to.id ? to : null }) : null;
    this.tx.start(batch, { dir: 'out', kind, peer: to.id, peerName: to.name, name, root: cont || batch, files: e ? e.files : list.length, bytes: e ? e.bytes : bytes, filesDone: e ? e.doneFiles : 0, bytesDone: e ? e.doneBytes : 0 });
    list.forEach((f, index) => this._offerFile({ name: f.rel.slice(f.rel.lastIndexOf('/') + 1), size: f.size, path: f.path, rel: f.rel, batch, index }));
    this._changed();
    return { batch, files: list.length, bytes, name };
  }

  // Files › Send files: now, or kept for the device last connected (shared/outbox.js).
  send(paths) {
    return this.outbox.add(paths);
  }

  // One file of a batch, offered (again: the same f under a new id, going on where it was).
  _offerFile(f) {
    const b = this.batches.get(f.batch);
    const id = crypto.randomUUID();
    Object.assign(f, { id, sent: 0, state: 'offered', rs: null, sending: false });
    this.outgoing.set(id, f);
    const o = { t: P.T.FILE_OFFER, id, name: f.name, size: f.size, drop: b.kind, batch: f.batch, rel: f.rel, index: f.index, count: b.files, bytes: b.bytes, ...(b.cont ? { cont: b.cont } : {}) }; // bytes: batch total, for the receiver's progress
    if (b.kind === 'send') {
      o.q = 1; // we take files.ctl
      const fx = this.server.fx;
      if (!big(f.size) || (fx && fx.resumable && fx.resumable())) { // a small one: only to hear that it came
        f.mtime = mtimeOf(f.path);
        if (f.mtime !== null) { f.tid = fileId(b.cont || f.batch, f.rel); o.rs = { id: f.tid, m: f.mtime }; }
      }
    }
    this.server.sendToClient(o);
  }

  // The other side takes it; with rs it says what it has of it already.
  _accepted(f, m) {
    const b = f.batch && this.batches.get(f.batch);
    if (b && f.tid && m.rs) {
      this.tx.file(f.batch, f.id, f.name, f.size);
      if (m.rs.done) { // it came whole before we were cut off
        this._arrived(f, b);
        return this._finish(f.id, true, '');
      }
      f.rs = { key: `${f.tid}:${f.mtime}`, have: unpack(m.rs.have, f.size) };
      f.sent = f.rs.have.reduce((n, i) => n + segBytes(f.size, i), 0);
      if (f.sent) this.tx.file(f.batch, f.id, f.name, f.size, f.sent);
    }
    const last = this.outgoing.get(this.ready[this.ready.length - 1]);
    this.ready.push(f.id);
    if (last && last.batch !== f.batch) this._sortReady();
  }

  _arrived(f, b) {
    b.arrived.add(f.rel);
    if (this.outbox.arrived) this.outbox.arrived(f.batch, f.rel);
    this.tx.fileEnd(f.batch, f.id, true, f.size);
  }

  _rank(f) { return f && f.batch && this.outbox.rank ? this.outbox.rank(f.batch) : 0; }

  // Batches in the queue's order; the sort keeps each one's own.
  _sortReady() {
    const rank = new Map(this.ready.map((id) => [id, this._rank(this.outgoing.get(id))]));
    this.ready.sort((a, b) => rank.get(a) - rank.get(b));
  }

  // The queue's order changed (shared/outbox.js move): so does ours, and when every place is taken by files
  // that come later now, the last of them that can go on later lets the first one through.
  reorder() {
    this._sortReady();
    this._next();
    const first = this.outgoing.get(this.ready[0]);
    if (!first) return;
    const last = [...this.outgoing.values()].filter((f) => f.rs && f.sending && this._rank(f) > this._rank(first)).sort((a, b) => this._rank(b) - this._rank(a))[0];
    if (!last) return;
    if (this.server.fx) this.server.fx.cancel(last.id);
    this.server.sendToClient({ t: P.T.FILE_CANCEL, id: last.id, hold: true });
    this.outgoing.delete(last.id);
    this.tx.fileEnd(last.batch, last.id, false);
    this._offerFile(last);
  }

  // A file that can go on didn't get there, the session is still up: it's offered again. tell: the other
  // side keeps what it has (it said so itself when it asked).
  _again(f, why, tell) {
    if (this.outgoing.get(f.id) !== f) return;
    this.outgoing.delete(f.id);
    this.tx.fileEnd(f.batch, f.id, false);
    if (tell) this.server.sendToClient({ t: P.T.FILE_CANCEL, id: f.id, hold: true });
    if (f.best === undefined || f.sent > f.best) f.tries = 0; // it got further: not the same failure again
    f.best = Math.max(f.best || 0, f.sent);
    f.tries = (f.tries || 0) + 1;
    console.log(`[files] ${f.name}: ${why}: ${f.tries < TRIES ? 'going on with it' : 'given up'}`);
    const b = this.batches.get(f.batch);
    if (!b) return;
    if (f.tries >= TRIES) {
      b.error = why;
      this.server.sendToClient({ t: P.T.FILE_CANCEL, id: f.id, batch: f.batch, skip: true }); // it isn't coming: the batch can end
      return;
    }
    setTimeout(() => {
      if (this.batches.get(f.batch) !== b) return;
      try { const { size } = fs.statSync(f.path); b.bytes += size - f.size; f.size = size; } catch { /* gone: sending it says so */ }
      this._offerFile(f);
    }, 250 * 2 ** f.tries);
  }

  // Files › Pause or Stop on a batch on its way: the files on their way stop, where they are when the
  // other side can go on with them, and the rest waits in the outbox for Resume. why: 'paused' | 'stopped'.
  pause(batch, why = 'paused') {
    const b = this.batches.get(batch);
    if (!b || b.kind !== 'send') return false;
    this._keepRest(batch, why);
    this._endBatch(batch, { pause: true, ...(why === 'stopped' ? { stop: true } : {}) });
    this.tx.stop(batch);
    return true;
  }

  // Cancel on a batch: nothing more of it goes, and what's there of a file goes too.
  cancelBatch(batch) {
    const b = this.batches.get(batch);
    if (!b) return false;
    const files = b.files;
    this._endBatch(batch, { end: true });
    this.batches.set(batch, b); // for its line in Recent
    this._batchDone({ batch, ok: false, cancelled: true });
    return files > 0;
  }

  // Every file of it that was offered is cancelled (how: file.cancel's fields), or the batch when none is.
  _endBatch(batch, how) {
    const b = this.batches.get(batch);
    const root = b.cont || batch;
    const ids = [...this.outgoing.values()].filter((f) => f.batch === batch).map((f) => f.id);
    for (const id of ids.length ? ids : [crypto.randomUUID()]) {
      if (this.server.fx) this.server.fx.cancel(id);
      this.server.sendToClient({ t: P.T.FILE_CANCEL, id, batch, root, ...how });
    }
    this._forgetBatch(batch);
  }

  // A batch waiting here was removed: what's there of it goes over there too.
  abandon(peer, root) {
    if (this.server.current) this.server.sendToClient({ t: P.T.FILE_CANCEL, id: crypto.randomUUID(), batch: root, root, end: true });
  }

  // The other side's buttons on what we send it (files.ctl).
  _ctl(m) {
    if (!m || typeof m.root !== 'string') return;
    const going = [...this.batches].find(([id, b]) => b.kind === 'send' && (b.cont || id) === m.root);
    if (going) {
      if (m.op === 'pause') this.pause(going[0]);
      if (m.op === 'stop') this.pause(going[0], 'stopped');
      if (m.op === 'cancel') this.cancelBatch(going[0]);
      return;
    }
    const c = this.server.current;
    const me = c ? c.deviceId || c.name || '' : '';
    const e = this.outbox.all && this.outbox.all.find((x) => x.cont === m.root && (!me || x.peer === me));
    if (!e) return;
    if (m.op === 'resume') this.outbox.resume(e.id);
    if (m.op === 'cancel') this.outbox.remove(e.id);
  }

  resume(id) { return this.outbox.resume(id); }
  forget(id) { this.outbox.remove(id); }

  // What of a batch hadn't arrived, into the outbox.
  _keepRest(batch, why, error) {
    const b = this.batches.get(batch);
    if (!b || !b.list) return null;
    const rest = b.list.filter((f) => !b.arrived.has(f.rel));
    const c = this.server.current;
    return this.outbox.keep(rest, { why, cont: b.cont || batch, name: b.name, peer: c ? { id: c.deviceId || c.name || '', name: c.name || '' } : null, batch, error });
  }

  // A batch gone quietly (paused, or kept for later): not listed as failed.
  _forgetBatch(batch) {
    this.batches.delete(batch);
    for (const f of [...this.outgoing.values()]) if (f.batch === batch) this.outgoing.delete(f.id);
    this._changed();
  }

  // Files › Send files › Cancel: every file on its way that isn't a drag (a drag ends with its
  // own drag.cancel): the other side is told (file.cancel), and each batch is listed as cancelled.
  cancelSending() {
    for (const batch of [...this.batches.keys()]) this.cancelBatch(batch);
    for (const f of [...this.outgoing.values()]) {
      if (f.drag) continue;
      if (this.server.fx) this.server.fx.cancel(f.id);
      this.server.sendToClient({ t: P.T.FILE_CANCEL, id: f.id });
      this._finish(f.id, false, 'cancelled');
    }
  }

  _batchDone(m) {
    const b = this.batches.get(m.batch);
    if (!b) return;
    // In the queue: over, or (Send files) what didn't arrive waits for Retry.
    const error = b.error || 'Not everything arrived';
    if (!m.ok && !m.cancelled && b.kind === 'send' && b.list.some((f) => !b.arrived.has(f.rel)) && this._keepRest(m.batch, 'failed', error)) this.tx.stop(m.batch);
    else {
      if (this.outbox.ended) this.outbox.ended(m.batch);
      if (m.cancelled) this.tx.stop(m.batch); else this.tx.finish(m.batch, m.ok ? 'done' : 'failed', { error: m.ok ? '' : error });
    }
    this.batches.delete(m.batch);
    for (const f of [...this.outgoing.values()]) if (f.batch === m.batch) this.outgoing.delete(f.id);
    const where = typeof m.where === 'string' ? m.where.slice(0, 300) : '';
    this.recent.unshift({ name: b.name, size: b.bytes, at: Date.now(), ok: !!m.ok, ...(m.ok ? { where } : { error: m.cancelled ? 'cancelled' : 'not everything arrived' }) });
    this.recent.length = Math.min(this.recent.length, 20);
    this.emit('batchDone', { ...b, batch: m.batch, ok: !!m.ok });
    this._changed();
  }

  // Went home before the drop (tell: send drag.cancel), or the PC ended the drag.
  cancelDrag(drag, tell) {
    if (tell && this.drags.has(drag)) this.server.sendToClient({ t: P.T.DRAG_CANCEL, drag });
    for (const f of [...this.outgoing.values()]) {
      if (f.drag !== drag) continue;
      if (this.server.fx) this.server.fx.cancel(f.id);
      this.server.sendToClient({ t: P.T.FILE_CANCEL, id: f.id });
      this._finish(f.id, false, 'cancelled');
    }
    if (tell) this._dragEnd({ drag, result: 'cancelled' });
  }

  // Our drag came back home with the button still held (kvm.home drag.back): it goes on here as our
  // own drag, so its transfer stops and it isn't listed as cancelled.
  forgetDrag(drag) {
    this.cancelDrag(drag, false);
    this.drags.delete(drag);
    this._changed();
  }

  _dragEnd(m) {
    const d = this.drags.get(m.drag);
    if (!d) return;
    console.log(`[drag] out ${m.drag}: ${m.result}${m.where ? ` in ${m.where}` : ''}`);
    this.drags.delete(m.drag);
    const ok = m.result === 'dropped';
    if (!ok) this.cancelDrag(m.drag, false);
    const where = typeof m.where === 'string' ? m.where.slice(0, 300) : '';
    this.recent.unshift({ name: d.name, size: d.bytes, at: Date.now(), ok, ...(ok ? { where } : { error: m.result === 'failed' ? `${this.server.current ? this.server.current.name : 'the other computer'} couldn’t take it` : 'cancelled' }) });
    this.recent.length = Math.min(this.recent.length, 20);
    this.emit('dragEnd', m.drag);
    this._changed();
  }

  // In offer order (a drag's files arrive in the order the PC listed them): one at a time, or a
  // few at once with fast files.
  _next() {
    const fx = this.server.fx;
    for (;;) {
      let f = null;
      while (this.ready.length && !f) { // a queue, not a scan of every file (10,000 files took seconds)
        const x = this.outgoing.get(this.ready[0]);
        if (x && x.state === 'accepted') f = x;
        else this.ready.shift(); // gone (cancelled, finished): skipped
      }
      if (!f || this.pumping >= (fx ? fx.parallelFor(f.size) : 1)) return;
      this.ready.shift();
      this.pumping++;
      this._pump(f.id).catch(() => {}).finally(() => {
        this.pumping--;
        this._next();
      });
    }
  }

  // Fast files: true when it went (or failed for good), false to send it the old way.
  async _fast(f) {
    const fx = this.server.fx;
    if (!fx || !fx.usable()) return false;
    const id = f.id;
    let shown = f.sent;
    if (f.rs && mtimeOf(f.path) !== f.mtime) { this._again(f, 'the file changed', true); return true; }
    f.sending = true;
    try {
      const sha256 = await fx.send(id, f.path, f.size, (n) => {
        f.sent += n;
        if (f.batch) this.tx.add(f.batch, id, n);
        if (f.sent - shown >= 4 * 1024 * 1024) {
          shown = f.sent;
          this._changed();
        }
      }, f.rs);
      if (this.outgoing.get(id) !== f) return true;
      // Changed while it was sent: what's over there is a mix of both, so it goes again, from its start.
      if (f.rs && mtimeOf(f.path) !== f.mtime) this._again(f, 'the file changed while it was sent', true);
      else this.server.sendToClient({ t: P.T.FILE_END, id, sha256, ...fx.endFields(id) }); // fx2: the ranges' hashes
    } catch (e) {
      if (!this.outgoing.has(id)) return true; // cancelled
      if (e.early) {
        console.log(`[files] fast files didn’t work (${e.message}): sending the usual way`);
        f.rs = null; // from its start then
        return false;
      }
      if (f.rs) { this._again(f, e.message, true); return true; }
      this.server.sendToClient({ t: P.T.FILE_CANCEL, id });
      this._finish(id, false, e.message);
    }
    return true;
  }

  async _pump(id) {
    const f = this.outgoing.get(id);
    if (!f || f.state !== 'accepted') return;
    f.state = 'sending';
    if (f.batch && !f.rs) this.tx.file(f.batch, id, f.name, f.size);
    if (await this._fast(f)) return;
    const ws = this.server.current && this.server.current.ws;
    const hash = crypto.createHash('sha256');
    let seq = 0;
    try {
      const stream = fs.createReadStream(f.path, { highWaterMark: P.FILE_CHUNK_BYTES });
      for await (const chunk of stream) {
        if (!this.outgoing.has(id) || !ws || ws.readyState !== ws.OPEN) return stream.destroy();
        while (ws.bufferedAmount > HIGH_WATER) await new Promise((r) => setTimeout(r, 10));
        hash.update(chunk);
        this.server.sendToClient({ t: P.T.FILE_CHUNK, id, seq: seq++, data: chunk.toString('base64') });
        awake.touch(); // stay awake while the bytes go (shared/awake.js)
        f.sent += chunk.length;
        if (f.batch) this.tx.add(f.batch, id, chunk.length);
        if (seq % 64 === 0) this._changed();
      }
      if (this.outgoing.has(id)) this.server.sendToClient({ t: P.T.FILE_END, id, sha256: hash.digest('hex') });
    } catch (e) {
      this.server.sendToClient({ t: P.T.FILE_CANCEL, id });
      this._finish(id, false, e.message);
    }
  }

  _finish(id, ok, info) {
    const f = this.outgoing.get(id);
    if (!f) return;
    this.outgoing.delete(id);
    if (f.batch && !ok) this.tx.fileEnd(f.batch, id, false);
    if (f.drag || f.batch) return this._changed(); // listed once, on drag.end / files.done
    this.recent.unshift({ name: f.name, size: f.size, at: Date.now(), ok, ...(ok ? { where: info } : { error: info }) });
    this.recent.length = Math.min(this.recent.length, 20);
    this._changed();
  }

  // Files › Recent › Clear: only the list; the files stay where they are.
  clearRecent() {
    this.recent.length = 0;
    this._changed();
  }

  // 'change', at most every 250 ms (the last one always goes): 10,000 small files redrew the window
  // for each one.
  _changed() {
    if (this._changeTimer) return void (this._changeLater = true);
    this.emit('change');
    this._changeTimer = setTimeout(() => {
      this._changeTimer = null;
      if (this._changeLater) { this._changeLater = false; this._changed(); }
    }, 250);
    if (this._changeTimer.unref) this._changeTimer.unref();
  }

  // Files on their way: a batch as one entry {name, items, files, left, bytes, sent, at}; the others
  // one by one (the first few).
  get view() {
    const batches = new Map([...this.batches].map(([id, b]) => [id, { id, kind: b.kind, name: b.name, items: b.items, files: b.files, left: 0, bytes: b.bytes, sent: b.bytes, at: b.at, flick: b.flick }]));
    const sending = [];
    let more = 0;
    for (const f of this.outgoing.values()) {
      const b = f.batch && batches.get(f.batch);
      if (b) { b.left++; b.sent -= f.size - f.sent; }
      else if (sending.length < 5) sending.push({ name: f.name, size: f.size, sent: f.sent });
      else more++;
    }
    return {
      peerDrag: this.peerDrag,
      sending,
      sendingMore: more,
      outBatches: [...batches.values()],
      outbox: this.outbox.view,
      outboxPeer: this.outbox.last ? this.outbox.last.name : '',
      sent: this.recent,
    };
  }
}

module.exports = { FileSend };
