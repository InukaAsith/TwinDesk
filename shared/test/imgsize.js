// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/imgsize.js: a picture's size from its header (PNG, JPEG, GIF, WebP, BMP), and a picture from
// another device with too many pixels is never handed to the decoder.
// Run: node shared/test/imgsize.js
'use strict';

const assert = require('assert');
const zlib = require('zlib');
const Img = require('../imgsize.js');

const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
const chunk = (type, data) => {
  const t = Buffer.from(type, 'latin1');
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); t.copy(out, 4); data.copy(out, 8);
  out.writeUInt32BE(crc(Buffer.concat([t, data])), 8 + data.length);
  return out;
};
const png = (w, h) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc(1))), chunk('IEND', Buffer.alloc(0))]);
};

assert.deepStrictEqual(Img.size(png(640, 480)), { w: 640, h: 480 });
// A few dozen bytes that would decode to 2.5 GB: refused before decoding.
const bomb = png(50000, 50000);
assert.ok(bomb.length < 100);
assert.strictEqual(Img.fits(bomb, Img.PIXELS.CLIP), false);
assert.strictEqual(Img.fits(png(4000, 3000), Img.PIXELS.CLIP), true);
assert.strictEqual(Img.fits(png(2048, 2048), Img.PIXELS.ICON), false, 'an icon is small');

// JPEG: past an APP1 segment to the frame header.
const jpeg = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10]), Buffer.alloc(14),
  Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x0b, 0xb8, 0x0f, 0xa0]), Buffer.alloc(16),
]);
assert.deepStrictEqual(Img.size(jpeg), { w: 4000, h: 3000 });
// GIF, BMP, WebP (VP8X)
const gif = Buffer.alloc(30); gif.write('GIF89a', 0, 'latin1'); gif.writeUInt16LE(320, 6); gif.writeUInt16LE(200, 8);
assert.deepStrictEqual(Img.size(gif), { w: 320, h: 200 });
const bmp = Buffer.alloc(30); bmp.write('BM', 0, 'latin1'); bmp.writeUInt32LE(40, 14); bmp.writeInt32LE(100, 18); bmp.writeInt32LE(-50, 22);
assert.deepStrictEqual(Img.size(bmp), { w: 100, h: 50 }, 'a negative height is a top-down BMP');
// The 12-byte BITMAPCOREHEADER (OS/2): width and height are uint16s, not int32s.
const core = Buffer.alloc(26);
core.write('BM', 0, 'latin1'); core.writeUInt32LE(26, 2); core.writeUInt32LE(26, 10);
core.writeUInt32LE(12, 14); core.writeUInt16LE(640, 18); core.writeUInt16LE(480, 20);
core.writeUInt16LE(1, 22); core.writeUInt16LE(24, 24);
assert.deepStrictEqual(Img.size(core), { w: 640, h: 480 });
assert.strictEqual(Img.fits(core, Img.PIXELS.ICON), true, 'a small core-header BMP is not a bomb');
// A negative width is invalid, not a size to make positive.
const negBmp = Buffer.alloc(30); negBmp.write('BM', 0, 'latin1'); negBmp.writeUInt32LE(40, 14); negBmp.writeInt32LE(-100, 18); negBmp.writeInt32LE(50, 22);
assert.strictEqual(Img.fits(negBmp, Img.PIXELS.CLIP), false);
const webp = Buffer.alloc(32); webp.write('RIFF', 0, 'latin1'); webp.write('WEBPVP8X', 8, 'latin1'); webp.writeUIntLE(1919, 24, 3); webp.writeUIntLE(1079, 27, 3);
assert.deepStrictEqual(Img.size(webp), { w: 1920, h: 1080 });
// Not a picture, or cut short
assert.strictEqual(Img.size(Buffer.alloc(100)), null);
assert.strictEqual(Img.fits(Buffer.from([0xff, 0xd8, 0xff]), 1e9), false);

// The decoder is only called for a picture that fits.
let decoded = 0;
const ni = { createFromBuffer: () => { decoded++; return { isEmpty: () => false }; }, createFromDataURL: () => { decoded++; return { isEmpty: () => false }; }, createEmpty: () => ({ isEmpty: () => true }) };
assert.strictEqual(Img.fromBuffer(ni, bomb, Img.PIXELS.CLIP).isEmpty(), true);
assert.strictEqual(Img.fromDataURL(ni, 'data:image/png;base64,' + bomb.toString('base64'), Img.PIXELS.ICON).isEmpty(), true);
assert.strictEqual(Img.fromDataURL(ni, 'javascript:alert(1)', Img.PIXELS.ICON).isEmpty(), true);
assert.strictEqual(decoded, 0);
assert.strictEqual(Img.fromDataURL(ni, 'data:image/png;base64,' + png(64, 64).toString('base64'), Img.PIXELS.ICON).isEmpty(), false);
assert.strictEqual(decoded, 1);

// A JPEG's frame header can sit past several full-size APP segments (an ICC profile or XMP
// extension is split across them, each at most 64 KB): as a data: URL its size is still read,
// and a bomb behind the same segments is still refused before decoding.
const app = () => { const b = Buffer.alloc(2 + 65535); b[0] = 0xff; b[1] = 0xe2; b.writeUInt16BE(65535, 2); return b; };
const frame = (w, h) => { const b = Buffer.alloc(19); b[0] = 0xff; b[1] = 0xc0; b.writeUInt16BE(17, 2); b[4] = 8; b.writeUInt16BE(h, 5); b.writeUInt16BE(w, 7); return b; };
const lateJpeg = (w, h) => Buffer.concat([Buffer.from([0xff, 0xd8]), app(), app(), app(), app(), frame(w, h)]);
assert.deepStrictEqual(Img.size(lateJpeg(4000, 3000)), { w: 4000, h: 3000 });
assert.strictEqual(Img.fromDataURL(ni, 'data:image/jpeg;base64,' + lateJpeg(4000, 3000).toString('base64'), Img.PIXELS.PHOTO).isEmpty(), false, 'a JPEG size past large APP segments is read');
assert.strictEqual(decoded, 2);
assert.strictEqual(Img.fromDataURL(ni, 'data:image/jpeg;base64,' + lateJpeg(50000, 50000).toString('base64'), Img.PIXELS.PHOTO).isEmpty(), true, 'a bomb past large APP segments is refused');
assert.strictEqual(decoded, 2);

console.log('imgsize: ok');
