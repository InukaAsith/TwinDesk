// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Scrolling speed here (shared/wheelscale.js, #315). Run with: node shared/test/wheelscale.js
'use strict';
const assert = require('assert');
const { WheelScale, clampSpeed } = require('../wheelscale.js');

const run = (n, dy, f) => {
  const w = new WheelScale();
  let t = 0;
  for (let i = 0; i < n; i++) t += w.scale(0, dy, f).dy;
  return { t, w };
};

// 1×: the Mac helper rounds each event to whole lines/pixels. Carry substeps here first.
assert.deepStrictEqual(new WheelScale().scale(2, -3, 1), { dx: 2, dy: -3 });
{
  const { t, w } = run(10, 0.25, 1);
  assert.strictEqual(t, 2);
  let rest = 0;
  for (let i = 0; i < 2; i++) rest += w.scale(0, 0.25, 1).dy;
  assert.strictEqual(rest, 1); // uses the remaining half line
}
for (const sign of [-1, 1]) {
  assert.strictEqual(run(10, sign * 0.6, 1).t, sign * 6);
  assert.strictEqual(run(10, sign * 0.1, 1).t, sign);
  // macOS stores a 0.6 line value as 39321/65536.
  assert.strictEqual(run(10, sign * 39321 / 65536, 1).t, sign * 6);
}
// Long decimal sequence stays within ±0.5 units of exact total.
{
  const { t } = run(120, 1 / 120, 1);
  assert.ok(Math.abs(t - 1) <= 0.5);
}
// Horizontal and vertical carry independently. Exact half-steps cancel on reverse.
{
  const w = new WheelScale();
  assert.deepStrictEqual(w.scale(-0.5, 0.5, 1), { dx: 0, dy: 0 });
  assert.deepStrictEqual(w.scale(-0.5, -0.5, 1), { dx: -1, dy: 0 });
  assert.deepStrictEqual(w.scale(0, 0.5, 1), { dx: 0, dy: 0 });
  assert.deepStrictEqual(w.scale(0, 1, 0.5), { dx: 0, dy: 1 });
}
// Alternating whole notches after an exact ±0.5 residual stay responsive.
{
  const w = new WheelScale();
  assert.deepStrictEqual(w.scale(0, 0.5, 1), { dx: 0, dy: 0 });
  assert.deepStrictEqual(w.scale(0, -1, 1), { dx: 0, dy: -1 });
  assert.deepStrictEqual(w.scale(0, 1, 1), { dx: 0, dy: 1 });
  assert.deepStrictEqual(w.scale(0, -1, 1), { dx: 0, dy: -1 });
  assert.deepStrictEqual(w.scale(0, 1, 1), { dx: 0, dy: 1 });
}
// Switching from non-unity (<1×) back to 1× never emits motion opposing the incoming event.
{
  const w = new WheelScale();
  assert.deepStrictEqual(w.scale(0, 1, 0.75), { dx: 0, dy: 0 });
  assert.deepStrictEqual(w.scale(0, -0.125, 1), { dx: 0, dy: 0 });
  assert.deepStrictEqual(w.scale(0, 0.5, 1), { dx: 0, dy: 1 });
}
// Finite multiplication overflow never poisons the accumulator with NaN.
{
  const w = new WheelScale();
  assert.deepStrictEqual(w.scale(1e308, -1e308, 4), { dx: 0, dy: 0 });
  assert.deepStrictEqual(w.scale(1, -1, 1), { dx: 1, dy: -1 });
  assert.ok(Object.is(w.scale(-0.3, 0, 0.5).dx, 0)); // +0, never -0
}
// 1.5×: two notches make three lines.
assert.strictEqual(run(2, 1, 1.5).t, 3);
// 0.5×: every other notch scrolls one; nothing is lost.
{
  const { t, w } = run(3, 1, 0.5);
  assert.strictEqual(t, 1);
  assert.strictEqual(w.scale(0, 1, 0.5).dy, 1);
}
// 0.25×: four notches make one line, both ways.
assert.strictEqual(run(4, -1, 0.25).t, -1);
// Bounds and nonsense fall back safely.
assert.strictEqual(clampSpeed(0), 0.25);
assert.strictEqual(clampSpeed(99), 4);
assert.strictEqual(clampSpeed('nope'), 1);
console.log('wheelscale: ok');
