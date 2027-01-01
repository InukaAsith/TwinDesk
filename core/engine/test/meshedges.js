// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's shared/mesh-edges.js against meshedges.cpp: devices that come, go, are linked through others, run an older TwinDesk, tell
// their switches (also nonsense), and change each other's from the matrix. node meshedges.js <meshedges-test> [seed] [scripts]
'use strict';
const assert = require('assert'), cp = require('child_process'), path = require('path');
const { meshEdges } = require(path.join(__dirname, '../../../shared/mesh-edges.js'));
const [program, seed0 = Date.now() % 1e6, count = 300] = process.argv.slice(2);
let s = 0;
const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 8) / 0x1000000, int = (n) => Math.floor(rnd() * n), pick = (l) => l[int(l.length)], chance = (p) => rnd() < p;
const KEYS = ['clipboard', 'notifs', 'files', 'cursor'], IDS = ['me', 'a', 'b', 'c', 'a-long-id-of-a-device', 'é🙂'];

function script() {
  const env = { devices: IDS.slice(1).map((id) => ({ id, name: chance(0.8) ? 'N ' + id : '', os: pick(['mac', 'win', 'linux', 'android', '']), up: chance(0.5), far: chance(0.3), mesh: chance(0.8) })), consent: {}, selected: '' };
  const features = KEYS.filter(() => chance(0.8)).map((key) => ({ key, out: chance(0.85), in: chance(0.85) }));
  const steps = [];
  let now = 1e12, seq = {};
  const change = () => {
    for (const d of env.devices) { if (chance(0.15)) d.up = !d.up; if (chance(0.1)) d.far = !d.far; }
    const up = env.devices.filter((d) => d.up).map((d) => d.id);
    if (!up.includes(env.selected) || chance(0.1)) env.selected = up.length && chance(0.8) ? pick(up) : '';
    for (const id of ['', ...IDS.slice(1)]) for (const f of KEYS) for (const dir of ['out', 'in']) if (chance(0.15)) env.consent[`${id}/${f}/${dir}`] = chance(0.6);
  };
  const step = (o) => { now += int(chance(0.1) ? 90000 : 3000); steps.push({ ...o, now, env: structuredClone(env) }); };
  change(); step({ op: 'new', features });
  for (let k = 0; k < 40; k++) {
    if (chance(0.5)) change();
    const w = rnd(), way = () => (chance(0.9) ? chance(0.6) : pick([null, 1, 'yes', undefined]));
    if (w < 0.25) step({ op: 'tick' });
    else if (w < 0.3) step({ op: 'welcome' });
    else if (w < 0.6) {
      const o = pick(IDS), pairs = {}, open = {};
      for (const id of IDS) if (id !== o && chance(0.8)) { pairs[id] = {}; for (const f of KEYS) if (chance(0.8)) pairs[id][f] = chance(0.95) ? { out: way(), in: way() } : pick([null, 5, 'x']); }
      if (chance(0.8)) open.notifs = chance(0.95) ? { out: way(), in: way() } : null;
      const m = { t: 'mesh.edges', pairs: chance(0.95) ? pairs : pick([null, 7]), up: chance(0.95) ? IDS.filter((x) => x !== o && chance(0.5)) : 'x', open: chance(0.95) ? open : null, selected: chance(0.7) ? pick(IDS) : pick(['', 5]) };
      if (chance(0.95)) Object.assign(m, { o, s: (seq[o] = (seq[o] || 100) + (chance(0.9) ? 1 : 0)), d: IDS.filter(() => chance(0.4)), h: int(3) });
      step({ op: 'message', from: pick(IDS.slice(1)), m });
    } else if (w < 0.75) step({ op: 'message', from: pick(IDS.slice(1)), m: { t: 'mesh.cell', peer: chance(0.9) ? pick(IDS) : pick(['', 5, 'x'.repeat(70)]), key: chance(0.85) ? 'notifs' : pick(['clipboard', 'none', 3]), dir: chance(0.95) ? pick(['out', 'in']) : 'up', on: chance(0.95) ? chance(0.5) : 1 } });
    else step({ op: 'set', from: pick(IDS), to: pick(IDS), key: chance(0.9) ? 'notifs' : pick(KEYS), on: chance(0.5) });
  }
  return JSON.parse(JSON.stringify(steps));
}

function today(steps) {
  const out = [], real = Date.now;
  let env, e, log = [], now, on, peer;
  const ids = (f) => env.devices.filter(f).map((d) => d.id), up = () => ids((d) => d.up);
  Date.now = () => now;
  try {
    for (const m of steps) {
      env = m.env; now = m.now;
      const device = (id) => env.devices.find((d) => d.id === id) || {};
      let back = null;
      if (m.op === 'new') {
        on = {};
        const flat = (f, dir) => env.consent[`/${f}/${dir}`] === true;
        e = meshEdges({
          bus: { on: (t, fn) => { on[t] = fn; }, onPeer: (_w, fn) => { peer = fn; }, connectedIds: up, send: (id, x) => log.push(['send', id, x]) },
          mesh: { peers: () => env.devices.filter((d) => d.up).map((d) => ({ ...d, send: (x) => (log.push(['send', d.id, x]), true) })), known: () => env.devices.filter((d) => d.up || d.far) },
          selfId: 'me', features: m.features.map((f) => ({ key: f.key, dirs: { out: f.out, in: f.in } })),
          consent: { get: (id, f, dir) => (!id || id === env.selected ? flat(f, dir) : env.consent[`${id}/${f}/${dir}`] === true), flat, selectedId: () => env.selected || null, set: (id, f, dir, x) => { log.push(['set', id, f, dir, x]); env.consent[`${id}/${f}/${dir}`] = x; } },
          names: (id) => (id === 'me' ? 'Me' : envName(id)), os: (id) => (id === 'me' ? 'linux' : envOs(id)), connected: (id) => up().includes(id),
        });
      } else if (m.op === 'message') on[m.m.t](m.m, m.from);
      else if (m.op === 'welcome') peer();
      else if (m.op === 'tick') e.tick();
      else back = e.setCell(m.from, m.to, m.key, m.on);
      void device;
      out.push(JSON.parse(JSON.stringify({ log, back, view: e.view() }))); log = [];
    }
  } finally { Date.now = real; }
  return out;
  function envName(id) { return (env.devices.find((d) => d.id === id) || {}).name || ''; }
  function envOs(id) { return (env.devices.find((d) => d.id === id) || {}).os || ''; }
}

let steps = 0;
for (let k = 0; k < Number(count); k++) {
  const seed = Number(seed0) + k;
  s = seed * 7919 + 1;
  const l = script(), want = today(structuredClone(l));
  const p = cp.spawnSync(program, { input: l.map((x) => JSON.stringify(x)).join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 28 });
  const got = p.stdout.trim().split('\n').map((x) => JSON.parse(x));
  want.forEach((w, n) => { try { assert.deepStrictEqual(got[n], w); } catch (e) { console.log(`seed ${seed}, step ${n}:`, JSON.stringify(l[n]).slice(0, 1500)); console.log(e.message.slice(0, 3000)); process.exit(1); } });
  assert.strictEqual(p.status, 0, p.stderr);
  steps += l.length;
}
console.log(`meshedges: ${steps} steps in ${count} scripts, as today (seed ${seed0})`);
