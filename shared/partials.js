// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Half-received files that can go on (docs/protocol.md "Resuming inside a file"): what a receiver
// (windows|linux/filerecv.js, mac/drop.js) keeps of a big Send files file when the connection drops, the
// sender pauses, or the app closes.
//   · The part, "<name>.<random>.macshare-part", in the folder the file goes to. Never under the file's own
//     name: it gets that only when every segment's hash matched the sender's.
//   · Its log beside it, "….log.macshare-part": a line of JSON (whose it is, name, size, when the file was
//     changed, its final place), then "<segment> <sha256>" as each segment is in the part. The files
//     engine adds them (shared/fx2-engine.js SegLog), "x <segment>" here takes one back.
//   · A list of them all in the app's data (partials.json), with the folders of the batches not finished yet.
// A part goes on only for the same device, the same transfer, the same size and the same change time;
// else it's thrown away and the file starts over. After a restart its segments are read and hashed again.
//
// They go after 7 days, or before when the disk is short of room for a file coming in. No timers: that's
// looked at when a file comes and once after the start. Only our own plain files are ever removed: a
// link in their place is left alone (and what it points to never opened).
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AtomicFile = require('./atomicfile.js');
const { segSize, segCount, ONE_RANGE_MAX } = require('./fx2-engine.js');

const KEEP_MS = 7 * 86400000;
const DONE_MS = 86400000; // a finished file, for a sender that didn't hear of it
const MAX = 500;
const MAX_BATCHES = 50;
const MAX_SMALL = 2000; // small files that came whole, remembered in this run only
const SAVE_MS = 500;
const SPARE = 64 * 1024 * 1024; // left free on the disk
const ID = /^[0-9a-f]{32}$/;
const PART = '.macshare-part';

// The files worth it: a smaller one is a single request, sent again.
const big = (size) => size > ONE_RANGE_MAX;

// The sender's id for a file: the same whenever the rest of its batch goes (root: the first batch's id).
const fileId = (root, rel) => crypto.createHash('sha256').update(`${root}\0${rel}`).digest('hex').slice(0, 32);

// Segments as [[first, last]…] in messages.
function pack(list) {
  const out = [];
  for (const i of [...list].sort((a, b) => a - b)) {
    const l = out[out.length - 1];
    if (l && l[1] === i - 1) l[1] = i; else out.push([i, i]);
  }
  return out;
}

// … and back; anything odd in it: none.
function unpack(ranges, size) {
  const n = segCount(size), out = [];
  if (!Array.isArray(ranges) || ranges.length > n) return [];
  let at = -1;
  for (const r of ranges) {
    if (!Array.isArray(r) || !Number.isInteger(r[0]) || !Number.isInteger(r[1]) || r[0] <= at || r[1] < r[0] || r[1] >= n) return [];
    for (let i = r[0]; i <= r[1]; i++) out.push(i);
    at = r[1];
  }
  return out;
}

const segBytes = (size, i) => Math.min(segSize(size), size - i * segSize(size));

// A plain file of ours: not a link, not one with another name too.
function plain(p) {
  try {
    const st = fs.lstatSync(p);
    return st.isFile() && st.nlink === 1 ? st : null;
  } catch (_) {
    return null;
  }
}

class Partials {
  // file: the list (null: memory only). keepMs. room(dir): free bytes there (tests).
  constructor({ file = null, now = Date.now, keepMs = KEEP_MS, room = freeIn } = {}) {
    Object.assign(this, { file, now, keepMs, room });
    this.parts = new Map(); // `${from}|${id}` -> {from, id, root, name, size, mtime, part, log, final, at, done}
    this.batches = new Map(); // `${from}|${root}` -> {from, root, dir, tops, placed, at, name, files, bytes, …}
    this.busy = new Set(); // parts being received
    this.ours = new Set(); // … received in this run: their hashes needn't be read again
    this.small = new Map(); // small files that came whole: key -> {size, mtime, path}
    this.moves = new Map(); // files going to their place now: key -> a promise
    this.saved = '';
    this.timer = null;
    this._load();
  }

  _load() {
    if (!this.file) return;
    let j;
    try { j = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (_) { return; }
    for (const e of Array.isArray(j.parts) ? j.parts : []) {
      if (!e || typeof e.from !== 'string' || !ID.test(e.id) || !Number.isSafeInteger(e.size)) continue;
      if (!e.done && !(typeof e.part === 'string' && e.part.endsWith(PART) && path.isAbsolute(e.part) && typeof e.log === 'string' && e.log.endsWith(PART) && path.isAbsolute(e.log))) continue;
      this.parts.set(`${e.from}|${e.id}`, e);
    }
    for (const b of Array.isArray(j.batches) ? j.batches : []) {
      if (!b || typeof b.from !== 'string' || typeof b.root !== 'string' || typeof b.dir !== 'string' || !path.isAbsolute(b.dir) || !Array.isArray(b.tops) || !Array.isArray(b.placed)) continue;
      this.batches.set(`${b.from}|${b.root}`, { ...b, tops: new Map(b.tops.filter((t) => Array.isArray(t) && t.length === 2)) });
    }
  }

  // Written a moment later, and only when it isn't what was written last: files that come whole at once
  // never touch it.
  _later() {
    if (!this.file || this.timer) return;
    this.timer = setTimeout(() => this.save(), SAVE_MS);
    if (this.timer.unref) this.timer.unref();
  }

  save() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.file) return;
    const none = !this.parts.size && !this.batches.size;
    const s = none ? '' : JSON.stringify({ parts: [...this.parts.values()], batches: [...this.batches.values()].map(({ live, ...b }) => ({ ...b, tops: [...b.tops] })) });
    if (s === this.saved) return;
    try {
      if (none) fs.rmSync(this.file, { force: true }); else AtomicFile.write(this.file, s);
      this.saved = s;
    } catch (e) { console.error('[files] ' + e.message); }
  }

  // ---- parts ----

  // A file offered with rs {id, m: when it was changed}. to: {final, name, root}. → a Part, or null (not
  // one that can go on, or the same one is coming already).
  offer(from, rs, size, { final, name, root = '' }) {
    if (!rs || typeof rs !== 'object' || !ID.test(rs.id) || !Number.isSafeInteger(rs.m) || !big(size) || !from) return null;
    const key = `${from}|${rs.id}`;
    if (this.busy.has(key)) return null;
    let e = this.parts.get(key);
    let have = null;
    if (e && (e.done || e.size !== size || e.mtime !== rs.m || !(have = this._read(e)))) { this._remove(key); e = null; }
    if (!e) {
      const short = [...name].slice(0, 40).join('').replace(/[. ]+$/, '');
      const base = path.join(path.dirname(final), `${short}.${crypto.randomBytes(16).toString('hex')}`);
      e = { from, id: rs.id, root, name, size, mtime: rs.m, part: base + PART, log: `${base}.log${PART}`, final, at: this.now() };
      have = new Map();
    }
    e.final = final;
    return new Part(this, key, e, have, this.ours.has(key));
  }

  // That file came whole before, and the sender didn't hear of it: where it is, else ''.
  whole(from, rs, size) {
    if (!rs || typeof rs !== 'object') return '';
    const key = `${from}|${rs.id}`;
    const s = this.small.get(key);
    const e = this.parts.get(key);
    const at = s ? s.size === size && s.mtime === rs.m && s.path : e && e.size === size && e.mtime === rs.m && (e.done || (!this.busy.has(key) && this._landed(key, e)));
    if (!at) return '';
    try { const st = fs.lstatSync(at); return st.isFile() && st.size === size ? at : ''; } catch (_) { return ''; }
  }

  // The app ended between a file taking its place and that being noted: the file there is the part
  // itself (the same one on the disk), which gets its name only when it's whole. → where, else ''.
  _landed(key, e) {
    try {
      const st = fs.lstatSync(e.final, { bigint: true });
      if (!e.ino || !st.isFile() || String(st.ino) !== e.ino || Number(st.size) !== e.size) return ''; // the size too: a number is given again once its file has gone
    } catch (_) { return ''; }
    try { if (fs.existsSync(e.part)) fs.unlinkSync(e.part); } catch (_) { /* its other name: swept later */ }
    this._done(key, e, e.final);
    return e.final;
  }

  _done(key, { from, id, root, name, size, mtime, log }, final) {
    this.ours.delete(key);
    this.parts.set(key, { from, id, root, name, size, mtime, done: final, at: this.now() });
    this.save(); // at once: a sender may ask after a crash
    if (plain(log)) try { fs.unlinkSync(log); } catch (_) { /* swept later */ }
  }

  // A small file (no part of its own) came whole.
  arrived(from, rs, size, final) {
    if (!from || !rs || typeof rs !== 'object' || !ID.test(rs.id) || !Number.isSafeInteger(rs.m)) return;
    this.small.set(`${from}|${rs.id}`, { size, mtime: rs.m, path: final });
    if (this.small.size > MAX_SMALL) this.small.delete(this.small.keys().next().value);
  }

  // A file is going to its place: until the function returned is called, moving() has a promise, and an
  // offer of it waits for that.
  move(from, rs) {
    if (!rs || !ID.test(rs.id)) return () => {};
    const key = `${from}|${rs.id}`;
    let end;
    this.moves.set(key, new Promise((r) => { end = r; }));
    return () => { this.moves.delete(key); end(); };
  }

  moving(from, rs) {
    return (rs && typeof rs === 'object' && this.moves.get(`${from}|${rs.id}`)) || null;
  }

  // The segments in a part, from its log: Map segment -> hash, or null when it can't go on.
  _read(e) {
    const st = plain(e.part);
    if (!st || st.size !== e.size || !plain(e.log)) return null;
    let lines;
    try { lines = fs.readFileSync(e.log, 'utf8').split('\n'); } catch (_) { return null; }
    lines.pop(); // the last line: empty, or cut short
    try {
      const h = JSON.parse(lines.shift() || '');
      if (h.id !== e.id || h.from !== e.from || h.size !== e.size || h.mtime !== e.mtime || h.seg !== segSize(e.size)) return null;
    } catch (_) { return null; }
    const n = segCount(e.size);
    const have = new Map();
    for (const l of lines) {
      const m = /^(x )?(\d{1,5})(?: ([0-9a-f]{64}))?$/.exec(l);
      if (!m || Number(m[2]) >= n) continue;
      if (m[1]) have.delete(Number(m[2])); else if (m[3]) have.set(Number(m[2]), m[3]);
    }
    return have;
  }

  _remove(key) {
    const e = this.parts.get(key);
    if (!e) return;
    this.parts.delete(key);
    this.ours.delete(key);
    if (!e.done) for (const p of [e.part, e.log]) if (plain(p)) try { fs.unlinkSync(p); } catch (_) { /* in use, or gone */ }
    this._later();
  }

  // Cancelled over there, or here: what there is of that transfer.
  forget(from, root) {
    for (const [k, e] of [...this.parts]) if (e.from === from && e.root === root && !this.busy.has(k)) this._remove(k);
    this.batches.delete(`${from}|${root}`);
    this._later();
  }

  // Our parts, so that the cleaning of old leftovers (shared/received.js) keeps off them.
  get paths() {
    return new Set([...this.parts.values()].flatMap((e) => (e.done ? [] : [e.part, e.log])));
  }

  // The old ones go. Called when a file comes, and once after the start.
  prune() {
    const now = this.now();
    for (const [k, e] of [...this.parts]) {
      if (this.busy.has(k)) continue;
      if (now - e.at > (e.done ? DONE_MS : this.keepMs) || (!e.done && !plain(e.part) && fs.existsSync(path.dirname(e.part)))) this._remove(k);
    }
    const idle = [...this.parts.keys()].filter((k) => !this.busy.has(k));
    for (const k of idle.slice(0, Math.max(0, this.parts.size - MAX))) this._remove(k);
    for (const [k, b] of [...this.batches]) if (!b.live && now - b.at > this.keepMs) this.batches.delete(k);
    for (const [k, b] of [...this.batches]) if (this.batches.size > MAX_BATCHES && !b.live) this.batches.delete(k);
    this._later();
  }

  // Is there room in `dir` for `need` more bytes? When not, half-received files on that disk go, the
  // oldest first (never one that's coming now, nor `not`).
  fits(dir, need, not = null) {
    const free = () => { try { return this.room(dir); } catch (_) { return Infinity; } };
    if (free() >= need + SPARE) return true;
    const dev = (p) => { try { return fs.statSync(p).dev; } catch (_) { return null; } };
    const here = dev(dir);
    for (const [k, e] of [...this.parts].sort((a, b) => a[1].at - b[1].at)) {
      if (e.done || this.busy.has(k) || k === not || dev(path.dirname(e.part)) !== here) continue;
      console.log(`[files] the disk is short: the half-received ${e.name} goes`);
      this._remove(k);
      if (free() >= need + SPARE) return true;
    }
    return free() >= need;
  }

  // ---- batches: the folders of a Send that isn't finished, for the rest of it (file.offer cont) ----

  batch(from, root) {
    return this.batches.get(`${from}|${root}`) || null;
  }

  keepBatch(from, root, b) {
    const old = this.batch(from, root);
    const e = Object.assign(old || {}, b, { from, root, at: this.now() });
    this.batches.set(`${from}|${root}`, e);
    this._later();
    return e;
  }

  dropBatch(from, root) {
    if (this.batches.delete(`${from}|${root}`)) this._later();
  }
}

// One file coming in (or offered). Its receiver ends it with keep(), discard() or done().
class Part {
  constructor(all, key, e, have, ours) {
    Object.assign(this, { all, key, e, have, ours });
    // All of it: the last segment comes again, so that something goes and the end is told as usual.
    if (have.size === segCount(e.size)) have.delete(segCount(e.size) - 1);
    this.opened = false;
    all.busy.add(key);
  }

  get tmp() { return this.e.part; }
  get held() { let n = 0; for (const i of this.have.keys()) n += segBytes(this.e.size, i); return n; }

  // For file.accept: what's here already.
  get accept() { return { have: pack(this.have.keys()) }; }

  // Bytes the disk must still have room for (Windows and the Mac give a file its whole size at once).
  get need() {
    const st = this.all.parts.has(this.key) ? plain(this.e.part) : null;
    return st ? Math.max(0, this.e.size - (typeof st.blocks === 'number' && st.blocks ? st.blocks * 512 : this.held)) : this.e.size;
  }

  // Makes the part (the first time) and says where the engine writes: {path, rs}, null when it can't.
  open() {
    const { e } = this;
    try {
      if (!this.all.parts.has(this.key)) {
        fs.closeSync(fs.openSync(e.part, 'wx', 0o644)); // never something already there, a link included
        const { ino } = fs.lstatSync(e.part, { bigint: true });
        e.ino = ino ? String(ino) : ''; // which file it is on the disk, whatever its name (_landed)
        const head = { v: 1, from: e.from, id: e.id, name: e.name, size: e.size, mtime: e.mtime, seg: segSize(e.size), final: e.final, at: e.at };
        fs.writeFileSync(e.log, JSON.stringify(head) + '\n', { flag: 'wx', mode: 0o644 });
        fs.truncateSync(e.part, e.size);
        this.all.parts.set(this.key, e);
        this.all.ours.add(this.key);
      } else if (!plain(e.part) || !plain(e.log)) return null;
    } catch (err) {
      console.warn(`[files] ${e.name}: ${err.message}`);
      for (const p of [e.part, e.log]) if (!this.all.parts.has(this.key) && plain(p)) try { fs.unlinkSync(p); } catch (_) { /* not made */ }
      return null;
    }
    this.opened = true;
    e.at = this.all.now();
    this.all._later();
    return { path: e.part, rs: { seg: segSize(e.size), have: [...this.have].map(([i, hex]) => [i, this.ours ? hex : null]), log: e.log } };
  }

  // Segments that aren't what the sender has: they come again.
  bad(list) {
    try { if (list.length) fs.appendFileSync(this.e.log, list.map((i) => `x ${i}\n`).join('')); } catch (_) { this.all.busy.delete(this.key); this.all._remove(this.key); }
  }

  _free() {
    this.all.busy.delete(this.key);
    this.e.at = this.all.now();
    this.all._later();
  }

  // It stopped: what there is waits. (Not while it goes to its place: that ends with done(), or keep() after.)
  keep() { if (!this.placing) this._free(); }

  discard() {
    this._free();
    this.all._remove(this.key);
  }

  // It's in its place now (the receiver moved it there): only the log goes. final is remembered a day,
  // for a sender the connection dropped on before it heard.
  done(final) {
    this.placing = false;
    this._free();
    this.all._done(this.key, this.e, final);
  }
}

function freeIn(dir) {
  if (!fs.statfsSync) return Infinity;
  const s = fs.statfsSync(dir);
  return s.bavail * s.bsize;
}

// Why a file from the engine failed: 'full' (no room: what there is goes), 'here' (this disk: no use in
// trying again by itself), else '' (the connection, a segment that didn't match: the sender tries again).
function whyFailed(message) {
  if (/ENOSPC|EDQUOT/.test(message)) return 'full';
  return /^E[A-Z]+:/.test(message) && !/^E(CONN|PIPE|TIMEDOUT|HOST|NET)/.test(message) ? 'here' : '';
}

module.exports = { Partials, fileId, pack, unpack, big, whyFailed, segBytes };
