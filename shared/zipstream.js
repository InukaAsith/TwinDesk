// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A folder as one ZIP file, written as it streams (Share by QR code, shared/qrshare.js): stored, not
// compressed (photos and videos don't shrink, and the phone's browser starts saving at once), names in
// UTF-8, ZIP64 where a file or the archive passes 4 GB. Links are skipped, never followed. A file that
// goes before it is listed is skipped; one that changes size or goes while it's read ends the stream
// with an error: the download fails and is started
// again, rather than a ZIP that holds half a file.
//   for await (const chunk of zipFolder(dir)) res.write(chunk);   // or Readable.from(zipFolder(dir))
//   listFolder(dir) → [{rel, abs, size, mtime, dir}]
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const zlib = require('zlib');

const MAX32 = 0xffffffff;
const MAX_ENTRIES = 200000; // a folder this big is refused rather than walked for ever

// CRC-32 (zlib.crc32 since Node 22; a table where it's missing).
let TABLE = null;
function crc32(buf, prev = 0) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf, prev);
  if (!TABLE) {
    TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; TABLE[n] = c >>> 0; }
  }
  let c = (prev ^ MAX32) >>> 0;
  for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ MAX32) >>> 0;
}

function dosTime(d) {
  const y = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

// Every file and folder under dir, folders first in each folder, links and the rest left out.
async function listFolder(dir) {
  const out = [];
  async function walk(abs, rel) {
    let ents;
    try { ents = await fsp.readdir(abs, { withFileTypes: true }); }
    catch (e) { if (rel && e && e.code === 'ENOENT') return; throw e; } // a subfolder that just went

    ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of ents) {
      if (out.length >= MAX_ENTRIES) throw new Error('too many files');
      const a = path.join(abs, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      let st;
      try { st = await fsp.lstat(a); }
      catch (e) { if (e && e.code === 'ENOENT') continue; throw e; } // vanished since the listing
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) { out.push({ rel: r, abs: a, size: 0, mtime: st.mtime, dir: true }); await walk(a, r); }
      else if (st.isFile()) out.push({ rel: r, abs: a, size: st.size, mtime: st.mtime, dir: false });
    }
  }
  await walk(dir, '');
  return out;
}

const u16 = (b, v, o) => b.writeUInt16LE(v & 0xffff, o);
const u32 = (b, v, o) => b.writeUInt32LE(v >>> 0, o);
const u64 = (b, v, o) => b.writeBigUInt64LE(BigInt(v), o);

// The ZIP's bytes, chunk by chunk. root: the name of the folder inside the ZIP ('' = its contents at the top).
async function* zipFolder(dir, { root = path.basename(dir), entries = null, signal = null } = {}) {
  const list = entries || await listFolder(dir);
  const central = [];
  let offset = 0;
  const prefix = root ? `${root.replace(/[\\/]/g, '_')}/` : '';
  for (const ent of list) {
    if (signal && signal.aborted) throw new Error('stopped');
    const name = Buffer.from(prefix + ent.rel + (ent.dir ? '/' : ''), 'utf8');
    const { time, date } = dosTime(ent.mtime || new Date());
    const big = !ent.dir && ent.size >= MAX32;
    const at = offset;
    // Local header: sizes known from stat; the CRC follows in the data descriptor (flag 3).
    const extra = big ? Buffer.alloc(20) : Buffer.alloc(0);
    if (big) { u16(extra, 0x0001, 0); u16(extra, 16, 2); u64(extra, ent.size, 4); u64(extra, ent.size, 12); }
    const h = Buffer.alloc(30);
    u32(h, 0x04034b50, 0); u16(h, big ? 45 : 20, 4); u16(h, ent.dir ? 0x0800 : 0x0808, 6); u16(h, 0, 8);
    u16(h, time, 10); u16(h, date, 12); u32(h, 0, 14);
    u32(h, big ? MAX32 : ent.size, 18); u32(h, big ? MAX32 : ent.size, 22);
    u16(h, name.length, 26); u16(h, extra.length, 28);
    yield Buffer.concat([h, name, extra]);
    offset += 30 + name.length + extra.length;
    let crc = 0;
    if (!ent.dir) {
      let got = 0;
      const fh = await fsp.open(ent.abs, 'r');
      try {
        const st = await fh.stat();
        if (st.size !== ent.size) throw new Error(`${ent.rel} changed while it was shared`);
        const buf = Buffer.allocUnsafe(1 << 20);
        for (;;) {
          if (signal && signal.aborted) throw new Error('stopped');
          const { bytesRead } = await fh.read(buf, 0, buf.length, got);
          if (!bytesRead) break;
          const chunk = Buffer.from(buf.subarray(0, bytesRead)); // a copy: buf is read into again
          crc = crc32(chunk, crc);
          got += bytesRead;
          if (got > ent.size) throw new Error(`${ent.rel} changed while it was shared`);
          yield chunk;
        }
      } finally { await fh.close(); }
      if (got !== ent.size) throw new Error(`${ent.rel} changed while it was shared`);
      offset += got;
      // Data descriptor: 64-bit sizes where the entry is ZIP64.
      const d = Buffer.alloc(big ? 24 : 16);
      u32(d, 0x08074b50, 0); u32(d, crc, 4);
      if (big) { u64(d, ent.size, 8); u64(d, ent.size, 16); } else { u32(d, ent.size, 8); u32(d, ent.size, 12); }
      yield d;
      offset += d.length;
    }
    central.push({ name, time, date, crc, size: ent.size, at, dir: ent.dir });
  }
  // Central directory.
  const cdAt = offset;
  for (const c of central) {
    const needSize = c.size >= MAX32;
    const needAt = c.at >= MAX32;
    const x = [];
    if (needSize) x.push(c.size, c.size);
    if (needAt) x.push(c.at);
    const extra = Buffer.alloc(x.length ? 4 + 8 * x.length : 0);
    if (x.length) { u16(extra, 0x0001, 0); u16(extra, 8 * x.length, 2); x.forEach((v, i) => u64(extra, v, 4 + 8 * i)); }
    const h = Buffer.alloc(46);
    u32(h, 0x02014b50, 0); u16(h, (3 << 8) | 45, 4); u16(h, x.length ? 45 : 20, 6);
    u16(h, c.dir ? 0x0800 : 0x0808, 8); u16(h, 0, 10); u16(h, c.time, 12); u16(h, c.date, 14);
    u32(h, c.crc, 16); u32(h, needSize ? MAX32 : c.size, 20); u32(h, needSize ? MAX32 : c.size, 24);
    u16(h, c.name.length, 28); u16(h, extra.length, 30); u16(h, 0, 32); u16(h, 0, 34); u16(h, 0, 36);
    u32(h, c.dir ? ((0o40755 << 16) | 0x10) : (0o100644 << 16), 38); u32(h, needAt ? MAX32 : c.at, 42);
    const rec = Buffer.concat([h, c.name, extra]);
    yield rec;
    offset += rec.length;
  }
  const cdSize = offset - cdAt;
  const zip64 = central.length >= 0xffff || cdAt >= MAX32 || cdSize >= MAX32;
  if (zip64) {
    const r = Buffer.alloc(56);
    u32(r, 0x06064b50, 0); u64(r, 44, 4); u16(r, 45, 12); u16(r, 45, 14); u32(r, 0, 16); u32(r, 0, 20);
    u64(r, central.length, 24); u64(r, central.length, 32); u64(r, cdSize, 40); u64(r, cdAt, 48);
    const l = Buffer.alloc(20);
    u32(l, 0x07064b50, 0); u32(l, 0, 4); u64(l, offset, 8); u32(l, 1, 16);
    yield Buffer.concat([r, l]);
  }
  const e = Buffer.alloc(22);
  u32(e, 0x06054b50, 0); u16(e, 0, 4); u16(e, 0, 6);
  u16(e, zip64 ? 0xffff : central.length, 8); u16(e, zip64 ? 0xffff : central.length, 10);
  u32(e, zip64 ? MAX32 : cdSize, 12); u32(e, zip64 ? MAX32 : cdAt, 16); u16(e, 0, 20);
  yield e;
}

// The ZIP's size before it's written (Content-Length), from the same list.
function zipSize(list, root) {
  const prefix = root ? Buffer.byteLength(`${root.replace(/[\\/]/g, '_')}/`) : 0;
  let n = 0; let cd = 0; let off = 0; let count = 0;
  for (const ent of list) {
    const name = prefix + Buffer.byteLength(ent.rel + (ent.dir ? '/' : ''));
    const big = !ent.dir && ent.size >= MAX32;
    const at = off;
    off += 30 + name + (big ? 20 : 0);
    if (!ent.dir) off += ent.size + (big ? 24 : 16);
    const x = (ent.size >= MAX32 ? 2 : 0) + (at >= MAX32 ? 1 : 0);
    cd += 46 + name + (x ? 4 + 8 * x : 0);
    count++;
  }
  n = off + cd;
  const zip64 = count >= 0xffff || off >= MAX32 || cd >= MAX32;
  return n + (zip64 ? 76 : 0) + 22;
}

module.exports = { zipFolder, listFolder, zipSize, crc32 };
