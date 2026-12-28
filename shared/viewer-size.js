// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// screen.policy's `full`: a computer's viewer in full screen says how big its monitor really is, and an
// Extend screen takes that size, so the picture is one to one (docs/capabilities.md).
'use strict';

const even = (v) => Math.floor(v / 2) * 2; // never wider than the monitor
const MIN = { width: 480, height: 360 };
const MAX = { width: 7680, height: 4320 };

// The viewer: its monitor in real pixels. Points times the scale can be a pixel off (Windows' text size
// goes into the scale: 2607 x 1091 at 1.32 for 3440 x 1440), so to the nearest pixel first.
function fullOf(display) {
  const scale = Number(display.scaleFactor) || 1;
  return { width: even(Math.round(display.size.width * scale)), height: even(Math.round(display.size.height * scale)), scale };
}

// The sharer: what Displays.setOverride takes, or null (not full screen, an older viewer, nonsense).
// From 200% up the screen is made HiDPI, as text at one pixel per point would be tiny there.
function exactOf(full) {
  if (!full || typeof full !== 'object') return null;
  const { width, height, scale } = full;
  if (!(width >= MIN.width && height >= MIN.height && width <= MAX.width && height <= MAX.height)) return null;
  return { width: even(width), height: even(height), exact: !(scale >= 2) };
}

module.exports = { fullOf, exactOf };
