// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The plugin store (docs/plugins.md): github.com/InukaAsith/twindesk-plugins. Its index.json lists every plugin
// accepted there, with a SHA-256 for each download, and is signed with the store's Ed25519 key (index.json.sig).
// Nothing is installed unless the signature and the hash are right, so neither a changed file nor a redirected
// download runs. No account, nothing sent. Required only when the Plugins window or an update check needs it.
//
//   parseIndex(text, sig, key, minSerial) → index       throws when it isn't the store's, or is older than one seen
//   pick(index, system, arch, version) → [{id, …, version, url, sha256, size}]   the newest that fits here
//   fetchIndex({fetch, key, minSerial}), download({fetch, entry}) → Buffer
//   counts({fetch}) → {id: downloads}                   as they are now
//   picture({fetch, picture}) → 'data:…'                 one of a plugin's pictures, as the index has it
//   unzip(buf, dir)                                      a .tdplugin (a zip) into an empty folder
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const inflate = require('util').promisify(zlib.inflateRaw);
const M = require('./plugin-model.js');

const BASE = 'https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/';
const RELEASES = 'https://api.github.com/repos/InukaAsith/twindesk-plugins/releases';
// The store's public key (raw Ed25519, base64). Its private half signs the index in the store's own CI.
const KEY = 'KfZaWujx4+kQqRJvdWPVo6jbJOq1UCfZtaI1QNyfMGk=';

const MAX_INDEX = 2 * 1024 * 1024;
const MAX_PACKAGE = 100 * 1024 * 1024;
const MAX_UNPACKED = 300 * 1024 * 1024;
const MAX_FILES = 2000;

const publicKey = (raw) => crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(raw, 'base64').toString('base64url') }, format: 'jwk' });
const MAX_PICTURE = 4 * 1024 * 1024;
const PICTURE = /^media\/[a-z][a-z0-9-]{1,39}\/[\w-]+\.png$/;
const isIcon = (v) => typeof v === 'string' && v.length <= 24000 && /^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+=*$/.test(v); // shown as an image: no script in it runs
const isHttps = (u) => { try { return new URL(u).protocol === 'https:'; } catch (_) { return false; } };

function parseIndex(text, sig, key = KEY, minSerial = 0) {
  let ok = false;
  try { ok = crypto.verify(null, Buffer.from(text), publicKey(key), Buffer.from(String(sig).trim(), 'base64')); } catch (_) { /* no */ }
  if (!ok) throw new Error('The plugin list isn’t signed by TwinDesk');
  const v = JSON.parse(text);
  if (!v || v.format !== 1 || !Number.isSafeInteger(v.serial) || !Array.isArray(v.plugins)) throw new Error('The plugin list is damaged');
  if (v.serial < minSerial) throw new Error('The plugin list is older than the last one');
  return v;
}

function pick(index, system, arch, version) {
  const out = [];
  for (const p of index.plugins) {
    if (!p || !M.ID.test(p.id || '') || !Array.isArray(p.versions)) continue;
    let best = null;
    let anySystem = false;
    let min = ''; // the lowest TwinDesk one of its versions takes, when this one is too old for all
    let lacks = false;
    let late = false; // this TwinDesk is newer than a version of it takes
    for (const v of p.versions) {
      if (!v || !M.SEMVER.test(v.version || '') || !Array.isArray(v.files)) continue;
      const f = v.files.find((x) => x && (x.os === 'any' || x.os === system) && (x.arch === 'any' || x.arch === arch));
      if (!f || !isHttps(f.url) || !/^[0-9a-f]{64}$/.test(f.sha256 || '')) continue;
      anySystem = true;
      if (v.twindesk && !M.satisfies(version, v.twindesk)) {
        const first = M.from(v.twindesk);
        if (first && M.satisfies(version, `>=${first}`)) late = true; else if (first && (!min || !M.satisfies(first, `>=${min}`))) min = first;
        continue;
      }
      // It can't do without something this TwinDesk doesn't have.
      if ((v.api !== undefined && v.api !== M.API) || (Array.isArray(v.must) && v.must.some((c) => !Object.hasOwn(M.CAPS, c)))) { lacks = true; continue; }
      if (!best || M.compare(v.version, best.version) > 0) best = { version: v.version, notes: String(v.notes || '').slice(0, 2000), needs: (Array.isArray(v.needs) ? v.needs : []).filter((c) => Object.hasOwn(M.CAPS, c)), url: f.url, sha256: f.sha256, size: Number(f.size) || 0, date: /^\d{4}-\d\d-\d\d$/.test(v.date || '') ? v.date : '', systems: [...new Set(v.files.map((x) => x && x.os).filter((x) => x === 'any' || M.PLATFORMS.includes(x)))] };
    }
    out.push({
      id: p.id, name: String(p.name || p.id).slice(0, 60), description: String(p.description || '').slice(0, 300), author: String(p.author || '').slice(0, 100), license: String(p.license || '').slice(0, 40),
      homepage: isHttps(p.homepage) ? p.homepage : '', featured: p.featured === true, theme: p.theme === true,
      icon: isIcon(p.icon) ? p.icon : '', about: String(p.about || '').slice(0, 20000), pictures: (Array.isArray(p.pictures) ? p.pictures : []).filter((x) => x && PICTURE.test(x.file || '') && /^[0-9a-f]{64}$/.test(x.sha256 || '')).slice(0, 10).map((x) => ({ file: x.file, sha256: x.sha256, text: String(x.text || '').slice(0, 200) })),
      ...(Number.isSafeInteger(p.downloads) && p.downloads >= 0 ? { downloads: p.downloads } : {}), // a list without them: none shown
      ...(best || { version: '', why: !anySystem ? 'system' : late && !min && !lacks ? 'old' : 'newer', min }),
    });
  }
  return out;
}

async function get(fetch, url, max, ms) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), cache: 'no-store', credentials: 'omit' });
  if (!r.ok) throw new Error(`The plugin store answered ${r.status}`);
  const parts = [];
  let size = 0;
  for await (const c of r.body) {
    size += c.length;
    if (size > max) throw new Error('The download is too large');
    parts.push(Buffer.from(c));
  }
  return Buffer.concat(parts);
}

async function fetchIndex({ fetch, base = BASE, key = KEY, minSerial = 0 }) {
  const [text, sig] = await Promise.all([get(fetch, base + 'index.json', MAX_INDEX, 20000), get(fetch, base + 'index.json.sig', 1024, 20000)]);
  return parseIndex(text.toString('utf8'), sig.toString('utf8'), key, minSerial);
}

// How often each plugin was downloaded, now: the index has the numbers of the day it was made (the same sum:
// the store's tools/build.js). {id: count}; only shown, never trusted for anything.
async function counts({ fetch, url = RELEASES }) {
  const out = {};
  for (let page = 1; page <= 5; page++) {
    const got = JSON.parse((await get(fetch, `${url}?per_page=100&page=${page}`, MAX_INDEX, 15000)).toString('utf8'));
    if (!Array.isArray(got)) break;
    for (const r of got) {
      const m = /^([a-z][a-z0-9-]{1,39})-\d+\.\d+\.\d+/.exec((r && r.tag_name) || '');
      if (m) for (const a of Array.isArray(r.assets) ? r.assets : []) if (Number.isSafeInteger(a.download_count) && a.download_count > 0) out[m[1]] = (Object.hasOwn(out, m[1]) ? out[m[1]] : 0) + a.download_count;
    }
    if (got.length < 100) break;
  }
  return out;
}

async function download({ fetch, entry }) {
  const buf = await get(fetch, entry.url, MAX_PACKAGE, 10 * 60 * 1000);
  if (crypto.createHash('sha256').update(buf).digest('hex') !== entry.sha256) throw new Error('The download doesn’t match the plugin store');
  return buf;
}

async function picture({ fetch, base = BASE, picture: p }) {
  const buf = await get(fetch, base + p.file, MAX_PICTURE, 30000);
  if (crypto.createHash('sha256').update(buf).digest('hex') !== p.sha256) throw new Error('The picture doesn’t match the plugin store');
  return 'data:image/png;base64,' + buf.toString('base64');
}

// Stored and deflated files only, each inside dir; no links. Files under bin/ may run. Written without holding up the
// main process, which the mouse and keyboard go through: an antivirus may take its time over each new file.
async function unzip(buf, dir) {
  const bad = () => { throw new Error('The plugin’s file is damaged'); };
  let end = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 65535; i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) bad();
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  if (count > MAX_FILES) bad();
  let total = 0;
  const seen = new Set();
  for (let n = 0; n < count; n++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) bad();
    const method = buf.readUInt16LE(at + 10);
    const crc = buf.readUInt32LE(at + 16);
    const csize = buf.readUInt32LE(at + 20);
    const usize = buf.readUInt32LE(at + 24);
    const nlen = buf.readUInt16LE(at + 28);
    const local = buf.readUInt32LE(at + 42);
    const mode = buf.readUInt32LE(at + 38) >>> 16;
    const name = buf.toString('utf8', at + 46, at + 46 + nlen);
    at += 46 + nlen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    if ((mode & 0o170000) === 0o120000) bad(); // a link
    if (name.endsWith('/')) continue;
    const parts = name.split('/');
    // Names every system writes the same way: no drive, no "..", no Windows device, no trailing dot or space.
    if (parts.some((x) => !/^[\w@+-][\w@+. -]*$/.test(x) || /[. ]$/.test(x) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(x)) || name.length > 200 || seen.has(name.toLowerCase())) bad();
    seen.add(name.toLowerCase());
    total += usize;
    if (total > MAX_UNPACKED || local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) bad();
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (start + csize > buf.length) bad();
    const raw = buf.subarray(start, start + csize);
    let data;
    try { data = method === 0 ? raw : method === 8 ? await inflate(raw, { maxOutputLength: Math.max(1, usize) }) : bad(); } catch (_) { bad(); }
    if (data.length !== usize || zlib.crc32(data) !== crc) bad();
    const file = path.join(dir, ...parts);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(file, data, { flag: 'wx', mode: parts[0] === 'bin' ? 0o755 : 0o644 });
  }
}

module.exports = { BASE, KEY, publicKey, parseIndex, pick, fetchIndex, counts, download, picture, unzip };
