// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Sharing › Transfers: every Send files batch (and paste) on its way, waiting, paused, stopped,
// failed or just finished, both ways, for every device; and what the buttons on it do.
//   Transfers      how far each one going is, its speed and what's left of it. The senders
//                  (windows|linux/filedrop.js, mac/filesend.js) and receivers (filerecv.js, mac/drop.js) tell it.
//   TransferQueue  the list for the page, and its actions: from Transfers, the outbox (shared/outbox.js:
//                  what is sent, in order, over a restart) and the half-received files (shared/partials.js).
// Light: 'change' at most twice a second while something moves, and no timer when nothing does.
//
// The receiver acts on the sender's queue with files.ctl {root, op} (docs/protocol.md), when the offers
// said the sender takes it (q: 1). root: the first batch's id, the same however often a Send was cut off.
'use strict';

const { EventEmitter } = require('events');

const TICK_MS = 500;
const WINDOW_MS = 4000; // the speed is over this long
const MAX_DONE = 30;
const CTL = 'files.ctl';
const OPS = new Set(['pause', 'resume', 'stop', 'cancel']);

// Bytes a second over the last few seconds.
class Meter {
  constructor(now) { this.marks = []; this.at = now; }

  add(n, now) {
    const l = this.marks[this.marks.length - 1];
    if (l && now - l[0] < 200) l[1] += n; else this.marks.push([now, n]);
    while (this.marks.length && now - this.marks[0][0] > WINDOW_MS) this.marks.shift();
  }

  speed(now) {
    let n = 0;
    for (const m of this.marks) if (now - m[0] <= WINDOW_MS) n += m[1];
    return Math.round((n * 1000) / Math.max(1000, Math.min(WINDOW_MS, now - this.at)));
  }
}

class Transfers extends EventEmitter {
  // shown(): is the list on a screen? Without it nothing is said while files move, only when they end.
  constructor({ now = Date.now, shown = () => true } = {}) {
    super();
    this.now = now;
    this.shown = shown;
    this.live = new Map(); // key -> what's going
    this.finished = []; // newest first; this run's only
    this.timer = null;
    this.n = 0;
  }

  // o: {dir: 'out'|'in', kind, peer, peerName, name, files, bytes, filesDone, bytesDone, root, ctl}
  start(key, o) {
    const now = this.now();
    this.live.set(key, { key, filesDone: 0, bytesDone: 0, at: now, ...o, now: new Map(), meter: new Meter(now) });
    this._tick();
    this.emit('change');
  }

  // One of its files starts; held: bytes of it that are there from before.
  file(key, id, name, size, held = 0) {
    const t = this.live.get(key);
    if (t) t.now.set(id, { name, size, moved: held });
  }

  add(key, id, n) {
    const t = this.live.get(key);
    if (!t) return;
    const f = t.now.get(id);
    if (f) f.moved = Math.min(f.size, f.moved + n);
    t.meter.add(n, this.now());
  }

  fileEnd(key, id, ok, size) {
    const t = this.live.get(key);
    if (!t) return;
    const f = t.now.get(id);
    t.now.delete(id);
    if (ok) { t.filesDone++; t.bytesDone += f ? f.size : Number(size) || 0; }
  }

  // Not going any more (paused, cut off: the outbox or the partials list it from here).
  stop(key) {
    const t = this.live.get(key);
    if (!t) return null;
    this.live.delete(key);
    this.emit('change');
    return t;
  }

  // Over: state 'done' | 'failed' | 'cancelled'; o: {error, path}.
  finish(key, state, o = {}) {
    const t = this.stop(key);
    if (!t) return;
    this.finished.unshift({ id: `f:${++this.n}`, dir: t.dir, peer: t.peer, peerName: t.peerName, name: t.name, files: t.files, bytes: t.bytes, moved: state === 'done' ? t.bytes : moved(t), filesDone: t.filesDone, state, at: this.now(), error: o.error || '', path: o.path || '' });
    if (this.finished.length > MAX_DONE) this.finished.length = MAX_DONE;
    this.emit('change');
  }

  progress(key) {
    const t = this.live.get(key);
    if (!t) return null;
    const now = this.now();
    const speed = t.meter.speed(now);
    const m = moved(t);
    return { moved: m, filesDone: t.filesDone, speed, left: speed > 0 && t.bytes > m ? Math.ceil((t.bytes - m) / speed) : null, now: [...t.now.values()].slice(-4).map((f) => ({ ...f })) };
  }

  _tick() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.live.size) return;
      if (this.shown()) this.emit('change');
      this._tick();
    }, TICK_MS);
    if (this.timer.unref) this.timer.unref();
  }
}

const moved = (t) => { let n = t.bytesDone; for (const f of t.now.values()) n += f.moved; return Math.min(n, t.bytes || n); };

class TransferQueue {
  // drop: the sender (one-to-one) or the set of them (shared/filedrop-mesh.js, mac/mesh/sendset.js):
  // outbox, batches, pause, stopBatch, cancelBatch, reorder, resume, abandon. recv(): the receivers, each
  // {from(), ctl(root, op), cancelIn(root)}. show(path): in the file manager; open(path).
  constructor({ tx, drop, recv, partials, show, open }) {
    Object.assign(this, { tx, drop, recv, partials, show, openPath: open });
  }

  get view() {
    const { tx } = this;
    const out = [];
    const known = new Set();
    const all = this.drop.outbox.all;
    all.forEach((e, i) => {
      const live = e.batch ? tx.progress(e.batch) : null;
      if (e.batch) known.add(e.batch);
      out.push({
        id: `o:${e.id}`, dir: 'out', name: e.name, peerName: e.peerName, state: e.state, error: e.error || '', at: e.at,
        files: e.files || (e.doneFiles || 0) + (e.list || e.paths).length,
        bytes: e.bytes || 0, moved: e.doneBytes || 0, filesDone: e.doneFiles || 0, speed: 0, left: null, now: [], ...live,
        can: ['cancel', ...(e.state === 'active' ? ['pause', 'stop'] : e.state === 'waiting' ? ['pause'] : ['resume']), ...(i > 0 ? ['up', 'top'] : []), ...(i < all.length - 1 ? ['down'] : [])],
      });
    });
    for (const [key, t] of tx.live) { // a paste, and what comes in
      if (known.has(key) || t.kind === 'backup') continue;
      out.push({ id: t.dir === 'in' ? inId(t.peer, t.root) : `b:${key}`, dir: t.dir, name: t.name, peerName: t.peerName, state: 'active', error: '', at: t.at, files: t.files, bytes: t.bytes, ...tx.progress(key), can: t.dir === 'in' && t.ctl ? ['pause', 'stop', 'cancel'] : ['cancel'] });
    }
    for (const b of this.partials ? this.partials.batches.values() : []) {
      if (b.live || !b.name) continue;
      const up = this._recv(b.from);
      out.push({ id: inId(b.from, b.root), dir: 'in', name: b.name, peerName: b.peerName || '', state: b.state || 'waiting', error: b.error || '', at: b.at, files: b.files || 0, bytes: b.bytes || 0, moved: b.moved || 0, filesDone: b.filesDone || 0, speed: 0, left: null, now: [], can: ['cancel', ...(b.ctl && up && up.connected() ? ['resume'] : [])] });
    }
    for (const f of tx.finished) out.push({ ...f, speed: 0, left: null, now: [], path: undefined, can: ['remove', ...(f.path ? ['open', 'show'] : [])] });
    return out;
  }

  _recv(from) {
    return this.recv().find((r) => r.from() === from) || null;
  }

  // From the page: op and an id of the view.
  act(op, id) {
    const { outbox } = this.drop;
    if (op === 'pauseAll') return this._each('pause');
    if (op === 'resumeAll') return this._each('resume');
    if (op === 'cancelAll') return this._each('cancel');
    if (op === 'clear') { this.tx.finished.length = 0; return this.tx.emit('change'); }
    if (typeof id !== 'string') return undefined;
    const rest = id.slice(2);
    if (id.startsWith('o:')) {
      const e = outbox.get(rest);
      if (!e) return undefined;
      if (op === 'up' || op === 'down' || op === 'top') return outbox.move(e.id, op) && this.drop.reorder();
      if (op === 'pause') return e.state === 'active' ? this.drop.pause(e.batch) : outbox.hold(e.id);
      if (op === 'stop') return e.state === 'active' ? this.drop.pause(e.batch, 'stopped') : outbox.hold(e.id);
      if (op === 'resume') return this.drop.resume(e.id);
      if (op !== 'cancel') return undefined;
      if (e.state === 'active') return this.drop.cancelBatch(e.batch);
      outbox.remove(e.id);
      if (e.cont) this.drop.abandon(e.peer, e.cont); // what's there of it goes over there too
      return true;
    }
    if (id.startsWith('b:')) return op === 'cancel' ? this.drop.cancelBatch(rest) : undefined;
    if (id.startsWith('i:')) {
      const [from, root] = JSON.parse(rest);
      const r = this._recv(from);
      if (op === 'cancel') {
        if (r) r.cancelIn(root);
        if (this.partials) this.partials.forget(from, root);
        return this.tx.emit('change');
      }
      return r && OPS.has(op) ? r.ctl(root, op) : undefined;
    }
    const f = this.tx.finished.find((x) => x.id === id);
    if (!f) return undefined;
    if (op === 'remove') { this.tx.finished.splice(this.tx.finished.indexOf(f), 1); return this.tx.emit('change'); }
    if (op === 'show' && f.path) return this.show(f.path);
    if (op === 'open' && f.path) return this.openPath(f.path);
    return undefined;
  }

  _each(op) {
    for (const x of this.view) if (x.can.includes(op)) this.act(op, x.id);
  }
}

const inId = (from, root) => `i:${JSON.stringify([from, root])}`;

// What an app makes once, for every device: {tx, partials} go to its senders and receivers (opts), then
// list(drop, recv) is the queue. data: its folder; shown(): the window is on a screen; shell: Electron's.
function setup({ data, onChange, shown, shell }) {
  const { Partials } = require('./partials.js');
  const tx = new Transfers({ shown });
  const partials = new Partials({ file: require('path').join(data, 'partials.json') });
  tx.on('change', onChange);
  return {
    tx,
    partials,
    list(drop, recv) {
      process.once('exit', () => { partials.save(); drop.outbox.arrivals.flush(); }); // what was to be written in a moment
      return new TransferQueue({ tx, drop, recv, partials, show: (p) => shell.showItemInFolder(p), open: (p) => shell.openPath(p) });
    },
  };
}

module.exports = { setup, Transfers, TransferQueue, Meter, CTL, OPS };
