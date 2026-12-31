R"js(// What pages and Node both have: AbortController, fetch, TextDecoder …
const { Buffer, wrap, plain } = require('buffer');
class DOMException extends Error { constructor(m = '', n = 'Error') { super(m); Object.defineProperty(this, 'name', { value: typeof n === 'object' ? n.name : n, configurable: true }); this.code = { AbortError: 20, TimeoutError: 23, DataCloneError: 25 }[this.name] || 0; } }
class Event { constructor(type, o = {}) { this.type = type; this.cancelable = !!o.cancelable; this.bubbles = !!o.bubbles; this.defaultPrevented = false; this.target = null; this.timeStamp = performance.now(); } preventDefault() { if (this.cancelable) this.defaultPrevented = true; } stopPropagation() {} stopImmediatePropagation() { this._stop = true; } }
class CustomEvent extends Event { constructor(t, o = {}) { super(t, o); this.detail = o.detail ?? null; } }
class EventTarget {
  addEventListener(n, fn, o) { if (!fn) return; if (!this._l) Object.defineProperty(this, '_l', { value: [] }); if (o && o.signal && o.signal.aborted) return; if (!this._l.some((x) => x.n === n && x.fn === fn)) this._l.push({ n, fn, once: !!(o && o.once) }); if (o && o.signal) o.signal.addEventListener('abort', () => this.removeEventListener(n, fn), { once: true }); }
  removeEventListener(n, fn) { if (!this._l) return; const k = this._l.findIndex((x) => x.n === n && x.fn === fn); if (k >= 0) this._l.splice(k, 1); }
  dispatchEvent(e) { e.target = e.currentTarget = this; const f = this[`on${e.type}`]; if (typeof f === 'function') f.call(this, e); for (const x of [...(this._l || [])]) { if (x.n !== e.type || !this._l.includes(x)) continue; if (x.once) this.removeEventListener(x.n, x.fn); try { if (typeof x.fn === 'function') x.fn.call(this, e); else x.fn.handleEvent(e); } catch (err) { queueMicrotask(() => { throw err; }); } if (e._stop) break; } return !e.defaultPrevented; }
}
class AbortSignal extends EventTarget {
  constructor() { super(); this.aborted = false; this.reason = undefined; this.onabort = null; }
  _abort(r) { if (this.aborted) return; this.aborted = true; this.reason = r === undefined ? new DOMException('This operation was aborted', 'AbortError') : r; this.dispatchEvent(new Event('abort')); }
  throwIfAborted() { if (this.aborted) throw this.reason; }
  static abort(r) { const s = new AbortSignal(); s._abort(r); return s; }
  static timeout(ms) { const s = new AbortSignal(); setTimeout(() => s._abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), ms).unref(); return s; }
  static any(l) { const s = new AbortSignal(); for (const x of l) { if (x.aborted) { s._abort(x.reason); break; } x.addEventListener('abort', () => s._abort(x.reason), { once: true }); } return s; }
}
class AbortController { constructor() { this.signal = new AbortSignal(); } abort(r) { this.signal._abort(r); } }
class TextEncoder { get encoding() { return 'utf-8'; } encode(s = '') { return sys.enc(String(s), 'utf8'); } encodeInto(s, to) { let n = 0, read = 0; for (const c of s) { const b = sys.enc(c, 'utf8'); if (n + b.length > to.length) break; to.set(b, n); n += b.length; read += c.length; } return { read, written: n }; } }
const HIGH = '\u20ac\x81\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\x8d\u017d\x8f\x90\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\x9d\u017e\u0178';
class TextDecoder {
  constructor(e = 'utf-8', o = {}) {
    const n = String(e).trim().toLowerCase();
    this.encoding = /^(utf-?8|unicode-1-1-utf-8)$/.test(n) ? 'utf-8' : /^(utf-16|utf-16le|ucs-2|unicode)$/.test(n) ? 'utf-16le' : /^(utf-16be)$/.test(n) ? 'utf-16be' : /^(iso-8859-1|latin1|ascii|us-ascii|windows-1252|cp1252|l1)$/.test(n) ? 'windows-1252' : '';
    if (!this.encoding) throw Object.assign(new RangeError(`The "${e}" encoding is not supported`), { code: 'ERR_ENCODING_NOT_SUPPORTED' });
    this.fatal = !!o.fatal; this.ignoreBOM = !!o.ignoreBOM; this._left = null;
  }
  decode(b, o = {}) {
    b = b === undefined ? Buffer.alloc(0) : wrap(plain(b));
    if (this._left) { b = Buffer.concat([this._left, b]); this._left = null; }
    const { encoding: e } = this;
    if (o.stream) { let k = b.length; if (e === 'utf-8') { for (let n = 1; n <= Math.min(3, b.length); n++) { const c = b[b.length - n]; if ((c & 0xc0) === 0x80) continue; if (c >= 0xc0 && n < (c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : 2)) k = b.length - n; break; } } else if (e.startsWith('utf-16')) k -= k % 2; if (k < b.length) { this._left = Buffer.from(b.subarray(k)); b = b.subarray(0, k); } }
    if (this.fatal && ((e === 'utf-8' && sys.broken(b)) || (e.startsWith('utf-16') && b.length % 2))) throw Object.assign(new TypeError('The encoded data was not valid for encoding utf-8'), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' });
    let s;
    if (e === 'utf-8') s = b.toString('utf8'); else if (e === 'windows-1252') s = b.toString('latin1').replace(/[\x80-\x9f]/g, (c) => HIGH[c.charCodeAt(0) - 128]); else { if (e === 'utf-16be') { b = Buffer.from(b); for (let k = 0; k + 1 < b.length; k += 2) [b[k], b[k + 1]] = [b[k + 1], b[k]]; } s = b.toString('utf16le'); }
    if (!this.ignoreBOM && !this._begun && s.charCodeAt(0) === 0xfeff) s = s.slice(1);
    this._begun = !!o.stream;
    return s;
  }
}
class Headers {
  constructor(h) { Object.defineProperty(this, '_m', { value: new Map() }); if (h) for (const [k, v] of h[Symbol.iterator] ? h : Object.entries(h)) this.append(k, v); }
  append(k, v) { k = String(k).toLowerCase(); if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(k)) throw new TypeError(`Headers.append: ${k} is an invalid header name.`); v = String(v).trim(); if (/[\r\n\0]/.test(v)) throw new TypeError(`Headers.append: "${v}" is an invalid header value.`); this._m.set(k, this._m.has(k) ? `${this._m.get(k)}, ${v}` : v); }
  set(k, v) { this.delete(k); this.append(k, v); }
  get(k) { return this._m.get(String(k).toLowerCase()) ?? null; }
  has(k) { return this._m.has(String(k).toLowerCase()); }
  delete(k) { this._m.delete(String(k).toLowerCase()); }
  forEach(fn, me) { for (const [k, v] of this) fn.call(me, v, k, this); }
  * entries() { for (const k of [...this._m.keys()].sort()) yield [k, this._m.get(k)]; }
  * keys() { for (const [k] of this.entries()) yield k; }
  * values() { for (const [, v] of this.entries()) yield v; }
  [Symbol.iterator]() { return this.entries(); }
}
class ReadableStream {
  constructor(src = {}, o = {}) {
    this._q = []; this._w = []; this._done = false; this._pulls = false; this.locked = false; this._src = src || {}; this._most = o && o.highWaterMark !== undefined ? Number(o.highWaterMark) : 1;
    const over = (n) => { if (this._done || this._bad) throw Object.assign(new TypeError(`Invalid state: ${n}`), { code: 'ERR_INVALID_STATE' }); }, self = this;
    this._c = {
      get desiredSize() { return self._bad ? null : self._done ? 0 : self._most - self._q.length; },
      enqueue: (v) => { over('Controller is already closed'); const w = this._w.shift(); if (w) w[0]({ value: v, done: false }); else this._q.push(v); this._pull(); },
      close: () => { over('Controller is already closed'); this._done = true; for (const w of this._w.splice(0)) w[0]({ value: undefined, done: true }); },
      error: (e) => { if (this._done || this._bad) return; this._bad = [e]; this._q = []; for (const w of this._w.splice(0)) w[1](e); },
    };
    const began = this._src.start ? this._src.start(this._c) : undefined;
    Promise.resolve(began).then(() => { this._ready = true; this._pull(); }, (e) => this._c.error(e));
  }
  // Asked for more while someone waits or there's room, once at a time.
  _pull() {
    if (!this._src.pull || !this._ready || this._done || this._bad || !(this._w.length || this._q.length < this._most)) return;
    if (this._pulls) { this._again = true; return; }
    this._pulls = true;
    let r;
    try { r = Promise.resolve(this._src.pull(this._c)); } catch (e) { r = Promise.reject(e); }
    r.then(() => { this._pulls = false; if (this._again) { this._again = false; this._pull(); } }, (e) => this._c.error(e));
  }
  _next() {
    if (this._q.length) { const value = this._q.shift(); this._pull(); return Promise.resolve({ value, done: false }); }
    if (this._bad) return Promise.reject(this._bad[0]);
    if (this._done) return Promise.resolve({ value: undefined, done: true });
    return new Promise((ok, no) => { this._w.push([ok, no]); this._pull(); });
  }
  cancel(r) { if (this._done || this._bad) return this._bad ? Promise.reject(this._bad[0]) : Promise.resolve(); this._q = []; this._done = true; for (const w of this._w.splice(0)) w[0]({ value: undefined, done: true }); return Promise.resolve(this._src.cancel ? this._src.cancel(r) : undefined).then(() => undefined); }
  getReader() { if (this.locked) throw new TypeError('ReadableStream is locked'); this.locked = true; return { read: () => this._next(), cancel: (r) => this.cancel(r), releaseLock: () => { this.locked = false; }, closed: new Promise(() => {}) }; }
  [Symbol.asyncIterator]() { return { next: () => this._next(), return: async (v) => { await this.cancel().catch(() => {}); return { value: v, done: true }; }, [Symbol.asyncIterator]() { return this; } }; }
}
class Blob { constructor(l = [], o = {}) { this._b = Buffer.concat(l.map((x) => (x instanceof Blob ? x._b : typeof x === 'string' ? Buffer.from(x) : Buffer.from(plain(x))))); this.size = this._b.length; this.type = o.type || ''; } async text() { return this._b.toString(); } async arrayBuffer() { return Uint8Array.from(this._b).buffer; } async bytes() { return Uint8Array.from(this._b); } slice(a, b, type) { return new Blob([this._b.subarray(a, b)], { type }); } }
const body = (b) => {
  if (b === undefined || b === null) return [null, ''];
  if (typeof b === 'string') return [Buffer.from(b), 'text/plain;charset=UTF-8'];
  if (b instanceof require('url').URLSearchParams) return [Buffer.from(b.toString()), 'application/x-www-form-urlencoded;charset=UTF-8'];
  if (b instanceof Blob) return [b._b, b.type];
  if (ArrayBuffer.isView(b) || b instanceof ArrayBuffer) return [Buffer.from(plain(b)), ''];
  if (b instanceof ReadableStream) return [null, '', b];
  return [Buffer.from(String(b)), 'text/plain;charset=UTF-8'];
};
class Response {
  constructor(b, o = {}) { const [d, type, s] = body(b); Object.defineProperty(this, '_b', { value: d, writable: true }); Object.defineProperty(this, '_s', { value: s || null, writable: true }); this.status = o.status ?? 200; this.statusText = o.statusText ?? ''; this.headers = new Headers(o.headers); this.ok = this.status > 199 && this.status < 300; this.redirected = false; this.url = ''; this.type = 'default'; this.bodyUsed = false; if (type && !this.headers.has('content-type')) this.headers.set('content-type', type); }
  get body() { if (!this._b && !this._s) return null; if (!this._s) { const b = this._b; this._s = new ReadableStream({ start: (c) => { for (let k = 0; k < b.length; k += 65536) c.enqueue(Uint8Array.from(b.subarray(k, k + 65536))); c.close(); } }); } return this._s; }
  async _take() { if (this.bodyUsed) throw new TypeError('Body is unusable: Body has already been read'); this.bodyUsed = true; if (this._b || !this._s) return this._b || Buffer.alloc(0); const l = []; for await (const c of this._s) { if (!(c instanceof Uint8Array)) throw new TypeError('Received non-Uint8Array chunk'); l.push(c); } return Buffer.concat(l); }
  async text() { return new TextDecoder().decode(await this._take()); }
  async json() { return JSON.parse(await this.text()); }
  async arrayBuffer() { return Uint8Array.from(await this._take()).buffer; }
  async bytes() { return Uint8Array.from(await this._take()); }
  async blob() { return new Blob([await this._take()], { type: this.headers.get('content-type') || '' }); }
  clone() { const r = new Response(this._b, this); r.url = this.url; r.redirected = this.redirected; return r; }
  static json(v, o = {}) { return new Response(JSON.stringify(v), { ...o, headers: { 'content-type': 'application/json', ...o.headers } }); }
  static error() { const r = new Response(null, { status: 0 }); r.type = 'error'; return r; }
}
class Request { constructor(u, o = {}) { Object.assign(this, u instanceof Request ? u : { url: new (require('url').URL)(u).href }, o); this.method = String(o.method || this.method || 'GET').toUpperCase(); this.headers = new Headers(o.headers || this.headers); } }
const failed = (why) => Object.assign(new TypeError('fetch failed'), { cause: new Error(why) });
function fetch(u, o = {}) {
  return new Promise((ok, no) => {
    if (u instanceof Request) { o = { ...u, ...o }; u = u.url; }
    let at;
    try { at = new (require('url').URL)(String(u)); } catch (e) { no(Object.assign(new TypeError(`Failed to parse URL from ${u}`), { cause: e })); return; }
    if (at.protocol === 'data:') { const m = /^data:([^,]*),(.*)$/s.exec(at.href); if (!m) { no(failed('invalid data URL')); return; } const b64 = /;\s*base64$/i.test(m[1]); ok(new Response(b64 ? Buffer.from(decodeURIComponent(m[2]), 'base64') : Buffer.from(decodeURIComponent(m[2])), { headers: { 'content-type': m[1].replace(/;\s*base64$/i, '') || 'text/plain;charset=US-ASCII' } })); return; }
    if (!/^https?:$/.test(at.protocol)) { no(failed('unknown scheme')); return; }
    const method = String(o.method || 'GET').toUpperCase(), h = new Headers(o.headers), [b, type] = body(o.body), { signal } = o;
    if (b && /^(GET|HEAD)$/.test(method)) { no(new TypeError('Request with GET/HEAD method cannot have body.')); return; }
    if (type && !h.has('content-type')) h.set('content-type', type);
    if (!h.has('user-agent')) h.set('user-agent', 'TwinDesk');
    if (!h.has('accept')) h.set('accept', '*/*');
    if (signal && signal.aborted) { no(signal.reason); return; }
    let id = 0;
    const stop = () => { if (id) sys.of(id, 'drop'); id = 0; no(signal.reason); };
    at.hash = '';
    const follow = o.redirect === undefined || o.redirect === 'follow';
    id = sys.fetch(JSON.stringify({ url: at.href, method, headers: [...h], hops: follow ? 20 : 0 }), b || (/^(POST|PUT|PATCH)$/.test(method) ? new Uint8Array(0) : undefined), (bad, status, headers, got, url) => {
      id = 0;
      if (signal) signal.removeEventListener('abort', stop);
      if (bad) { no(failed(bad)); return; }
      if (!follow && status > 300 && status < 309 && status !== 304 && status !== 306 && o.redirect === 'error') { no(failed('unexpected redirect')); return; }
      const r = new Response(null, { status, statusText: require('http').STATUS_CODES[status] || '' });
      for (const [k, v] of headers) { try { r.headers.append(k, v); } catch (_) { /* theirs */ } }
      if (method !== 'HEAD' && status !== 204 && status !== 304) r._b = wrap(got);
      r.url = url || at.href; r.redirected = r.url !== at.href; r.type = 'basic';
      ok(r);
    });
    if (signal) signal.addEventListener('abort', stop, { once: true });
  });
}
const structuredClone = (v) => { const check = (x, seen) => { if (typeof x === 'function' || typeof x === 'symbol') throw new DOMException(`${String(x)} could not be cloned.`, 'DataCloneError'); if (x && typeof x === 'object' && !seen.has(x) && !ArrayBuffer.isView(x)) { seen.add(x); for (const k of Object.keys(x)) check(x[k], seen); } }; check(v, new Set()); return sys.clone(v); };
module.exports = { DOMException, Event, CustomEvent, EventTarget, AbortSignal, AbortController, TextEncoder, TextDecoder, Headers, ReadableStream, Blob, Response, Request, fetch, structuredClone, crypto: null, btoa: (s) => Buffer.from(String(s), 'latin1').toString('base64'), atob: (s) => Buffer.from(String(s), 'base64').toString('latin1') };
)js"
