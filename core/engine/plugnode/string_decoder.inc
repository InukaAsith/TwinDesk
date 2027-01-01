R"js(const { Buffer } = require('buffer');
class StringDecoder {
  constructor(e = 'utf8') { this.encoding = String(e).toLowerCase().replace('utf-8', 'utf8'); this.left = Buffer.alloc(0); }
  write(b) {
    if (typeof b === 'string') return b;
    b = this.left.length ? Buffer.concat([this.left, b]) : Buffer.from(b.buffer, b.byteOffset, b.byteLength);
    let k = b.length;
    if (this.encoding === 'utf8') {
      for (let n = 1; n <= Math.min(3, b.length); n++) { const c = b[b.length - n]; if ((c & 0xc0) === 0x80) continue; if (c >= 0xc0 && n < (c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : 2)) k = b.length - n; break; }
    } else if (/^(utf16le|utf-16le|ucs2|ucs-2)$/.test(this.encoding)) { k -= k % 2; if (k >= 2 && (b[k - 1] & 0xfc) === 0xd8) k -= 2; } else if (this.encoding.startsWith('base64')) k -= k % 3;
    this.left = Buffer.from(b.subarray(k));
    return b.toString(this.encoding, 0, k);
  }
  end(b) { const s = b ? this.write(b) : '', l = this.left; this.left = Buffer.alloc(0); return s + (l.length ? l.toString(this.encoding) : ''); }
}
module.exports = { StringDecoder };
)js"
