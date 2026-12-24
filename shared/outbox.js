// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files waiting to go (Files › Send files), for the senders (mac/filesend.js, windows|linux/filedrop.js):
//   · sent while nothing is connected: they go when that device connects again;
//   · paused (Pause on a batch on its way): the files that hadn't arrived wait for Resume;
//   · cut off (the connection dropped mid-batch): the files that hadn't arrived go again on reconnect.
// It is also the queue of what's sent (shared/transfers.js, the Files page): a Send files batch on its way
// stays in it (going), in its place, until it's there; one that failed waits for Retry. Up, down and top
// change the order everything goes in. A restart finds what was on its way and sends the rest.
//
// Only paths are kept (no copies); a file that's gone by then is skipped. An entry that waited longer
// than Files › Keep files to send (settings.files.outboxHours, 0 = off) is dropped.
//
// Light: no timers, nothing polls. It's looked at when a device connects, when something is added,
// and when the Files page asks for its view. Kept in a small JSON file, so it outlives a restart; the
// files of a batch that arrived are lines added to a file beside it (.arrived), not the whole list again.
//
// A continued batch (paused or cut off) is sent with cont: the first batch's id, and a receiver
// that knows it puts the rest into the same folders instead of "Photos 2" (mac/drop.js,
// windows|linux/filerecv.js). Older receivers ignore it.
'use strict';
const AtomicFile = require('./atomicfile.js');

const fs = require('fs');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const MAX_ENTRIES = 200;
const MAX_FILES = 10000;
const DEFAULT_HOURS = 24;
const HOURS = [0, 1, 24, 168]; // the choices on the Files page
const PAUSED_MS = 7 * 86400000;

class Outbox extends EventEmitter {
  // file: where it's kept (null: memory only, the tests). hours(): settings.files.outboxHours.
  // send(entry): hands an entry to the sender while connected → true when it went.
  // peer(): {id, name} of the device connected now, or null. paired(): {id, name} of the device this
  // one is paired with, for before any has connected since (just updated): files then wait for it.
  constructor({ file = null, hours = () => DEFAULT_HOURS, send, peer, paired = () => null, now = Date.now } = {}) {
    super();
    Object.assign(this, { file, hours, sendFn: send, peer, paired, now });
    this.entries = []; // waiting, paused, failed; oldest first until moved (order)
    this.going = new Map(); // batch -> its entry while it's sent (state 'active')
    this.order = 0;
    this.arrivals = new Arrivals(file ? file + '.arrived' : null);
    this.last = null; // the last device connected {id, name}: where files sent while offline go
    this._load();
  }

  get keepMs() {
    const h = Number(this.hours());
    return (Number.isFinite(h) && h >= 0 ? h : DEFAULT_HOURS) * 3600 * 1000;
  }

  _load() {
    if (!this.file) return;
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(j.entries)) this.entries = j.entries.filter((e) => e && typeof e.id === 'string' && (Array.isArray(e.paths) || Array.isArray(e.list))).slice(0, MAX_ENTRIES);
      const got = this.arrivals.read();
      for (const e of Array.isArray(j.going) ? j.going : []) this._cutShort(e, got);
      for (const e of this.entries) {
        if (!Number.isFinite(e.order)) e.order = this.order + 1; // an older version's
        this.order = Math.max(this.order, e.order);
      }
      this._sort();
      if (j.last && typeof j.last.id === 'string') this.last = { id: j.last.id, name: String(j.last.name || '') };
      if (Array.isArray(j.going) && j.going.length) { this._save(); this.arrivals.clear(); }
    } catch (_) { /* none yet */ }
    this._prune();
  }

  // Sent when the app ended: what hadn't arrived goes when that device is back.
  _cutShort(e, got) {
    if (!e || typeof e.id !== 'string' || typeof e.batch !== 'string' || !Array.isArray(e.list)) return;
    const there = got.get(e.batch) || new Set();
    const list = e.list.filter((f) => f && typeof f.path === 'string' && typeof f.rel === 'string' && !there.has(f.rel));
    if (!list.length) return;
    this._count(e, e.list.filter((f) => f && there.has(f.rel)));
    const { batch, ...rest } = e;
    this.entries.push({ ...rest, list, cont: e.cont || batch, state: this.keepMs > 0 ? 'waiting' : 'failed', ...(this.keepMs > 0 ? {} : { error: 'TwinDesk was closed' }) });
  }

  // Files of it that are there: the entry's own total goes on (files, bytes: of the whole Send).
  _count(e, list) {
    e.doneFiles = (e.doneFiles || 0) + list.length;
    e.doneBytes = (e.doneBytes || 0) + list.reduce((n, f) => n + (Number(f.size) || 0), 0);
  }

  _sort() {
    this.entries.sort((a, b) => a.order - b.order);
  }

  _save() {
    if (!this.file) return;
    try {
      if (!this.entries.length && !this.going.size && !this.last) return fs.rmSync(this.file, { force: true });
      AtomicFile.write(this.file, JSON.stringify({ entries: this.entries, last: this.last, ...(this.going.size ? { going: [...this.going.values()] } : {}) }));
    } catch (e) { console.error('[outbox] ' + e.message); }
  }

  _prune() {
    const keep = this.keepMs;
    const before = this.entries.length;
    // Paused ones wait for the user (even with Keep files to send off), but not forever either.
    this.entries = this.entries.filter((e) => this.now() - e.at < (e.state !== 'waiting' ? Math.max(keep, PAUSED_MS) : keep));
    return before !== this.entries.length;
  }

  _changed() {
    this._save();
    this.emit('change');
  }

  // A device connected (or the sender is ready again): remember it, send what waits for it.
  connected() {
    const p = this.peer();
    if (p && p.id) {
      const known = this.last && this.last.id === p.id && this.last.name === p.name;
      this.last = { id: p.id, name: String(p.name || '') };
      if (!known) this._save();
    }
    this.flush();
  }

  // Off-line (or right now while connected: then it simply goes). paths: what Send files got.
  // Returns 'sent' | 'queued' | null (nothing to keep: off, or no device ever connected).
  add(paths) {
    const p = this.peer();
    if (p && p.id && this.sendFn({ paths })) return 'sent';
    const to = (p && p.id) ? p : this.last || this._paired();
    if (!to || this.keepMs <= 0) return null;
    const list = paths.filter((x) => typeof x === 'string').slice(0, MAX_FILES);
    if (!list.length) return null;
    this._push({ id: crypto.randomUUID(), state: 'waiting', paths: list, name: nameOf(list), peer: to.id, peerName: to.name, at: this.now() });
    return 'queued';
  }

  // A batch that didn't finish: list [{path, rel, size}] of the files that didn't arrive.
  // why: 'paused' (waits for Resume), 'cut' (goes again on reconnect) or 'failed' (error: waits for
  // Retry). cont: the first batch's id. batch: the one it was going as (began()): it keeps its place.
  keep(list, { why, cont, name, peer, batch, error }) {
    const was = batch ? this.going.get(batch) : null;
    if (was) return this._stopped(was, list, why, cont, error);
    const files = list.filter((f) => f && typeof f.path === 'string' && typeof f.rel === 'string').slice(0, MAX_FILES);
    const to = peer || this.peer() || this.last || this._paired();
    if (!files.length || !to || !to.id) return null;
    if (why !== 'paused' && this.keepMs <= 0) return null;
    const e = { id: crypto.randomUUID(), state: why === 'paused' ? 'paused' : 'waiting', list: files, name: name || nameOf(files.map((f) => f.path)), cont, peer: to.id, peerName: to.name || '', at: this.now() };
    this._push(e);
    return e.id;
  }

  _stopped(e, list, why, cont, error) {
    this.going.delete(e.batch);
    const rest = new Set(list.map((f) => f.rel));
    if (!rest.size) { this._changed(); return null; }
    if (why === 'cut' && this.keepMs <= 0) { why = 'failed'; error = 'The other device disconnected'; }
    this._count(e, e.list.filter((f) => !rest.has(f.rel)));
    const { batch, error: _, ...entry } = e;
    this.entries.push({ ...entry, list: list.map((f) => ({ path: f.path, rel: f.rel, size: f.size })), cont: cont || batch, state: why === 'cut' ? 'waiting' : why, at: this.now(), ...(why === 'failed' ? { error: String(error || '') } : {}) });
    this._sort();
    this._changed();
    return e.id;
  }

  // A Send files batch starts to go: in the queue as `active`, in its place when it was in it already.
  began(batch, { list, cont, name, peer }) {
    const from = this.taking;
    const to = peer || this.peer() || this.last || { id: '', name: '' };
    const files = list.map((f) => ({ path: f.path, rel: f.rel, size: f.size }));
    const e = {
      doneFiles: 0, doneBytes: 0, order: ++this.order, id: crypto.randomUUID(), ...(from || {}),
      state: 'active', batch, list: files, cont, name: name || (from && from.name) || nameOf(files.map((f) => f.path)), peer: to.id, peerName: to.name || '', at: this.now(),
    };
    delete e.paths;
    delete e.error;
    e.files = e.doneFiles + files.length;
    e.bytes = e.doneBytes + files.reduce((n, f) => n + (Number(f.size) || 0), 0);
    this.going.set(batch, e);
    if (!from) this._changed(); // else flush() saves it
    return e;
  }

  // A file of it is there.
  arrived(batch, rel) {
    if (this.going.has(batch)) this.arrivals.add(batch, rel);
  }

  // It's all there, or was cancelled.
  ended(batch) {
    if (!this.going.delete(batch)) return;
    if (!this.going.size) this.arrivals.clear();
    this._changed();
  }

  // An entry, going or not, by its id.
  get(id) {
    return this.entries.find((x) => x.id === id) || [...this.going.values()].find((x) => x.id === id) || null;
  }

  // Everything in the order it goes.
  get all() {
    return [...this.entries, ...this.going.values()].sort((a, b) => a.order - b.order);
  }

  // A batch's place (what isn't in the queue, a paste, goes first).
  rank(batch) {
    const e = this.going.get(batch);
    return e ? e.order : 0;
  }

  // how: 'up' | 'down' | 'top'. → true when it moved.
  move(id, how) {
    const all = this.all;
    const i = all.findIndex((e) => e.id === id);
    const to = how === 'top' ? 0 : how === 'up' ? i - 1 : i + 1;
    if (i < 0 || to < 0 || to >= all.length || to === i) return false;
    all.splice(to, 0, all.splice(i, 1)[0]);
    all.forEach((e, n) => { e.order = n + 1; });
    this.order = all.length;
    this._sort();
    this._changed();
    return true;
  }

  // Pause on one that waits.
  hold(id) {
    const e = this.entries.find((x) => x.id === id);
    if (!e || e.state !== 'waiting') return false;
    e.state = 'paused';
    e.at = this.now();
    this._changed();
    return true;
  }

  _paired() {
    const p = this.paired && this.paired();
    return p && typeof p.id === 'string' && p.id ? { id: p.id, name: String(p.name || '') } : null;
  }

  _push(e) {
    if (!e.order) e.order = ++this.order;
    this.entries.push(e);
    while (this.entries.length > MAX_ENTRIES) {
      const i = this.entries.findIndex((x) => x.state === 'failed');
      this.entries.splice(Math.max(0, i), 1);
    }
    this._changed();
  }

  resume(id) {
    const e = this.entries.find((x) => x.id === id);
    if (!e || e.state === 'waiting') return false;
    e.state = 'waiting';
    delete e.error;
    e.at = this.now(); // its wait starts again
    this._changed();
    this.flush();
    return true;
  }

  remove(id) {
    const n = this.entries.length;
    this.entries = this.entries.filter((x) => x.id !== id);
    if (n !== this.entries.length) this._changed();
  }

  // Everything waiting for the device connected now goes, oldest first.
  flush() {
    const pruned = this._prune();
    const p = this.peer();
    if (!p || !p.id) { if (pruned) this._changed(); return; }
    let changed = pruned;
    for (const e of [...this.entries]) {
      if (e.state !== 'waiting' || e.peer !== p.id) continue;
      const entry = e.list ? { ...e, list: e.list.filter((f) => exists(f.path)) } : { ...e, paths: e.paths.filter(exists) };
      if (!(entry.list || entry.paths).length) { this.entries = this.entries.filter((x) => x !== e); changed = true; continue; }
      this.taking = e; // began() keeps its place, its id and its totals
      let went = false;
      try { went = this.sendFn(entry); } finally { this.taking = null; }
      if (!went) break; // the sender can't now: next time
      this.entries = this.entries.filter((x) => x !== e);
      changed = true;
    }
    if (changed) this._changed();
  }

  // For the Files page: [{id, state, name, files, peerName, at}].
  get view() {
    if (this._prune()) this._changed();
    return this.entries.filter((e) => e.state !== 'failed').map((e) => ({ id: e.id, state: e.state, name: e.name, files: (e.list || e.paths).length, peerName: e.peerName, at: e.at }));
  }
}

// The files that arrived of the batches going, a line each: added at most once a second (what a crash loses
// of it is sent again), read once at a start.
class Arrivals {
  constructor(file) {
    this.file = file;
    this.lines = [];
    this.busy = false;
    this.any = false;
  }

  read() {
    const out = new Map();
    let s = '';
    if (this.file) try { s = fs.readFileSync(this.file, 'utf8'); } catch (_) { /* none */ }
    const lines = s.split('\n');
    lines.pop(); // cut short, or empty
    for (const l of lines) {
      try {
        const [batch, rel] = JSON.parse(l);
        if (!out.has(batch)) out.set(batch, new Set());
        out.get(batch).add(rel);
      } catch (_) { /* skipped */ }
    }
    this.any = !!s;
    return out;
  }

  add(batch, rel) {
    if (!this.file) return;
    this.lines.push([batch, rel]);
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this._go(); }, 1000);
    if (this.timer.unref) this.timer.unref();
  }

  _go() {
    if (this.busy || !this.lines.length) return;
    this.busy = true;
    this.any = true;
    const s = this.lines.splice(0).map((l) => JSON.stringify(l) + '\n').join('');
    fs.appendFile(this.file, s, () => {
      this.busy = false;
      if (this.gone) { this.gone = false; this._rm(); }
      // A later arrival's timer may have fired while this append was busy.
      if (!this.timer) this._go();
    });
  }

  // Now: the app ends.
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.file || !this.lines.length) return;
    try { fs.appendFileSync(this.file, this.lines.splice(0).map((l) => JSON.stringify(l) + '\n').join('')); } catch (_) { /* sent again then */ }
  }

  clear() {
    clearTimeout(this.timer);
    this.timer = null;
    this.lines = [];
    if (this.busy) this.gone = true; else this._rm();
  }

  _rm() {
    if (!this.file || !this.any) return;
    this.any = false;
    try { fs.rmSync(this.file, { force: true }); } catch (_) { /* next time */ }
  }
}

function exists(p) {
  try { fs.accessSync(p); return true; } catch (_) { return false; }
}

function nameOf(paths) {
  if (paths.length !== 1) return '';
  const s = String(paths[0]);
  return s.slice(Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')) + 1);
}

module.exports = { Outbox, HOURS, DEFAULT_HOURS };
