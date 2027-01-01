// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// presets.cpp against shared/{preset-input,key-presets,modmap}.js: made-up presets, the same keys to both, and what each
// pressed after every one. node presets.js <program> [seed]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const S = '../../../shared/';
const K = require(S + 'key-presets.js');
const M = require(S + 'modmap.js');
const { PresetInput } = require(S + 'preset-input.js');

const seed = Number(process.argv[3]) || 1;
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const some = (l, n) => [...l].sort(() => r() - 0.5).slice(0, n);

const FEW = ['C', 'V', '4', 'F8', 'Space', 'Fn', 'CapsLock', 'Tab', 'S'];
const chord = (l) => K.mods.filter((m) => l.includes(m)).join('+');
const from = () => { const n = r(), m = chord(some(K.mods, int(1, 2))); return n < 0.25 ? pick(K.modKeys) : n < 0.5 ? pick(FEW) : n < 0.75 ? `${m}+${pick(FEW)}` : n < 0.95 ? chord(some(K.mods, 2)) : pick(K.codes); };
const to = () => { const n = r(); return n < 0.45 ? pick(K.catalog) : n < 0.6 ? `key:${pick(K.modKeys)}` : n < 0.8 ? `key:${pick(FEW)}` : n < 0.95 ? `key:${chord(some(K.mods, int(1, 2)))}+${pick(FEW)}` : `key:${pick(K.codes)}`; };
const BAD = ['', '+', 'A+', '+A', 'Shift+Control+A', 'Control+Control+A', 'Control', 'key:Control+Shift', 'key:', 'KeyA', 'F21', 'Control+AltLeft', 'imes', 'x'.repeat(57), null, 5];
const NAMES = ['Office', 'É', '💻 desk', 'a'.repeat(20), 'a'.repeat(21), '💻'.repeat(10), '💻'.repeat(10) + 'a', ' x', 'x\u3000', '\ufeffx', 'a\tb', 'a\u202eb', 'a\u2069', 'a\u200ab', 'x\u0085', '', 'a\u007f', 7];
function profile(k) {
  const rules = new Map(Array.from({ length: pick([0, 3, 8, 16]) }, () => [from(), to()]));
  const p = { id: `p${k}`, name: r() < 0.2 ? pick(NAMES) : `Preset ${k}`, icon: int(0, 7), mods: r() < 0.7, explicitIME: r() < 0.5, rules: [...rules] };
  if (r() < 0.06) p.rules.push(r() < 0.5 && p.rules.length ? p.rules[0] : pick([[pick(BAD), 'ime'], ['A', pick(BAD)], ['A'], 'A', ['A', 'ime', 1]]));
  if (r() < 0.02) p.rules = pick([null, {}, K.codes.concat(K.codes.map((c) => 'Shift+' + c), K.codes.map((c) => 'Meta+' + c)).filter((c) => K.validKey(c)).slice(0, pick([256, 257])).map((c) => [c, 'none'])]);
  if (r() < 0.05) p[pick(['id', 'icon', 'mods', 'explicitIME'])] = pick(['base', 'p0', 'A', '', 'a'.repeat(40), 'a'.repeat(41), 8, -1, 1.5, null, 1]);
  return r() < 0.01 ? null : p;
}
const presets = () => { const n = pick([1, 2, 4, 4, r() < 0.1 ? 70 : 3]); return r() < 0.03 ? pick([null, {}, { profiles: {} }, 'x']) : { active: pick(['p0', 'p0', 'p0', 'p1', 'base', 'nobody', 5]), profiles: Array.from({ length: n }, (_, k) => profile(k)) }; };
const modMap = () => (r() < 0.05 ? pick([null, 'x', { on: 1, keys: [] }]) : { on: r() < 0.6, keys: Object.fromEntries(some([...K.modKeys, 'KeyA'], int(0, 5)).map((k) => [k, pick([...K.modKeys, k, 'KeyA', null])])) });

const KEYS = [...FEW.map(K.domCode), ...K.modKeys, ...K.modKeys, 'KeyD', 'Escape', 'F9'];
const lines = [], want = [];
let log = [], input = null, settings = null;
const done = (n) => (key, physical) => log.push(['recorded', n, key, physical]);
const DO = {
  new: (os) => { input = new PresetInput(os, (m) => log.push(['send', m]), () => log.push(['refresh'])); },
  clean: (a, b) => log.push(K.clean(a), M.clean(b), M.clean(b, true)),
  settings: (a, b) => { settings = { presets: K.clean(a), modMap: M.clean(b, true) }; },
  key: (...a) => { const k = input.key(a[0], a[1], settings, a[2], a[3]); log.push(k ? { output: k.output, mapped: !!k.mapped, managed: !!k.managed } : null); },
  interrupt: () => input.interrupt(),
  reset: (keep) => input.reset(keep),
  record: (on, n) => input.record(on ? done(n) : null),
};
const step = (...q) => { q = JSON.parse(JSON.stringify(q)); log = []; DO[q[0]](...q.slice(1)); lines.push(JSON.stringify(q)); want.push(JSON.stringify(log)); };
const seen = {};
const tally = () => { for (const l of log) if (l) { const w = Array.isArray(l) ? l[0] : l.mapped ? 'mapped' : 'key'; seen[w] = (seen[w] || 0) + 1; } };
for (let n = 0; n < 700; n++) {
  step('new', pick(['mac', 'win', 'linux']));
  step('clean', presets(), modMap());
  step('settings', presets(), modMap());
  const swap = r() < 0.4, phone = r() < 0.1;
  let down = [];
  for (let k = 0; k < 90; k++) {
    const x = r(), set = settings.presets, now = set && set.profiles.find((p) => p.id === set.active);
    if (r() < 0.12 && now && now.rules.length) { // one of its own shortcuts, pressed as a person does, one key at times too many
      const keys = pick(now.rules)[0].split('+').map((c) => (K.mods.includes(c) ? c + pick(['Left', 'Right']) : K.domCode(c)));
      if (r() < 0.15) keys.unshift(pick(K.modKeys));
      if (r() < 0.6) { for (const c of down) step('key', false, c, swap, phone), tally(); down = []; }
      for (const c of keys) if (!down.includes(c)) { step('key', true, c, swap, phone); tally(); down.push(c); }
      if (r() < 0.1) step('interrupt');
      for (const c of r() < 0.5 ? keys : keys.reverse()) { step('key', false, c, swap, phone); tally(); down = down.filter((d) => d !== c); }
      continue;
    }
    if (x < 0.02) step('interrupt');
    else if (x < 0.03) { step('reset', r() < 0.5); if (r() < 0.7) down = []; }
    else if (x < 0.06) step('record', r() < 0.8, k);
    else if (x < 0.07) step('settings', presets(), modMap());
    else if (x < 0.08) step('key', r() < 0.5, pick(['', 'a', 'Key A', 'A'.repeat(33), 'A'.repeat(32), 'É', '1A', 'Key+']), swap, phone);
    else if (x < 0.45 && down.length) { const c = down.splice(int(0, down.length - 1), 1)[0]; step('key', false, c, swap, phone); }
    else if (x < 0.5) step('key', false, pick(KEYS), swap, phone);
    else { const c = pick(down.length > 3 ? down : KEYS); if (!down.includes(c)) down.push(c); step('key', true, c, swap, phone); }
    tally();
  }
}
const run = cp.spawnSync(process.argv[2], { input: lines.join('\n') + '\n', maxBuffer: 1 << 30 });
const got = run.stdout.toString().split('\n');
const k = want.findIndex((w, i) => w !== got[i]);
if (k >= 0) {
  let was = k;
  while (!lines[was].startsWith('["settings"')) was--;
  console.log(`step ${k}, seed ${seed}: ${lines[k].slice(0, 1500)}\n  before it: ${lines.slice(Math.max(was + 1, k - 8), k).join(' ')}\n  with ${lines[was].slice(0, 1500)}\n  js  ${want[k].slice(0, 1200)}\n  c++ ${(got[k] || String(run.stderr)).slice(0, 1200)}`);
  process.exit(1);
}
assert.strictEqual(run.status, 0, String(run.stderr).slice(0, 3000));
console.log(`presets: ${want.length} steps the same (seed ${seed}): ${JSON.stringify(seen)}`);
