R"js(const { Buffer, wrap, plain } = require('buffer');
const { Transform } = require('stream');
const bytes = (v, e) => (typeof v === 'string' ? Buffer.from(v, e) : ArrayBuffer.isView(v) || v instanceof ArrayBuffer ? plain(v) : (() => { throw Object.assign(new TypeError('The "data" argument must be of type string or an instance of Buffer, TypedArray, or DataView.'), { code: 'ERR_INVALID_ARG_TYPE' }); })());
const out = (b, e) => (e && e !== 'buffer' ? wrap(b).toString(e) : wrap(b));
const name = (a) => String(a).toLowerCase().replace(/^sha-/, 'sha').replace(/^rsa-/, '');
const left = typeof FinalizationRegistry === 'undefined' ? null : new FinalizationRegistry((id) => sys.of(id, 'drop'));
class Hash extends Transform {
  constructor(a, id) { super(); this.id = id || sys.hash(name(a)); if (left) left.register(this, this.id); }
  update(d, e) { if (!this.id) throw Object.assign(new Error('Digest already called'), { code: 'ERR_CRYPTO_HASH_FINALIZED' }); sys.hash(this.id, bytes(d, e)); return this; }
  digest(e) { if (!this.id) throw Object.assign(new Error('Digest already called'), { code: 'ERR_CRYPTO_HASH_FINALIZED' }); const b = sys.hash(this.id); this.id = 0; return out(b, e); }
  _transform(c, e, cb) { this.update(c); cb(); }
  _flush(cb) { this.push(this.digest()); cb(); }
}
class Hmac {
  constructor(a, k) { this.a = name(a); this.k = k instanceof KeyObject ? k.b : bytes(k); this.l = []; sys.job('hash', [this.a, new Uint8Array(0)]); }
  update(d, e) { this.l.push(Buffer.from(bytes(d, e))); return this; }
  digest(e) { return out(sys.job('hmac', [this.a, this.k, Buffer.concat(this.l)]), e); }
}
class KeyObject { constructor(type, pem, b) { this.type = type; Object.defineProperty(this, 'pem', { value: pem }); Object.defineProperty(this, 'b', { value: b }); }
  export(o = {}) {
    if (this.type === 'secret') return Buffer.from(this.b);
    if (this.type === 'private') return o.format === 'der' ? Buffer.from(this.pem.replace(/-----[^-]+-----|\s/g, ''), 'base64') : this.pem;
    const d = wrap(sys.job('spki', [this.pem]));
    return o.format === 'der' ? d : `-----BEGIN PUBLIC KEY-----\n${d.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----\n`;
  }
}
const isPrivate = (k) => { if (k instanceof KeyObject) return k; const t = k && k.key !== undefined ? k.key : k; return t instanceof KeyObject ? t : new KeyObject('private', sys.job('key', [typeof t === 'string' ? t : Buffer.from(t).toString()])); };
class X509Certificate {
  constructor(b) { b = typeof b === 'string' ? b : Buffer.from(b); this._pem = b; const c = sys.job('x509', [b]); this.raw = Buffer.from(c.raw, 'base64'); this.validFrom = c.validFrom; this.validTo = c.validTo; this.subject = c.subject; this.issuer = c.issuer; }
  get fingerprint256() { return createHash('sha256').update(this.raw).digest('hex').toUpperCase().match(/../g).join(':'); }
  get fingerprint() { return createHash('sha1').update(this.raw).digest('hex').toUpperCase().match(/../g).join(':'); }
  checkPrivateKey(k) { return sys.job('x509', [this._pem, k.pem]).fits; }
  toString() { return `-----BEGIN CERTIFICATE-----\n${this.raw.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`; }
}
const createHash = (a) => new Hash(a);
const randomBytes = (n, cb) => { const b = wrap(sys.job('random', [n])); if (cb) process.nextTick(cb, null, b); return b; };
const randomUUID = () => { const b = randomBytes(16); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128; const h = b.toString('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
const randomInt = (a, b, cb) => {
  if (b === undefined || typeof b === 'function') { cb = b; b = a; a = 0; }
  const n = b - a;
  if (!(n > 0 && n <= 2 ** 48)) throw Object.assign(new RangeError(`The value of "max" is out of range. It must be greater than the value of "min" (${a}). Received ${b}`), { code: 'ERR_OUT_OF_RANGE' });
  const top = 2 ** 48 - (2 ** 48 % n);
  let x;
  do x = randomBytes(6).readUIntBE(0, 6); while (x >= top);
  const v = a + (x % n);
  if (cb) { process.nextTick(cb, null, v); return undefined; }
  return v;
};
const fill = (b) => { plain(b).set(randomBytes(b.byteLength)); return b; };
module.exports = {
  createHash, Hash, createHmac: (a, k) => new Hmac(a, k), Hmac, randomBytes, randomUUID, randomInt, randomFillSync: fill, getRandomValues: fill, X509Certificate, KeyObject,
  hash: (a, d, e = 'hex') => createHash(a).update(d).digest(e),
  timingSafeEqual: (a, b) => { a = plain(a); b = plain(b); if (a.length !== b.length) throw Object.assign(new RangeError('Input buffers must have the same byte length'), { code: 'ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH' }); let d = 0; for (let k = 0; k < a.length; k++) d |= a[k] ^ b[k]; return d === 0; },
  createPrivateKey: isPrivate, createSecretKey: (b, e) => new KeyObject('secret', '', Buffer.from(b, e)), createPublicKey: (k) => new KeyObject('public', isPrivate(k).pem),
  generateKeyPairSync: (t, o = {}) => {
    if (t !== 'ec' || !/^(prime256v1|P-256)$/.test(o.namedCurve || '')) throw new Error(`${t} keys aren’t made here`);
    const pem = sys.job('newKey', []), a = new KeyObject('public', pem), b = new KeyObject('private', pem);
    return { publicKey: o.publicKeyEncoding ? a.export(o.publicKeyEncoding) : a, privateKey: o.privateKeyEncoding ? b.export(o.privateKeyEncoding) : b };
  },
  sign: (a, d, k) => wrap(sys.job('sign', [name(a || 'sha256'), bytes(d), isPrivate(k).pem])),
  getHashes: () => ['md5', 'sha1', 'sha224', 'sha256', 'sha384', 'sha512'],
  webcrypto: { getRandomValues: fill, randomUUID, subtle: { digest: async (a, d) => { const b = createHash(a.name || a).update(d).digest(); return b.buffer; } } },
};
module.exports.subtle = module.exports.webcrypto.subtle;
)js"
