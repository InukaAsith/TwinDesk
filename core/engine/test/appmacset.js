// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Every switch of the Mac's pages in C++ against mac/ipc.js and mac/mesh/ipc.js: the same value to both, right or wrong, and the same settings after it.
//   node appmacset.js <appmacset-test> [times] [seed]
'use strict';
const assert = require('assert'), cp = require('child_process'), fs = require('fs'), Module = require('module'), os = require('os'), path = require('path');
const ROOT = path.join(__dirname, '../../..'), COUNT = Number(process.argv[3] || 40), SEED = Number(process.argv[4] || Date.now() % 1e6);
let n = SEED >>> 0;
const r = () => { n = (n + 0x6d2b79f5) >>> 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (l) => l[Math.floor(r() * l.length)];
const load = Module._load;
Module._load = (name, ...a) => (name === 'electron' ? { app: {}, ipcMain: { on() {}, handle() {} } } : load(name, ...a));
// What each part of the settings takes, from the file itself.
function schema(file) {
  const at = path.join(ROOT, file), m = new Module(at, module);
  m.filename = at, m.paths = Module._nodeModulePaths(path.dirname(at));
  m._compile(fs.readFileSync(at, 'utf8') + '\nmodule.exports.SCHEMA = SCHEMA;', at);
  return m.exports.SCHEMA;
}
const NAMES = { setPhone: 'phone', setMount: 'mount', setSharingOpts: 'sharing', setVirtual: 'virtual', setKvm: 'kvm', setTerminal: 'terminal', setFiles: 'files', setNotifs: 'notifs', setSmb: 'smb', setApps: 'apps', setReceive: 'receive',
  setPcApps: 'papps', setAudio: 'audio', setApp: 'app', setUpdates: 'updates', setKeys: 'keys', setClipboard: 'clipboard' };
const store = require('../../../mac/store.js'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'appmacset-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
store.init(dir);
const kept = (s) => { store.saveSettings(s); return JSON.parse(JSON.stringify(store.loadSettings())); };
const first = JSON.stringify(kept({}));
// Values a page sends: what the key takes, by trying what the files name, and the ends of a number's range.
const words = [...new Set([...['mac/ipc.js', 'mac/mesh/ipc.js'].map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('').matchAll(/'([\w+]{1,24})'/g)].map((m) => m[1]))];
const numbers = [0, 0.25, 0.3, 0.5, 0.875, 1, 1.5, 2, 2.345, 3, 3.5, 4, 8, 16, 20, 24, 30, 40, 50, 60, 64, 100, 120, 168, 250, 256, 400, 640, 1024, 1080, 1280, 1600, 1920, 2000, 2160, 3840, 10000, 47900];
const LONG = { routes: [{}, { b: [{ id: 'default', vol: 50, delay: 0 }] }], jumps: [{}, { b: 'Control+Alt+1' }], hidden: [[], ['com.a.b']], modMap: [{ on: true, keys: { ControlLeft: 'MetaLeft' } }], presets: [null], from: ['all', ['b']] };
function values(fn, key) {
  if (LONG[key]) return LONG[key];
  const of = (v) => { try { return fn(v); } catch { return undefined; } };
  if (of(true) === true && of(false) === false) return [true, false];
  return [...words, ...numbers].filter((v) => of(v) === v);
}
const asked = [], skipped = new Set();
for (const file of ['mac/ipc.js', 'mac/mesh/ipc.js']) {
  const all = schema(file);
  for (const [name, part] of Object.entries(NAMES)) for (const [key, fn] of Object.entries(all[part])) {
    const l = values(fn, key);
    if (!l.length) { skipped.add(`${part}.${key}`); continue; }
    for (let k = 0; k < Math.min(COUNT, l.length * 3); k++) {
      const v = k < l.length ? l[k] : pick(l), s = JSON.parse(first);
      s.kvm.jumps = {}; // none, in the app's: a file without them says the same
      if (r() < 0.5) s[part][key] = JSON.parse(JSON.stringify(fn(pick(l))));
      asked.push({ file, name, part, key, v, s });
    }
  }
}
{ // Stop quick flicks, on from the page: in the file
  const o = cp.spawnSync(process.argv[2], { input: JSON.stringify([JSON.parse(first), 'setKvm', { stopFlicks: true }]) + '\n' });
  assert.strictEqual(JSON.parse(o.stdout.toString()).kvm.stopFlicks, true, 'Stop quick flicks is kept');
}
const c = cp.spawnSync(process.argv[2], { input: asked.map((x) => JSON.stringify([x.s, x.name, { [x.key]: x.v }]) + '\n').join(''), maxBuffer: 1 << 30 });
assert.strictEqual(c.status, 0, String(c.stderr).slice(0, 2000));
const out = c.stdout.toString('utf8').split('\n'), bad = new Map();
asked.forEach((x, k) => {
  const fn = schemaOf(x.file)[x.part][x.key], s = JSON.parse(JSON.stringify(x.s));
  s[x.part][x.key] = fn(x.v);
  const want = kept(s), got = kept(JSON.parse(out[k]));
  want.kvm.stopFlicks = false; // Stop quick flicks: today's app has none
  for (const p of new Set([...Object.keys(want), ...Object.keys(got)])) {
    const a = JSON.stringify(got[p]), b = JSON.stringify(want[p]);
    try { assert.deepStrictEqual(got[p], want[p]); } catch { const w = `${x.name} ${x.part}.${x.key} → ${p}`; if (!bad.has(w)) bad.set(w, `${JSON.stringify(x.v)}: ${diff(got[p], want[p]) || `${a} for ${b}`}`); }
  }
});
function schemaOf(f) { return (schemaOf[f] ||= schema(f)); }
function diff(a, b) { return a && b && typeof a === 'object' && typeof b === 'object' ? [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => `${k} ${JSON.stringify(a[k])} for ${JSON.stringify(b[k])}`).join(', ') : ''; }
for (const [k, v] of bad) console.log(`FAIL ${k}: ${v}`);
if (bad.size) process.exit(1);
console.log(`appmacset: ${asked.length} changes the same, seed ${SEED}${skipped.size ? `; no values for ${[...skipped].join(' ')}` : ''}`);
