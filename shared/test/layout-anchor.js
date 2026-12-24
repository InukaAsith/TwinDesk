// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A device's monitors stay where they are on the mesh's map when one of its displays comes or goes
// (shared/layout-world.js anchor/pin). A mesh where a Windows PC with three monitors gets a virtual display
// above its right monitor (Extend, shown on another computer): it pushed the PC's real monitors down a screen,
// so the portrait laptop beside its left monitor lost the way through and was settled on top of it (the
// pointer went down from the laptop into the left monitor's top). Old stored worlds (no origin) work as
// before; a person's edit stores the origins (Mac, Windows and Linux layout-sync).
// Run with: node shared/test/layout-anchor.js
'use strict';

const assert = require('assert');
const path = require('path');
const W = require('../layout-world.js');
const L = require('../layout.js');

const LAPTOP = 'd-laptop', PC = 'b-pc', PC2 = 'a-pc2', MAC = 'c-mac'; // in this order: settle goes by id
const ids = [PC2, MAC, LAPTOP, PC];
const three = [
  { id: 'P27', x: 0, y: 0, w: 1920, h: 1080 },
  { id: 'L', x: -1920, y: 0, w: 1920, h: 1080 },
  { id: 'R', x: 1920, y: 0, w: 1920, h: 1080 },
];
const vdd = { id: 'VDD', x: 1920, y: -1080, w: 1920, h: 1080 };
const base = {
  [LAPTOP]: [{ id: '66', x: 0, y: 0, w: 1080, h: 1920 }],
  [PC]: three,
  [PC2]: [{ id: 'A', x: 0, y: 0, w: 1920, h: 1080 }],
  [MAC]: [{ id: '1', x: 0, y: 0, w: 1470, h: 956 }],
};
const withVdd = { ...base, [PC]: [...three, vdd] };
// As stored before the virtual display, by an app without origins.
const stored = { [PC2]: { x: 4920, y: 1080 }, [PC]: { x: 1080, y: 3240 }, [MAC]: { x: 5370, y: 4320 }, [LAPTOP]: { x: 0, y: 2160 } };
const opts = { skip: true, whole: new Set([PC2, LAPTOP]) };
const live = (world, displays) => W.settle(W.complete(W.anchor(world, displays), {}, displays, ids), displays, ids);
const mon = (world, displays, dev, id) => W.placed(world, displays, [dev]).find((m) => m.id === id);
const right = (world, displays) => W.stretches(world, displays, ids, LAPTOP, () => true, () => false, opts).right.map((s) => `${s.dev}:${s.display}`);

// 1. The bug as it was: no origins, the virtual display moves the PC's monitors and the laptop ends up on top.
{
  const w0 = live(stored, base);
  assert.deepStrictEqual(right(w0, base), [`${PC}:L`], 'without the virtual display: the laptop’s right edge leads to the left monitor');
  const w1 = live(stored, withVdd);
  assert.deepStrictEqual(right(w1, withVdd), [], 'old stored world: the way through is gone (the bug)');
  const n = mon(w1, withVdd, LAPTOP, '66'), l = mon(w1, withVdd, PC, 'L');
  assert.strictEqual(n.y + n.h, l.y, 'and the laptop was settled on top of the left monitor');
}

// 2. With origins (pinned when it was arranged): the virtual display comes and goes, nothing else moves.
{
  const pinned = W.pin(stored, base);
  assert.deepStrictEqual(pinned[PC], { x: 1080, y: 3240, ox: -1920, oy: 0 });
  const w0 = live(pinned, base), w1 = live(pinned, withVdd);
  for (const [dev, id] of [[PC, 'L'], [PC, 'P27'], [PC, 'R'], [LAPTOP, '66'], [MAC, '1']]) {
    const a = mon(w0, base, dev, id), b = mon(w1, withVdd, dev, id);
    assert.deepStrictEqual([b.x, b.y], [a.x, a.y], `${dev} ${id} stays put`);
  }
  const v = mon(w1, withVdd, PC, 'VDD'), r = mon(w1, withVdd, PC, 'R');
  assert.deepStrictEqual([v.x, v.y + v.h], [r.x, r.y], 'the virtual display above the right monitor');
  // The second PC was stored a screen above the first: on the virtual display when it's there, docked onto the PC when not.
  const pc21 = mon(w1, withVdd, PC2, 'A'), pc20 = mon(w0, base, PC2, 'A');
  assert.strictEqual(pc21.y + pc21.h, v.y, 'the second PC on the virtual display');
  assert.strictEqual(pc20.y + pc20.h, r.y, 'without it, the second PC on the first');
  assert.deepStrictEqual(right(w1, withVdd), [`${PC}:L`], 'the laptop’s right edge still leads to the left monitor');
  // The same place on the left monitor, with or without it (offsets are along the PC's bounding box, which grew).
  const at = (world, displays, off) => {
    const c = W.cross(world, displays, ids, LAPTOP, 'right', off, () => true, () => false, opts);
    const s = W.spanOf(world, displays, PC, 'left');
    return Math.round(s.start + c.offset * s.len);
  };
  for (const off of [0.6, 0.8, 0.99]) assert.strictEqual(at(w1, withVdd, off), at(w0, base, off), `crossing at ${off}: the same point on the left monitor`);
  // And back: the virtual display goes again, a world pinned with it in place still puts everything back.
  const w2 = live(W.pin(w1, withVdd), base);
  assert.deepStrictEqual(mon(w2, base, PC, 'L'), mon(w0, base, PC, 'L'));
}

// 3. A device without displays of its own (not arrived yet): as stored, and pinned without an origin.
{
  const noRyz = { ...base };
  delete noRyz[PC];
  assert.deepStrictEqual(W.anchor({ [PC]: { x: 5, y: 6, ox: -1920, oy: 0 } }, noRyz), { [PC]: { x: 5, y: 6 } });
  assert.deepStrictEqual(W.pin({ [PC]: { x: 5, y: 6 } }, noRyz), { [PC]: { x: 5, y: 6 } });
  // Untrusted origins dropped; both or neither.
  assert.deepStrictEqual(W.normalize({ a: { x: 1, y: 2, ox: 'x', oy: 3 }, b: { x: 1, y: 2, ox: 3 }, c: { x: 1, y: 2, ox: -4.4, oy: 5 } }),
    { a: { x: 1, y: 2 }, b: { x: 1, y: 2 }, c: { x: 1, y: 2, ox: -4, oy: 5 } });
  // The layout keeps them (arrange, and a grid edit after).
  const l = L.arrange({ rev: 1, by: 'x', cells: { [LAPTOP]: { x: 0, y: 0 }, [PC]: { x: 1, y: 0 } } }, W.pin(stored, base), LAPTOP).layout;
  assert.deepStrictEqual(L.normalize(l).world[PC], { x: 1080, y: 3240, ox: -1920, oy: 0 });
}

// 4. A person's edit stores the origins, on the Mac, Windows and Linux (layout-sync move).
for (const os of ['mac', 'windows', 'linux']) {
  const LayoutSync = require(path.join(__dirname, '..', '..', os, 'mesh', 'layout-sync.js'));
  const ls = Object.create(LayoutSync.prototype);
  let committed = null;
  const layout = L.normalize({ rev: 5, by: PC, cells: { [LAPTOP]: { x: -1, y: 0 }, [PC]: { x: 0, y: 0 }, [PC2]: { x: 0, y: -1 }, [MAC]: { x: 1, y: 0 } }, world: stored });
  Object.assign(ls, {
    selfId: LAPTOP, layout,
    view: () => L.normalize(layout),
    allDisplays: () => withVdd,
    _isKnown: () => true, _isPhone: () => false, _known: () => ids,
    _commit: (l) => { committed = l; },
  });
  assert.ok(ls.move(LAPTOP, 0, 3600, 60), `${os}: moved`);
  assert.ok(committed && committed.world, `${os}: committed`);
  for (const id of ids) assert.ok(Number.isFinite(committed.world[id].ox) && Number.isFinite(committed.world[id].oy), `${os}: ${id} has its origin`);
  assert.deepStrictEqual([committed.world[PC].ox, committed.world[PC].oy], [-1920, -1080], `${os}: the PC’s as it is now`);
  // Then the virtual display goes: the PC's real monitors don't move.
  const after = live(committed.world, base), before = live(committed.world, withVdd);
  assert.deepStrictEqual(mon(after, base, PC, 'L'), mon(before, withVdd, PC, 'L'), `${os}: the left monitor stays`);
}

// 5. A drag while a neighbour's monitor is off (#472): the others were only settled for now, and are back once it's on.
{
  const both = { a: [{ id: '1', x: 0, y: 0, w: 1000, h: 1000 }, { id: '2', x: 1000, y: 0, w: 1000, h: 1000 }], b: [{ id: '1', x: 0, y: 0, w: 800, h: 800 }], c: [{ id: '1', x: 0, y: 0, w: 500, h: 500 }] };
  const off = { ...both, a: [both.a[0]] };
  const all = ['a', 'b', 'c'];
  const see = (w, d) => W.settle(W.complete(W.anchor(w, d), {}, d, all), d, all);
  const set = W.pin({ a: { x: 0, y: 0 }, b: { x: 2000, y: 0 }, c: { x: 0, y: 1000 } }, both);
  const drag = (stored, d) => {
    const w = see(stored, d);
    const at = W.drop(w, d, all, 'c', 0, -500, 60);
    return [w, W.settle({ ...w, c: at }, d, all, undefined, 'c')];
  };
  const [w, after] = drag(set, off);
  assert.strictEqual(w.b.x, 1000, 'the monitor is off: b moves up to the other one');
  const old = see(W.pin(after, off), both), kept = W.keep(set, after, 'c', off, all);
  assert.notDeepStrictEqual(old.b, { x: 2000, y: 0 }, 'saved as it was settled: b didn’t come back to its place (the bug)');
  assert.deepStrictEqual(see(kept, off), see(W.pin(after, off), off), 'now: the map as it was dropped');
  assert.deepStrictEqual(see(kept, both).b, { x: 2000, y: 0 }, 'the monitor on again: b where the person had it');
  assert.deepStrictEqual(see(kept, both).c, { x: 0, y: -500 }, 'and c where it was dropped');
  // With every monitor on, an edit is stored as it is.
  const [, plain] = drag(set, both);
  assert.deepStrictEqual(W.keep(set, plain, 'c', both, all), W.pin(plain, both));
}

console.log('layout-anchor: ok');
