// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A picture's width and height from its first bytes, before anything decodes it. A picture from
// another device (a clipboard PNG, a notification or app icon, a phone's photo) can be a few KB that
// decode to gigabytes (a 50 000 × 50 000 PNG of one colour): Electron decodes in the main process, so
// one would stall or end TwinDesk. Each decode of such a picture goes through here with a pixel limit.
//   size(buf) → {w, h} | null (PNG, JPEG, GIF, WebP, BMP; null: not one of them or cut short)
//   fits(buf, maxPixels) → true when it's one of them and no bigger
//   fromBuffer(nativeImage, buf, maxPixels) / fromDataURL(nativeImage, url, maxPixels) → a NativeImage,
//     empty when it doesn't fit (callers already check isEmpty())
'use strict';

const PIXELS = {
  ICON: 1024 * 1024, // notification, app and Deck icons
  CLIP: 80e6, // a clipboard picture: a large screenshot or a 48 MP photo fits
  PHOTO: 120e6, // a phone's photo: 108 MP cameras
};

function size(buf) {
  if (!buf || buf.length < 24) return null;
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  // PNG: signature, then IHDR's width and height
  if (b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a && b.toString('latin1', 12, 16) === 'IHDR') {
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  }
  // GIF: logical screen size (each frame is within it)
  if (b.toString('latin1', 0, 4) === 'GIF8') return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  // BMP: the DIB header's size (at 14) says the layout. The 12-byte BITMAPCOREHEADER (OS/2) holds
  // width and height as uint16s; every later header holds int32s, a negative height meaning top-down.
  // A negative width is not a thing, so it isn't made positive: fits() then refuses it.
  if (b[0] === 0x42 && b[1] === 0x4d && b.length >= 26) {
    if (b.readUInt32LE(14) === 12) return { w: b.readUInt16LE(18), h: b.readUInt16LE(20) };
    return { w: b.readInt32LE(18), h: Math.abs(b.readInt32LE(22)) };
  }
  // WebP: VP8, VP8L or VP8X
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' && b.length >= 30) {
    const kind = b.toString('latin1', 12, 16);
    if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') { const v = b.readUInt32LE(21); return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 }; }
    if (kind === 'VP8X') return { w: b.readUIntLE(24, 3) + 1, h: b.readUIntLE(27, 3) + 1 };
    return null;
  }
  // JPEG: the first start-of-frame marker
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      if (len < 2) return null;
      i += 2 + len;
    }
    return null;
  }
  return null;
}

function fits(buf, maxPixels) {
  const s = size(buf);
  return !!s && s.w > 0 && s.h > 0 && s.w * s.h <= maxPixels;
}

function fromBuffer(nativeImage, buf, maxPixels) {
  return fits(buf, maxPixels) ? nativeImage.createFromBuffer(Buffer.isBuffer(buf) ? buf : Buffer.from(buf)) : nativeImage.createEmpty();
}

// A data: URL's picture (base64). Only its first bytes are decoded to read the size. A JPEG is
// the one format whose size can sit far in: its frame header follows the APP segments, and an
// ICC profile or XMP extension is split across several of them at up to 64 KB each, so when a
// JPEG's size isn't in the bytes decoded so far, more of them are decoded (doubling, so the
// re-decoding stays under twice the last head) until it is found or the URL runs out.
function fromDataURL(nativeImage, url, maxPixels) {
  const s = typeof url === 'string' ? url : '';
  const at = s.indexOf('base64,');
  if (!s.startsWith('data:image/') || at < 0) return nativeImage.createEmpty();
  const payload = s.slice(at + 7);
  for (let take = 262144; ; take = Math.min(payload.length, take * 2)) {
    const b64 = payload.slice(0, take).replace(/[^A-Za-z0-9+/]/g, '');
    const head = Buffer.from(b64.slice(0, b64.length - (b64.length % 4)), 'base64');
    if (fits(head, maxPixels)) return nativeImage.createFromDataURL(s);
    const jpeg = head.length >= 2 && head[0] === 0xff && head[1] === 0xd8;
    if (!jpeg || size(head) || take >= payload.length) return nativeImage.createEmpty();
  }
}

module.exports = { size, fits, fromBuffer, fromDataURL, PIXELS };
