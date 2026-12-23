// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A crossing animation a plugin gives instead of TwinDesk's own (docs/plugins.md, ctx.crossing): checked here, told
// once to what draws it (windows-helper/src/Flash.cs, mac-helper's Flash.swift, linux/edgeflash.js), which then has
// all it needs: nothing is sent or computed at a crossing. Loaded only when a plugin that asked for it starts.
//
// {leave, arrive, leaveSpot?, arriveSpot?}, each a clip {ms, frames: [[shape, …], …]}, the frames evenly over ms.
// shape: [kind, colour, alpha, width, …numbers]
//   kind    0 a circle (x, y, r), 1 a closed shape (x, y, …), 2 a line (x, y, …), 3 a soft spot of light (x, y, r)
//   colour  0xRRGGBB, or -1: the system's accent colour
//   width   0: filled; else the line's
// x: how far in from the edge, y: along it from the pointer (down, or right), at 100 %; turned to the side crossed.
// leaveSpot, arriveSpot: with no edge (the hotkey), around the pointer: x right, y down. Without them, TwinDesk's ring.
'use strict';

const CLIPS = ['leave', 'arrive', 'leaveSpot', 'arriveSpot'];
const REACH = 200; // the window drawn in goes this far from the pointer
const MAX_FRAMES = 90;
const MAX_SHAPES = 80; // a frame
const MAX_NUMBERS = 260; // a shape
const MAX_JSON = 200 * 1024; // the Full KVM service takes lines up to 256 KB

const bad = (why) => { throw new Error(`crossing: ${why}`); };
const num = (v, lo, hi, digits) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) bad('a number is missing');
  const k = 10 ** digits;
  return Math.round(Math.min(hi, Math.max(lo, v)) * k) / k || 0; // || 0: no -0
};

function shape(s) {
  if (!Array.isArray(s) || ![0, 1, 2, 3].includes(s[0])) return bad('a shape is [kind, colour, alpha, width, …]');
  const n = s.length - 4;
  if (s[0] === 0 || s[0] === 3 ? n !== 3 : n < 4 || n % 2 || n > MAX_NUMBERS) bad('a shape has the wrong count of numbers');
  return [s[0], s[1] === -1 ? -1 : num(s[1], 0, 0xffffff, 0), num(s[2], 0, 1, 2), num(s[3], 0, 40, 1),
    ...s.slice(4).map((v, i) => num(v, i === 2 && (s[0] === 0 || s[0] === 3) ? 0 : -REACH, REACH, 1))];
}

function clip(c) {
  if (!c || !Array.isArray(c.frames) || !c.frames.length || c.frames.length > MAX_FRAMES) return bad(`a clip has 1 to ${MAX_FRAMES} frames`);
  return { ms: num(c.ms, 100, 1500, 0), frames: c.frames.map((f) => (Array.isArray(f) && f.length <= MAX_SHAPES ? f.map(shape) : bad(`a frame has up to ${MAX_SHAPES} shapes`))) };
}

// → the animation with only what's known in it; throws what's wrong.
function clean(a) {
  if (!a || typeof a !== 'object') return bad('leave and arrive');
  const out = {};
  for (const k of CLIPS) if (a[k] || k === 'leave' || k === 'arrive') out[k] = clip(a[k]);
  if (JSON.stringify(out).length > MAX_JSON) bad('too much to draw (200 KB)');
  return out;
}

// The edge of the display nearest to a point: where a preview is played.
function nearest(p, b) {
  const d = [['left', p.x - b.x], ['right', b.x + b.width - 1 - p.x], ['top', p.y - b.y], ['bottom', b.y + b.height - 1 - p.y]].sort((x, y) => x[1] - y[1])[0][0];
  return { side: d, x: d === 'left' ? b.x : d === 'right' ? b.x + b.width - 1 : p.x, y: d === 'top' ? b.y : d === 'bottom' ? b.y + b.height - 1 : p.y };
}

// ctx.crossing (shared/plugin-services.js): one animation at a time, the last plugin's that set one.
class CrossAnim {
  constructor(S) {
    this.S = S;
    this.owner = '';
    this.anim = null;
    this.helper = null;
  }

  // Linux draws in the app itself, the others in their helper, which is told again when it starts anew.
  _tell() {
    const { flash, helper } = this.S.d;
    if (flash) return flash().setAnim(this.anim);
    if (!helper) return undefined;
    if (this.helper !== helper) {
      this.helper = helper;
      helper.on('ready', () => { if (this.anim) helper.send('crossAnim', { anim: this.anim }); });
    }
    return helper.send('crossAnim', { anim: this.anim });
  }

  set(id, a) {
    const next = a === null || a === undefined ? null : clean(a);
    if (!next && this.owner !== id) return;
    this.owner = next ? id : '';
    this.anim = next;
    this._tell();
  }

  // '' or why nothing shows here.
  why() {
    const { settings, flash } = this.S.d;
    if (settings && settings.kvm && settings.kvm.crossAnim === false) return 'Crossing animation is off on the Mouse page';
    return flash ? flash().why() : '';
  }

  preview(id, leaving) {
    const why = this.why() || (this.owner === id ? '' : 'Nothing to show');
    if (why) throw new Error(this.S.t(why));
    const { screen } = this.S.el;
    const p = screen.getCursorScreenPoint();
    const at = nearest(p, screen.getDisplayNearestPoint(p).bounds);
    const { flash, helper } = this.S.d;
    if (flash) return void flash().play({ side: at.side, leaving, at, composited: true });
    const px = this.S.system === 'win' && screen.dipToScreenPoint ? screen.dipToScreenPoint({ x: at.x, y: at.y }) : at;
    helper.send('crossAnimPlay', { x: px.x, y: px.y, side: at.side, leaving });
    return undefined;
  }

  api(h) {
    h.onStop(() => this.set(h.id, null));
    return { set: (a) => { if (h.alive()) this.set(h.id, a); }, preview: (o) => this.preview(h.id, !(o && o.arriving === true)), why: () => { const w = this.why(); return w && this.S.t(w); } };
  }
}

module.exports = { CrossAnim, clean, nearest, CLIPS, REACH, MAX_JSON };
