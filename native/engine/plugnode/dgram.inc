R"js(const EE = require('events');
const { wrap, Buffer } = require('buffer');
const { isIP, find } = require('net');
class Socket extends EE {
  constructor(o, fn) { super(); this.o = typeof o === 'string' ? { type: o } : o; this.type = this.o.type; this.id = 0; this.over = false; this._refd = true; if (fn) this.on('message', fn); }
  _open(port, host) {
    this.id = sys.udp(JSON.stringify({ v6: this.type === 'udp6', port, host: host || '', reuse: !!this.o.reuseAddr || !!this.o.reusePort }), (_w, b, address, p) => this.emit('message', wrap(b), { address, port: p, family: this.type === 'udp6' ? 'IPv6' : 'IPv4', size: b.length }));
    if (!this._refd) sys.of(this.id, 'ref', false);
  }
  bind(...a) {
    const cb = typeof a[a.length - 1] === 'function' ? a.pop() : null, o = a[0] && typeof a[0] === 'object' ? a[0] : { port: a[0], address: a[1] };
    if (cb) this.once('listening', cb);
    process.nextTick(() => { if (this.over) return; try { this._open(Number(o.port) || 0, o.address); } catch (e) { this.emit('error', Object.assign(e, { syscall: 'bind', address: o.address || '0.0.0.0', port: o.port })); return; } this.emit('listening'); });
    return this;
  }
  _do(what, ...a) { if (this.over) throw Object.assign(new Error('Not running'), { code: 'ERR_SOCKET_DGRAM_NOT_RUNNING' }); if (!this.id) this._open(0, ''); return sys.of(this.id, what, ...a); }
  send(b, ...a) {
    const cb = typeof a[a.length - 1] === 'function' ? a.pop() : null;
    b = Array.isArray(b) ? Buffer.concat(b.map((x) => Buffer.from(x))) : typeof b === 'string' ? Buffer.from(b) : Buffer.from(b.buffer, b.byteOffset, b.byteLength);
    if (a.length > 2 || (a.length === 2 && typeof a[1] === 'number')) { b = b.subarray(a[0], a[0] + a[1]); a = a.slice(2); }
    const [port, host = this.type === 'udp6' ? '::1' : '127.0.0.1'] = a;
    if (this.over) throw Object.assign(new Error('Not running'), { code: 'ERR_SOCKET_DGRAM_NOT_RUNNING' });
    const go = (ip) => { let bad = null; try { this._do('send', b, port, ip); } catch (e) { bad = Object.assign(e, { syscall: 'send', address: ip, port }); } if (cb) process.nextTick(cb, bad, bad ? undefined : b.length); else if (bad) process.nextTick(() => this.emit('error', bad)); };
    if (isIP(host)) go(host); else find(host).then((l) => { if (!this.over) go(l.find((x) => isIP(x) === (this.type === 'udp6' ? 6 : 4)) || l[0]); }, (e) => { if (cb) cb(e); else this.emit('error', e); });
  }
  close(cb) { if (this.over) throw Object.assign(new Error('Not running'), { code: 'ERR_SOCKET_DGRAM_NOT_RUNNING' }); if (cb) this.once('close', cb); this.over = true; if (this.id) sys.of(this.id, 'drop'); this.id = 0; process.nextTick(() => this.emit('close')); return this; }
  address() { const h = this._do('here'); return { address: h.address, port: h.port, family: h.family }; }
  addMembership(g, i) { this._do('join', g, i); }
  dropMembership(g, i) { this._do('leave', g, i); }
  setMulticastInterface(i) { this._do('from', i); }
  setMulticastTTL(n) { this._do('ttl', n); return n; }
  setMulticastLoopback(v) { this._do('loop', v ? 1 : 0); return v; }
  setBroadcast(v) { this._do('broadcast', v ? 1 : 0); }
  setTTL(n) { return n; }
  ref() { this._refd = true; if (this.id) sys.of(this.id, 'ref', true); return this; }
  unref() { this._refd = false; if (this.id) sys.of(this.id, 'ref', false); return this; }
}
module.exports = { Socket, createSocket: (o, fn) => new Socket(o, fn) };
)js"
