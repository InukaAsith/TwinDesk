// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// plugmodel.cpp and plugstore.cpp against shared/plugin-model.js and plugin-store.js: manifests, pages, lists and packages, good
// ones with something changed in them, the same to both. node plugmodel.js <program> [seed] [how many]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const M = require('../../../shared/plugin-model.js');
const S = require('../../../shared/plugin-store.js');

const seed = Number(process.argv[3]) || 1, many = Number(process.argv[4]) || 1500;
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const clone = (v) => JSON.parse(JSON.stringify(v));
const plain = (v) => JSON.parse(Buffer.from(JSON.stringify(v === undefined ? null : v)).toString()); // half a letter: as the C++ writes it

const png = 'data:image/png;base64,iVBORw0KGgo=', svg = 'data:image/svg+xml;base64,PHN2Zy8+';
const TEXT = ['', ' ', 'A', '  two words ', '\u00a0é\u3000', '💻'.repeat(30), 'x'.repeat(41), 'y'.repeat(350), '{me} {name}', '<b>', '0', '12', '0x1F', '1e3', ' -5 ', '.5', '5.', '1e400', 'page', 'peer', 'main.js', '../a.js', 'a//b.html', 'ui/a.html', 'M1 1h3z', '#fff', '#1D1d1f', '#ffffff', 'red;}', '>=3.4.2 <4', '<2', '>=1', '3.4', '1.0.0-beta.1', 'https://a.test/x', 'http://a.test', png, svg, 'good', 'glass', 'constructor', '__proto__'];
const junk = () => pick([null, true, false, 0, -1, 1.5, 1e9, 200, [], {}, [1], ['a', null], { a: 1 }, ...TEXT, ...TEXT]);

const night = { background: '#151517', card: '#202023', text: '#f4f4f5', accent: '#b5ead7', sidebar: '#1b1b1d', control: '#2a2a2e', muted: '#a8a8b0' };
const day = { background: '#F6F6F4', card: '#ffffff', text: '#1d1d1f', accent: '#1f7a55' };
const FULL = {
  id: 'demo', name: 'Demo', version: '1.0.0', main: 'main.js', engines: { api: 1, twindesk: '>=3.4.2 <4' }, platforms: ['mac', 'win', 'linux'], needs: ['peer', 'exec', 'page', 'peer'], wants: ['net', 'exec', 'later', 'screen'],
  description: 'What it does', author: 'A', license: 'MIT', homepage: 'https://a.test', page: { title: 'P', desc: 'd', html: 'ui/index.html' },
  phone: { title: 'Ph', desc: 'd', html: 'phone/index.html', uses: ['voice', 'notify', 'x', 'record'], away: true, scene: true },
  settings: [{ key: 'on', type: 'bool', label: 'On', default: true }, { key: 'name', type: 'text', max: 20, default: 'n' }, { key: 'size', type: 'number', min: 1, max: 9, default: 4 },
    { key: 'mode', type: 'choice', options: [{ value: 'a', label: 'A' }, { value: 'b' }], default: 'b' }, { key: 'c', type: 'color', options: [{ value: 'system', label: 'S' }, { value: '#FFFFFF', color: '#0a0a0a' }, { value: 'multi', colors: ['#ff0000', '#00FF00'] }], default: 'system' }],
  contributes: {
    pages: [{ id: 'main', title: 'Main', desc: 'd', icon: { line: 'M1 1h3z', fill: 'm2 2 1-1' }, color: '#112233', html: 'ui/a.html' }, { id: 'two', icon: 'files' }],
    cards: [{ id: 'c', page: 'general', tab: 'x', title: 'C' }], general: [{ id: 'g', title: 'G' }],
    themes: [{ id: 'night', name: 'Night', radius: 12, base: 'glass', light: day, dark: night, colors: ['#ffffff', '#000000', '#FF0000'], accents: [{ id: 'peach', name: 'Peach', light: '#B0561F', dark: '#ffccab' }] }],
  },
};
const b = { label: 'Go', op: 'go', args: { a: 1 }, primary: true, danger: true, confirm: ' Sure? ' };
const PAGE = [{ title: 'Card', note: { kind: 'good', text: 'fine' }, rows: [{ label: 'V', hint: 'h', value: 12.5, kind: 'warn', icon: png }, { label: 'B', button: b, buttons: [b, b], menu: [b, { op: '!' }] }, { label: 'S', setting: 'on', switch: { op: 'sw', value: true, disabled: true } },
  { select: { op: 'se', value: 2, options: [1, 'x', { value: 2, label: 'Two' }, null] }, pick: { op: 'p', value: 'b', options: [{ value: 'b', label: 'B', image: svg }, { value: 'c', image: 'x' }] } },
  { slider: { op: 'sl', min: 0, max: 10, step: 0.5, value: 40 }, input: { op: 'i', value: 5, placeholder: 'p', max: 20, password: true } }, { color: { op: 'c', value: '#FF00ff', options: [{ value: 'z', color: '#123456' }] }, keys: { op: 'k', value: 'Ctrl+K', any: true } }],
list: [{ label: 'one' }, { label: 'two', value: 0 }] }, { rows: [] }];
const sha = 'a'.repeat(64), icon = svg;
const INDEX = { format: 1, serial: 5, plugins: [{ id: 'demo', name: 'Demo', description: 'd', author: 'a', license: 'MIT', homepage: 'https://a.test', featured: true, theme: true, icon, about: 'text', downloads: 7,
  pictures: [{ file: 'media/demo/one-1.png', sha256: sha, text: 't' }, { file: 'media/demo/../x.png', sha256: sha }],
  versions: [{ version: '1.0.0', twindesk: '>=3.0', files: [{ os: 'any', arch: 'any', url: 'https://a.test/1', sha256: sha, size: 10 }], needs: ['peer', 'later'], date: '2026-01-02', notes: 'n' },
    { version: '1.2.0', twindesk: '>=3.9 <5', api: 1, must: ['peer'], files: [{ os: 'win', arch: 'x64', url: 'https://a.test/w', sha256: sha, size: '12' }, { os: 'mac', arch: 'arm64', url: 'https://a.test/m', sha256: sha }], needs: ['exec'] },
    { version: '2.0.0', twindesk: '>=4', must: ['later'], files: [{ os: 'any', arch: 'any', url: 'https://a.test/2', sha256: sha }] }] }, { id: 'other', versions: [] }] };

// One place somewhere in it, changed, taken out or said twice.
function change(v) {
  const spots = [];
  (function walk(o) { for (const k of Object.keys(o)) { spots.push([o, k]); if (o[k] && typeof o[k] === 'object') walk(o[k]); } })(v);
  if (!spots.length) return;
  const [o, k] = pick(spots);
  const how = r();
  if (how < 0.25) Array.isArray(o) ? o.splice(k, 1) : delete o[k];
  else if (how < 0.4 && Array.isArray(o)) for (let n = pick([1, 1, 6, 25]); n > 0; n--) o.push(clone(o[k]));
  else if (o !== Object.prototype) Object.defineProperty(o, k, { value: k === 'id' || k === 'key' ? pick(TEXT) : junk(), // today's takes true for an id
    enumerable: true, configurable: true, writable: true });
}
const made = (v, most = 4) => { const c = clone(v); for (let n = int(0, most); n > 0; n--) change(c); return c; };

const asks = [], want = [], say = (q, a) => { asks.push(q); want.push(a); };
const tried = (f) => { try { return f(); } catch (e) { return { why: e.message }; } };
const version = () => pick(['3.4.1', '3.4.2', '4.0.0', '3.9.0', '10.0.0', '4.0.0-beta.2', 'x', '']);

say(['caps'], Object.entries(M.CAPS).map(([id, c]) => [id, c.label, !!c.ask]));
const good = [];
for (let n = 0; n < many; n++) {
  const m = made(FULL);
  if (r() < 0.02) m.id = junk();
  const x = tried(() => M.manifest(m));
  say(['manifest', m], x.ok ? { m: x.m } : { why: x.why });
  if (x.ok) {
    good.push(x.m);
    const saved = made({ on: false, name: 'me', size: 7, mode: 'a', c: '#00FF00' }, 3), v = version(), sys = pick(['mac', 'win', 'linux']);
    say(['settings', x.m, saved], M.settings(x.m, saved));
    say(['fit', x.m, sys, v], M.fit(x.m, sys, v).why || '');
  }
  const p = made(PAGE, 6);
  say(['page', p], M.page(p));
  const o = r() < 0.3 ? junk() : pick([p[0], p[0] && p[0].rows]);
  say(['one', o === undefined ? null : o], M.one(o));
  const [x1, y1] = [version(), version()], range = pick(['>=3.4.2 <4', '<4', '>=3', ' >=3.4.2  <10.0 ', '=3', '>= 3', '3.4.2', '>=3 <4 <5', '>=3.4.2.1', '', '>=4.0.0-beta', '\u00a0>=3\t<9']);
  say(['compare', x1, y1], M.compare(x1, y1)), say(['satisfies', x1, range], M.satisfies(x1, range)), say(['from', range], M.from(range));
  const lines = Array.from({ length: int(0, 14) }, () => pick(['', '', '# Title', '**bold line**', '**bo*ld**', '## Install', '## Pictures ', '## Use', '### Sub', 'text', '![a](media/a.png)', '![a](b) ', '*caption*', '**not one**', 'é\u00a0', '- x\r']));
  const readme = (r() < 0.6 ? '# T\n\n**What**\n' : '') + lines.join(pick(['\n', '\n', '\r\n']));
  say(['about', readme], M.about(readme));
  const i = made(INDEX, 5);
  if (Array.isArray(i.plugins)) {
    const at = [pick(['mac', 'win', 'linux']), pick(['x64', 'arm64']), pick(['3.4.1', '3.9.1', '4.0.0', '5.1.0'])];
    let a; try { a = S.pick(i, ...at); } catch (_) { a = null; } // what today's falls over on, ours leaves out: a list signed by TwinDesk has none
    if (a) say(['pick', i, ...at], a);
  }
}

// The list's signature.
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const key = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
for (const [text, serial, off] of [[JSON.stringify(INDEX), 0, 0], [JSON.stringify(INDEX), 6, 0], [JSON.stringify(INDEX), 0, 1], ['{}', 0, 0], ['{"format":1,"serial":1.5,"plugins":[]}', 0, 0]]) {
  const sig = crypto.sign(null, Buffer.from(text), privateKey);
  if (off) sig[3] ^= 1;
  const b64 = sig.toString('base64') + '\n';
  say(['index', text, b64, key, serial], tried(() => S.parseIndex(text, b64, key, serial)));
}
say(['index', '{}', '', S.KEY, 0], tried(() => S.parseIndex('{}', '', S.KEY)));

(async () => {
  for (let n = 0; n < 60; n++) {
    const page = Array.from({ length: pick([3, 99]) }, () => made({ tag_name: pick(['demo-1.0.0', 'a-b-2-10.2.3', 'demo-1.0', 'x-1.0.0', 'Demo-1.0.0', 'ab-1.2.3-4.5.6']), assets: [{ download_count: int(0, 9) }, { download_count: 3 }] }, 1));
    const counts = await S.counts({ fetch: async () => ({ ok: true, body: [Buffer.from(JSON.stringify(page))] }) }).catch(() => null);
    if (counts) say(['count', page, {}], { counts, more: false });
  }

  // Packages: made here, some with a byte or a name that's wrong.
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'td-plug-')), dirs = [];
  const zip = (files) => {
    const parts = [], central = [];
    let at = 0;
    for (const f of files) {
      const raw = f.method === 0 ? f.data : zlib.deflateRawSync(f.data, { level: f.level, strategy: f.strategy }), name = Buffer.from(f.name);
      const h = Buffer.alloc(30), c = Buffer.alloc(46);
      h.writeUInt32LE(0x04034b50, 0), h.writeUInt16LE(f.method, 8), h.writeUInt16LE(name.length, 26);
      c.writeUInt32LE(0x02014b50, 0), c.writeUInt16LE(f.method, 10), c.writeUInt32LE(zlib.crc32(f.data), 16), c.writeUInt32LE(raw.length, 20), c.writeUInt32LE(f.size ?? f.data.length, 24), c.writeUInt16LE(name.length, 28), c.writeUInt32LE((f.mode << 16) >>> 0, 38), c.writeUInt32LE(at, 42);
      parts.push(h, name, raw), central.push(c, name), at += 30 + name.length + raw.length;
    }
    const dir = Buffer.concat(central), end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0), end.writeUInt16LE(files.length, 8), end.writeUInt16LE(files.length, 10), end.writeUInt32LE(dir.length, 12), end.writeUInt32LE(at, 16);
    return Buffer.concat([...parts, dir, end]);
  };
  const bytes = () => { const n = pick([0, 1, 5, 300, 5000, 70000]); return pick([() => Buffer.alloc(n, 97), () => Buffer.from(Array.from({ length: n }, () => int(0, 255))), () => Buffer.from('some words that come again '.repeat(n / 20 + 1).slice(0, n))])(); };
  const deflated = (d) => zlib.deflateRawSync(d, { level: int(0, 9), strategy: int(0, 4) });
  for (let n = 0; n < 150; n++) {
    const names = ['main.js', 'twindesk-plugin.json', 'ui/index.html', 'bin/tool', 'a/b/c d.txt', '@x/+y-z', 'dir/'];
    const files = names.filter(() => r() < 0.7).map((name) => ({ name, data: name.endsWith('/') ? Buffer.alloc(0) : bytes(), method: pick([0, 8, 8]), level: int(0, 9), strategy: int(0, 4), mode: 0o100644 }));
    if (r() < 0.4 && files.length) Object.assign(pick(files), pick([{ name: '../x' }, { name: '/x' }, { name: 'a\\b' }, { name: 'C:x' }, { name: 'CON.txt' }, { name: 'com1' }, { name: 'com1x' }, { name: 'a./b' }, { name: 'x ' }, { name: 'é' }, { name: '' }, { name: 'a//b' }, { name: 'MAIN.js' }, { name: '.hidden' }, { name: 'n'.repeat(201) }, { mode: 0o120777 }, { size: 1 }, { size: 80000 }, { method: 9 }, { name: 'a\0b' }]));
    const z = zip(files);
    if (r() < 0.3 && z.length) for (let k = int(1, 3); k > 0; k--) z[int(0, z.length - 1)] ^= 1 << int(0, 7);
    const buf = r() < 0.05 ? z.subarray(0, int(0, z.length)) : z;
    const mine = path.join(top, `c${n}`), theirs = path.join(top, `j${n}`);
    fs.mkdirSync(mine), fs.mkdirSync(theirs);
    let why = '';
    try { await S.unzip(buf, theirs); } catch (e) { why = e.code ? '*' : e.message.startsWith('The plugin') ? e.message : '*'; }
    say(['unzip', buf.toString('base64'), mine], why === '*' ? null : why), dirs.push([mine, theirs, why]);
    const d = bytes(), raw = deflated(d);
    if (r() < 0.5 && raw.length) raw[int(0, raw.length - 1)] ^= 1 << int(0, 7);
    let out; try { out = zlib.inflateRawSync(raw, { maxOutputLength: 100000 }).toString('base64'); } catch (_) { out = null; }
    say(['inflate', raw.toString('base64'), 100000], out);
  }

  const run = cp.spawnSync(process.argv[2], [], { input: asks.map((q) => JSON.stringify(q)).join('\n') + '\n', maxBuffer: 1 << 30 });
  assert.strictEqual(run.status, 0, run.stderr.toString());
  const got = run.stdout.toString().split('\n');
  let bad = 0;
  const told = {};
  for (let k = 0; k < asks.length; k++) {
    if (asks[k][0] === 'unzip' && want[k] === null && got[k] !== '""') continue; // the disk's own words
    try { assert.deepStrictEqual(JSON.parse(got[k]), plain(want[k])); } catch (e) {
      bad++;
      if ((told[asks[k][0]] = (told[asks[k][0]] || 0) + 1) > 2) continue;
      console.error(`seed ${seed}, ${asks[k][0]}: ${JSON.stringify(asks[k]).slice(0, 1500)}\n${e.message.slice(0, 900)}`);
    }
  }
  const tree = (d) => fs.readdirSync(d, { recursive: true }).sort().map((f) => { const st = fs.statSync(path.join(d, f)); return [f, st.isDirectory() ? '' : fs.readFileSync(path.join(d, f)).toString('base64'), process.platform === 'win32' ? 0 : st.mode & 0o100]; });
  for (const [a, c, why] of dirs) if (!why) assert.deepStrictEqual(tree(a), tree(c));
  fs.rmSync(top, { recursive: true, force: true });
  if (bad) process.exit(1);
  const kinds = {};
  for (const q of asks) kinds[q[0]] = (kinds[q[0]] || 0) + 1;
  console.log(`plugins, seed ${seed}: ${asks.length} answers the same (${good.length} good manifests of ${kinds.manifest}, ${kinds.pick} lists, ${dirs.filter((d) => !d[2]).length} good packages of ${dirs.length})`);
})().catch((e) => { console.error(e); process.exit(1); });
