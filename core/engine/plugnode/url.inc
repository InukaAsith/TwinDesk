R"js(const PARTS = ['href', 'origin', 'protocol', 'username', 'password', 'host', 'hostname', 'port', 'pathname', 'search', 'hash'];
const dec = (s) => { s = s.replace(/\+/g, ' '); try { return decodeURIComponent(s); } catch (_) { return require('buffer').Buffer.from(s.replace(/%([0-9a-f]{2})|[^]/gi, (m, h) => (h ? String.fromCharCode(parseInt(h, 16)) : unescape(encodeURIComponent(m)))), 'latin1').toString(); } };
const enc = (s) => encodeURIComponent(String(s).toWellFormed()).replace(/%20/g, '+').replace(/[!'()~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
class URLSearchParams {
  constructor(x) {
    Object.defineProperty(this, '_l', { value: [], writable: true }); Object.defineProperty(this, '_u', { value: null, writable: true });
    if (x === undefined || x === null) return;
    if (typeof x === 'object' && x[Symbol.iterator]) for (const [k, v] of x) this._l.push([String(k), String(v)]); else if (typeof x === 'object') for (const k of Object.keys(x)) this._l.push([k, String(x[k])]); else this._parse(String(x));
  }
  _parse(s) { this._l = s.replace(/^\?/, '').split('&').filter(Boolean).map((p) => { const k = p.indexOf('='); return k < 0 ? [dec(p), ''] : [dec(p.slice(0, k)), dec(p.slice(k + 1))]; }); }
  _changed() { if (this._u) this._u._with('search', this.toString()); }
  get size() { return this._l.length; }
  append(k, v) { this._l.push([String(k), String(v)]); this._changed(); }
  delete(k, v) { this._l = this._l.filter((x) => x[0] !== String(k) || (v !== undefined && x[1] !== String(v))); this._changed(); }
  get(k) { const x = this._l.find((y) => y[0] === String(k)); return x ? x[1] : null; }
  getAll(k) { return this._l.filter((y) => y[0] === String(k)).map((y) => y[1]); }
  has(k, v) { return this._l.some((y) => y[0] === String(k) && (v === undefined || y[1] === String(v))); }
  set(k, v) { const x = this._l.find((y) => y[0] === String(k)); if (x) { x[1] = String(v); this._l = this._l.filter((y) => y === x || y[0] !== String(k)); } else this._l.push([String(k), String(v)]); this._changed(); }
  sort() { this._l.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)); this._changed(); }
  forEach(fn, me) { for (const [k, v] of this._l) fn.call(me, v, k, this); }
  * entries() { for (const x of this._l) yield [...x]; }
  * keys() { for (const x of this._l) yield x[0]; }
  * values() { for (const x of this._l) yield x[1]; }
  [Symbol.iterator]() { return this.entries(); }
  toString() { return this._l.map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&'); }
}
class URL {
  constructor(u, base) {
    const l = sys.job('url', base === undefined ? [String(u)] : [String(u), String(base)]);
    if (!l) throw Object.assign(new TypeError('Invalid URL'), { code: 'ERR_INVALID_URL', input: String(u), ...(base === undefined ? {} : { base: String(base) }) });
    Object.defineProperty(this, '_l', { value: l, writable: true }); Object.defineProperty(this, '_q', { value: null, writable: true });
  }
  _with(part, v) { const l = sys.job('urlWith', [this._l[0], part, String(v)]); if (l) this._l = l; }
  get searchParams() { if (!this._q) { this._q = new URLSearchParams(this.search); this._q._u = this; } return this._q; }
  toString() { return this.href; }
  toJSON() { return this.href; }
  static canParse(u, base) { return !!sys.job('url', base === undefined ? [String(u)] : [String(u), String(base)]); }
  static parse(u, base) { try { return new URL(u, base); } catch (_) { return null; } }
}
PARTS.forEach((p, k) => Object.defineProperty(URL.prototype, p, { enumerable: true, configurable: true, get() { return this._l[k]; }, set: p === 'origin' ? undefined : function set(v) { if (p === 'href') { const l = sys.job('url', [String(v)]); if (!l) throw Object.assign(new TypeError('Invalid URL'), { code: 'ERR_INVALID_URL' }); this._l = l; } else this._with(p, v); if (this._q && (p === 'href' || p === 'search')) this._q._parse(this.search); } }));
const win = process.platform === 'win32';
const fileURLToPath = (u, o = {}) => {
  if (typeof u === 'string') u = new URL(u);
  if (u.protocol !== 'file:') throw Object.assign(new TypeError('The URL must be of scheme file'), { code: 'ERR_INVALID_URL_SCHEME' });
  if (o.windows ?? win) { const p = decodeURIComponent(u.pathname).replace(/\//g, '\\'); if (u.hostname) return `\\\\${u.hostname}${p}`; if (!/^\\[a-z]:/i.test(p)) throw Object.assign(new TypeError('File URL path must be absolute'), { code: 'ERR_INVALID_FILE_URL_PATH' }); return p.slice(1); }
  if (u.hostname) throw Object.assign(new TypeError('File URL host must be "localhost" or empty on this system'), { code: 'ERR_INVALID_FILE_URL_HOST' });
  if (/%2f/i.test(u.pathname)) throw Object.assign(new TypeError('File URL path must not include encoded / characters'), { code: 'ERR_INVALID_FILE_URL_PATH' });
  return decodeURIComponent(u.pathname);
};
const pathToFileURL = (p) => {
  const path = require('path');
  const end = /[\\/]$/.test(p);
  p = path.resolve(p) + (end && !/[\\/]$/.test(path.resolve(p)) ? path.sep : '');
  const e = (s) => s.replace(/%/g, '%25').replace(/\n/g, '%0A').replace(/\r/g, '%0D').replace(/\t/g, '%09').replace(/\?/g, '%3F').replace(/#/g, '%23');
  if (win) { const m = /^\\\\([^\\]+)(\\.*)$/.exec(p); return new URL(m ? `file://${m[1]}${e(m[2]).replace(/\\/g, '/')}` : `file:///${e(p).replace(/\\/g, '/')}`); }
  return new URL(`file://${e(p).replace(/\\/g, '%5C')}`);
};
module.exports = { URL, URLSearchParams, fileURLToPath, pathToFileURL, parse: (s, q) => { const r = { href: s, protocol: null, slashes: null, auth: null, host: null, hostname: null, port: null, hash: null }; let u = null; try { u = new URL(s); } catch (_) { try { u = new URL(s, 'http://x'); } catch (_e) { u = null; } if (u) { const i = s.indexOf('#'); r.hash = i < 0 ? null : s.slice(i); const x = i < 0 ? s : s.slice(0, i), k = x.indexOf('?'); r.pathname = k < 0 ? x : x.slice(0, k); r.search = k < 0 ? null : x.slice(k); u = null; } } if (u) Object.assign(r, { protocol: u.protocol, slashes: true, host: u.host, hostname: u.hostname, port: u.port || null, pathname: u.pathname, search: u.search || null, hash: u.hash || null }); r.path = (r.pathname || '') + (r.search || ''); r.query = q ? require('querystring').parse((r.search || '').slice(1)) : (r.search || '').slice(1) || null; return r; }, format: (u) => (u instanceof URL ? u.href : u.href || '') };
)js"
