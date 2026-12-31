R"js(const net = require('net');
const { Buffer } = require('buffer');
class TLSSocket extends net.Socket {
  constructor(o) { super(o); this.encrypted = true; this.authorized = false; this._tls = true; this._event = 'secureConnect'; }
  _opened() { this.emit('connect'); this.emit('secureConnect'); this.emit('ready'); }
  getPeerCertificate() { const raw = this.id ? Buffer.from(sys.of(this.id, 'certificate')) : Buffer.alloc(0); if (!raw.length) return {}; const c = new (require('crypto').X509Certificate)(raw); return { raw, valid_from: c.validFrom, valid_to: c.validTo, fingerprint: c.fingerprint, fingerprint256: c.fingerprint256, subject: {}, issuer: {} }; }
  getProtocol() { return 'TLSv1.3'; }
}
// Whoever answers is taken here, as with rejectUnauthorized: false: who it is, the script looks at. Pages of the internet are for fetch(), which checks.
const connect = (...a) => {
  const o = typeof a[0] === 'object' ? a[0] : { port: a[0], host: a[1], ...(typeof a[2] === 'object' ? a[2] : {}) }, cb = typeof a[a.length - 1] === 'function' ? a[a.length - 1] : null;
  if (o.rejectUnauthorized !== false) throw Object.assign(new Error('Only fetch() checks certificates here: say rejectUnauthorized: false and look at the certificate yourself'), { code: 'ERR_TLS_CERT_UNCHECKED' });
  const s = new TLSSocket(o);
  return cb ? s.connect(o, cb) : s.connect(o);
};
const pem = (x) => (Array.isArray(x) ? x.map(pem).join('\n') : typeof x === 'string' ? x : Buffer.from(x).toString());
class Server extends net.Server {
  constructor(o, fn) { super(o); this._keys = { key: pem(o.key), cert: pem(o.cert) }; if (fn) this.on('secureConnection', fn); }
  _socket() { const s = new TLSSocket(this.o); s._event = undefined; return s; }
  _meet(s) { this.emit('connection', s); this.emit('secureConnection', s); }
}
module.exports = { TLSSocket, connect, Server, createServer: (o, fn) => new Server(o, fn), rootCertificates: [], DEFAULT_MIN_VERSION: 'TLSv1.2', DEFAULT_MAX_VERSION: 'TLSv1.3' };
)js"
