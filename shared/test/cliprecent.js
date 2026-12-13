// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/cliprecent.js: Clipboard › Recent's rules. Pause lists nothing; the same copy again moves to
// the top, or with Move to the top off stays; pinned items keep their place, outlast the number of
// Recent items and Clear.
// Run: node shared/test/cliprecent.js
'use strict';

const assert = require('assert');
const R = require('../cliprecent.js');

const texts = (l) => l.map((h) => h.text);
let cfg = { historySize: 3 };
let l = [];
for (const [t, at] of [['a', 1], ['b', 2], ['c', 3]]) l = R.add(l, 'out', t, { cfg, at });
assert.deepStrictEqual(texts(l), ['c', 'b', 'a']);

// Copied again: to the top with its new time.
l = R.add(l, 'out', 'a', { cfg, at: 9 });
assert.deepStrictEqual(texts(l), ['a', 'c', 'b']);
assert.strictEqual(l[0].at, 9);
// The other way it's another item.
l = R.add(l, 'in', 'a', { cfg, at: 10 });
assert.deepStrictEqual(l.map((h) => h.dir + h.text), ['ina', 'outa', 'outc']);

// Move to the top off: stays, not twice.
l = R.add(l, 'out', 'c', { cfg: { ...cfg, historyToTop: false }, at: 11 });
assert.deepStrictEqual(l.map((h) => h.dir + h.text), ['ina', 'outa', 'outc']);

// Paused: nothing listed.
l = R.add(l, 'out', 'z', { cfg: { ...cfg, historyPaused: true } });
assert.strictEqual(l.length, 3);

// Pinned: kept past the number, in place when copied again, and through Clear.
assert.strictEqual(R.pin(l, 2, true), true); // 'out c'
assert.strictEqual(R.pin(l, 2, true), false, 'already');
for (const t of ['d', 'e', 'f']) l = R.add(l, 'out', t, { cfg });
assert.deepStrictEqual(texts(l), ['f', 'e', 'd', 'c'], 'three newest and the pinned one');
l = R.add(l, 'out', 'c', { cfg });
assert.strictEqual(l[3].text, 'c', 'a pinned item keeps its place');
l = R.trim(l, 1);
assert.deepStrictEqual(texts(l), ['f', 'c']);
l = R.clear(l);
assert.deepStrictEqual(texts(l), ['c']);
assert.strictEqual(R.pin(l, 0, false), true);
assert.deepStrictEqual(R.clear(l), []);

// Recent items Off: nothing added; extra fields kept (Multi-device: from).
assert.deepStrictEqual(R.add([], 'in', 'x', { cfg: { historySize: 0 } }), []);
assert.strictEqual(R.add([], 'in', 'x', { cfg, extra: { from: 'Mac' } })[0].from, 'Mac');
// A picture item is added as it is.
const pic = R.add([], 'in', { image: true, w: 2, h: 2 }, { cfg });
assert.strictEqual(pic[0].image, true);
// At most MAX_PINS pinned.
let many = [];
for (let i = 0; i < R.MAX_PINS + 1; i++) many = R.add(many, 'out', 't' + i, { cfg: { historySize: 100 } });
for (let i = 0; i < R.MAX_PINS; i++) R.pin(many, i, true);
assert.strictEqual(R.pin(many, R.MAX_PINS, true), false);
console.log('cliprecent: ok');
