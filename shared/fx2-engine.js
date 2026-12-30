// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Fast files v2 (docs/protocol.md, capability `fx2`): the engine. It moves file bytes, TLS and
// hashing off the app's main thread: it runs in an Electron utility process (shared/fx2.js starts it),
// or in the same process where there is none (plain node, the tests).
//
// It has its own HTTPS server on an ephemeral port with the session's identity; the guest pins it as
// it pins the session. Requests: PUT|GET /twindesk/fx2/<id>?i=&off=&len=&total=, the fx token in
// x-twindesk-fx. A file up to 8 MB goes as one range, a bigger one as 4 parallel ranges; the receiver
// truncates the file to its size up front and writes each range at its offset. Each side hashes each
// range (SHA-256) while it streams; file.end carries the sender's, so nothing is read twice.
//
// A file that can go on where it stopped (docs/protocol.md "Resuming inside a file"; both apps said so in
// file.offer and file.accept) is cut into segments of segSize(size) bytes, each hashed on its own. The
// ranges are then whole segments (&seg= in the request) and only the ones the receiver hasn't got go:
// a fresh file still goes as 4 long ranges, so nothing is slower. The receiver adds "<segment> <hash>"
// to the file's log once that segment is written (shared/partials.js reads it back). What was there
// before is read and hashed again on both sides unless it came in this run, so the hashes at the end
// are always of the bytes in the file.
//   rs: {seg, have, key?, log?}   have: [segment] for the sender, [[segment, hash]] for the receiver (hash
//   null: read it from the file). key: the sender's, for the hashes it knows from before.
//
// Messages, main -> engine:
//   {op:'listen', tls}                                    -> {ev:'port', port} (0: none)
//   {op:'tokens', list, plain?}                            the fx tokens our server takes (plain: our plain server's)
//   {op:'plain', on}                                       our plain HTTP server (fxPlain) -> {ev:'plainPort', port}
//   {op:'serve', id, path, size, rs?}                      host: the guest GETs it
//   {op:'put', id, path, size, to, rs?}                    guest: PUT it (to: {host, port, fp, token, plain?})
//   {op:'pull', id, path, size, to, rs?}                   guest: GET it into path
//   {op:'target', id, path, rs?}                           host: answer to 'want' (path null: refused)
//   {op:'cancel', id}, {op:'reset'}
// engine -> main:
//   {ev:'want', id, size, rs}                              host: a PUT came for a file not targeted yet
//   {ev:'bytes', id, dir, n}                               progress ('send' | 'recv')
//   {ev:'done', id, dir, hashes}                           every range through; hashes in range order
//   {ev:'failed', id, dir, early, message}                 early: no byte went (send it another way)
'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const crypto = require('crypto');

const PATH = '/twindesk/fx2/';
const HEADER = 'x-twindesk-fx';
const ONE_RANGE_MAX = 8 * 1024 * 1024;
const RANGES = 4;
const ALIGN = 1024 * 1024;
const READ_BYTES = 1024 * 1024;
const WRITE_BYTES = 1024 * 1024; // gathered before a write at an offset
const WRITE_SPARE = 256 * 1024; // … and what may come with the last piece
const LOG_MS = 500;
const IDLE_MS = 30000;
const REAP_MS = 10 * 60 * 1000; // a transfer or a served file nothing moved on for this long is dropped
const REAP_EVERY_MS = 60000;
const BYTES_MS = 50; // progress at most this often per file

// [{i, off, len}] for a file of `size` bytes (the same on both sides).
function plan(size) {
  size = Number(size) || 0;
  if (size <= ONE_RANGE_MAX) return [{ i: 0, off: 0, len: size }];
  const step = Math.ceil(size / RANGES / ALIGN) * ALIGN;
  const out = [];
  for (let off = 0, i = 0; off < size; off += step, i++) out.push({ i, off, len: Math.min(step, size - off) });
  return out;
}

// ---- segments (resuming inside a file) ----

const SEG_MIN = 4 * 1024 * 1024;
const SEG_MAX_COUNT = 2048; // their hashes go in file.end
const segSize = (size) => Math.max(SEG_MIN, Math.ceil(size / SEG_MAX_COUNT / ALIGN) * ALIGN);
const segCount = (size) => Math.ceil(size / segSize(size));

// What still has to go, as ranges of whole segments: [{i, off, len}], none longer than a quarter of it.
// have: a Set of segments.
function runs(size, have) {
  const seg = segSize(size), n = segCount(size);
  const max = Math.max(1, Math.ceil((n - have.size) / RANGES));
  const out = [];
  for (let i = 0; i < n;) {
    if (have.has(i)) { i++; continue; }
    let e = i;
    while (e < n && e - i < max && !have.has(e)) e++;
    out.push({ i, off: i * seg, len: Math.min(size, e * seg) - i * seg });
    i = e;
  }
  return out;
}

// Hashes a range segment by segment as it streams: on(segment, hash) as each one ends.
class SegHash {
  constructor(size, off, on) {
    this.seg = segSize(size);
    this.size = size;
    this.i = off / this.seg;
    this.on = on;
    this._start();
  }

  _start() {
    this.left = Math.min(this.seg, this.size - this.i * this.seg);
    this.hash = crypto.createHash('sha256');
  }

  update(b) {
    while (b.length) {
      const n = Math.min(b.length, this.left);
      this.hash.update(n === b.length ? b : b.subarray(0, n));
      this.left -= n;
      if (this.left) return;
      this.on(this.i, this.hash.digest('hex'));
      this.i++;
      this._start();
      if (n === b.length) return;
      b = b.subarray(n);
    }
  }
}

const same = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const normFp = (fp) => String(fp || '').replace(/:/g, '').toLowerCase();

function early(message) {
  const e = new Error(message);
  e.early = true;
  return e;
}

// Writes into a file at offsets: one fd per file, writes gathered to WRITE_BYTES, the source paused
// while one is on its way.
class RangeWriter {
  // segs: null, or {size (the file's), on(segment, hash) once that segment is in the file}.
  constructor(fd, off, len, src, segs = null) {
    Object.assign(this, { fd, pos: off, left: len, src, parts: [], size: 0, busy: false, err: null, got: 0, off });
    this.hashed = []; // segments hashed, not all written yet: [{i, hex, end}]
    this.segs = segs;
    this.hash = segs ? new SegHash(segs.size, off, (i, hex) => this.hashed.push({ i, hex, end: Math.min(segs.size, (i + 1) * segSize(segs.size)) })) : crypto.createHash('sha256');
    this.waiters = [];
  }

  // A buffer from the network: false when it's more than the range.
  push(b) {
    if (b.length > this.left - this.size) return false;
    this.hash.update(b);
    this.parts.push(b);
    this.size += b.length;
    if (this.size >= WRITE_BYTES) this._write();
    return true;
  }

  _write() {
    if (this.busy || !this.size || this.err) return;
    const buf = this._gather();
    this.parts = [];
    this.size = 0;
    this.busy = true;
    if (this.src) this.src.pause();
    const pos = this.pos;
    this.pos += buf.length;
    this.left -= buf.length;
    const go = (from) => fs.write(this.fd, buf, from, buf.length - from, pos + from, (err, n) => {
      if (!err && from + n < buf.length) return go(from + n);
      this.busy = false;
      if (err) this.err = err;
      this.got += buf.length;
      while (!err && this.hashed.length && this.hashed[0].end <= this.off + this.got) { const h = this.hashed.shift(); this.segs.on(h.i, h.hex); }
      if (this.src && !this.err) this.src.resume();
      if (this.size >= WRITE_BYTES) this._write();
      else if (!this.busy) for (const w of this.waiters.splice(0)) w();
    });
    go(0);
  }

  // The parts as one buffer. One write is on its way at a time, so a long range uses the same memory for
  // each instead of a new MB every time.
  _gather() {
    if (this.parts.length === 1) return this.parts[0];
    if (this.size < WRITE_BYTES || this.size > WRITE_BYTES + WRITE_SPARE) return Buffer.concat(this.parts, this.size);
    if (!this.mem) this.mem = Buffer.allocUnsafeSlow(WRITE_BYTES + WRITE_SPARE);
    let at = 0;
    for (const p of this.parts) at += p.copy(this.mem, at);
    return this.mem.subarray(0, at);
  }

  // Everything written: resolves with the range's hash, none with segments (rejects on a write error or a short range).
  finish() {
    return new Promise((resolve, reject) => {
      const check = () => {
        if (this.size) return this._write();
        if (this.busy) return;
        if (this.err) return reject(this.err);
        if (this.left !== 0) return reject(new Error('size mismatch'));
        resolve(this.segs ? null : this.hash.digest('hex'));
      };
      this.waiters.push(check);
      check();
    });
  }
}

// A resumable file's log: a line is added once its segment is in the file, so a kill at any moment leaves
// a log that says no more than what is there (a last line cut short is skipped when it's read).
class SegLog {
  constructor(file) {
    this.lines = [];
    this.busy = false;
    try { this.fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND); } catch (_) { this.fd = null; } // then the file just can't be resumed
  }

  // Twice a second at most: what a kill loses of it comes again.
  add(line) {
    this.lines.push(line);
    if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this._go(); }, LOG_MS);
  }

  _go() {
    if (this.busy || this.fd === null || !this.lines.length) return;
    this.busy = true;
    const s = this.lines.splice(0).join('');
    fs.write(this.fd, s, null, 'utf8', () => {
      this.busy = false;
      if (this.closing) this._end();
    });
  }

  close() {
    clearTimeout(this.timer);
    this.closing = true;
    if (!this.busy) this._end();
  }

  _end() {
    if (this.fd === null) return;
    try { if (this.lines.length) fs.writeSync(this.fd, this.lines.splice(0).join('')); } catch (_) { /* a full disk */ }
    try { fs.closeSync(this.fd); } catch (_) { /* closed */ }
    this.fd = null;
  }
}

class Engine {
  constructor(post) {
    this.post = post;
    this.server = null;
    this.port = 0;
    this.tokens = [];
    this.plainServer = null; // fxPlain (shared/fastfile.js): plain HTTP, its own tokens
    this.plainPort = 0;
    this.plainTokens = [];
    this.serving = new Map(); // id -> {path, size, ranges, hashes, left, reqs}
    this.incoming = new Map(); // id -> {size, path|null (waiting), fd, ranges, hashes, left, queue, reqs}
    this.outgoing = new Map(); // id -> {reqs, done}
    this.pulls = new Map(); // id -> {reqs, done}
    this.counts = new Map(); // id\0dir -> bytes not told yet
    this.countTimer = null;
    this.reaper = null; // runs only while something is incoming or served (_arm), so an idle engine never wakes
    this.agent = this._agent();
    this.plainAgent = new http.Agent({ keepAlive: true, maxSockets: 32 });
    this.known = new Map(); // rs.key -> the hashes of the segments we sent in this run
  }

  _agent() {
    return new https.Agent({ keepAlive: true, maxSockets: 32, rejectUnauthorized: false, maxCachedSessions: 0 });
  }

  handle(m) {
    try {
      switch (m && m.op) {
        case 'listen': return this._listen(m.tls, m.port);
        case 'tokens':
          this.tokens = Array.isArray(m.list) ? m.list.filter((t) => typeof t === 'string' && t) : [];
          this.plainTokens = Array.isArray(m.plain) ? m.plain.filter((t) => typeof t === 'string' && t) : [];
          return;
        case 'plain': return this._plain(!!m.on, m.port);
        case 'serve': return this._serve(m);
        case 'put': return this._put(m);
        case 'pull': return this._pull(m);
        case 'target': return this._target(m.id, m.path, m.rs);
        case 'cancel': return this._cancel(m.id, 'Cancelled');
        case 'reset': return this._reset();
      }
    } catch (e) {
      if (m && m.id) this._failed(m.id, m.op === 'pull' || m.op === 'target' ? 'recv' : 'send', e);
    }
  }

  // ---- the server (as the host) ----

  // want: the port to take again (the engine restarted: the other side still has it), else any.
  _listen(tls, want = 0) {
    if (this.server) return this.post({ ev: 'port', port: this.port });
    const opts = {};
    for (const k of ['key', 'cert', 'pfx', 'ca']) if (tls && tls[k]) opts[k] = typeof tls[k] === 'string' ? tls[k] : Buffer.from(tls[k]);
    if (tls && tls.passphrase) opts.passphrase = tls.passphrase;
    let s;
    try { s = https.createServer(opts, (req, res) => this._request(req, res)); } catch (e) {
      console.warn(`[fx2] no server: ${e.message}`);
      return this.post({ ev: 'port', port: 0 });
    }
    let tryPort = Number.isInteger(want) && want > 0 && want < 65536 ? want : 0;
    s.on('error', (e) => {
      if (tryPort && !this.port && e.code === 'EADDRINUSE') { tryPort = 0; return s.listen(0, '0.0.0.0'); } // taken: any port
      console.warn(`[fx2] server: ${e.code || e.message}`);
      if (!this.port) this.post({ ev: 'port', port: 0 });
    });
    s.keepAliveTimeout = 60000;
    s.requestTimeout = 0; // not Node's 5-min cap on a whole request: a big upload outlasts it; idle timeouts catch stalls
    s.on('listening', () => {
      this.server = s;
      this.port = s.address().port;
      this.post({ ev: 'port', port: this.port });
    });
    s.listen(tryPort, '0.0.0.0');
  }

  // Unencrypted file transfers (fxPlain): a plain HTTP server beside the HTTPS one, its own tokens.
  _plain(on, want = 0) {
    if (!on) {
      if (this.plainServer) this.plainServer.close();
      this.plainServer = null;
      this.plainPort = 0;
      this.plainTokens = [];
      return this.post({ ev: 'plainPort', port: 0 });
    }
    if (this.plainServer) return this.post({ ev: 'plainPort', port: this.plainPort });
    const s = http.createServer((req, res) => this._request(req, res, true));
    this.plainServer = s;
    s.keepAliveTimeout = 60000;
    s.requestTimeout = 0; // not Node's 5-min cap on a whole request: a big upload outlasts it; idle timeouts catch stalls
    let tryPort = Number.isInteger(want) && want > 0 && want < 65536 ? want : 0;
    s.on('error', (e) => {
      if (tryPort && !this.plainPort && e.code === 'EADDRINUSE') { tryPort = 0; return s.listen(0, '0.0.0.0'); }
      console.warn(`[fx2] plain server: ${e.code || e.message}`);
    });
    s.listen(tryPort, '0.0.0.0', () => {
      if (this.plainServer !== s) return s.close();
      this.plainPort = s.address().port;
      this.post({ ev: 'plainPort', port: this.plainPort });
    });
  }

  _request(req, res, plain = false) {
    const fail = (code) => { res.writeHead(code); res.end(); };
    if (!req.url.startsWith(PATH)) return fail(404);
    if (!(plain ? this.plainTokens : this.tokens).some((t) => same(req.headers[HEADER], t))) return fail(403);
    let url;
    try { url = new URL(req.url, 'https://x'); } catch (_) { return fail(400); }
    let id;
    try { id = decodeURIComponent(url.pathname.slice(PATH.length)); } catch (_) { id = ''; }
    const q = (k) => Number(url.searchParams.get(k));
    const r = { i: q('i'), off: q('off'), len: q('len'), total: q('total') };
    if (!id || id.length > 100 || !Object.values(r).every(Number.isSafeInteger)) return fail(400);
    if (url.searchParams.has('seg')) {
      r.seg = q('seg');
      const end = r.off + r.len;
      if (r.total <= 0 || r.seg !== segSize(r.total) || r.off < 0 || r.len <= 0 || r.off !== r.i * r.seg || end > r.total || (end % r.seg && end !== r.total)) return fail(400);
    } else {
      const want = plan(r.total)[r.i];
      if (!want || want.off !== r.off || want.len !== r.len) return fail(400);
    }
    req.setTimeout(IDLE_MS, () => req.destroy());
    if (req.method === 'GET') return this._get(id, r, req, res);
    if (req.method === 'PUT') return this._putIn(id, r, req, res);
    return fail(405);
  }

  // GET: a range of a file we serve.
  _get(id, r, req, res) {
    const s = this.serving.get(id);
    if (!s || s.size !== r.total || !!s.rs !== !!r.seg || !this._free(s, r)) {
      res.writeHead(404);
      return res.end();
    }
    this._take(s, r);
    s.touched = Date.now();
    const hash = s.rs ? this._sentHash(s, r) : crypto.createHash('sha256');
    const rs = r.len ? fs.createReadStream(s.path, { start: r.off, end: r.off + r.len - 1, highWaterMark: READ_BYTES }) : null;
    s.reqs.add(res);
    s.open = (s.open || 0) + 1;
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': r.len });
    const gone = (e) => {
      if (this.serving.get(id) !== s) return;
      if (rs) rs.destroy();
      this._failed(id, 'send', e || new Error('the transfer stopped'), s.sent === 0);
    };
    res.on('close', () => { if (!res.writableFinished) gone(); });
    res.on('error', gone);
    res.on('finish', () => {
      if (this.serving.get(id) !== s) return;
      s.reqs.delete(res);
      s.open--;
      if (!s.rs) { s.hashes[r.i] = hash.digest('hex'); s.left--; }
      this._sent(id, s, this.serving);
    });
    if (!rs) return res.end();
    rs.on('error', gone);
    rs.on('data', (b) => { hash.update(b); s.sent += b.length; s.touched = Date.now(); this._count(id, 'send', b.length); });
    rs.pipe(res);
  }

  _serve(m) {
    const n = m.rs ? segCount(m.size) : plan(m.size).length;
    const s = { path: m.path, size: Number(m.size), hashes: new Array(n), left: n, busy: new Set(), reqs: new Set(), sent: 0, touched: Date.now(), rs: m.rs || null };
    this.serving.set(m.id, s);
    this._arm();
    if (s.rs) this._oldSegs(m.id, s, 'send', this.serving);
  }

  // ---- segments ----

  // The segments of a range (a range without them: its own number), all still free / taken by it.
  _parts(r) {
    if (!r.seg) return [r.i];
    const out = [];
    for (let i = r.i; i * r.seg < r.off + r.len; i++) out.push(i);
    return out;
  }

  _free(f, r) {
    return this._parts(r).every((i) => f.hashes[i] === undefined && !f.busy.has(i));
  }

  _take(f, r) {
    for (const i of this._parts(r)) f.busy.add(i);
  }

  // The sender's hash of a range as it goes; kept for a next time in this run (rs.key).
  _sentHash(f, r) {
    const keep = this._known(f.rs.key);
    return new SegHash(f.size, r.off, (i, hex) => { f.hashes[i] = hex; if (keep) keep[i] = hex; f.left--; });
  }

  _known(key) {
    if (!key) return null;
    let k = this.known.get(key);
    if (k) this.known.delete(key); // the newest last
    else k = {};
    this.known.set(key, k);
    if (this.known.size > 50) this.known.delete(this.known.keys().next().value);
    return k;
  }

  // The segments that went before: their hashes, known from this run or read from the file again (while
  // the rest goes). map: where the file still is while it isn't stopped.
  _oldSegs(id, f, dir, map) {
    const keep = dir === 'send' ? this._known(f.rs.key) : null;
    const read = [];
    const set = (i, hex) => {
      if (f.hashes[i] !== undefined) return;
      f.hashes[i] = hex;
      if (keep) keep[i] = hex;
      f.left--;
    };
    for (const e of f.rs.have || []) {
      const [i, hex] = Array.isArray(e) ? e : [e, keep && keep[e]];
      f.busy.add(i);
      if (hex) set(i, hex); else read.push(i);
    }
    f.reading = true;
    const seg = segSize(f.size);
    const alive = () => map.get(id) === f;
    const go = async () => {
      if (!read.length) return;
      const h = await fs.promises.open(f.path, 'r');
      try {
        const buf = Buffer.allocUnsafe(READ_BYTES);
        for (const i of read) {
          const hash = crypto.createHash('sha256');
          const end = Math.min(f.size, (i + 1) * seg);
          for (let pos = i * seg; pos < end;) {
            const { bytesRead } = await h.read(buf, 0, Math.min(buf.length, end - pos), pos);
            if (!alive()) return;
            if (!bytesRead) throw new Error('the file shrank');
            hash.update(buf.subarray(0, bytesRead));
            pos += bytesRead;
            f.touched = Date.now();
          }
          set(i, hash.digest('hex'));
        }
      } finally {
        await h.close().catch(() => {});
      }
    };
    go().then(() => {
      if (!alive()) return;
      f.reading = false;
      if (dir === 'send') this._sent(id, f, map); else this._whole(id, f);
    }, (e) => alive() && this._failed(id, dir, e));
  }

  // The sender: done once every range (and every segment that went before) has its hash.
  _sent(id, f, map) {
    if (f.left > 0 || f.reading || (f.rs && f.open)) return;
    map.delete(id);
    this._flushCount(id, 'send');
    this.post({ ev: 'done', id, dir: 'send', hashes: f.hashes });
  }

  // The receiver, the same: no request still answering either.
  _whole(id, f) {
    if (f.left > 0 || f.reading || (f.rs && f.open)) return;
    this._received(id, f);
  }

  // A resumable file being received: every segment that is in the file goes in its log.
  _gotSeg(f, i, hex) {
    if (f.hashes[i] !== undefined) return;
    f.hashes[i] = hex;
    f.left--;
    if (f.log) f.log.add(`${i} ${hex}\n`);
  }

  // PUT: a range of a file the guest sends us. The first one asks main where it goes ('want').
  _putIn(id, r, req, res) {
    let f = this.incoming.get(id);
    if (!f) {
      const n = r.seg ? segCount(r.total) : plan(r.total).length;
      f = { size: r.total, path: undefined, fd: null, hashes: new Array(n), left: n, queue: [], reqs: new Set(), busy: new Set(), got: 0, touched: Date.now(), rs: null, seg: r.seg || 0, open: 0 };
      this.incoming.set(id, f);
      this._arm();
      this.post({ ev: 'want', id, size: r.total, rs: !!r.seg });
    }
    if (f.size !== r.total || f.seg !== (r.seg || 0) || !this._free(f, r)) {
      res.writeHead(409);
      return res.end();
    }
    this._take(f, r);
    f.touched = Date.now();
    req.pause();
    f.reqs.add(req);
    // A request that dies while it waits for 'target' frees its range, so a retry is not met by
    // 409s; when nothing of the file is left the file fails instead of wedging behind `incoming`.
    let taken = false;
    const go = () => {
      if (req.destroyed) return drop();
      taken = true;
      this._takeRange(id, f, r, req, () => { res.writeHead(200); res.end(); }, (code) => { res.writeHead(code); res.end(); });
    };
    const drop = () => {
      if (taken || this.incoming.get(id) !== f || !f.reqs.delete(req)) return;
      for (const i of this._parts(r)) f.busy.delete(i);
      const qi = f.queue.indexOf(go);
      if (qi !== -1) f.queue.splice(qi, 1);
      if (!f.reqs.size && !f.busy.size) this._failed(id, 'recv', new Error('the transfer stopped'), f.got === 0);
    };
    req.on('aborted', drop);
    req.on('close', drop);
    if (f.path === undefined) f.queue.push(go);
    else go();
  }

  _target(id, path, rs = null) {
    const f = this.incoming.get(id);
    if (!f || f.path !== undefined) return;
    if (path && !!rs !== !!f.seg) path = null;
    if (!path) {
      this.incoming.delete(id);
      for (const req of f.reqs) req.destroy();
      return;
    }
    try {
      this._openFile(f, path, rs);
    } catch (e) {
      return this._failed(id, 'recv', e, true);
    }
    if (rs) this._oldSegs(id, f, 'recv', this.incoming);
    for (const go of f.queue.splice(0)) go();
  }

  // The file a receiver writes into, at its whole size (rs: made by shared/partials.js already).
  _openFile(f, path, rs) {
    f.fd = fs.openSync(path, fs.constants.O_RDWR | (rs ? 0 : fs.constants.O_CREAT), 0o644);
    try {
      if (!rs || fs.fstatSync(f.fd).size !== f.size) fs.ftruncateSync(f.fd, f.size);
    } catch (e) {
      fs.closeSync(f.fd);
      f.fd = null;
      throw e;
    }
    f.path = path;
    f.rs = rs || null;
    if (rs && rs.log) f.log = new SegLog(rs.log);
  }

  // The body of a range (a PUT's or a GET response's) into the file at its offset.
  _takeRange(id, f, r, src, ok, refuse) {
    if (this.incoming.get(id) !== f && this.pulls.get(id) !== f) return refuse && refuse(410);
    const alive = () => this.incoming.get(id) === f || this.pulls.get(id) === f;
    const w = new RangeWriter(f.fd, r.off, r.len, src, f.rs ? { size: f.size, on: (i, hex) => { if (alive()) this._gotSeg(f, i, hex); } } : null);
    f.open = (f.open || 0) + 1;
    src.on('data', (b) => {
      if (!w.push(b)) {
        src.destroy();
        return this._failed(id, 'recv', new Error('more data than offered'));
      }
      f.got += b.length;
      f.touched = Date.now();
      this._count(id, 'recv', b.length);
    });
    src.on('error', () => {});
    src.on('close', () => { if (!src.complete && !w.done) this._failed(id, 'recv', new Error('the transfer stopped'), f.got === 0); });
    src.on('end', () => {
      w.done = true;
      w.finish().then((hex) => {
        if (this.incoming.get(id) !== f && this.pulls.get(id) !== f) return;
        f.reqs.delete(src);
        f.open--;
        if (!f.rs) { f.hashes[r.i] = hex; f.left--; }
        if (ok) ok();
        if (f.next) f.next();
        this._whole(id, f);
      }, (e) => this._failed(id, 'recv', e));
    });
    src.resume();
  }

  _received(id, f) {
    if (this.incoming.get(id) === f) this.incoming.delete(id);
    if (this.pulls.get(id) === f) this.pulls.delete(id);
    if (f.log) f.log.close();
    try { fs.closeSync(f.fd); } catch (e) { return this.post({ ev: 'failed', id, dir: 'recv', early: false, message: e.message }); }
    f.fd = null;
    this._flushCount(id, 'recv');
    this.post({ ev: 'done', id, dir: 'recv', hashes: f.hashes });
  }

  // ---- the client (as the guest) ----

  _req(to, method, id, r, size) {
    return (to.plain ? http : https).request({
      host: to.host, port: to.port, ...(to.from ? { localAddress: to.from } : {}), method, agent: to.plain ? this.plainAgent : this.agent,
      path: `${PATH}${encodeURIComponent(id)}?i=${r.i}&off=${r.off}&len=${r.len}&total=${size}${r.seg ? `&seg=${r.seg}` : ''}`,
      headers: { [HEADER]: to.token, ...(method === 'PUT' ? { 'content-type': 'application/octet-stream', 'content-length': r.len } : {}) },
    });
  }

  // Go once the socket is the host's (its fingerprint the paired one): nothing, not even the
  // token, is written before. plain (fxPlain): no certificate to pin, go at once.
  _pinned(req, fp, go, plain = false) {
    if (plain) return go();
    req.on('socket', (sock) => {
      const check = () => {
        const cert = sock.getPeerCertificate() || {};
        if (!fp || !cert.fingerprint256 || normFp(cert.fingerprint256) !== normFp(fp)) return req.destroy(early('not the paired computer'));
        go();
      };
      if ((sock.getPeerCertificate() || {}).fingerprint256) check();
      else sock.once('secureConnect', check);
    });
  }

  _put(m) {
    const ranges = this._ranges(m);
    const n = m.rs ? segCount(m.size) : ranges.length;
    const o = { path: m.path, size: Number(m.size), reqs: new Set(), hashes: new Array(n), busy: new Set(), left: n, sent: 0, open: 0, rs: m.rs || null };
    this.outgoing.set(m.id, o);
    if (o.rs) this._oldSegs(m.id, o, 'send', this.outgoing);
    this._few(ranges, o, (r) => {
      const req = this._req(m.to, 'PUT', m.id, r, m.size);
      o.reqs.add(req);
      o.open++;
      const hash = o.rs ? this._sentHash(o, r) : crypto.createHash('sha256');
      req.setTimeout(IDLE_MS, () => req.destroy(new Error('stalled')));
      req.on('error', (e) => this.outgoing.get(m.id) === o && this._failed(m.id, 'send', o.sent ? e : early(e.message), !o.sent));
      req.on('response', (res) => {
        res.resume();
        res.on('end', () => {
          if (this.outgoing.get(m.id) !== o) return;
          if (res.statusCode !== 200) return this._failed(m.id, 'send', early(`HTTP ${res.statusCode}`), !o.sent);
          o.reqs.delete(req);
          o.open--;
          if (!o.rs) { o.hashes[r.i] = hash.digest('hex'); o.left--; }
          o.next();
          this._sent(m.id, o, this.outgoing);
        });
      });
      this._pinned(req, m.to.fp, () => {
        if (this.outgoing.get(m.id) !== o) return;
        if (!r.len) return req.end();
        const rs = fs.createReadStream(m.path, { start: r.off, end: r.off + r.len - 1, highWaterMark: READ_BYTES });
        o.reqs.add(rs);
        rs.on('data', (b) => { hash.update(b); o.sent += b.length; this._count(m.id, 'send', b.length); });
        rs.on('error', (e) => { req.destroy(); this._failed(m.id, 'send', e); });
        rs.pipe(req);
      }, !!m.to.plain);
    });
  }

  // The ranges to ask for or send.
  _ranges(m) {
    if (!m.rs) return plan(m.size);
    const seg = segSize(Number(m.size));
    return runs(Number(m.size), new Set((m.rs.have || []).map((e) => (Array.isArray(e) ? e[0] : e)))).map((r) => ({ ...r, seg }));
  }

  // RANGES of them at a time: what is left of a file cut off a few times can be more than that.
  _few(ranges, o, go) {
    const rest = ranges.slice();
    o.next = () => { if (rest.length) go(rest.shift()); };
    for (let i = 0; i < RANGES; i++) o.next();
  }

  _pull(m) {
    const ranges = this._ranges(m);
    const n = m.rs ? segCount(m.size) : ranges.length;
    const f = { size: Number(m.size), fd: null, hashes: new Array(n), left: n, reqs: new Set(), busy: new Set(), got: 0, open: 0 };
    this.pulls.set(m.id, f);
    try {
      this._openFile(f, m.path, m.rs);
    } catch (e) {
      return this._failed(m.id, 'recv', early(e.message), true);
    }
    if (f.rs) this._oldSegs(m.id, f, 'recv', this.pulls);
    this._few(ranges, f, (r) => {
      const req = this._req(m.to, 'GET', m.id, r, m.size);
      f.reqs.add(req);
      req.setTimeout(IDLE_MS, () => req.destroy(new Error('stalled')));
      req.on('error', (e) => this.pulls.get(m.id) === f && this._failed(m.id, 'recv', e, f.got === 0));
      req.on('response', (res) => {
        if (this.pulls.get(m.id) !== f) return res.destroy();
        if (res.statusCode !== 200) {
          res.resume();
          return this._failed(m.id, 'recv', new Error(`HTTP ${res.statusCode}`), f.got === 0);
        }
        f.reqs.add(res);
        this._takeRange(m.id, f, r, res, null, null);
      });
      this._pinned(req, m.to.fp, () => { if (this.pulls.get(m.id) === f) req.end(); }, !!m.to.plain);
    });
  }

  // ---- the rest ----

  _count(id, dir, n) {
    const k = `${id}\0${dir}`;
    this.counts.set(k, (this.counts.get(k) || 0) + n);
    if (this.countTimer) return;
    this.countTimer = setTimeout(() => {
      this.countTimer = null;
      for (const [key, v] of this.counts) {
        const [i, d] = key.split('\0');
        this.post({ ev: 'bytes', id: i, dir: d, n: v });
      }
      this.counts.clear();
    }, BYTES_MS);
  }

  _flushCount(id, dir) {
    const k = `${id}\0${dir}`;
    const v = this.counts.get(k);
    if (!v) return;
    this.counts.delete(k);
    this.post({ ev: 'bytes', id, dir, n: v });
  }

  // A transfer or a served file nothing has moved on for a while is dropped: a peer that goes
  // quiet mid-file otherwise leaves an open fd and a wedged id until 'reset'.
  _arm() {
    if (this.reaper) return;
    this.reaper = setInterval(() => this._reap(), REAP_EVERY_MS);
    this.reaper.unref();
  }

  _reap() {
    if (!this.incoming.size && !this.serving.size) { clearInterval(this.reaper); this.reaper = null; return; }
    const now = Date.now();
    for (const [id, f] of this.incoming)
      if (now - f.touched > REAP_MS) this._failed(id, 'recv', new Error('the transfer stalled'), f.got === 0);
    for (const [id, s] of this.serving)
      if (now - s.touched > REAP_MS) this._failed(id, 'send', new Error('the transfer stalled'), s.sent === 0);
  }

  // A file failed (once): everything of it stops; main hears why.
  _failed(id, dir, err, isEarly = false) {
    const had = this._stop(id, dir);
    if (!had) return;
    this.counts.delete(`${id}\0${dir}`);
    this.post({ ev: 'failed', id, dir, early: !!(isEarly || (err && err.early)), message: (err && err.message) || 'failed' });
  }

  _stop(id, dir) {
    let had = false;
    const kill = (set) => { for (const x of set) try { x.destroy(); } catch (_) { /* gone */ } };
    if (dir !== 'recv') {
      const s = this.serving.get(id);
      if (s) { this.serving.delete(id); kill(s.reqs); had = true; }
      const o = this.outgoing.get(id);
      if (o) { this.outgoing.delete(id); kill(o.reqs); had = true; }
    }
    if (dir !== 'send') {
      for (const map of [this.incoming, this.pulls]) {
        const f = map.get(id);
        if (!f) continue;
        map.delete(id);
        kill(f.reqs);
        if (f.log) f.log.close();
        if (f.fd !== null && f.fd !== undefined) {
          const fd = f.fd;
          f.fd = null;
          setTimeout(() => { try { fs.closeSync(fd); } catch (_) { /* closed */ } }, 50); // after writes in flight
        }
        had = true;
      }
    }
    return had;
  }

  _cancel(id) {
    this._stop(id, null);
    this.counts.delete(`${id}\0send`);
    this.counts.delete(`${id}\0recv`);
  }

  _reset() {
    for (const map of [this.serving, this.outgoing, this.incoming, this.pulls]) for (const id of [...map.keys()]) this._cancel(id);
    this.agent.destroy();
    this.agent = this._agent();
    this.plainAgent.destroy();
    this.plainAgent = new http.Agent({ keepAlive: true, maxSockets: 32 });
  }
}

// In a utility process (Electron) or a forked child (node): wire the engine to the parent.
if (require.main === module || process.parentPort) {
  const port = process.parentPort;
  if (port) {
    const engine = new Engine((m) => port.postMessage(m));
    port.on('message', (e) => engine.handle(e.data));
  } else if (process.send) {
    const engine = new Engine((m) => process.send(m));
    process.on('message', (m) => engine.handle(m));
    process.on('disconnect', () => process.exit(0));
  }
}

module.exports = { Engine, plan, PATH, HEADER, ONE_RANGE_MAX, segSize, segCount, runs, SegHash };
