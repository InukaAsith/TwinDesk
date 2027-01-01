R"js(const EE = require('events');
const { Buffer } = require('buffer');
const tick = process.nextTick;
const err = (code, m) => Object.assign(new Error(m), { code });
const HWM = 65536;
const size = (s, c) => (s.obj ? 1 : c.length);

// What both ends have: closing, and what went wrong.
function base(st) {
  Object.assign(st, { destroyed: false, closed: false, errored: null });
  return st;
}
class Stream extends EE {
  _setup(o) {
    base(this._s = this._s || {});
    if (o && typeof o.destroy === 'function') this._destroy = o.destroy;
    if (o && typeof o.construct === 'function') this._construct = o.construct;
    this._auto = !o || o.autoDestroy !== false;
    this._emitClose = !o || o.emitClose !== false;
    if (typeof this._construct === 'function') {
      this._s.wait = [];
      tick(() => this._construct((e) => { const w = this._s.wait; this._s.wait = null; if (e) return this.destroy(e); for (const f of w) f(); return undefined; }));
    }
    if (o && o.signal) { const s = o.signal, stop = () => this.destroy(s.reason || err('ABORT_ERR', 'The operation was aborted')); if (s.aborted) tick(stop); else { s.addEventListener('abort', stop, { once: true }); this.once('close', () => s.removeEventListener('abort', stop)); } }
  }
  _ready(fn) { if (this._s.wait) this._s.wait.push(fn); else fn(); }
  get destroyed() { return !!(this._s && this._s.destroyed); }
  get closed() { return !!(this._s && this._s.closed); }
  get errored() { return this._s ? this._s.errored : null; }
  _destroy(e, cb) { cb(e); }
  destroy(e, cb) {
    const s = this._s;
    if (s.destroyed) { if (typeof cb === 'function') cb(); return this; }
    s.destroyed = true;
    if (e) s.errored = e;
    if (this._w) { const l = [...this._w.buf.splice(0)]; if (l.length) tick(() => { const x = e || err('ERR_STREAM_DESTROYED', 'Cannot call write after a stream was destroyed'); for (const c of l) if (c.cb) c.cb(x); }); }
    if (this._r) { this._r.buf = []; this._r.len = 0; }
    let over = false;
    const end = (e2) => {
      if (over) return;
      over = true;
      if (e2) s.errored = s.errored || e2;
      if (typeof cb === 'function') cb(e2);
      tick(() => {
        try { if (e2) this.emit('error', e2); } finally { s.closed = true; if (this._emitClose) this.emit('close', ...this._closeArgs()); }
      });
    };
    try { this._destroy(e || null, end); } catch (x) { end(x); }
    return this;
  }
  _closeArgs() { return []; }
  _over() { // both ends through: it goes by itself
    if (!this._auto || this._s.destroyed) return;
    if ((!this._r || this._r.endEmitted) && (!this._w || this._w.finished)) this.destroy();
  }
}
Stream.prototype.pipe = function pipe(to, o) { return Readable.prototype.pipe.call(this, to, o); };

const readable = {
  _readInit(o = {}) {
    this._r = { buf: [], len: 0, flowing: null, ended: false, endEmitted: false, reading: false, sync: false, obj: !!(o.objectMode || o.readableObjectMode), dec: null, pipes: [], soon: false, need: false, sent: false };
    this._r.hwm = o.readableHighWaterMark ?? o.highWaterMark ?? (this._r.obj ? 16 : HWM);
    if (typeof o.read === 'function') this._read = o.read;
    if (o.encoding) this.setEncoding(o.encoding);
  },
  _read() { throw err('ERR_METHOD_NOT_IMPLEMENTED', 'The _read() method is not implemented'); },
  push(c, e) { return this._put(c, e, false); },
  unshift(c, e) { return this._put(c, e, true); },
  _put(c, e, front) {
    const r = this._r;
    if (!front) r.reading = false;
    if (this._s.destroyed) return false;
    if (c === null) { if (!r.ended) { r.ended = true; if (r.dec) { const t = r.dec.end(); if (t) { r.buf.push(t); r.len += t.length; } } this._wake(); } return false; }
    if (!r.obj) {
      if (typeof c === 'string') { if (!(r.dec && r.enc === (e || 'utf8'))) c = Buffer.from(c, e); } else if (!(c instanceof Buffer)) { if (!(c instanceof Uint8Array)) { this.destroy(Object.assign(new TypeError('The "chunk" argument must be of type string or an instance of Buffer, TypedArray, or DataView.'), { code: 'ERR_INVALID_ARG_TYPE' })); return false; } c = Buffer.from(c.buffer, c.byteOffset, c.byteLength); }
      if (!c.length) { this._wake(); return r.len < r.hwm; }
      if (r.dec && typeof c !== 'string') c = r.dec.write(c);
      if (r.dec && !c.length) { this._wake(); return true; }
    }
    if (r.ended && !front) { this.destroy(err('ERR_STREAM_PUSH_AFTER_EOF', 'stream.push() after EOF')); return false; }
    if (r.flowing && !r.len && !r.sync && !front && this.listenerCount('data')) { this.emit('data', c); this._wake(); return r.len < r.hwm; }
    if (front) r.buf.unshift(c); else r.buf.push(c);
    r.len += size(r, c);
    this._wake();
    return r.len < r.hwm;
  },
  _wake() { const r = this._r; if (r.soon) return; r.soon = true; tick(() => { r.soon = false; this._flow(); }); },
  _more() {
    const r = this._r;
    if (r.reading || r.ended || this._s.destroyed || r.len >= Math.max(1, r.hwm)) return;
    if (this._s.wait) { this._s.wait.push(() => this._more()); return; }
    r.reading = true; r.sync = true;
    try { this._read(r.hwm); } catch (e) { this.destroy(e); }
    r.sync = false;
  },
  _flow() {
    const r = this._r;
    while (r.flowing && r.buf.length && !this._s.destroyed) { const c = r.buf.shift(); r.len -= size(r, c); this.emit('data', c); }
    if (this._s.destroyed) return;
    if (r.flowing === null || r.flowing === false) {
      if (this.listenerCount('readable') && (r.len || r.ended) && !r.finishing && !r.sent) { r.sent = true; this.emit('readable'); }
      if (!this.listenerCount('readable') && r.flowing === false) return;
      if (r.flowing === null && !this.listenerCount('readable')) return;
    }
    if (r.ended && !r.len) return this._finishRead();
    this._more();
  },
  _finishRead() { const r = this._r; if (r.finishing || this._s.destroyed) return; r.finishing = true; tick(() => { if (this._s.destroyed) return; r.endEmitted = true; this.emit('end'); if (this._w && this.allowHalfOpen === false && !this._w.ending) this.end(); this._over(); }); },
  read(n) {
    const r = this._r;
    r.sent = false;
    if (n === 0) { this._more(); return null; }
    if (!r.len) { if (r.ended) this._finishRead(); else this._more(); return null; }
    let c;
    if (r.obj) { c = r.buf.shift(); r.len--; } else if (n === undefined || n >= r.len) {
      if (n > r.len && !r.ended) { r.hwm = Math.max(r.hwm, n); this._more(); return null; }
      c = r.dec ? r.buf.join('') : r.buf.length === 1 ? r.buf[0] : Buffer.concat(r.buf); r.buf = []; r.len = 0;
    } else {
      const all = r.dec ? r.buf.join('') : Buffer.concat(r.buf);
      c = all.slice(0, n); const rest = all.slice(n); r.buf = [rest]; r.len = rest.length;
    }
    this._wake();
    this.emit('data', c);
    return c;
  },
  on(n, f) {
    EE.prototype.on.call(this, n, f);
    const r = this._r;
    if (r && n === 'data') { if (r.flowing !== false && !this.listenerCount('readable')) this.resume(); } else if (r && n === 'readable') { r.flowing = false; r.sent = false; this._wake(); }
    return this;
  },
  resume() { const r = this._r; if (!r.flowing) { r.flowing = !this.listenerCount('readable'); tick(() => { if (r.flowing) this.emit('resume'); }); this._wake(); } return this; },
  pause() { const r = this._r; if (r.flowing !== false) { r.flowing = false; this.emit('pause'); } return this; },
  isPaused() { return this._r.flowing === false; },
  setEncoding(e) { const { StringDecoder } = require('string_decoder'); const r = this._r; r.dec = new StringDecoder(e); r.enc = e; if (r.buf.length) { const t = r.dec.write(Buffer.concat(r.buf)); r.buf = t ? [t] : []; r.len = t.length; } return this; },
  pipe(to, o = {}) {
    const r = this._r, end = o.end !== false && to !== process.stdout && to !== process.stderr;
    const data = (c) => { if (to.write(c) === false) { x.waits = true; this.pause(); } };
    const drain = () => { if (x.waits) { x.waits = false; this.resume(); } };
    const over = () => to.end();
    const gone = () => this.unpipe(to);
    const bad = (e) => { this.unpipe(to); if (!to.listenerCount('error')) to.destroy ? to.destroy(e) : undefined; };
    const x = { to, waits: false, off: () => { this.removeListener('data', data); to.removeListener('drain', drain); this.removeListener('end', over); to.removeListener('close', gone); to.removeListener('finish', gone); to.removeListener('error', bad); } };
    r.pipes.push(x);
    to.on('drain', drain); to.once('close', gone); to.once('finish', gone); to.prependListener('error', bad);
    if (end) { if (r.endEmitted) tick(over); else this.once('end', over); }
    to.emit('pipe', this);
    this.on('data', data);
    this.resume();
    return to;
  },
  unpipe(to) { const r = this._r; for (const x of r.pipes.filter((p) => !to || p.to === to)) { r.pipes = r.pipes.filter((p) => p !== x); x.off(); x.to.emit('unpipe', this); if (!r.pipes.length && !this.listenerCount('data')) this.pause(); } return this; },
  [Symbol.asyncIterator]() {
    let bad = null, over = false, wake = null;
    const go = () => { if (wake) { const w = wake; wake = null; w(); } };
    this.on('readable', go); this.on('end', () => { over = true; go(); }); this.on('error', (e) => { bad = e; go(); });
    this.on('close', () => { if (!over && !bad) bad = err('ERR_STREAM_PREMATURE_CLOSE', 'Premature close'); go(); });
    const me = this;
    return {
      async next() {
        for (;;) {
          const c = me.destroyed ? null : me.read();
          if (c !== null) return { value: c, done: false };
          if (me._r.endEmitted || over) return { value: undefined, done: true };
          if (bad || me._s.errored) throw bad || me._s.errored;
          await new Promise((r) => { wake = r; });
        }
      },
      async return(v) { me.destroy(); return { value: v, done: true }; },
      [Symbol.asyncIterator]() { return this; },
    };
  },
};
Object.assign(readable, {});
const readGet = {
  readable: { get() { return !!this._r && !this._s.destroyed && !this._r.endEmitted && !this._s.errored; }, set() {}, configurable: true },
  readableFlowing: { get() { return this._r.flowing; }, configurable: true }, readableLength: { get() { return this._r.len; }, configurable: true }, readableEnded: { get() { return this._r.endEmitted; }, configurable: true },
  readableHighWaterMark: { get() { return this._r.hwm; }, configurable: true }, readableObjectMode: { get() { return this._r.obj; }, configurable: true }, readableEncoding: { get() { return this._r.enc || null; }, configurable: true },
  readableAborted: { get() { return this._s.destroyed && !this._r.endEmitted; }, configurable: true }, readableDidRead: { get() { return this._r.flowing !== null || this._r.endEmitted; }, configurable: true },
};
)js" R"js(
const writable = {
  _writeInit(o = {}) {
    this._w = { buf: [], len: 0, writing: false, ending: false, finished: false, finaling: false, need: false, told: 0, corked: 0, obj: !!(o.objectMode || o.writableObjectMode), strings: o.decodeStrings === false, enc: 'utf8' };
    this._w.hwm = o.writableHighWaterMark ?? o.highWaterMark ?? (this._w.obj ? 16 : HWM);
    for (const k of ['write', 'writev', 'final']) if (typeof o[k] === 'function') this[`_${k}`] = o[k];
  },
  _write(c, e, cb) { if (this._writev) this._writev([{ chunk: c, encoding: e }], cb); else cb(err('ERR_METHOD_NOT_IMPLEMENTED', 'The _write() method is not implemented')); },
  write(c, e, cb) {
    const w = this._w;
    if (typeof e === 'function') { cb = e; e = undefined; }
    e = e || w.enc;
    if (c === null) throw err('ERR_STREAM_NULL_VALUES', 'May not write null values to stream');
    if (!w.obj) {
      if (typeof c === 'string') { if (!w.strings) { c = Buffer.from(c, e); e = 'buffer'; } } else if (c instanceof Uint8Array) { if (!(c instanceof Buffer)) c = Buffer.from(c.buffer, c.byteOffset, c.byteLength); e = 'buffer'; } else throw Object.assign(new TypeError('The "chunk" argument must be of type string or an instance of Buffer, TypedArray, or DataView.'), { code: 'ERR_INVALID_ARG_TYPE' });
    }
    const x = w.ending ? err('ERR_STREAM_WRITE_AFTER_END', 'write after end') : this._s.destroyed ? err('ERR_STREAM_DESTROYED', 'Cannot call write after a stream was destroyed') : null;
    if (x) { tick(() => { if (cb) cb(x); }); if (w.ending && !this._s.destroyed) this.destroy(x); return false; }
    const n = size(w, c);
    w.len += n;
    w.buf.push({ c, e, cb, n });
    const ok = w.len < w.hwm;
    if (!ok) w.need = true;
    this._next();
    return ok && !this._s.destroyed;
  },
  _next() {
    const w = this._w;
    if (w.writing || w.corked || this._s.destroyed) return;
    if (this._s.wait) { if (!w.held) { w.held = true; this._s.wait.push(() => { w.held = false; this._next(); }); } return; }
    if (!w.buf.length) { if (w.ending) this._last(); return; }
    w.writing = true;
    const many = this._writev && w.buf.length > 1 ? w.buf.splice(0) : [w.buf.shift()];
    let sync = true, over = false;
    const cb = (e) => {
      if (over) return;
      over = true;
      if (!e) { w.writing = false; for (const x of many) w.len -= x.n; } // the next one can go at once
      const go = () => {
        if (e) { w.writing = false; for (const x of many) { w.len -= x.n; if (x.cb) x.cb(e); } this.destroy(e); return; }
        for (const x of many) if (x.cb) x.cb(null);
        if (this._s.destroyed) return;
        if (w.need && !w.len && !w.ending) { w.need = false; this.emit('drain'); }
        w.told--;
        this._next();
      };
      w.told++;
      if (sync) tick(go); else go();
    };
    try { if (many.length > 1) this._writev(many.map((x) => ({ chunk: x.c, encoding: x.e })), cb); else this._write(many[0].c, many[0].e, cb); } catch (e) { cb(e); }
    sync = false;
  },
  _last() {
    const w = this._w;
    if (w.finaling || w.writing || w.told > 0) return; // after what each write was told
    w.finaling = true;
    const done = (e) => {
      if (e) { this.destroy(e); return; }
      tick(() => { if (this._s.destroyed && this._s.errored) return; w.finished = true; this.emit('finish'); this._over(); });
    };
    if (typeof this._final === 'function') { let over = false; try { this._final((e) => { if (!over) { over = true; done(e); } }); } catch (e) { done(e); } } else done();
  },
  end(c, e, cb) {
    const w = this._w;
    if (typeof c === 'function') { cb = c; c = undefined; } else if (typeof e === 'function') { cb = e; e = undefined; }
    if (c !== undefined && c !== null) this.write(c, e);
    w.corked = 0;
    if (typeof cb === 'function') { if (w.finished) tick(cb); else if (this._s.destroyed) tick(() => cb(err('ERR_STREAM_DESTROYED', 'Cannot call end after a stream was destroyed'))); else { this.once('finish', cb); } }
    if (!w.ending) { w.ending = true; this._next(); }
    return this;
  },
  cork() { this._w.corked++; },
  uncork() { if (this._w.corked) { this._w.corked--; this._next(); } },
  setDefaultEncoding(e) { this._w.enc = e; return this; },
};
const writeGet = {
  writable: { get() { return !!this._w && !this._s.destroyed && !this._w.ending && !this._s.errored; }, set() {}, configurable: true },
  writableEnded: { get() { return this._w.ending; }, configurable: true }, writableFinished: { get() { return this._w.finished; }, configurable: true }, writableLength: { get() { return this._w.len; }, configurable: true },
  writableHighWaterMark: { get() { return this._w.hwm; }, configurable: true }, writableNeedDrain: { get() { return !this._s.destroyed && !this._w.ending && this._w.need; }, configurable: true }, writableObjectMode: { get() { return this._w.obj; }, configurable: true },
  writableCorked: { get() { return this._w.corked; }, configurable: true }, writableAborted: { get() { return this._s.destroyed && !this._w.finished; }, configurable: true },
};
const mix = (to, fns, gets) => { for (const k of Reflect.ownKeys(fns)) Object.defineProperty(to, k, { value: fns[k], writable: true, configurable: true }); Object.defineProperties(to, gets); };

class Readable extends Stream { constructor(o) { super(); this._readInit(o); this._setup(o); } }
mix(Readable.prototype, readable, readGet);
Readable.prototype.addListener = Readable.prototype.on;
class Writable extends Stream { constructor(o) { super(); this._writeInit(o); this._setup(o); } }
mix(Writable.prototype, writable, writeGet);
class Duplex extends Readable {
  constructor(o = {}) {
    super(o);
    this._writeInit(o);
    this.allowHalfOpen = o.allowHalfOpen !== false;
    if (o.readable === false) { this._r.ended = this._r.endEmitted = true; }
    if (o.writable === false) { this._w.ending = this._w.finished = true; }
  }
}
mix(Duplex.prototype, writable, writeGet);
class Transform extends Duplex {
  constructor(o = {}) { super(o); this._held = null; if (typeof o.transform === 'function') this._transform = o.transform; if (typeof o.flush === 'function') this._flush = o.flush; }
  _transform(c, e, cb) { cb(err('ERR_METHOD_NOT_IMPLEMENTED', 'The _transform() method is not implemented')); }
  _write(c, e, cb) {
    this._transform(c, e, (x, v) => {
      if (x) return cb(x);
      if (v !== undefined && v !== null) this.push(v);
      if (this._r.ended || this._r.len < this._r.hwm) return cb();
      this._held = cb;
      return undefined;
    });
  }
  _read() { if (this._held) { const cb = this._held; this._held = null; cb(); } }
  _final(cb) { if (typeof this._flush !== 'function') { this.push(null); return cb(); } return this._flush((e, v) => { if (e) return cb(e); if (v !== undefined && v !== null) this.push(v); this.push(null); return cb(); }); }
}
class PassThrough extends Transform { _transform(c, e, cb) { cb(null, c); } }

Readable.from = (it, o) => {
  if (typeof it === 'string' || it instanceof Uint8Array) return new Readable({ objectMode: true, ...o, read() { this.push(it); this.push(null); } });
  let i = null, busy = false;
  return new Readable({
    objectMode: true, highWaterMark: 1, ...o,
    async read() {
      if (busy) return;
      busy = true;
      try {
        i = i || (it[Symbol.asyncIterator] ? it[Symbol.asyncIterator]() : it[Symbol.iterator]());
        for (;;) { const { value, done } = await i.next(); if (done) { this.push(null); break; } if (!this.push(await value)) break; }
      } catch (e) { this.destroy(e); }
      busy = false;
    },
    destroy(e, cb) { if (i && i.return) Promise.resolve(i.return()).then(() => cb(e), () => cb(e)); else cb(e); },
  });
};
const early = () => err('ERR_STREAM_PREMATURE_CLOSE', 'Premature close');
function finished(s, o, cb) {
  if (typeof o === 'function') { cb = o; o = {}; }
  const r = s._r && o.readable !== false, w = s._w && o.writable !== false;
  let over = false;
  const out = () => { for (const [n, f] of on) s.removeListener(n, f); };
  const done = (e) => { if (over) return; over = true; out(); cb.call(s, e || undefined); };
  const good = () => (!r || s._r.endEmitted) && (!w || s._w.finished);
  const see = () => { if (good()) done(); };
  const on = [['end', see], ['finish', see], ['error', done], ['close', () => done(good() ? undefined : s.errored || early())]];
  for (const [n, f] of on) s.on(n, f);
  if (s.closed || (s.destroyed && s.errored)) tick(() => done(good() ? undefined : s.errored || early())); else if (good()) tick(see);
  return out;
}
function pipeline(...a) {
  const cb = typeof a[a.length - 1] === 'function' && a.length > 1 && !(a[a.length - 1]._s) ? a.pop() : () => {};
  let o = {};
  const l = a[a.length - 1];
  if (l && typeof l === 'object' && !(l instanceof EE) && !l[Symbol.asyncIterator] && !l[Symbol.iterator]) o = a.pop();
  const all = (a.length === 1 && Array.isArray(a[0]) ? a[0] : a).map((s) => (s instanceof EE ? s : Readable.from(typeof s === 'function' ? s() : s)));
  let left = all.length, bad = null;
  const last = all[all.length - 1];
  const stop = (e) => { if (!bad) bad = e; for (const s of all) if (!s.destroyed) { s.on('error', () => {}); s.destroy(e); } };
  const abort = () => stop(Object.assign(err('ABORT_ERR', 'The operation was aborted'), { name: 'AbortError', cause: o.signal.reason }));
  const one = () => { if (--left) return; if (o.signal) o.signal.removeEventListener('abort', abort); cb(bad || undefined); };
  all.forEach((s, k) => finished(s, { readable: k < all.length - 1, writable: k > 0 }, (e) => { if (e) stop(e); one(); }));
  for (let k = 0; k + 1 < all.length; k++) all[k].pipe(all[k + 1]);
  if (o.signal) { if (o.signal.aborted) abort(); else o.signal.addEventListener('abort', abort, { once: true }); }
  return last;
}
const promises = { pipeline: (...a) => new Promise((ok, no) => pipeline(...a, (e) => (e ? no(e) : ok()))), finished: (s, o = {}) => new Promise((ok, no) => finished(s, o, (e) => (e ? no(e) : ok()))) };
module.exports = Object.assign(Stream, { Stream, Readable, Writable, Duplex, Transform, PassThrough, pipeline, finished, promises, addAbortSignal: (sig, s) => { if (sig.aborted) s.destroy(sig.reason); else sig.addEventListener('abort', () => s.destroy(sig.reason), { once: true }); return s; } });
)js"
