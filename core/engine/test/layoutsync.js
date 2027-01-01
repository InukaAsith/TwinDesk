// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// layoutsync.cpp against */mesh/layout-sync.js: made-up meshes, the same edits, messages and questions to both, one after another.
// node layoutsync.js <program> [seed]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const L = require('../../../shared/layout.js');
const SYNC = ['linux', 'windows', 'mac'].map((os) => require(`../../../${os}/mesh/layout-sync.js`));

const seed = Number(process.argv[3]) || 1;
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const some = (l, n) => [...l].sort(() => r() - 0.5).slice(0, n);
const IDS = ['pc', 'mac', 'tall', '7', '12', 'Z', 'é', '💻', 'phone', 'tab', 'k1', 'k2', 'k3'], START = 1000;
const SIZES = [[1920, 1080], [2560, 1440], [1080, 1920], [1440, 900], [412, 915], [3840, 2160], [16, 16384]];
const junk = () => pick([null, true, 'x', 1.5, -1, [], {}, [1], '']);
Date.now = () => START; // where a Pool counts from

function screens() {
  if (r() < 0.07) return pick([[], null, 'x', {}]);
  const out = [];
  let x = pick([0, 0, -1920, 100]), y = pick([0, 0, -1080]);
  for (let n = pick([1, 1, 2, 3, 9]); n > 0; n--) {
    const [w, h] = pick(SIZES);
    const d = { id: r() < 0.1 ? int(1, 3) : String(out.length + 1), x, y, w, h };
    if (r() < 0.6) d.name = pick(['DELL', 'É', '', 'n'.repeat(90)]);
    if (r() < 0.4) d.scale = pick([1, 1.25, 2, 0, 5, '2']);
    if (r() < 0.3) d.primary = pick([true, true, false, 1]);
    if (r() < 0.05) d[pick(['x', 'y', 'w', 'h', 'id'])] = pick([0.5, 40000, 15, null, 'i'.repeat(70), -40000]);
    out.push(d);
    if (r() < 0.02) out.push(junk());
    if (r() < 0.6) x += w; else y += h;
  }
  return out;
}
const sets = (ids) => { const o = {}; for (const id of ids) o[id] = screens(); return o; };
function layoutOf(ids) {
  const cells = {}, l = { rev: pick([0, 1, 2, 3, int(1, 30), -1, 1.5]), by: pick(IDS), cells };
  for (const id of ids) cells[id] = { x: int(-3, 3), y: int(-2, 2) };
  if (r() < 0.4) { l.world = {}; for (const id of ids) l.world[id] = { x: int(-4000, 4000), y: int(-3000, 3000), ...(r() < 0.3 ? { ox: pick([0, -1920]), oy: 0 } : {}) }; }
  if (r() < 0.2) l.skip = false;
  if (r() < 0.2) l.whole = some(ids, 2);
  if (r() < 0.05) cells[pick(['', 'new'])] = junk();
  if (r() < 0.04) l[pick(['rev', 'cells', 'world'])] = junk();
  return r() < 0.02 ? junk() : l;
}
// Cells that touch, so most of what comes is taken.
const good = (ids, rev) => { let l = L.normalize({ rev, by: pick(IDS), cells: {} }); l = { ...L.view(l, ids), rev }; if (r() < 0.3) l.skip = false; return l; };

const program = cp.spawnSync, scenes = 90;
let steps = 0, said = 0;
const lines = [], want = [];
for (let n = 0; n < scenes; n++) {
  const Sync = SYNC[n % 3], self = pick(IDS.slice(0, 8)), others = IDS.filter((x) => x !== self);
  const makeEnv = () => {
    const known = some(others, r() < 0.1 ? 12 : int(0, 5));
    if (r() < 0.1) known.push(self, '');
    const phones = IDS.filter((x) => ['phone', 'tab'].includes(x) || r() < 0.03);
    return { known, phones, drive: IDS.filter(() => r() < 0.8), online: IDS.filter(() => r() < 0.75), mine: screens(), phoneDisplays: r() < 0.5 ? sets(some(phones, 2)) : r() < 0.05 ? null : {}, peers: some(others, int(0, 3)) };
  };
  let env = makeEnv(), heard = [], sync = null, seq = START;
  const has = (what) => (id) => env[what].includes(id);
  const peer = (id) => ({ id, mesh: true, send: (m) => { heard.push(['send', id, m]); return true; } });
  const old = (id) => ({ id, mesh: false, send: () => { throw new Error('an old app was sent the map'); } });
  const mesh = { peers: () => [...env.peers.map(peer), old('old')], get: (id) => (env.peers.includes(id) ? peer(id) : id === 'old' ? old('old') : null) };
  const on = {};
  const bus = { on: (t, fn) => { on[t] = fn; }, onPeer: (e, fn) => { on[e] = fn; } };
  const step = (q, js) => {
    q = JSON.parse(JSON.stringify(q)); // as both get it
    const a = js(q), out = heard;
    heard = [];
    lines.push(JSON.stringify(q));
    want.push([n, q, JSON.stringify([a === undefined ? null : a, out, sync.state()])]);
    steps++, said += out.length;
  };
  const kept = pick([null, 0, 1]) === null ? null : sets(some(IDS, int(0, 5)));
  const stored = r() < 0.5 ? null : r() < 0.5 ? good([self, ...env.known], int(1, 5)) : layoutOf(some(IDS, 4));
  const edges = r() < 0.5 ? null : { left: pick(others), right: r() < 0.5 ? pick(others) : null, top: '', bottom: r() < 0.3 ? pick(others) : undefined };
  step({ op: 'new', self, start: START, stored, kept, edges, env }, (q) => {
    env = q.env;
    sync = new Sync({ bus, mesh, selfId: self, storage: { get: () => q.stored, set: (l) => heard.push(['store', l]) }, knownIds: () => env.known, canDrive: has('drive'), endsChain: has('phones'), online: has('online'),
      myDisplays: () => env.mine, displaysStorage: { get: () => q.kept, set: (d) => heard.push(['keep', JSON.parse(JSON.stringify(d))]) }, phoneDisplays: () => env.phoneDisplays, legacyEdges: () => q.edges, onChange: () => heard.push(['change']) });
  });
  const stamp = (m) => {
    const x = r();
    if (x < 0.1) return m; // without one, as an old app
    return { ...m, o: pick([...others, others[0], self]), s: r() < 0.85 ? ++seq : int(START, seq), d: some(IDS, int(0, 4)), h: pick([0, 0, 1, 8, 9]) };
  };
  for (let k = int(15, 45); k > 0; k--) {
    const here = Object.keys(sync.view().cells), id = pick(r() < 0.9 ? here : [...IDS, '']), side = pick(r() < 0.97 ? ['left', 'right', 'top', 'bottom'] : ['up']), offset = pick([0, 1, 0.5, r(), r(), 2]), from = pick(others);
    const cell = r() < 0.7 ? pick([...L.targets(sync.view(), id), ...Object.values(sync.view().cells)]) || { x: 0, y: 1 } : { x: int(-3, 3), y: int(-3, 3) };
    const change = {};
    if (r() < 0.2) { const e = makeEnv(); change.env = { ...env }; for (const f of some(Object.keys(e), int(1, 3))) change.env[f] = e[f]; }
    const ask = (q, js) => step({ ...q, ...change }, (x) => { if (x.env) env = x.env; return js(x); });
    pick([
      () => ask({ op: 'layout', from, m: stamp({ t: 'layout', layout: r() < 0.6 ? good(some([self, ...IDS], 4), sync.layout.rev + pick([0, 1, 2])) : layoutOf(some(IDS, int(1, 6))) }) }, (x) => on.layout(x.m, x.from)),
      () => ask({ op: 'displays', from, m: stamp({ t: 'layout.displays', displays: screens(), ...(r() < 0.4 ? { phones: r() < 0.9 ? sets(some(IDS, int(1, 9))) : junk() } : {}) }) }, (x) => on['layout.displays'](x.m, x.from)),
      () => ask({ op: 'welcome', id: pick([...env.peers, 'old', 'pc']) }, (x) => on.welcome(x.id)),
      () => ask({ op: 'displaysChanged' }, () => sync.displaysChanged()),
      () => ask({ op: 'phonesChanged' }, () => sync.phonesChanged()),
      () => ask({ op: 'edges', id }, (x) => sync.edgeConfig(has('drive'), x.id || undefined)),
      () => ask({ op: 'cross', side, offset, id }, (x) => sync.cross(side, offset, x.id || undefined)),
      () => ask({ op: 'land', side, offset, id }, () => sync.land(side, offset, id)),
      () => ask({ op: 'neighbors', id }, (x) => sync.neighbors(x.id || undefined)),
      () => ask({ op: 'across', side, id }, (x) => sync.across(side, x.id || undefined)),
      () => ask({ op: 'sideTo', id, from: pick(here) }, (x) => sync.sideTo(x.id, x.from)),
      () => ask({ op: 'get' }, () => sync.get()),
      () => ask({ op: 'move', id, x: int(-5000, 5000) + pick([0, 0.5]), y: int(-3000, 3000), ...(r() < 0.5 ? { snap: pick([0, 300]) } : {}) }, (x) => sync.move(x.id, x.x, x.y, x.snap)),
      () => ask({ op: 'move', id, x: int(-3000, 3000), y: int(-2000, 2000) }, (x) => sync.move(x.id, x.x, x.y)),
      () => ask({ op: 'setWhole', id, on: r() < 0.7 }, (x) => sync.setWhole(x.id, x.on)),
      () => ask({ op: 'setSkip', on: r() < 0.5 }, (x) => sync.setSkip(x.on)),
      () => ask({ op: 'resetWorld' }, () => sync.resetWorld()),
      () => ask({ op: 'place', id, ...cell }, (x) => sync.place(x.id, x.x, x.y)),
      () => ask({ op: 'remove', id }, (x) => sync.remove(x.id)),
      () => ask({ op: 'setCells', cells: r() < 0.9 ? { [id]: { x: cell.x, y: cell.y } } : junk() }, (x) => { const a = sync.setCells(x.cells); return a.ok ? null : a.error; }),
      () => ask({ op: 'import', layout: r() < 0.6 ? good(some(IDS, 3), sync.layout.rev + pick([0, 1])) : layoutOf(some(IDS, 3)) }, (x) => sync.importIfNewer(x.layout)),
      () => ask({ op: 'nothing' }, () => null),
    ])();
  }
}
const run = program(process.argv[2], { input: lines.join('\n') + '\n', maxBuffer: 1 << 30 });
const got = run.stdout.toString().split('\n');
for (let k = 0; k < want.length; k++) {
  if (got[k] === want[k][2]) continue;
  const [a, b] = [got[k] || '(nothing) ' + String(run.stderr).slice(0, 2500), want[k][2]];
  let at = 0;
  while (at < a.length && a[at] === b[at]) at++;
  console.log(`scene ${want[k][0]}, step ${k}, seed ${seed}: ${JSON.stringify(want[k][1]).slice(0, 700)}\n  js  …${b.slice(Math.max(0, at - 150), at + 250)}\n  c++ …${a.slice(Math.max(0, at - 150), at + 250)}`);
  process.exit(1);
}
assert.strictEqual(run.status, 0, String(run.stderr).slice(0, 3000));
console.log(`layoutsync: ${scenes} meshes the same, ${steps} steps, ${said} things sent, stored or told (seed ${seed})`);
