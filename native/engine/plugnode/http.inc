R"js(const EE = require('events');
const net = require('net');
const { Buffer } = require('buffer');
const { Readable, Writable } = require('stream');
const STATUS_CODES = { 100: 'Continue', 101: 'Switching Protocols', 102: 'Processing', 103: 'Early Hints', 200: 'OK', 201: 'Created', 202: 'Accepted', 203: 'Non-Authoritative Information', 204: 'No Content', 205: 'Reset Content', 206: 'Partial Content', 207: 'Multi-Status', 208: 'Already Reported', 226: 'IM Used', 300: 'Multiple Choices', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 305: 'Use Proxy', 307: 'Temporary Redirect', 308: 'Permanent Redirect', 400: 'Bad Request', 401: 'Unauthorized', 402: 'Payment Required', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable', 407: 'Proxy Authentication Required', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 411: 'Length Required', 412: 'Precondition Failed', 413: 'Payload Too Large', 414: 'URI Too Long', 415: 'Unsupported Media Type', 416: 'Range Not Satisfiable', 417: 'Expectation Failed', 418: "I'm a Teapot", 421: 'Misdirected Request', 422: 'Unprocessable Entity', 423: 'Locked', 424: 'Failed Dependency', 425: 'Too Early', 426: 'Upgrade Required', 428: 'Precondition Required', 429: 'Too Many Requests', 431: 'Request Header Fields Too Large', 451: 'Unavailable For Legal Reasons', 500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout', 505: 'HTTP Version Not Supported', 506: 'Variant Also Negotiates', 507: 'Insufficient Storage', 508: 'Loop Detected', 509: 'Bandwidth Limit Exceeded', 510: 'Not Extended', 511: 'Network Authentication Required' };
const METHODS = ['ACL', 'BIND', 'CHECKOUT', 'CONNECT', 'COPY', 'DELETE', 'GET', 'HEAD', 'LINK', 'LOCK', 'M-SEARCH', 'MERGE', 'MKACTIVITY', 'MKCALENDAR', 'MKCOL', 'MOVE', 'NOTIFY', 'OPTIONS', 'PATCH', 'POST', 'PROPFIND', 'PROPPATCH', 'PURGE', 'PUT', 'QUERY', 'REBIND', 'REPORT', 'SEARCH', 'SOURCE', 'SUBSCRIBE', 'TRACE', 'UNBIND', 'UNLINK', 'UNLOCK', 'UNSUBSCRIBE'];
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/, CTL = /[^\t\x20-\x7e\x80-\xff]/;
const ONE = new Set(['age', 'authorization', 'content-length', 'content-type', 'etag', 'expires', 'from', 'host', 'if-modified-since', 'if-unmodified-since', 'last-modified', 'location', 'max-forwards', 'proxy-authorization', 'referer', 'retry-after', 'server', 'user-agent']);
const bad = (code, reason) => Object.assign(new Error(`Parse Error: ${reason}`), { code, reason, bytesParsed: 0 });
const reset = () => Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });

class IncomingMessage extends Readable {
  constructor(socket) { super({ highWaterMark: 65536 }); this.socket = this.connection = socket; this.headers = {}; this.rawHeaders = []; this.trailers = {}; this.rawTrailers = []; this.complete = false; this.aborted = false; this.httpVersion = '1.1'; this.httpVersionMajor = 1; this.httpVersionMinor = 1; this.url = ''; this.method = null; this.statusCode = null; this.statusMessage = null; }
  get headersDistinct() { const o = {}; for (let k = 0; k < this.rawHeaders.length; k += 2) (o[this.rawHeaders[k].toLowerCase()] ||= []).push(this.rawHeaders[k + 1]); return o; }
  _read() { if (this._parser) this._parser.go(); }
  _destroy(e, cb) { if (!this.complete && !this._quiet) { this.aborted = true; this.emit('aborted'); if (!e && this._loud) e = Object.assign(new Error('aborted'), { code: 'ECONNRESET' }); if (this.socket && !this.socket.destroyed) this.socket.destroy(); } if (this._parser) this._parser.skip(this); cb(e && this.listenerCount('error') ? e : null); }
  setTimeout(ms, fn) { if (fn) this.on('timeout', fn); this.socket.setTimeout(ms, () => { if (!this.emit('timeout')) this.socket.destroy(); }); return this; }
}
// Reads messages from a connection, one after another. on: {head(m) → 'none' (no body) | 'all' | undefined, end(m), bad(e), after(b) for what comes once it's no HTTP any more}
class Parser {
  constructor(socket, request, most, on) {
    Object.assign(this, { socket, request, most, on, held: null, m: null, how: '', left: 0, full: false, off: false, begun: false });
    this.data = (b) => { this.held = this.held && this.held.length ? Buffer.concat([this.held, b]) : b; this.run(); };
    socket.on('data', this.data);
  }
  stop() { this.off = true; this.socket.removeListener('data', this.data); return this.held && this.held.length ? this.held : Buffer.alloc(0); }
  go() { if (this.full) { this.full = false; this.socket.resume(); process.nextTick(() => this.run()); } }
  skip(m) { if (this.m === m) { this.drop = true; this.go(); } }
  fail(code, why) { this.held = null; this.off = true; this.on.bad(bad(code, why)); }
  run() {
    if (this.busy) return;
    this.busy = true;
    try { while (!this.off && !this.full && this.step()); } finally { this.busy = false; }
  }
  body(b) { if (!this.drop && !this.m.push(b)) { this.full = true; this.socket.pause(); } }
  step() {
    let b = this.held;
    if (this.how === 'wait') return false;
    if (!this.m) {
      if (!b || !b.length) return false;
      let from = 0;
      while (b[from] === 13 || b[from] === 10) from++;
      if (from) { b = this.held = b.subarray(from); if (!b.length) return false; }
      this.begun = true;
      const e = b.indexOf('\r\n\r\n');
      if (e < 0) { if (b.length > this.most) this.fail('HPE_HEADER_OVERFLOW', 'Header overflow'); else if (this.request && b.length > 4 && !/^[A-Z-]+( |$)/.test(b.toString('latin1', 0, 24))) this.fail('HPE_INVALID_METHOD', 'Invalid method encountered'); return false; }
      if (e > this.most) { this.fail('HPE_HEADER_OVERFLOW', 'Header overflow'); return false; }
      const lines = b.toString('latin1', 0, e).split('\r\n');
      this.held = b.subarray(e + 4);
      return this.head(lines);
    }
    if (this.how === 'none') return this.over();
    if (!b || !b.length) return false;
    if (this.how === 'length') { const n = Math.min(this.left, b.length); this.held = b.subarray(n); this.left -= n; this.body(b.subarray(0, n)); if (!this.left) return this.over(); return true; }
    if (this.how === 'rest') { this.held = null; this.body(b); return true; }
    if (this.how === 'part') { const n = Math.min(this.left, b.length); this.held = b.subarray(n); this.left -= n; if (n) this.body(b.subarray(0, n)); if (!this.left) this.how = 'edge'; return true; }
    const e = b.indexOf('\r\n');
    if (e < 0) { if (b.length > (this.how === 'chunk' ? 1024 : this.most)) this.fail('HPE_CHUNK_EXTENSIONS_OVERFLOW', 'Chunk extensions overflow'); return false; }
    const line = b.toString('latin1', 0, e);
    this.held = b.subarray(e + 2);
    if (this.how === 'edge') { if (line) { this.fail('HPE_STRICT', 'Expected LF after chunk data'); return false; } this.how = 'chunk'; return true; }
    if (this.how === 'chunk') { const m = /^([0-9a-f]{1,13})[ \t]*(;.*)?$/i.exec(line); if (!m) { this.fail('HPE_INVALID_CHUNK_SIZE', 'Invalid character in chunk size'); return false; } this.left = parseInt(m[1], 16); this.how = this.left ? 'part' : 'tail'; return true; }
    if (line) { const k = line.indexOf(':'); if (k > 0) { this.m.rawTrailers.push(line.slice(0, k), line.slice(k + 1).trim()); this.m.trailers[line.slice(0, k).toLowerCase()] = line.slice(k + 1).trim(); } this.tail = (this.tail || 0) + line.length; if (this.tail > this.most) { this.fail('HPE_HEADER_OVERFLOW', 'Header overflow'); return false; } return true; }
    this.tail = 0;
    return this.over();
  }
  head([first, ...lines]) {
    const m = new IncomingMessage(this.socket);
    let r;
    if (this.request) {
      r = /^([A-Z-]+) ([^\s\x00-\x1f\x7f]+) HTTP\/(1)\.([01])$/.exec(first);
      if (!r || !METHODS.includes(r[1])) { this.fail(r ? 'HPE_INVALID_METHOD' : 'HPE_INVALID_URL', r ? 'Invalid method encountered' : 'Invalid request line'); return false; }
      m.method = r[1]; m.url = r[2];
    } else {
      r = /^HTTP\/(1)\.([01]) (\d{3})(?: (.*))?$/.exec(first);
      if (!r) { this.fail('HPE_INVALID_CONSTANT', 'Expected HTTP/'); return false; }
      m.statusCode = Number(r[3]); m.statusMessage = r[4] || '';
    }
    m.httpVersionMinor = Number(this.request ? r[4] : r[2]); m.httpVersion = `1.${m.httpVersionMinor}`;
    for (const l of lines) {
      const k = l.indexOf(':'), n = l.slice(0, k), v = l.slice(k + 1).replace(/^[ \t]+|[ \t]+$/g, '');
      if (k < 1 || !TOKEN.test(n) || CTL.test(v)) { this.fail('HPE_INVALID_HEADER_TOKEN', 'Invalid header token'); return false; }
      m.rawHeaders.push(n, v);
      const low = n.toLowerCase(), had = Object.hasOwn(m.headers, low);
      if (low === 'set-cookie') { if (had) m.headers[low].push(v); else m.headers[low] = [v]; } else if (!had) m.headers[low] = v; else if (low === 'content-length') { this.fail('HPE_UNEXPECTED_CONTENT_LENGTH', 'Content-Length can\'t be present twice'); return false; } else if (low === 'cookie') m.headers[low] += `; ${v}`; else if (!ONE.has(low)) m.headers[low] += `, ${v}`;
    }
    const h = m.headers, te = h['transfer-encoding'], cl = h['content-length'];
    if (cl !== undefined && (te !== undefined || !/^\d{1,15}$/.test(cl))) { this.fail(te !== undefined ? 'HPE_INVALID_TRANSFER_ENCODING' : 'HPE_INVALID_CONTENT_LENGTH', te !== undefined ? 'Transfer-Encoding can\'t be present with Content-Length' : 'Invalid character in Content-Length'); return false; }
    if (te !== undefined && !/^chunked$/i.test(te) && (this.request || /chunked/i.test(te))) { this.fail('HPE_INVALID_TRANSFER_ENCODING', 'Request has invalid `Transfer-Encoding`'); return false; }
    const c = (h.connection || '').toLowerCase();
    m._keep = m.httpVersionMinor ? !/\bclose\b/.test(c) : /\bkeep-alive\b/.test(c);
    m._upgrade = h.upgrade !== undefined && /\bupgrade\b/.test(c);
    this.m = m; m._parser = this; this.drop = false;
    this.how = te !== undefined ? 'chunk' : cl !== undefined ? (Number(cl) ? 'length' : 'none') : this.request ? 'none' : 'rest';
    this.left = Number(cl) || 0;
    const x = this.on.head(m);
    if (x === 'off') return false;
    if (x === 'none') this.how = 'none';
    if (x === 'again') { this.m = null; this.how = ''; return true; }
    return !this.off;
  }
  over() { const m = this.m; this.m = null; this.how = 'wait'; this.begun = false; m.complete = true; m._parser = null; m.push(null); if (this.drop && !m.destroyed) m.resume(); this.on.end(m); return this.how !== 'wait'; }
  next() { if (this.how === 'wait') { this.how = ''; this.run(); } }
  close() { if (this.off) return; if (this.m && this.how === 'rest') { this.over(); return; } if (this.m) { const m = this.m; this.m = null; m._parser = null; m._loud = true; m.destroy(); } }
}
)js" R"js(
class OutgoingMessage extends Writable {
  constructor() { super({ highWaterMark: 65536 }); this._h = new Map(); this.headersSent = false; this.sendDate = true; this.socket = null; this.finished = false; this._chunked = false; this._none = false; }
  get connection() { return this.socket; }
  setHeader(n, v) {
    if (this.headersSent) throw Object.assign(new Error('Cannot set headers after they are sent to the client'), { code: 'ERR_HTTP_HEADERS_SENT' });
    if (typeof n !== 'string' || !TOKEN.test(n)) throw Object.assign(new TypeError(`Header name must be a valid HTTP token ["${n}"]`), { code: 'ERR_INVALID_HTTP_TOKEN' });
    if (v === undefined) throw Object.assign(new TypeError(`Invalid value "undefined" for header "${n}"`), { code: 'ERR_HTTP_INVALID_HEADER_VALUE' });
    for (const x of [].concat(v)) if (CTL.test(String(x))) throw Object.assign(new TypeError(`Invalid character in header content ["${n}"]`), { code: 'ERR_INVALID_CHAR' });
    this._h.set(n.toLowerCase(), [n, v]);
    return this;
  }
  setHeaders(h) { for (const [k, v] of h) this.setHeader(k, v); return this; }
  appendHeader(n, v) { const x = this._h.get(n.toLowerCase()); return this.setHeader(n, x ? [].concat(x[1], v) : v); }
  getHeader(n) { const x = this._h.get(String(n).toLowerCase()); return x && x[1]; }
  hasHeader(n) { return this._h.has(String(n).toLowerCase()); }
  removeHeader(n) { if (this.headersSent) throw Object.assign(new Error('Cannot remove headers after they are sent to the client'), { code: 'ERR_HTTP_HEADERS_SENT' }); this._h.delete(String(n).toLowerCase()); }
  getHeaders() { const o = Object.create(null); for (const [k, [, v]] of this._h) o[k] = v; return o; }
  getHeaderNames() { return [...this._h.keys()]; }
  getRawHeaderNames() { return [...this._h.values()].map((x) => x[0]); }
  _all(h) { if (Array.isArray(h)) { if (Array.isArray(h[0])) for (const [k, v] of h) this.setHeader(k, v); else for (let k = 0; k < h.length; k += 2) this.setHeader(h[k], h[k + 1]); } else for (const k of Object.keys(h || {})) if (h[k] !== undefined) this.setHeader(k, h[k]); }
  _text(first) { let t = `${first}\r\n`; for (const [n, v] of this._h.values()) for (const x of [].concat(v)) t += `${n}: ${x}\r\n`; this.headersSent = true; return Buffer.from(`${t}\r\n`, 'latin1'); }
  _lead(first) { // the head, once there's something to go after it, or alone
    if (this.headersSent) return null;
    if (!this._none && !this.hasHeader('content-length') && !this.hasHeader('transfer-encoding')) this._guess(first);
    this._chunked = !this._none && /chunked/i.test(String(this.getHeader('transfer-encoding') || ''));
    return this._first();
  }
  _send(b, cb) { const s = this.socket; if (!s || s.destroyed) { cb(this._server ? null : reset()); return; } s.write(b, (e) => cb(this._server ? null : e)); }
  _write(b, e, cb) {
    const h = this._lead(false);
    if (this._none) { if (h) this._send(h, cb); else cb(); return; }
    const l = h ? [h] : [];
    if (this._chunked) { if (b.length) l.push(Buffer.from(`${b.length.toString(16)}\r\n`), b, Buffer.from('\r\n')); } else l.push(b);
    if (l.length) this._send(l.length === 1 ? l[0] : Buffer.concat(l), cb); else cb();
  }
  _final(cb) { const l = [], h = this._lead(true); if (h) l.push(h); if (this._chunked) l.push(Buffer.from('0\r\n\r\n')); if (l.length) this._send(Buffer.concat(l), cb); else cb(); }
  end(c, e, cb) {
    this.finished = true;
    if (typeof c === 'function') { cb = c; c = undefined; } else if (typeof e === 'function') { cb = e; e = undefined; }
    if (c !== undefined && c !== null && !this.writableEnded && !this.headersSent && !this._w.len && !this._none && !this.hasHeader('content-length') && !this.hasHeader('transfer-encoding')) this.setHeader('Content-Length', typeof c === 'string' ? Buffer.byteLength(c, e) : c.byteLength);
    return cb ? super.end(c, e, cb) : super.end(c, e);
  }
  flushHeaders() { const h = this._lead(false); if (h) { const s = this.socket; if (s && !s.destroyed) s.write(h); } }
  setTimeout(ms, fn) { if (fn) this.once('timeout', fn); const go = (s) => s.setTimeout(ms, () => this.emit('timeout')); if (this.socket) go(this.socket); else this.once('socket', go); return this; }
  addTrailers() {}
}
class ServerResponse extends OutgoingMessage {
  constructor(req, socket) { super(); this.req = req; this._server = true; this.socket = socket; this.statusCode = 200; this.statusMessage = undefined; this._keep = req._keep; this._head = req.method === 'HEAD'; if (this._head) this._none = true; }
  writeHead(code, m, h) { if (this.headersSent) throw Object.assign(new Error('Cannot write headers after they are sent to the client'), { code: 'ERR_HTTP_HEADERS_SENT' }); if (typeof m !== 'string') { h = m; m = undefined; } this.statusCode = code; if (m) this.statusMessage = m; this._all(h); this._said = true; return this; }
  writeContinue() { this.socket.write('HTTP/1.1 100 Continue\r\n\r\n'); }
  writeEarlyHints() {}
  _guess(all) { if (this.statusCode === 204 || this.statusCode === 304 || this.statusCode < 200) return; if (all) this.setHeader('Content-Length', 0); else if (this.req.httpVersionMinor) this.setHeader('Transfer-Encoding', 'chunked'); else this._keep = false; }
  _first() {
    const c = this.statusCode;
    if (c === 204 || c === 304 || c < 200) { this._none = true; this._chunked = false; }
    if (this.sendDate && !this.hasHeader('date')) this.setHeader('Date', new Date().toUTCString());
    if (/\bclose\b/i.test(String(this.getHeader('connection') || ''))) this._keep = false;
    if (!this.hasHeader('connection')) { this.setHeader('Connection', this._keep ? 'keep-alive' : 'close'); if (this._keep && this._ka) this.setHeader('Keep-Alive', `timeout=${Math.floor(this._ka / 1000)}`); }
    return this._text(`HTTP/1.1 ${c} ${this.statusMessage || STATUS_CODES[c] || 'unknown'}`);
  }
  _destroy(e, cb) { if (!this._w.finished && this.socket && !this.socket.destroyed) this.socket.destroy(); cb(null); }
}
const serve = (Base) => class Server extends Base {
  constructor(o, fn) {
    if (typeof o === 'function') { fn = o; o = {}; }
    super(o || {});
    o = o || {};
    this.maxHeaderSize = o.maxHeaderSize || 16384; this.headersTimeout = o.headersTimeout ?? 60000; this.requestTimeout = o.requestTimeout ?? 300000; this.keepAliveTimeout = o.keepAliveTimeout ?? 5000; this.timeout = 0;
    if (fn) this.on('request', fn);
    this.on(this._keys !== undefined || Base !== net.Server ? 'secureConnection' : 'connection', (s) => this._http(s));
  }
  _http(s) {
    let res = null, t = null;
    s._idle = true;
    const late = (ms, code) => { clearTimeout(t); t = null; if (ms) { t = setTimeout(() => { if (!this.emit('clientError', Object.assign(new Error('Request timeout'), { code: 'ERR_HTTP_REQUEST_TIMEOUT' }), s)) { if (code && !s.destroyed) s.end('HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n'); s.destroySoon(); } }, ms); t.unref(); } };
    late(this.headersTimeout, true);
    if (this.timeout) s.setTimeout(this.timeout, () => { if (!this.emit('timeout', s)) s.destroy(); });
    const p = new Parser(s, true, this.maxHeaderSize, {
      head: (m) => {
        s._idle = false;
        late(this.requestTimeout, true);
        res = new ServerResponse(m, s);
        res._ka = this.keepAliveTimeout;
        const mine = res;
        res.once('finish', () => { mine._sent = true; this._turn(s, p, m, mine, late); });
        if (m.httpVersionMinor && m.headers.host === undefined) { mine._keep = false; mine.writeHead(400, { Connection: 'close' }); mine.end(); return undefined; }
        if (m._upgrade && this.listenerCount('upgrade')) { late(0); const rest = p.stop(); m.complete = true; m._parser = null; m.push(null); this.emit('upgrade', m, s, rest); return 'off'; }
        if (m.method === 'CONNECT') { if (!this.listenerCount('connect')) { s.destroy(); return 'off'; } late(0); this.emit('connect', m, s, p.stop()); return 'off'; }
        const ex = (m.headers.expect || '').toLowerCase();
        if (ex === '100-continue') { if (this.listenerCount('checkContinue')) { this.emit('checkContinue', m, res); return undefined; } res.writeContinue(); } else if (ex) { if (this.listenerCount('checkExpectation')) this.emit('checkExpectation', m, res); else { res.writeHead(417); res.end(); } return undefined; }
        this.emit('request', m, res);
        return undefined;
      },
      end: (m) => { late(0); this._turn(s, p, m, res, late); },
      bad: (e) => { late(0); if (!this.emit('clientError', e, s)) { if (!s.destroyed && s.writable && !(res && res.headersSent && !res._sent)) s.end(`HTTP/1.1 ${e.code === 'HPE_HEADER_OVERFLOW' ? 431 : 400} ${e.code === 'HPE_HEADER_OVERFLOW' ? 'Request Header Fields Too Large' : 'Bad Request'}\r\nConnection: close\r\n\r\n`); s.destroySoon(); } },
    });
    s.on('error', (e) => { if (!res || res._sent) this.emit('clientError', e, s); });
    s.on('close', () => { late(0); p.close(); if (res && !res.destroyed) res.destroy(); });
  }
  _turn(s, p, m, res, late) { // an answer is out, a request is in: when both are, the next
    if (!res || !res._sent || res.req !== m || res._turned) return;
    if (!res._keep) { res._turned = true; s.destroySoon(); return; }
    if (!m.complete) { if (!m.destroyed) { m._quiet = true; m.resume(); } return; }
    res._turned = true;
    s._idle = true;
    if (this._shut) { s.end(); return; }
    late(this.keepAliveTimeout ? this.keepAliveTimeout + 1000 : 0, false);
    process.nextTick(() => p.next());
  }
  setTimeout(ms, fn) { this.timeout = ms; if (fn) this.on('timeout', fn); return this; }
  closeIdleConnections() { for (const s of this.all) if (s._idle) s.destroy(); }
  closeAllConnections() { for (const s of this.all) s.destroy(); }
  close(cb) { const r = super.close(cb); this.closeIdleConnections(); return r; }
};
const Server = serve(net.Server);
Server.prototype._meet = function meet(s) { this.emit('connection', s); };

class Agent extends EE {
  constructor(o = {}) { super(); this.options = o; this.keepAlive = !!o.keepAlive; this.maxSockets = o.maxSockets || Infinity; this.maxFreeSockets = o.maxFreeSockets || 256; this.free = new Map(); this.used = new Map(); this.queue = new Map(); }
  get sockets() { return Object.fromEntries([...this.used].map(([k, v]) => [k, [...v]])); }
  get freeSockets() { return Object.fromEntries(this.free); }
  createConnection(o, cb) { return (o._tls ? require('tls') : net).connect(o, cb && (() => cb(null))); }
  _get(req, o) {
    const key = `${o.socketPath || `${o.host}:${o.port}`}:${o._tls ? 's' : ''}`;
    const free = this.free.get(key) || [];
    while (free.length) { const s = free.pop(); if (!s.destroyed && s.writable) { s._freed(); this._use(key, s); s.ref(); req.reusedSocket = true; process.nextTick(() => req._on(s)); return; } }
    if ((this.used.get(key) || new Set()).size >= this.maxSockets) { if (!this.queue.has(key)) this.queue.set(key, []); this.queue.get(key).push([req, o]); return; }
    const hold = {};
    this._use(key, hold);
    let over = false;
    const done = (e, s) => { if (over) return; over = true; this.used.get(key).delete(hold); if (e) { this._next(key); req.destroy(e); return; } this._use(key, s); this._mind(key, s); if (req.destroyed) { s.destroy(); return; } req._on(s); };
    const co = { ...this.options, ...o, path: o.socketPath || undefined };
    const s = (o.createConnection || this.createConnection).call(this, co, done);
    if (s) done(null, s);
  }
  _use(key, s) { if (!this.used.has(key)) this.used.set(key, new Set()); this.used.get(key).add(s); }
  _mind(key, s) {
    s._key = key;
    const quiet = () => {}, away = () => s.destroy();
    s._freed = () => { s.removeListener('error', quiet); s.removeListener('data', away); s.removeListener('end', away); s.setTimeout(0); };
    s._idleOn = () => { s.on('error', quiet); s.on('data', away); s.on('end', away); s.resume(); if (this.options.timeout) s.setTimeout(this.options.timeout, away); };
    s.once('close', () => { this.used.get(key)?.delete(s); const f = this.free.get(key); if (f && f.includes(s)) f.splice(f.indexOf(s), 1); this._next(key); });
  }
  _done(s) { // free again
    const key = s._key;
    this.used.get(key)?.delete(s);
    if (!this.keepAlive || this.over || s.destroyed || !s.writable || (this.free.get(key) || []).length >= this.maxFreeSockets) { s.destroySoon ? s.destroySoon() : s.destroy(); this._next(key); return; }
    s._idleOn();
    if (!this.free.has(key)) this.free.set(key, []);
    this.free.get(key).push(s);
    if (!(this.queue.get(key) || []).length) s.unref();
    this._next(key);
  }
  _next(key) { const q = this.queue.get(key); if (!q || !q.length) return; const [req, o] = q.shift(); if (req.destroyed) this._next(key); else this._get(req, o); }
  destroy() { this.over = true; for (const l of this.free.values()) for (const s of [...l]) s.destroy(); for (const l of this.used.values()) for (const s of [...l]) if (s.destroy) s.destroy(); }
}
)js" R"js(
class ClientRequest extends OutgoingMessage {
  constructor(u, o, cb, tls) {
    super();
    if (typeof u === 'string') u = new URL(u);
    if (typeof o === 'function') { cb = o; o = {}; }
    if (u instanceof URL) { o = { protocol: u.protocol, host: u.hostname.replace(/^\[|\]$/g, ''), port: u.port, path: `${u.pathname}${u.search}`, ...(u.username ? { auth: `${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}` } : {}), ...o }; } else o = { ...u };
    if (o.protocol && o.protocol !== (tls ? 'https:' : 'http:')) throw Object.assign(new TypeError(`Protocol "${o.protocol}" not supported. Expected "${tls ? 'https:' : 'http:'}"`), { code: 'ERR_INVALID_PROTOCOL' });
    this.host = o.hostname || o.host || 'localhost'; this.port = Number(o.port) || o.defaultPort || (tls ? 443 : 80); this.method = String(o.method || 'GET').toUpperCase(); this.path = o.path || '/'; this.protocol = tls ? 'https:' : 'http:'; this.reusedSocket = false; this.res = null; this.aborted = false;
    if (!METHODS.includes(this.method)) throw Object.assign(new TypeError(`Method must be a valid HTTP token ["${o.method}"]`), { code: 'ERR_INVALID_HTTP_TOKEN' });
    if (/[^\x21-\xff]/.test(this.path)) throw Object.assign(new TypeError('Request path contains unescaped characters'), { code: 'ERR_UNESCAPED_CHARACTERS' });
    this._all(o.headers);
    if (!this.hasHeader('host') && o.setHost !== false) this.setHeader('Host', `${net.isIPv6(this.host) ? `[${this.host}]` : this.host}${this.port === (tls ? 443 : 80) ? '' : `:${this.port}`}`);
    if (o.auth && !this.hasHeader('authorization')) this.setHeader('Authorization', `Basic ${Buffer.from(o.auth).toString('base64')}`);
    if (cb) this.once('response', cb);
    this._head = this.method === 'HEAD';
    this.agent = o.agent === false ? new Agent({}) : o.agent || (tls ? require('https') : module.exports).globalAgent;
    this._s.wait = [];
    if (o.signal) { const s = o.signal, stop = () => this.destroy(Object.assign(new Error('The operation was aborted'), { name: 'AbortError', code: 'ABORT_ERR', cause: s.reason })); if (s.aborted) process.nextTick(stop); else { s.addEventListener('abort', stop, { once: true }); this.once('close', () => s.removeEventListener('abort', stop)); } }
    if (o.timeout) this.setTimeout(o.timeout);
    this.agent._get(this, { ...o, host: this.host, port: this.port, _tls: tls });
  }
  _guess(all) { if (all) { if (!/^(GET|HEAD|DELETE|OPTIONS|TRACE|CONNECT)$/.test(this.method)) this.setHeader('Content-Length', 0); else this._none = true; } else this.setHeader('Transfer-Encoding', 'chunked'); }
  _first() { if (!this.hasHeader('connection')) this.setHeader('Connection', this.agent.keepAlive ? 'keep-alive' : 'close'); return this._text(`${this.method} ${this.path} HTTP/1.1`); }
  _on(s) {
    if (this.destroyed) { s.destroy(); return; }
    this.socket = s;
    this._up = (e) => { if (!this.destroyed) this.destroy(e); };
    this._gone = () => { p.close(); if (this.res) { if (!this.res.complete && !this.res.destroyed) { this.res._loud = true; this.res.destroy(); } this.destroy(); } else this.destroy(reset()); };
    s.on('error', this._up); s.on('close', this._gone);
    const p = this._p = new Parser(s, false, 16384, {
      head: (m) => {
        if (m.statusCode === 101 || (this.method === 'CONNECT' && m.statusCode < 300)) { const rest = p.stop(); this._let(); this.res = m; m.complete = true; m._parser = null; m.push(null); if (!this.emit(this.method === 'CONNECT' ? 'connect' : 'upgrade', m, s, rest)) s.destroy(); return 'off'; }
        if (m.statusCode < 200) { this.emit(m.statusCode === 100 ? 'continue' : 'information', m); return 'again'; }
        this.res = m; m.req = this; m._loud = true;
        if (!this.emit('response', m)) m.resume();
        return this._head || m.statusCode === 204 || m.statusCode === 304 ? 'none' : undefined;
      },
      end: (m) => { this._answered = true; this._keepIt = m._keep && this.agent.keepAlive && !/\bclose\b/i.test(String(this.getHeader('connection') || '')); this._ended(); },
      bad: (e) => this.destroy(e),
    });
    this.emit('socket', s);
    const go = () => { const w = this._s.wait; this._s.wait = null; if (w) for (const f of w) f(); };
    if (s.connecting) s.once(s._event || 'connect', go); else go();
  }
  _let() { const s = this.socket; this._p.stop(); s.removeListener('error', this._up); s.removeListener('close', this._gone); }
  _ended() { // the answer is in; the connection is free once ours is out too
    if (!this._answered || this._free) return;
    const s = this.socket, out = this.writableFinished;
    if (!out && !this._waits) { this._waits = true; this.once('finish', () => this._ended()); if (!this._keepIt) this._ended2(); return; }
    if (!out) return;
    this._free = true;
    this._let();
    s.removeAllListeners('timeout');
    if (this._keepIt) this.agent._done(s); else { s.on('error', () => {}); s.destroySoon(); }
    const m = this.res, over = () => this.destroy(); // its own end is after the answer's
    if (m && !m.destroyed && !m._r.endEmitted) { m.once('end', over); m.once('close', over); } else over();
  }
  _ended2() { /* refused before it had it all: whoever asked decides */ }
  _auto2() {}
  _over() { if (this._free || this.destroyed) this.destroy(); } // it lives until its answer is in
  _destroy(e, cb) {
    const s = this.socket;
    if (s && !this._free) { this._let(); s.on('error', () => {}); s.destroy(); if (this.res && !this.res.complete && !this.res.destroyed) { this.res._loud = true; this.res.destroy(e); } if (!e && !this.res) e = reset(); } else if (!s && !e && !this._free) e = reset();
    cb(e);
  }
  abort() { this.aborted = true; this.emit('abort'); this.destroy(); }
  setNoDelay() {} setSocketKeepAlive() {}
}
const request = (tls) => (u, o, cb) => new ClientRequest(u, o, cb, tls);
const get = (tls) => (u, o, cb) => { const r = request(tls)(u, o, cb); r.end(); return r; };
module.exports = { STATUS_CODES, METHODS, IncomingMessage, OutgoingMessage, ServerResponse, ClientRequest, Agent, Server, serve, make: { request, get }, createServer: (o, fn) => new Server(o, fn), request: request(false), get: get(false), globalAgent: new Agent({ keepAlive: true, timeout: 5000 }), maxHeaderSize: 16384, validateHeaderName: () => {}, validateHeaderValue: () => {} };
)js"
