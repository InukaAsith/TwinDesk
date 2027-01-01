R"js(const EE = require('events');
const { Duplex } = require('stream');
const { wrap, Buffer } = require('buffer');
const isIPv4 = (s) => /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?!$)|$)){4}$/.test(String(s)) && !/(^|\.)0\d/.test(String(s));
const isIPv6 = (s) => { s = String(s); if (!/^[0-9a-f:.]+(%[\w.-]+)?$/i.test(s) || !s.includes(':')) return false; try { return new URL(`http://[${s.replace(/%.*/, '')}]/`).hostname !== ''; } catch (_) { return false; } };
const isIP = (s) => (isIPv4(s) ? 4 : isIPv6(s) ? 6 : 0);
const fail = (call, code, more = {}) => Object.assign(new Error([call, code, more.address && (more.port ? `${more.address}:${more.port}` : more.address)].filter(Boolean).join(' ')), { errno: code, code, syscall: call }, more);
const find = (host) => (isIP(host) ? Promise.resolve([host]) : /^localhost\.?$/i.test(host) ? Promise.resolve(['127.0.0.1', '::1']) : new Promise((ok, no) => sys.job('lookup', [host], (e, l) => (e ? no(Object.assign(e, { syscall: 'getaddrinfo', hostname: host })) : ok(l)))));
const args = (a) => { // (options | port, host? | path, callback?)
  a = [...a];
  const cb = typeof a[a.length - 1] === 'function' ? a.pop() : null, x = a[0];
  if (x && typeof x === 'object') return [x, cb];
  if (typeof x === 'string' && !/^\d+$/.test(x)) return [{ path: x }, cb];
  return [{ port: x === undefined ? 0 : Number(x), host: typeof a[1] === 'string' ? a[1] : undefined }, cb];
};
class Socket extends Duplex {
  constructor(o = {}) {
    super({ allowHalfOpen: !!o.allowHalfOpen, signal: o.signal, highWaterMark: 65536 });
    this.id = 0; this.connecting = false; this.pending = true; this.bytesRead = 0; this.bytesWritten = 0; this._ms = 0; this._t = null; this._refd = true; this.server = null; this._held = null; this._paused = false;
  }
  _closeArgs() { return [!!this.errored]; }
  _take(id) { this.id = id; this.pending = false; this._addr(); sys.of(id, 'fn', (...a) => this._said(...a)); }
  _addr() { const t = sys.of(this.id, 'there'), h = sys.of(this.id, 'here'); if (t) { this.remoteAddress = t.address; this.remotePort = t.port; this.remoteFamily = t.family; } if (h) { this.localAddress = h.address; this.localPort = h.port; this.localFamily = h.family; this._here = h; } }
  _said(what, v) {
    if (what === 'open') { this.connecting = false; this.pending = false; this._addr(); this._busy(); this._opened(); return; }
    if (what === 'data') { this._busy(); this.bytesRead += v.length; if (!this.push(wrap(v)) && !this._paused) { this._paused = true; sys.of(this.id, 'pause', true); } return; }
    if (what === 'drain') { this._busy(); if (this._held) { const h = this._held; this._held = null; h(); } return; }
    if (what === 'half') { this._busy(); this.push(null); return; }
    // closed
    this.id = 0;
    const bad = v && v !== 'stalled' ? v : '';
    if (this.connecting) { this.connecting = false; this.destroy(fail('connect', bad || 'ECONNRESET', this._to)); return; }
    if (bad && (!this._w.ending || /^E[A-Z]+$/.test(bad))) { this.destroy(/^[A-Z]+$/.test(bad) ? fail('read', bad) : Object.assign(new Error(bad), { code: 'ERR_SSL' })); return; }
    this.push(null);
    if (this._held) { const h = this._held; this._held = null; h(this._w.ending ? null : fail('write', 'EPIPE')); }
    if (!this._w.ending) this.end();
    if (this._r.endEmitted || this._r.flowing === null) this.destroy(); else { this.once('end', () => this.destroy()); }
  }
  _opened() { this.emit('connect'); this.emit('ready'); }
  connect(...a) {
    const [o, cb] = args(a);
    if (cb) this.once(this._event || 'connect', cb);
    this.connecting = true;
    this._s.wait = [];
    const w = this._s.wait, go = () => { this._s.wait = null; for (const f of w) f(); };
    this.once(this._event || 'connect', go);
    const from = (q) => { try { this.id = sys.dial(JSON.stringify(q), (...x) => this._said(...x)); if (!this._refd) sys.of(this.id, 'ref', false); } catch (e) { throw Object.assign(e, { syscall: 'connect', address: q.host, port: q.port }); } };
    if (o.path) { this._to = { address: o.path }; try { from({ path: String(o.path) }); } catch (e) { process.nextTick(() => { this.connecting = false; this.destroy(e); }); } return this; }
    const port = Number(o.port), host = o.host || 'localhost';
    if (!(port >= 0 && port < 65536)) throw Object.assign(new RangeError(`Port should be >= 0 and < 65536. Received ${o.port}.`), { code: 'ERR_SOCKET_BAD_PORT' });
    const next = (l, last) => {
      if (this.destroyed) return;
      const [ip, ...rest] = l;
      if (!ip) { this.connecting = false; this.destroy(last); return; }
      this._to = { address: ip, port };
      const again = (e) => { this.connecting = true; next(rest, e); };
      try {
        const said = this._said;
        this._said = (what, v) => { delete this._said; if (what === 'close' && rest.length) { this.id = 0; again(fail('connect', v || 'ECONNRESET', this._to)); } else said.call(this, what, v); };
        from({ host: ip, port, tls: !!this._tls });
      } catch (e) { delete this._said; again(e); }
    };
    const l = isIP(host) ? [host] : null;
    if (l) process.nextTick(() => next(l)); else find(host).then((x) => next(x), (e) => { this.connecting = false; this.destroy(e); });
    return this;
  }
  _read() { if (this._paused && this.id) { this._paused = false; sys.of(this.id, 'pause', false); } }
  _write(b, e, cb) { if (!this.id) { cb(fail('write', 'EPIPE')); return; } this._busy(); this.bytesWritten += b.length; if (sys.of(this.id, 'write', b)) this._held = cb; else cb(); }
  _writev(l, cb) { this._write(l.length === 1 ? l[0].chunk : Buffer.concat(l.map((x) => x.chunk)), '', cb); }
  _final(cb) { if (this.id) { sys.of(this.id, 'end'); } cb(); }
  _destroy(e, cb) { clearTimeout(this._t); this._t = null; const h = this._held; this._held = null; this.connecting = false; if (this.id) { const id = this.id; this.id = 0; if (!e && this._w.finished && !this._r.ended) sys.of(id, 'linger'); else sys.of(id, 'drop'); } if (h) h(e || fail('write', 'ECANCELED')); cb(e); }
  destroySoon() { if (this.writable) this.end(); if (this.writableFinished) this.destroy(); else this.once('finish', () => this.destroy()); }
  resetAndDestroy() { return this.destroy(); }
  _busy() { if (this._ms) { clearTimeout(this._t); this._t = setTimeout(() => this.emit('timeout'), this._ms); this._t.unref(); } }
  setTimeout(ms, fn) { clearTimeout(this._t); this._t = null; this._ms = ms || 0; this.timeout = this._ms; if (fn) { if (ms) this.once('timeout', fn); else this.removeListener('timeout', fn); } this._busy(); return this; }
  setNoDelay() { return this; }
  setKeepAlive() { return this; }
  address() { return this._here || {}; }
  get bufferSize() { return this.writableLength; }
  get readyState() { return this.connecting ? 'opening' : this.readable && this.writable ? 'open' : this.readable ? 'readOnly' : this.writable ? 'writeOnly' : 'closed'; }
  ref() { this._refd = true; if (this.id) sys.of(this.id, 'ref', true); return this; }
  unref() { this._refd = false; if (this.id) sys.of(this.id, 'ref', false); return this; }
}
class Server extends EE {
  constructor(o, fn) { super(); if (typeof o === 'function') { fn = o; o = {}; } this.o = o || {}; this.id = 0; this.listening = false; this.all = new Set(); this._refd = true; if (fn) this.on('connection', fn); }
  get connections() { return this.all.size; }
  getConnections(cb) { process.nextTick(cb, null, this.all.size); }
  listen(...a) {
    const [o, cb] = args(a);
    if (cb) this.once('listening', cb);
    if (this.id) throw Object.assign(new Error('Listen method has been called more than once without closing.'), { code: 'ERR_SERVER_ALREADY_LISTEN' });
    this._shut = false;
    const go = (host) => {
      if (this._shut) return;
      try {
        this.id = sys.listen(JSON.stringify({ ...(o.path ? { path: String(o.path) } : { host, port: Number(o.port) || 0 }), ...this._keys }), (_w, id) => this._came(id));
        if (!this._refd) sys.of(this.id, 'ref', false);
      } catch (e) {
        if (!o.path && host === '::' && !o.host) { go('0.0.0.0'); return; }
        process.nextTick(() => this.emit('error', Object.assign(e, { syscall: 'listen' }, o.path ? { address: o.path } : { address: host, port: Number(o.port) || 0 })));
        return;
      }
      this.path = o.path; this.listening = true; this._here = o.path || sys.of(this.id, 'here');
      process.nextTick(() => { if (this.listening) this.emit('listening'); });
    };
    if (o.path || !o.host || isIP(o.host)) go(o.host || '::'); else find(o.host).then((l) => go(l[0]), (e) => this.emit('error', e));
    if (o.signal) o.signal.addEventListener('abort', () => this.close(), { once: true });
    return this;
  }
  _socket() { return new Socket({ allowHalfOpen: this.o.allowHalfOpen }); }
  _came(id) {
    if (this.maxConnections !== undefined && this.all.size >= this.maxConnections) { sys.of(id, 'drop'); return; }
    const s = this._socket();
    s.server = this;
    s._take(id);
    this.all.add(s);
    s.once('close', () => { this.all.delete(s); this._gone(); });
    this._meet(s);
    sys.of(id, 'start');
    if (!this.o.pauseOnConnect) s._more();
  }
  _meet(s) { this.emit('connection', s); }
  _gone() { if (this._shut && !this.id && !this.all.size && !this._said) { this._said = true; process.nextTick(() => this.emit('close')); } }
  close(cb) {
    if (cb) { if (this.id) this.once('close', () => cb()); else process.nextTick(cb, Object.assign(new Error('Server is not running.'), { code: 'ERR_SERVER_NOT_RUNNING' })); }
    if (this.id) sys.of(this.id, 'drop');
    const was = this.id;
    this.id = 0; this.listening = false; this._shut = true; this._said = !was;
    this._gone();
    return this;
  }
  address() { return this.listening ? this._here : null; }
  ref() { this._refd = true; if (this.id) sys.of(this.id, 'ref', true); return this; }
  unref() { this._refd = false; if (this.id) sys.of(this.id, 'ref', false); return this; }
  [Symbol.asyncDispose]() { return new Promise((ok) => { this.close(() => ok()); }); }
}
const connect = (...a) => { const [o] = args(a); return new Socket(o).connect(...a); };
module.exports = { Socket, Stream: Socket, Server, createServer: (o, fn) => new Server(o, fn), connect, createConnection: connect, isIP, isIPv4, isIPv6, find };
)js"
