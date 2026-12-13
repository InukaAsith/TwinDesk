// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Phone media plugin's tray icon (shared/plugins/phone-media/mediatray.js): the tray icon for what plays on the phone comes and goes with it and the
// setting, says Play or Pause, and its click and menu reach the phone.
// Run: node shared/test/mediatray.js
'use strict';

const assert = require('assert');
const { createMediaTray, glyph, stateOf } = require('../plugins/phone-media/mediatray.js');

// Glyphs: a pause has two bars with a gap; a play a triangle wider at the left.
const at = (b, n, x, y) => b[(y * n + x) * 4 + 3];
const pause = glyph('pause', 1, true);
assert.strictEqual(at(pause, 16, 5, 8), 255);
assert.strictEqual(at(pause, 16, 8, 8), 0, 'the gap');
const play = glyph('play', 2, false);
assert.strictEqual(play.length, 32 * 32 * 4);
assert.strictEqual(at(play, 32, 9, 16), 255);
assert.strictEqual(at(play, 32, 9, 8), 255, 'tall at the left');
assert.strictEqual(at(play, 32, 25, 8), 0, 'narrow at the tip');
assert.strictEqual(stateOf({ now: null }), null);
assert.deepStrictEqual(stateOf({ now: { title: 'Song', artist: 'Band', playing: true } }), { playing: true, tip: 'Song — Band', next: true, prev: true });

const made = [];
class Tray {
  constructor(img) { this.img = img; this.handlers = {}; made.push(this); }
  on(e, f) { this.handlers[e] = f; }
  setImage(i) { this.img = i; } setToolTip(s) { this.tip = s; } setContextMenu(m) { this.menu = m; } destroy() { this.dead = true; }
}
const electron = {
  Tray, Menu: { buildFromTemplate: (t) => t },
  nativeImage: { createFromBitmap: (buf) => ({ buf, addRepresentation() {} }) },
  nativeTheme: { shouldUseDarkColors: true, on() {} },
};
const sent = [];
let view = { now: null };
const np = { get view() { return view; }, control: (a) => sent.push(a) };
let on = true;
const m = createMediaTray({ electron, nowPlaying: () => np, getEnabled: () => on });

m.update();
assert.strictEqual(m.shown, false, 'nothing plays: no icon');
view = { now: { title: 'Song', artist: 'Band', playing: true } };
m.update();
assert.strictEqual(made.length, 1);
const tray = made[0];
assert.strictEqual(tray.tip, 'Song — Band');
tray.handlers.click();
assert.deepStrictEqual(sent, ['toggle']);
const labels = tray.menu.map((i) => i.label);
assert.deepStrictEqual(labels.slice(2), ['Previous', 'Pause', 'Next']);
tray.menu[4].click();
assert.deepStrictEqual(sent, ['toggle', 'next']);
view = { now: { title: 'Song', artist: 'Band', playing: false } };
m.update();
assert.strictEqual(made.length, 1, 'the same icon, its picture changed');
assert.strictEqual(tray.menu[3].label, 'Play');
on = false;
m.update();
assert.ok(tray.dead && !m.shown, 'setting off: gone');
console.log('mediatray: ok');
