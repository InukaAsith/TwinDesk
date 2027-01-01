// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mirrorsave.cpp and androidfull.cpp against shared/mirror-save.js and shared/androidfull.js: the same screenshots, recordings and downloads,
// each into a folder of its own; then what's in the two folders.
// node phonesave.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const [bin, count = '100', seed = '1'] = process.argv.slice(2);
const { r, pick, chance } = require('./fakenet.js').random(seed);
const int = (n) => Math.floor(r() * n);
const ROOT = path.join(__dirname, '../../..');
const { MirrorSave } = require(path.join(ROOT, 'shared/mirror-save.js'));
const die = (...l) => { console.error(...l); process.exit(1); };
const tick = () => new Promise((ok) => setTimeout(ok, 0));
console.log = ((log) => (...l) => (String(l[0]).startsWith('phonesave') ? log(...l) : 0))(console.log);

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-save-')));
const homes = ['js', 'cp'].map((n) => path.join(base, n)); // names of the same length
const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
const plain = (x) => JSON.parse(JSON.stringify(x));
const { swap: swapped } = require('./paths.js');
const clean = (x) => swapped(swapped(JSON.stringify(x), homes[0], '~'), homes[1], '~').replace(/\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d/g, 'then').replace(/ENOTDIR: not a directory/g, 'ENOTDIR').replace(/EEXIST: file already exists/g, 'ENOTDIR');
function look(at) {
  const o = [];
  const walk = (d) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) { o.push(path.relative(at, p)); walk(p); } else o.push(`${path.relative(at, p).replace(/\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d( \d+)?/, 'then').replace(/\.\d+\.\d+\.part/, '.N.part')} ${crypto.createHash('md5').update(fs.readFileSync(p)).digest('hex')}`); } };
  walk(at);
  return JSON.stringify(o.sort());
}
let trail = [], steps = 0;
let apart = false; // a file was begun as a second went by: the two may have it under another second, and so under another number
const named = (x) => (apart ? x.replace(/then \d+(?=\.)/g, 'then') : x);
const second = () => Math.floor(Date.now() / 1000);
const both = async (say, s, there = s, at = second()) => { // at: before today's did it
  steps++;
  trail.push(s);
  child.stdin.write(JSON.stringify(there) + '\n');
  await tick(); await tick();
  const l = await lines.next();
  if (l.done) die('the program ended');
  if (['begin', 'shot'].includes(s[0]) && second() !== at) apart = true;
  const a = named(clean(say())), b = named(clean(JSON.parse(l.value)));
  if (a !== b) die(`different (seed ${seed}):\n js  ${a}\n c++ ${b}\n${trail.slice(-8).map((x) => JSON.stringify(x).slice(0, 300)).join('\n')}`);
};
const same = () => { if (look(homes[0]) !== look(homes[1])) die(`different folders (seed ${seed}):\n js  ${look(homes[0])}\n c++ ${look(homes[1])}\n${trail.slice(-10).map((x) => JSON.stringify(x).slice(0, 300)).join('\n')}`); };
const fresh = () => { for (const h of homes) { fs.rmSync(h, { recursive: true, force: true }); fs.mkdirSync(h); } trail = []; apart = false; };

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
async function saves() {
  fresh();
  if (chance(0.15)) for (const h of homes) { fs.writeFileSync(path.join(h, 'Pictures'), 'a file'); fs.writeFileSync(path.join(h, 'Videos'), 'a file'); } // nothing can be made in there
  let said = [];
  const name = pick(['POCO F5', 'Phone', 'Ärger']);
  const js = new MirrorSave({
    electron: {
      app: { getPath: (k) => path.join(homes[0], k === 'pictures' ? 'Pictures' : 'Videos') }, shell: { showItemInFolder: (f) => said.push(['reveal', f]) }, clipboard: { },
      nativeImage: { createFromBuffer: (b) => ({ isEmpty: () => b.length < 24 || !b.readUInt32BE(16) || b.toString('latin1', 12, 16) !== 'IHDR', getSize: () => ({ width: 1, height: 1 }), b }) },
    },
    popup: (t, v) => said.push(['popup', t, v || null]), name: () => name,
  });
  const copy = (b) => said.push(['copy', crypto.createHash('sha256').update(b).digest('hex')]);
  js.e.clipboard.writeImage = () => {}; js.e.clipboard.write = () => {}; js.e.clipboard.writeBuffer = () => {};
  const step = async (s) => {
    said = [];
    const [w, a, b, c] = s, at = Math.floor((Date.now() - 20) / 1000); // ours reads a clock that may be a few ms behind
    if (w === 'shot') { const buf = Buffer.from(a, 'hex'), n = said.length; js.handle(1, { t: 'shot', save: true, png: new Uint8Array(buf) }); if (said.length > n) { const l = said.splice(n); copy(buf); said.push(...l); } }
    else if (w === 'begin') js.handle(a, { t: 'rec', begin: true, id: b, ext: c });
    else if (w === 'part') js.handle(a, { t: 'rec', id: b, part: new Uint8Array(Buffer.from(c, 'hex')) });
    else if (w === 'end') js.handle(a, { t: 'rec', id: b, end: true });
    else if (w === 'closed') js.closed(a);
    await both(() => plain(said), s, s, at);
  };
  await both(() => [], ['save', homes[1], name]);
  for (let k = 5 + int(25); k > 0; k--) {
    const win = 1 + int(2), id = pick(['a', 'a', 'b']);
    await step(pick([
      () => ['shot', pick([PNG, PNG, PNG.subarray(0, 30), Buffer.alloc(100), Buffer.concat([PNG.subarray(0, 16), Buffer.alloc(8), PNG.subarray(24)])]).toString('hex')],
      () => ['begin', win, id, pick(['mp4', 'webm', 'x'])], () => ['begin', win, id, 'mp4'],
      () => ['part', win, id, crypto.createHash('md5').update(String(k)).digest('hex')], () => ['part', win, id, 'aabb'], () => ['part', win, id, ''],
      () => ['end', win, id], () => ['closed', win],
    ])());
    if (chance(0.3)) same();
  }
  for (const w of [1, 2]) await step(['closed', w]);
  await both(() => [], ['quit']);
  same();
}

async function fulls() {
  fresh();
  delete require.cache[require.resolve(path.join(ROOT, 'shared/androidfull.js'))];
  const { fullApk } = require(path.join(ROOT, 'shared/androidfull.js'));
  const version = pick(['1.2.3', '1.2.3', '1.2.3', '']), name = `TwinDesk-${version}-full.apk`;
  for (const h of homes) {
    fs.mkdirSync(path.join(h, 'dist')); fs.mkdirSync(path.join(h, 'cache'));
  }
  const put = (f, b, old) => homes.forEach((h) => { const p = path.join(h, f); fs.writeFileSync(p, b); if (old) fs.utimesSync(p, new Date(Date.now() - 7.2e6), new Date(Date.now() - 7.2e6)); });
  if (chance(0.1)) put('vendor.apk', 'here');
  if (chance(0.15)) { put('dist/TwinDesk-1.0-full.apk', 'a'); put('dist/TwinDesk-1.1-full.apk', 'b'); put('dist/TwinDesk-9.apk', 'c'); }
  if (chance(0.15)) put(`cache/${name}`, 'kept');
  if (chance(0.6)) { put('cache/TwinDesk-0.9-full.apk', 'old'); put('cache/TwinDesk-0.9-full.apk.1.2.part', 'old', true); put('cache/TwinDesk-0.8-full.apk.part', 'new'); put('cache/other.part', 'x', true); }
  const parts = Array.from({ length: 1 + int(5) }, () => 'apk'.repeat(1 + int(9))), all = parts.join(''), sum = crypto.createHash('sha256').update(all).digest('hex');
  const asset = { name: chance(0.9) ? name : 'x', size: chance(0.85) ? all.length : pick([0, 5]), browser_download_url: 'https://github.com/x.apk', ...(chance(0.7) ? { digest: pick([`sha256:${sum}`, `sha256:${sum}`, `SHA256:${sum.toUpperCase()}`, `sha256:${'0'.repeat(64)}`, 'md5:1']) } : {}) };
  const web = {
    release: { status: pick([200, 200, 200, 200, 200, 200, 404, 500, 403]), body: JSON.stringify(chance(0.95) ? { assets: [{ name: 'y' }, asset] } : {}) },
    file: { status: pick([200, 200, 200, 200, 404]), parts, length: chance(0.7) ? all.length : 0 },
  };
  let said = [];
  const waits = new Map();
  let waited = 0;
  const fetch = (url, o) => new Promise((ok) => {
    said.push(['fetch', url, Object.entries(o.headers).map(([k, v]) => `${k}: ${v};`).join('')]);
    waits.set(++waited, () => {
      const m = /^https:\/\/api/.test(url) ? web.release : web.file;
      let k = 0;
      ok({ status: m.status, ok: m.status === 200, json: async () => JSON.parse(m.body), headers: { get: () => (m.length ? String(m.length) : null) }, body: { getReader: () => ({ read: async () => (k < parts.length ? { done: false, value: Buffer.from(parts[k++]) } : { done: true }) }) } });
    });
  });
  const at = (h) => ({ vendor: path.join(h, 'vendor.apk'), dist: path.join(h, 'dist'), version, cache: path.join(h, 'cache') });
  const opts = { ...at(homes[0]), cacheDir: path.join(homes[0], 'cache'), fetch };
  await both(() => [], ['full', at(homes[0]), web], ['full', at(homes[1]), web]);
  let asked = 0;
  for (let k = 0; k < 6; k++) {
    said = [];
    let s;
    if (waits.size && (k > 1 || chance(0.6))) { const n = [...waits.keys()][0]; s = ['answer', n]; const fn = waits.get(n); waits.delete(n); fn(); }
    else { const n = ++asked; s = ['get', n]; fullApk({ ...opts, onProgress: (p) => said.push(['progress', n, p]) }).then((p) => said.push(['got', n, p, '']), (e) => said.push(['got', n, '', e.message])); }
    // The disk's answers, on both
    const coming = () => said.some((x) => x[0] === 'progress' && !said.some((y) => y[0] === 'got' && y[1] === x[1])); // it ends, well or not: a busy computer's disk takes a while
    for (let quiet = 0, was = -1, end = Date.now() + 5000; quiet < 6 || (coming() && Date.now() < end);) { await new Promise((ok) => setTimeout(ok, 2)); quiet = said.length === was ? quiet + 1 : 0; was = said.length; }
    await both(() => plain(said), s);
  }
  // Today's clears the old ones before the download, ours once it's there
  if (web.file.status === 200 && waits.size === 0 && fs.existsSync(path.join(homes[1], 'cache', name))) same();
}

(async () => {
  for (let n = 0; n < Number(count); n++) { await saves(); await fulls(); }
  child.stdin.end();
  await new Promise((ok) => child.on('close', (code) => (code ? die(`it ended with ${code}`) : ok())));
  fs.rmSync(base, { recursive: true, force: true });
  console.log(`phonesave: ${count} scenes of each the same, ${steps} steps (seed ${seed})`);
  process.exit(0);
})().catch((e) => die(e));
