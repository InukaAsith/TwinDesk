R"js(const NAMES = { utf8: 'utf8', 'utf-8': 'utf8', hex: 'hex', base64: 'base64', base64url: 'base64url', latin1: 'latin1', binary: 'latin1', ascii: 'ascii', utf16le: 'utf16', 'utf-16le': 'utf16', ucs2: 'utf16', 'ucs-2': 'utf16' };
const how = (e) => { if (e === undefined || e === null) return 'utf8'; const n = NAMES[String(e).toLowerCase()]; if (!n) throw Object.assign(new TypeError(`Unknown encoding: ${e}`), { code: 'ERR_UNKNOWN_ENCODING' }); return n; };
const wrap = (u) => new Buffer(u.buffer, u.byteOffset, u.byteLength);
const encode = (s, e) => { e = how(e); return wrap(sys.enc(s, e === 'base64url' ? 'base64' : e === 'ascii' ? 'latin1' : e)); };
const plain = (b) => (b instanceof Uint8Array ? b : ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : new Uint8Array(b));
const range = (n, most) => { const e = new RangeError(`The value of "offset" is out of range. It must be >= 0 and <= ${most}. Received ${n}`); e.code = 'ERR_OUT_OF_RANGE'; return e; };
class Buffer extends Uint8Array {
  static from(v, a, b) {
    if (typeof v === 'string') return encode(v, a);
    if (v instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && v instanceof SharedArrayBuffer)) return new Buffer(v, a, b === undefined ? undefined : b);
    if (v && typeof v === 'object') {
      if (v.type === 'Buffer' && Array.isArray(v.data)) v = v.data;
      if (typeof v.length === 'number') { const o = new Buffer(v.length); if (ArrayBuffer.isView(v)) Uint8Array.prototype.set.call(o, v); else for (let k = 0; k < v.length; k++) o[k] = v[k]; return o; }
      const p = v.valueOf && v.valueOf();
      if (p !== v && p != null) return Buffer.from(p, a, b);
    }
    throw Object.assign(new TypeError('The first argument must be of type string or an instance of Buffer, ArrayBuffer, or Array or an Array-like Object.'), { code: 'ERR_INVALID_ARG_TYPE' });
  }
  static of(...a) { return Buffer.from(a); }
  static alloc(n, fill, e) { if (typeof n !== 'number' || !(n >= 0)) throw Object.assign(new RangeError(`The value of "size" is out of range. Received ${n}`), { code: 'ERR_OUT_OF_RANGE' }); const b = new Buffer(n); return fill === undefined || fill === 0 ? b : b.fill(fill, e); }
  static allocUnsafe(n) { return Buffer.alloc(n); }
  static allocUnsafeSlow(n) { return Buffer.alloc(n); }
  static isBuffer(b) { return b instanceof Buffer; }
  static isEncoding(e) { return !!NAMES[String(e).toLowerCase()]; }
  static byteLength(s, e) {
    if (typeof s !== 'string') return s.byteLength;
    e = how(e);
    if (e === 'latin1' || e === 'ascii') return s.length;
    if (e === 'utf16') return s.length * 2;
    return encode(s, e).length;
  }
  static concat(list, total) {
    if (total === undefined) total = list.reduce((n, b) => n + b.length, 0);
    const o = new Buffer(total);
    let at = 0;
    for (const b of list) { if (at >= total) break; Uint8Array.prototype.set.call(o, at + b.length > total ? Uint8Array.prototype.subarray.call(b, 0, total - at) : b, at); at += b.length; }
    return o;
  }
  static compare(a, b) { const n = Math.min(a.length, b.length); for (let k = 0; k < n; k++) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1; return Math.sign(a.length - b.length); }
  static copyBytesFrom(v, a = 0, n) { const x = v.slice(a, n === undefined ? undefined : a + n); return Buffer.from(x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength)); }
  get parent() { return this.buffer; }
  get offset() { return this.byteOffset; }
  toString(e, a = 0, b = this.length) {
    e = how(e);
    a = Math.max(0, Math.trunc(Number(a)) || 0); b = Math.min(this.length, b === undefined ? this.length : Math.trunc(Number(b)) || 0);
    if (b <= a) return '';
    if (e === 'base64url') return sys.dec(this, 'base64', a, b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return sys.dec(this, e, a, b);
  }
  toLocaleString(e, a, b) { return this.toString(e, a, b); }
  toJSON() { return { type: 'Buffer', data: Array.from(this) }; }
  equals(b) { if (!(b instanceof Uint8Array)) throw new TypeError('The "otherBuffer" argument must be an instance of Buffer or Uint8Array.'); return this === b || (this.length === b.length && Buffer.compare(this, b) === 0); }
  compare(b, bs = 0, be = b.length, s = 0, e = this.length) { return Buffer.compare(this.subarray(s, e), b.subarray(bs, be)); }
  write(s, at, n, e) {
    if (typeof at === 'string') { e = at; at = 0; n = undefined; } else if (typeof n === 'string') { e = n; n = undefined; }
    at = at || 0;
    const left = this.length - at;
    if (left < 0) throw range(at, this.length);
    n = Math.min(left, n === undefined ? left : n);
    let b = encode(s, e);
    if (b.length > n) { if (how(e) === 'utf8') while (n > 0 && (b[n] & 0xc0) === 0x80) n--; b = b.subarray(0, n); }
    this.set(b, at);
    return b.length;
  }
  copy(to, at = 0, s = 0, e = this.length) { const p = this.subarray(s, Math.min(e, s + Math.max(0, to.length - at))); to.set(p, at); return p.length; }
  slice(a, b) { return this.subarray(a, b); }
  fill(v, a, b, e) {
    if (typeof a === 'string') { e = a; a = 0; b = this.length; } else if (typeof b === 'string') { e = b; b = this.length; }
    a = a || 0; b = b === undefined ? this.length : b;
    if (typeof v === 'string') { v = encode(v, e); if (!v.length) v = 0; else if (v.length === 1) v = v[0]; }
    if (v instanceof Uint8Array) { for (let k = a, i = 0; k < b; k++, i = (i + 1) % v.length) this[k] = v[i]; return this; }
    super.fill(Number(v) & 255, a, b);
    return this;
  }
  _find(v, at, e, last) {
    if (typeof at === 'string') { e = at; at = undefined; }
    if (typeof v === 'number') v = [v & 255]; else if (typeof v === 'string') v = encode(v, e);
    const n = this.length, m = v.length;
    at = at === undefined || Number.isNaN(Number(at)) ? (last ? n : 0) : Math.trunc(Number(at));
    if (at < 0) at = Math.max(last ? -1 : 0, n + at);
    if (last) { for (let k = Math.min(at, n - m); k >= 0; k--) { let i = 0; while (i < m && this[k + i] === v[i]) i++; if (i === m) return k; } return -1; }
    if (!m) return Math.min(at, n);
    for (let k = at; (k = super.indexOf(v[0], k)) >= 0 && k <= n - m; k++) { let i = 1; while (i < m && this[k + i] === v[i]) i++; if (i === m) return k; }
    return -1;
  }
  indexOf(v, at, e) { return this._find(v, at, e, false); }
  lastIndexOf(v, at, e) { return this._find(v, at, e, true); }
  includes(v, at, e) { return this._find(v, at, e, false) >= 0; }
  _at(at, n) { if (at === undefined) at = 0; if (typeof at !== 'number') throw Object.assign(new TypeError('The "offset" argument must be of type number.'), { code: 'ERR_INVALID_ARG_TYPE' }); if (!Number.isInteger(at) || at < 0 || at + n > this.length) throw range(at, this.length - n); return at; }
  _view() { return this._v || Object.defineProperty(this, '_v', { value: new DataView(this.buffer, this.byteOffset, this.byteLength) })._v; }
  readUIntBE(at, n) { at = this._at(at, n); let v = 0; for (let k = 0; k < n; k++) v = v * 256 + this[at + k]; return v; }
  readUIntLE(at, n) { at = this._at(at, n); let v = 0; for (let k = n - 1; k >= 0; k--) v = v * 256 + this[at + k]; return v; }
  readIntBE(at, n) { const v = this.readUIntBE(at, n), h = 2 ** (8 * n - 1); return v >= h ? v - 2 * h : v; }
  readIntLE(at, n) { const v = this.readUIntLE(at, n), h = 2 ** (8 * n - 1); return v >= h ? v - 2 * h : v; }
  writeUIntBE(v, at, n) { at = this._at(at, n); if (v < 0) v += 2 ** (8 * n); for (let k = n - 1; k >= 0; k--) { this[at + k] = v % 256; v = Math.floor(v / 256); } return at + n; }
  writeUIntLE(v, at, n) { at = this._at(at, n); if (v < 0) v += 2 ** (8 * n); for (let k = 0; k < n; k++) { this[at + k] = v % 256; v = Math.floor(v / 256); } return at + n; }
  writeIntBE(v, at, n) { return this.writeUIntBE(v, at, n); }
  writeIntLE(v, at, n) { return this.writeUIntLE(v, at, n); }
}
const KINDS = { UInt8: [1, 0, 255], Int8: [1, -128, 127], UInt16: [2, 0, 65535], Int16: [2, -32768, 32767], UInt32: [4, 0, 4294967295], Int32: [4, -2147483648, 2147483647], Float: [4], Double: [8], BigInt64: [8], BigUInt64: [8] };
for (const [name, [n, low, high]] of Object.entries(KINDS)) {
  const view = name === 'Float' ? 'Float32' : name === 'Double' ? 'Float64' : name.replace('UInt', 'Uint');
  for (const e of n === 1 ? [''] : ['LE', 'BE']) {
    const little = e === 'LE', get = `get${view}`, set = `set${view}`;
    const put = function put(v, at) {
      at = this._at(at, n);
      if (low !== undefined && (v > high || v < low)) throw Object.assign(new RangeError(`The value of "value" is out of range. It must be >= ${low} and <= ${high}. Received ${v}`), { code: 'ERR_OUT_OF_RANGE' });
      this._view()[set](at, v, little);
      return at + n;
    };
    const read = function read(at) { return this._view()[get](this._at(at, n), little); };
    for (const as of name.includes('UInt') ? [name, name.replace('UInt', 'Uint')] : [name]) {
      Object.defineProperty(Buffer.prototype, `read${as}${e}`, { value: read, writable: true, configurable: true });
      Object.defineProperty(Buffer.prototype, `write${as}${e}`, { value: put, writable: true, configurable: true });
    }
  }
}
for (const n of ['UIntBE', 'UIntLE']) for (const w of ['read', 'write']) Object.defineProperty(Buffer.prototype, `${w}${n.replace('UInt', 'Uint')}`, { value: Buffer.prototype[w + n] });
Buffer.poolSize = 8192;
module.exports = { Buffer, plain, wrap, constants: { MAX_LENGTH: 2 ** 31 - 1, MAX_STRING_LENGTH: 2 ** 29 }, kMaxLength: 2 ** 31 - 1 };
)js"
