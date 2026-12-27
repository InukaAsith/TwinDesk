// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Another computer's wheel on this Mac a little faster or slower (Cursor › Scrolling speed here,
// kvm.scrollSpeed, #315): the driving computer's scroll setting doesn't reach the Mac, whose own
// wheel speed only applies to its own mouse. Line steps (wheel notches) and pixels are whole numbers
// once injected, so the fractions are carried to the next event: at 1.5× two notches make three lines,
// at 0.5× every other notch scrolls one, and at 1× sub-unit steps accumulate without loss or rounding bias.
//   const w = new WheelScale(); w.scale(dx, dy, speed) → { dx, dy } (both 0: nothing to scroll yet)
'use strict';

const MIN = 0.25;
const MAX = 4;

const clampSpeed = (v) => (Number.isFinite(Number(v)) ? Math.max(MIN, Math.min(MAX, Number(v))) : 1);

// At 1× round the cumulative movement to the nearest unit. Leave exact
// half steps pending in either direction so an idle axis never oscillates.
const nearest = (v) => Math.trunc(v) + (Math.abs(v % 1) > 0.5 ? Math.sign(v) : 0);

function step(r, d, f) {
  if (!d) return { r, o: 0 };
  const delta = d * f;
  const sum = r + delta;
  if (!Number.isFinite(delta) || !Number.isFinite(sum)) return { r, o: 0 };
  // Preserve whole-notch responsiveness at 1× when sitting on an exact ±0.5 residual.
  let o = f === 1
    ? (Number.isInteger(d) && Math.abs(r) === 0.5 ? d : nearest(sum))
    : Math.trunc(sum);
  // Never emit motion opposing the incoming event (e.g. after switching speed from <1× to 1×).
  if (o && Math.sign(o) !== Math.sign(d)) o = 0;
  return { r: sum - o, o: o || 0 };
}

class WheelScale {
  constructor() {
    this.rx = 0;
    this.ry = 0;
  }

  scale(dx, dy, speed) {
    const f = clampSpeed(speed);
    const x = step(this.rx, dx, f);
    const y = step(this.ry, dy, f);
    this.rx = x.r;
    this.ry = y.r;
    return { dx: x.o, dy: y.o };
  }
}

module.exports = { WheelScale, clampSpeed, MIN, MAX };
