// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const SCALE_STEPS = 120;
const scaleOf = v => Number.isFinite(v) && v >= 1 && v <= 4 ? v : 1;

function entryDisplay(displays, side, offset) {
  const primary = displays.find(d => d.primary) || displays[0];
  if (displays.length < 2 || !Number.isFinite(offset)) return primary;
  const vertical = side === 'left' || side === 'right';
  const along = vertical ? 'y' : 'x', size = vertical ? 'h' : 'w';
  const min = Math.min(...displays.map(d => d[along]));
  const max = Math.max(...displays.map(d => d[along] + d[size]));
  const at = min + offset * (max - min - 1);
  const distance = d => ({ right: d.x, left: -d.x - d.w, bottom: d.y, top: -d.y - d.h })[side];
  return displays.filter(d => at >= d[along] && at < d[along] + d[size])
    .sort((a, b) => distance(a) - distance(b))[0] || primary;
}

// Window bounds are logical on both desktops. Only the wire uses physical pixels.
function target(kvm, pc, drag) {
  const peer = pc.link.current?.deviceId;
  const displays = (kvm.layoutSync ? kvm.layoutSync.displays?.[peer] : kvm.map.theirs) || [];
  const offset = kvm.layoutSync ? kvm.layoutSync.cross(drag.side, drag.offset)?.offset : kvm.map.toPeer?.(drag.offset);
  const d = entryDisplay(displays, drag.side, offset);
  const scale = Math.round(scaleOf(d?.scale || drag.scale) * SCALE_STEPS) / SCALE_STEPS;
  const pixels = (size, min, max) => Math.max(min, Math.min(max, Math.round(size * scale)));
  const width = pixels(Math.min(d?.w || Infinity, drag.screenWidth || d?.w || drag.width), 1, 8192);
  const height = pixels(Math.min(d?.h || Infinity, drag.screenHeight || d?.h || drag.height), 1, 8192);
  return { width, height, scale };
}

function fit(width, height, output) {
  // Leave room for the proxy's native title bar. Keep the source aspect ratio
  // even if the other desktop is smaller in just one direction.
  const factor = Math.min(1, (output.width / output.scale - 16) / width,
    (output.height / output.scale - 80) / height);
  return { width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) };
}

function describe(w) {
  const g = w.info;
  const scale = w.target.scale;
  const px = value => Math.round(value * scale);
  return { wid: w.wid, id: 'moved', moved: true, title: g.title,
    w: px(w.size.width), h: px(w.size.height), scale, maxW: w.target.width, maxH: w.target.height };
}

module.exports = { target, fit, describe };
