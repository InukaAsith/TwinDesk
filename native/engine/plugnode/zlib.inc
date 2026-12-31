R"js(const { Buffer, wrap } = require('buffer');
const { Transform } = require('stream');
const input = (d) => (typeof d === 'string' ? Buffer.from(d) : ArrayBuffer.isView(d) ? Buffer.from(d.buffer, d.byteOffset, d.byteLength) : Buffer.from(d));
const adler = (b) => { let x = 1, y = 0; for (let k = 0; k < b.length;) { const e = Math.min(b.length, k + 3800); for (; k < e; k++) { x += b[k]; y += x; } x %= 65521; y %= 65521; } return ((y << 16) | x) >>> 0; };
const bad = (m, code = 'Z_DATA_ERROR') => Object.assign(new Error(m), { code, errno: -3 });
const num = (n, le) => { const b = Buffer.alloc(4); if (le) b.writeUInt32LE(n >>> 0); else b.writeUInt32BE(n >>> 0); return b; };
const raw = (b) => wrap(sys.job('deflate', [b]));
const unraw = (b, o) => { if (!b.length) throw bad('unexpected end of file', 'Z_BUF_ERROR'); const most = o && o.maxOutputLength; try { return wrap(sys.job('inflate', [b, most])); } catch (e) { if (most !== undefined) { let all = null; try { all = sys.job('inflate', [b]); } catch (_) { /* broken */ } if (all) throw Object.assign(new RangeError(`Cannot create a Buffer larger than ${most} bytes`), { code: 'ERR_BUFFER_TOO_LARGE' }); } throw e; } };
const DO = {
  deflateRaw: (b) => raw(b), inflateRaw: unraw,
  deflate: (b) => Buffer.concat([Buffer.from([0x78, 0x9c]), raw(b), num(adler(b))]),
  inflate: (b, o) => { if (b.length < 2 || (b[0] & 15) !== 8 || (b[0] * 256 + b[1]) % 31) throw bad('incorrect header check'); const v = unraw(b.subarray(2), o); if (b.length < 6 || b.readUInt32BE(b.length - 4) !== adler(v)) throw bad('incorrect data check'); return v; },
  gzip: (b) => Buffer.concat([Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, process.platform === 'win32' ? 10 : 3]), raw(b), num(sys.job('crc', [b]), true), num(b.length, true)]),
  gunzip: (b, o) => {
    if (b.length < 18 || b[0] !== 0x1f || b[1] !== 0x8b || b[2] !== 8) throw b.length < 18 && b[0] === 0x1f ? bad('unexpected end of file', 'Z_BUF_ERROR') : bad('incorrect header check');
    const f = b[3];
    let k = 10;
    if (f & 4) k += 2 + b.readUInt16LE(k);
    if (f & 8) k = b.indexOf(0, k) + 1;
    if (f & 16) k = b.indexOf(0, k) + 1;
    if (f & 2) k += 2;
    const v = unraw(b.subarray(k), o);
    if (b.readUInt32LE(b.length - 8) !== sys.job('crc', [v]) || b.readUInt32LE(b.length - 4) !== v.length % 2 ** 32) throw bad('incorrect data check');
    return v;
  },
};
DO.unzip = (b, o) => (b[0] === 0x1f ? DO.gunzip : DO.inflate)(b, o);
module.exports = { constants: { Z_BEST_SPEED: 1, Z_BEST_COMPRESSION: 9, Z_DEFAULT_COMPRESSION: -1, Z_NO_COMPRESSION: 0, Z_SYNC_FLUSH: 2 }, crc32: (d, v = 0) => sys.job('crc', [input(d), v]) };
for (const [n, f] of Object.entries(DO)) {
  module.exports[`${n}Sync`] = (d, o) => f(input(d), o);
  module.exports[n] = (d, o, cb) => { if (typeof o === 'function') { cb = o; o = {}; } let v; try { v = f(input(d), o); } catch (e) { process.nextTick(cb, e); return; } process.nextTick(cb, null, v); };
  const N = n[0].toUpperCase() + n.slice(1);
  module.exports[`create${N}`] = (o) => { const l = []; return new Transform({ transform(c, e, cb) { l.push(c); cb(); }, flush(cb) { try { cb(null, f(Buffer.concat(l), o)); } catch (e) { cb(e); } } }); };
}
)js"
