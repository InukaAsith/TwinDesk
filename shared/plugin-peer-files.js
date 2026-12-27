// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files between the same plugin on two computers (ctx.peer.sendFile / onFile, docs/plugins.md), of any size up
// to MAX_FILE: read from disk, sent on the session the plugins' messages use, written to disk there. Never
// whole in memory. Required by shared/plugin-host.js when the first plugin sends one or takes them.
//
//   const files = new PeerFiles(host)      host: what the plugin host gives, see the constructor
//   files.message(m, from)                 a plugin message with `f`
//   files.api(pid, live)                   ctx.peer's sendFile and onFile
//   files.gone(dev) · files.stopped(pid) · files.revoked(pid, dev)
//
// Messages: {t, p: plugin, f: kind, i: transfer}. From the sender: `offer` {o: op, n: name, s: size, d: data},
// `b` {k: piece, b: base64}, `end` {h: SHA-256}, `halt` {e} (it stopped). From the receiver: `ok`, `ack` {n: bytes
// written}, `done` {d: its handler's answer}, `no` {e} (refused, or it stopped).
//
// The sender has at most WINDOW bytes on their way that the other side hasn't written (ack), so a big file
// neither fills the socket the pointer's messages use nor memory there. A plugin's files for one computer go one at a
// time; the next waits. Both sides let it go when either stops, the device goes, its permission ends (Not allowed, on
// either computer) or nothing moves for STALL_MS.
//
// Received files are in .incoming in the plugin's own data folder while its handler has them, and are deleted after it
// (it moves the ones it keeps); what a crash left there goes when the plugin next starts to take files.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const M = require('./plugin-model.js');
const Quiet = require('./quiet.js');
const awake = require('./awake.js');

const MAX_FILE = 4 * 1024 ** 3;
const DEFAULT_MAX = 100 * 1024 ** 2; // what onFile() takes when it doesn't say
const PIECE = 64 * 1024;
const WINDOW = 384 * 1024;
const STALL_MS = 30000;
const ACCEPT_MS = 130000; // the other side may ask the person first
const DONE_MS = 10 * 60000; // its handler, with the file
const BLE_MAX = 64 * 1024;
const SPARE = 256 * 1024 ** 2; // disk space left free
const INCOMING = 4; // files from one computer at once (offers waiting for an answer too), per plugin
const PROGRESS_MS = 100;

const text = (e) => String((e && e.message) || e || 'failed').slice(0, 300);

// A name safe to show and to save under on every system: no folders, no control characters.
function cleanName(s) {
  const n = Array.from(String(s || '').split(/[\\/]/).pop()).filter((c) => c >= ' ' && c !== '\x7f').join('')
    .replace(/[<>:"|?*]/g, '_').replace(/[. ]+$/, '');
  const ext = path.extname(n).slice(0, 20);
  const stem = Array.from(n.slice(0, n.length - path.extname(n).length));
  while (Buffer.byteLength(stem.join('') + ext) > 200) stem.length = Math.min(stem.length - 1, 200);
  const short = stem.join('') + ext;
  return !short || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(short) ? `_${short || 'file'}` : short;
}

class PeerFiles {
  // {send(dev, msg) → bool, can(dev, pid) → its TwinDesk takes files and the plugin is on there, may(pid, dev),
  //  takes(pid, op) → what onFile() was given, null, or undefined when the plugin is off, refused(pid, dev),
  //  ble(dev), dir(pid) → the plugin's data folder, fits(value), stallMs, spare}
  constructor(host) {
    this.h = { stallMs: STALL_MS, spare: SPARE, ...host };
    this.out = new Map(); // transfer -> what we send
    this.in = new Map(); // "from|transfer" -> what we receive
    this.turns = new Map(); // "plugin|device" -> its last file for it, done or not
  }

  // ---- for the plugin ----

  api(pid, live) {
    live.files = new Map(); // op -> {max, accept, onProgress, fn}
    this._clean(pid);
    return {
      sendFile: (to, op, file, o = {}) => (live.off ? Promise.reject(new Error('plugin stopped')) : this._send(pid, to, op, file, o || {})),
      onFile: (op, o, fn) => {
        if (typeof o === 'function') { fn = o; o = {}; }
        if (!M.OP.test(op || '') || typeof fn !== 'function') throw new Error('peer.onFile(op, {max, accept, onProgress}, fn)');
        const max = Number(o && o.max);
        live.files.set(op, { max: max > 0 ? Math.min(max, MAX_FILE) : DEFAULT_MAX, accept: o && o.accept, onProgress: o && o.onProgress, fn });
      },
    };
  }

  // ---- sending ----

  async _send(pid, to, op, file, { data = null, name = '', onProgress = null, signal = null }) {
    if (!M.OP.test(op || '')) throw new Error(`op: ${op}`);
    if (!Buffer.isBuffer(file) && typeof file !== 'string') throw new Error('peer.sendFile: a path or a Buffer');
    if (!this.h.fits(data)) throw new Error('message too large');
    const t = { i: crypto.randomUUID(), pid, to, op, acked: 0, wake: null, reply: null, error: null };
    const stop = () => this._endOut(t, 'cancelled', true);
    if (signal && signal.aborted) throw new Error('cancelled');
    this._check(t);
    this.out.set(t.i, t);
    if (signal) signal.addEventListener('abort', stop, { once: true });
    const line = `${pid}|${to}`;
    const before = this.turns.get(line) || Promise.resolve();
    let release;
    const mine = new Promise((r) => { release = r; });
    const turn = before.then(() => mine);
    this.turns.set(line, turn);
    let fd = null;
    const key = `plugin-file:${t.i}`;
    try {
      await this._until(t, before, 0);
      if (typeof file === 'string') {
        fd = await fs.promises.open(file, 'r');
        const st = await fd.stat();
        if (!st.isFile()) throw new Error('not a file');
        t.size = st.size;
      } else t.size = file.length;
      if (t.size > MAX_FILE) throw new Error('file too large');
      if (this.h.ble(to) && t.size > BLE_MAX) throw new Error('bluetooth');
      if (t.error) throw t.error;
      Quiet.hold(key, true); // the link stays awake while it goes
      this._say(t, 'offer', { o: op, n: cleanName(name || (typeof file === 'string' ? path.basename(file) : 'file')), s: t.size, d: data });
      await this._reply(t, 'ok', ACCEPT_MS);
      await this._bytes(t, fd || file, onProgress);
      return (await this._reply(t, 'done', DONE_MS)).d;
    } catch (e) {
      this._endOut(t, text(e), !t.error);
      throw t.error;
    } finally {
      Quiet.hold(key, false);
      this.out.delete(t.i);
      if (signal) signal.removeEventListener('abort', stop);
      if (fd) await fd.close().catch(() => {});
      release();
      if (this.turns.get(line) === turn) this.turns.delete(line);
    }
  }

  async _bytes(t, from, onProgress) {
    const hash = crypto.createHash('sha256');
    let told = 0;
    const progress = (last) => {
      if (typeof onProgress !== 'function' || (!last && Date.now() - told < PROGRESS_MS)) return;
      told = Date.now();
      try { onProgress({ sent: t.acked, size: t.size }); } catch (_) { /* the plugin's */ }
    };
    let sent = 0;
    for (let k = 0; sent < t.size; k++) {
      let b;
      if (Buffer.isBuffer(from)) b = from.subarray(sent, sent + PIECE);
      else {
        const r = await from.read(Buffer.allocUnsafe(Math.min(PIECE, t.size - sent)), 0, Math.min(PIECE, t.size - sent), sent);
        b = r.buffer.subarray(0, r.bytesRead);
        if (!b.length) throw new Error('the file changed while it was sent');
      }
      hash.update(b);
      this._say(t, 'b', { k, b: b.toString('base64') });
      sent += b.length;
      awake.touch();
      while (sent - t.acked > WINDOW - PIECE) { await this._woken(t, this.h.stallMs); progress(); }
    }
    this._say(t, 'end', { h: hash.digest('hex') });
    while (t.acked < t.size) { await this._woken(t, this.h.stallMs); progress(); }
    progress(true);
  }

  // Whether it may still go: asked before every message.
  _check(t) {
    if (t.error) throw t.error;
    if (!this.h.can(t.to, t.pid)) throw new Error('not on there');
    if (!this.h.may(t.pid, t.to)) throw new Error('not allowed');
  }

  _say(t, f, more) {
    this._check(t);
    if (!this.h.send(t.to, { t: M.T.MSG, p: t.pid, f, i: t.i, ...more })) throw new Error('not connected');
  }

  // Something came for it (an ack, an answer, its end), or nothing for ms.
  _woken(t, ms) {
    if (t.error) return Promise.reject(t.error);
    return this._until(t, new Promise((r) => { t.wake = r; }), ms);
  }

  _until(t, promise, ms) {
    return new Promise((resolve, reject) => {
      const timer = ms ? setTimeout(() => reject(new Error('no answer')), ms) : null;
      t.fail = (e) => { clearTimeout(timer); reject(e); };
      promise.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
    });
  }

  async _reply(t, f, ms) {
    const end = Date.now() + ms;
    while (!t.reply || t.reply.f !== f) await this._woken(t, Math.max(1, end - Date.now()));
    return t.reply;
  }

  _endOut(t, why, tell) {
    if (t.error) return;
    t.error = new Error(why);
    this.out.delete(t.i);
    if (tell) this.h.send(t.to, { t: M.T.MSG, p: t.pid, f: 'halt', i: t.i, e: why });
    if (t.fail) t.fail(t.error);
  }

  // ---- messages ----

  message(m, from) {
    if (typeof m.i !== 'string' || m.i.length > 64) return;
    if (m.f === 'offer' || m.f === 'b' || m.f === 'end' || m.f === 'halt') return void this._incoming(m, from);
    const t = this.out.get(m.i);
    if (!t || t.to !== from || t.pid !== m.p) return;
    if (m.f === 'no') return void this._endOut(t, text(m.e), false);
    if (m.f === 'ack') { if (Number.isSafeInteger(m.n) && m.n > t.acked && m.n <= t.size) t.acked = m.n; else return; }
    else if (m.f === 'ok' || m.f === 'done') t.reply = m;
    else return;
    if (t.wake) t.wake();
  }

  // ---- receiving ----

  _incoming(m, from) {
    const key = `${from}|${m.i}`;
    if (m.f === 'offer') return void this._offer(m, from, key);
    const r = this.in.get(key);
    if (!r || r.pid !== m.p) return;
    if (m.f === 'halt') return void this._endIn(r, text(m.e), false);
    if (!r.ready || r.ended) return void this._endIn(r, 'pieces out of order', true);
    this._stall(r);
    if (m.f === 'end') {
      r.ended = true;
      r.work = r.work.then(() => this._finish(r, m.h)).catch((e) => this._endIn(r, text(e), true));
      return;
    }
    const b = Buffer.from(typeof m.b === 'string' ? m.b : '', 'base64');
    if (m.k !== r.k || !b.length || r.got + b.length > r.size) return void this._endIn(r, 'pieces out of order', true);
    if (r.got + b.length - r.wrote > WINDOW * 2) return void this._endIn(r, 'too fast', true); // it doesn't wait for the acks
    if (!this.h.may(r.pid, from)) return void this._endIn(r, 'not allowed', true);
    r.k += 1;
    r.got += b.length;
    r.work = r.work.then(async () => {
      if (r.over) return;
      await r.fd.writeFile(b); // goes on where the last one ended
      r.hash.update(b);
      r.wrote += b.length;
      if (r.over) return;
      awake.touch();
      this._tell(r, 'ack', { n: r.wrote });
      if (typeof r.on.onProgress === 'function' && (r.wrote === r.size || Date.now() - r.told >= PROGRESS_MS)) {
        r.told = Date.now();
        try { r.on.onProgress({ name: r.name, got: r.wrote, size: r.size }, r.from); } catch (_) { /* the plugin's */ }
      }
    }).catch((e) => this._endIn(r, text(e), true));
  }

  async _offer(m, from, key) {
    const no = (e) => this.h.send(from, { t: M.T.MSG, p: m.p, f: 'no', i: m.i, e });
    const on = M.OP.test(m.o || '') ? this.h.takes(m.p, m.o) : null;
    if (on === undefined) return void no('not on there');
    if (!this.h.may(m.p, from)) { this.h.refused(m.p, from); return void no('not allowed'); }
    if (!on) return void no(`no ${String(m.o).slice(0, 64)} there`);
    if (!Number.isSafeInteger(m.s) || m.s < 0 || this.in.has(key)) return void no('bad offer');
    if (m.s > on.max) return void no('file too large');
    if ([...this.in.values()].filter((x) => x.from === from && x.pid === m.p).length >= INCOMING) return void no('too many files at once');
    const r = { key, i: m.i, pid: m.p, from, on, name: cleanName(m.n), size: m.s, data: m.d === undefined ? null : m.d, got: 0, wrote: 0, k: 0, told: 0, hash: crypto.createHash('sha256'), work: Promise.resolve(), over: false, fd: null, file: '' };
    this.in.set(key, r);
    try {
      if (typeof on.accept === 'function') {
        const yes = await on.accept({ name: r.name, size: r.size, data: r.data }, from);
        if (r.over) return;
        if (!yes) return void this._endIn(r, 'refused', true);
      }
      const dir = this._dir(r.pid);
      await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
      const s = await fs.promises.statfs(dir).catch(() => null); // unknown there: the write says it
      if (s && s.bavail * s.bsize < r.size + this.h.spare) throw new Error('not enough space there');
      if (r.over) return;
      const file = path.join(dir, crypto.randomUUID());
      r.fd = await fs.promises.open(file, 'wx', 0o600);
      r.file = file;
      if (r.over) return void this._drop(r); // stopped while it was made
      r.ready = true;
      Quiet.hold(`plugin-file:${r.i}`, true);
      this._stall(r);
      this._tell(r, 'ok');
    } catch (e) { this._endIn(r, text(e), true); }
  }

  async _finish(r, hash) {
    if (r.over) return;
    clearTimeout(r.timer);
    if (r.wrote !== r.size || r.hash.digest('hex') !== hash) throw new Error('the file didn’t arrive whole');
    const fd = r.fd;
    r.fd = null;
    await fd.close();
    if (r.over) return;
    if (!this.h.may(r.pid, r.from)) throw new Error('not allowed');
    Quiet.hold(`plugin-file:${r.i}`, false);
    r.handed = true; // its handler has the file: it stays until the handler is done, whatever ends meanwhile
    let d;
    try { d = await r.on.fn({ path: r.file, name: r.name, size: r.size, data: r.data }, r.from); } finally {
      r.handed = false;
      if (r.over) this._drop(r);
    }
    if (r.over) return;
    if (!this.h.fits(d)) throw new Error('answer too large');
    this._tell(r, 'done', { d: d === undefined ? null : d });
    this._endIn(r, '', false);
  }

  _tell(r, f, more) { this.h.send(r.from, { t: M.T.MSG, p: r.pid, f, i: r.i, ...more }); }

  _stall(r) {
    clearTimeout(r.timer);
    r.timer = setTimeout(() => this._endIn(r, 'no answer', true), this.h.stallMs);
  }

  _endIn(r, why, tell) {
    if (r.over) return;
    r.over = true;
    clearTimeout(r.timer);
    this.in.delete(r.key);
    Quiet.hold(`plugin-file:${r.i}`, false);
    if (tell) this._tell(r, 'no', { e: why });
    if (!r.handed) this._drop(r);
  }

  // Its file, unless the handler moved it. Closed first: Windows deletes no open file.
  _drop(r) {
    const { fd, file } = r;
    r.fd = null;
    r.on = null; // the plugin's functions
    Promise.resolve(fd && fd.close()).catch(() => {}).then(() => file && fs.promises.rm(file, { force: true })).catch(() => {});
  }

  _dir(pid) { return path.join(this.h.dir(pid), '.incoming'); }

  _clean(pid) {
    try { fs.rmSync(this._dir(pid), { recursive: true, force: true }); } catch (_) { /* next time */ }
  }

  // ---- letting go ----

  _end(which, why, tell) {
    for (const t of [...this.out.values()]) if (which(t.pid, t.to)) this._endOut(t, why, tell);
    for (const r of [...this.in.values()]) if (which(r.pid, r.from)) this._endIn(r, why, tell);
  }

  gone(dev) { this._end((_, d) => d === dev, 'not connected', false); }

  stopped(pid) { this._end((p) => p === pid, 'plugin stopped', true); }

  revoked(pid, dev) { this._end((p, d) => p === pid && d === dev, 'not allowed', true); }
}

module.exports = { PeerFiles, MAX_FILE, DEFAULT_MAX, cleanName };
