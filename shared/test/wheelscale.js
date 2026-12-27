// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// WheelScale (#315): another computer's wheel scaled on the Mac, fractions carried, never lost.
'use strict';
const assert = require('assert');
const { WheelScale, clampSpeed } = require('../wheelscale.js');

let w = new WheelScale();
const sum = (n, dy, f) => { let t = 0; for (let i = 0; i < n; i++) t += w.scale(0, dy, f).dy; return t; };
// 1×: the Mac helper rounds each event to whole lines/pixels. Carry substeps here first.
assert.deepStrictEqual(w.scale(2, -3, 1), { dx: 2, dy: -3 });
assert.strictEqual(sum(10, 0.25, 1), 2);
assert.strictEqual(sum(2, 0.25, 1), 1); // use the remaining half line
for (const sign of [-1, 1]) {
  w = new WheelScale();
  assert.strictEqual(sum(10, sign * 0.6, 1), sign * 6);
  assert.strictEqual(sum(10, sign * 0.1, 1), sign);
  // macOS stores a 0.6 line value as 39321/65536.
  assert.strictEqual(sum(10, sign * 39321 / 65536, 1), sign * 6);
}
// Horizontal and vertical carry independently. Reversing cancels partial motion.
w = new WheelScale();
assert.deepStrictEqual(w.scale(-0.5, 0.5, 1), { dx: 0, dy: 0 });
assert.deepStrictEqual(w.scale(-0.5, -0.5, 1), { dx: -1, dy: 0 });
assert.deepStrictEqual(w.scale(0, 0.5, 1), { dx: 0, dy: 0 });
assert.deepStrictEqual(w.scale(0, 1, 0.5), { dx: 0, dy: 1 });
// 1.5×: two notches make three lines.
w = new WheelScale();
assert.strictEqual(sum(2, 1, 1.5), 3);
// 0.5×: every other notch scrolls one; nothing is lost.
w = new WheelScale();
assert.deepStrictEqual([1, 2, 3, 4].map(() => w.scale(0, 1, 0.5).dy), [0, 1, 0, 1]);
// Up and down keep their sign, the carried part too.
w = new WheelScale();
assert.strictEqual(sum(4, -1, 0.75), -3);
// 4× pixels from a trackpad.
w = new WheelScale();
assert.deepStrictEqual(w.scale(2, 10, 4), { dx: 8, dy: 40 });
// Out of range or nonsense: clamped, or 1.
assert.strictEqual(clampSpeed(10), 4);
assert.strictEqual(clampSpeed(0), 0.25);
assert.strictEqual(clampSpeed('x'), 1);
console.log('wheelscale: ok');
