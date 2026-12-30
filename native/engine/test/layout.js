// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// layout.cpp against shared/layout.js and shared/layout-world.js: made-up maps, the same question to both.
// node layout.js <program> [seed]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const L = require('../../../shared/layout.js');
const W = require('../../../shared/layout-world.js');

const seed = Number(process.argv[3]) || 1;
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const IDS = ['pc', 'mac', 'tall', 'top', '7', '12', '3', 'Z', 'é', '💻', '\uffee', 'phone', 'tab'];
const some = (l, n) => [...l].sort(() => r() - 0.5).slice(0, n);
const SIZES = [[1920, 1080], [2560, 1440], [1080, 1920], [1440, 900], [1512, 982], [412, 915], [800, 600], [3840, 2160], [1000, 800], [333, 777]];
const jitter = () => pick([0, 0, 0, 1, -1, 7, -40, 200, -333]);

function screens() {
  const out = [];
  let x = pick([0, 0, -1920, 100]), y = pick([0, 0, -1080]);
  for (let n = int(1, 3); n > 0; n--) {
    const [w, h] = pick(SIZES);
    out.push({ id: String(out.length + 1), x, y, w, h });
    if (r() < 0.6) { x += w; y += jitter(); } else { y += h; x += jitter(); }
  }
  return out;
}
function scene() {
  const ids = some(IDS, int(1, pick([3, 5, 10])));
  const displays = {}, cells = {};
  for (const id of ids) if (r() < 0.8) displays[id] = r() < 0.06 ? [] : screens();
  const phones = IDS.filter((id) => ['phone', 'tab'].includes(id) || r() < 0.04);
  const spread = pick([1, 2, 4]);
  for (const id of ids) if (r() < 0.95) cells[id] = { x: int(-spread, spread), y: int(-spread, spread) };
  const phone = (id) => phones.includes(id);
  let world = {};
  if (r() < 0.75) { // as people have it: in one piece; and as it may be: anywhere
    world = W.settle(W.complete(null, L.normalize({ cells }).cells, displays, ids, phone), displays, ids, phone);
    for (const id of ids) if (world[id] && r() < 0.15) { world[id].x += jitter(); world[id].y += jitter(); }
  } else for (const id of ids) if (r() < 0.95) world[id] = { x: int(-4000, 4000), y: int(-3000, 3000) };
  if (r() < 0.3) for (const id of ids) if (world[id] && r() < 0.8) { world[id].ox = pick([0, -1920, 100, int(-500, 500)]); world[id].oy = pick([0, -1080]); }
  const present = IDS.filter(() => r() < 0.75);
  return { ids, displays, phones, cells, world, present, skip: r() < 0.7, whole: r() < 0.4 ? some(ids, int(1, 3)) : [] };
}
const junk = () => pick([null, true, 'x', 1.5, -1, 1e9, [], {}, [1], { x: 1 }, '', NaN]);
function layoutOf(c) { // as another device sends it
  const l = { rev: pick([0, 1, 5, int(0, 9), 2 ** 40, -1, 1.5]), by: pick(['pc', 'mac', 'é', '', 'a'.repeat(62) + '💻x', 'é'.repeat(70)]), cells: { ...c.cells } };
  if (r() < 0.6) l.world = { ...c.world };
  if (r() < 0.3) l.skip = pick([false, true, 0]);
  if (r() < 0.4) l.whole = [...c.whole, ...some(IDS, 2)];
  if (r() < 0.1) l.cells[pick(['', 'a'.repeat(65), 'a'.repeat(64), 'new'])] = pick([{ x: 1, y: 65 }, { x: 9, y: 9 }, junk()]);
  if (r() < 0.1) l[pick(['rev', 'by', 'cells', 'world', 'whole'])] = junk();
  if (r() < 0.05 && l.world instanceof Object) l.world[pick(c.ids)] = pick([{ x: 1.5, y: -2.5, ox: -0.5, oy: 3.49 }, { x: 200001, y: 0 }, { x: 1, y: 2, ox: 3 }, junk()]);
  return r() < 0.01 ? junk() : l;
}

function questions(c) {
  const id = pick(r() < 0.95 ? c.ids : IDS), side = pick(r() < 0.97 ? W.SIDES : ['up']), dev = pick(c.ids), by = pick(['pc', 'mac', '']);
  const phone = (x) => c.phones.includes(x), present = (x) => c.present.includes(x);
  const opts = { skip: c.skip, whole: new Set(c.whole) }, base = { ids: c.ids, displays: c.displays, phones: c.phones, world: c.world };
  const all = { ...base, present: c.present, skip: c.skip, whole: c.whole, id };
  const offset = pick([0, 1, 0.5, r(), r(), -1, 2, int(0, 32) / 32]), x = int(-5000, 5000) + pick([0, 0.5]), y = int(-4000, 4000), snap = pick([0, 60, 60, 300]), keep = pick(['', '', id]);
  const l = layoutOf(r() < 0.8 ? c : { ...c, cells: Object.fromEntries(some(Object.entries(c.cells), 2)) }), other = layoutOf(r() < 0.5 ? c : { ...c, cells: { ...c.cells, [pick(IDS)]: { x: int(-3, 3), y: int(-3, 3) } } }), n = L.normalize(l), on = r() < 0.5;
  const cell = r() < 0.6 && L.targets(n, id).length ? pick(L.targets(n, id)) : { x: int(-3, 3), y: int(-3, 3) };
  const moved = JSON.parse(JSON.stringify(c.world));
  if (moved[dev]) { moved[dev].x += jitter(); moved[dev].y += jitter(); }
  const few = some(c.ids, int(0, c.ids.length)), some3 = {};
  for (const k of some(c.ids, int(0, 3))) some3[k] = r() < 0.95 ? { x: int(-2, 2), y: int(-2, 2) } : junk();
  const messy = r() < 0.7 ? { ...c.world, [pick(IDS)]: pick([{ x: 0.5, y: -0.5 }, { x: 2.5, y: -7.5, ox: 0.4, oy: -0.6 }, junk()]) } : junk();
  const st = W.stretches(c.world, c.displays, c.ids, id, present, phone, opts);
  return [
    [{ f: 'wnormalize', v: messy }, () => W.normalize(JSON.parse(JSON.stringify(messy)))],
    [{ f: 'anchor', ...base }, () => W.anchor(c.world, c.displays)],
    [{ f: 'pin', ...base }, () => W.pin(c.world, c.displays)],
    [{ f: 'placed', ...base }, () => W.placed(c.world, c.displays, c.ids, phone)],
    [{ f: 'fromCells', ...base, cells: c.cells }, () => W.fromCells(c.cells, c.displays, phone)],
    [{ f: 'complete', ...base, world: on ? {} : some(Object.keys(c.world), 2).reduce((o, k) => ({ ...o, [k]: c.world[k] }), {}), cells: c.cells }, (q) => W.complete(q.world, c.cells, c.displays, c.ids, phone)],
    [{ f: 'stretches', ...all }, () => [st, st.blocked, W.zonesText(c.world, c.displays, id, st, phone)]],
    [{ f: 'cross', ...all, side, offset }, () => W.cross(c.world, c.displays, c.ids, id, side, offset, present, phone, opts)],
    [{ f: 'land', ...all, side, offset, dev }, () => W.land(c.world, c.displays, c.ids, id, side, offset, dev, present, phone, opts)],
    [{ f: 'drop', ...base, id, x, y, snap }, () => W.drop(c.world, c.displays, c.ids, id, x, y, snap, phone)],
    [{ f: 'settle', ...base, keep }, () => W.settle(c.world, c.displays, c.ids, phone, keep || null)],
    [{ f: 'keep', ...base, id, stored: c.world, world: moved }, () => W.keep(c.world, moved, id, c.displays, c.ids, phone)],
    [{ f: 'groupsOf', ...base }, () => W.groupsOf(c.world, c.displays, c.ids, phone)],
    [{ f: 'pack', cells: c.cells, keep }, () => L.pack(c.cells, keep || undefined)],
    [{ f: 'fromEdges', id, edges: { left: dev, top: pick(IDS), right: pick(IDS), bottom: null } }, (q) => L.fromEdges(id, q.edges)],
    [{ f: 'normalize', l }, () => n],
    [{ f: 'canonical', l }, () => L.canonical(l)],
    [{ f: 'newer', l, other }, () => L.newer(l, other)],
    [{ f: 'neighbors', l, id }, () => L.neighbors(l, id)],
    [{ f: 'sideTo', l, id, dev }, () => L.sideTo(l, id, dev)],
    [{ f: 'joined', l }, () => L.joined(l)],
    [{ f: 'targets', l, id }, () => L.targets(l, id)],
    [{ f: 'view', l, ids: c.ids }, () => { const v = L.view(l, c.ids); if (v.whole && !v.whole.length) delete v.whole; return v; }],
    [{ f: 'place', l, id, ...cell, by }, () => L.place(l, id, cell.x, cell.y, by)],
    [{ f: 'arrange', l, world: moved, by }, () => L.arrange(l, moved, by)],
    [{ f: 'remove', l, id, by }, () => L.remove(l, id, by)],
    [{ f: 'grid', l }, () => { const { cells, ...g } = L.grid(l); return g; }],
    [{ f: 'keepUnknown', l, other, ids: few }, () => L.keepUnknown(l, other, few)],
    [{ f: 'reach', l, id, present: c.present, phones: c.phones }, () => L.reach(l, id, present, phone)],
    [{ f: 'setSkip', l, on, by }, () => L.setSkip(l, on, by)],
    [{ f: 'setWhole', l, id, on, by }, () => L.setWhole(l, id, on, by)],
    [{ f: 'setCells', l, cells: some3, by }, () => L.setCells(l, JSON.parse(JSON.stringify(some3)), by)],
  ];
}

// The order of devices counts too (a later answer may hang on it), that of a layout's own fields doesn't.
const order = (v) => { const l = v && v.layout ? v.layout : v; return v && l.cells ? [l.cells, l.world] : v; };
const asked = [], want = [], N = 1500;
for (let k = 0; k < N; k++) for (const [q, js] of questions(scene())) { asked.push(JSON.stringify(q)); const a = js(q); want.push(a === undefined ? null : a); }
const run = cp.spawnSync(process.argv[2], { input: asked.join('\n') + '\n', maxBuffer: 1 << 30 });
assert.strictEqual(run.status, 0, String(run.stderr).slice(0, 3000));
const said = run.stdout.toString().split('\n');
const bad = {}, count = {};
want.forEach((w, k) => {
  const f = JSON.parse(asked[k]).f, a = JSON.parse(said[k]), b = JSON.parse(JSON.stringify(w));
  count[f] = (count[f] || 0) + 1;
  let same = JSON.stringify(order(a)) === JSON.stringify(order(b));
  if (same) try { assert.deepStrictEqual(a, b); } catch (_) { same = false; }
  if (!same) (bad[f] = bad[f] || []).push(k);
});
for (const f of Object.keys(bad)) { const k = bad[f].sort((a, b) => asked[a].length - asked[b].length)[0]; console.log(`${f}: ${bad[f].length} of ${count[f]} not the same, such as\n  ${asked[k].slice(0, 1500)}\n  js  ${JSON.stringify(want[k]).slice(0, 700)}\n  c++ ${said[k].slice(0, 700)}`); }
if (Object.keys(bad).length) process.exit(1);
console.log(`layout: ${want.length} answers the same, ${Object.keys(count).length} kinds (seed ${seed})`);
