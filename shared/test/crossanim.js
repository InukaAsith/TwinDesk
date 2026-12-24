// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's crossing animation (shared/crossanim.js): what's let through, who has it, what the helper is told.
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const { CrossAnim, clean, nearest } = require('../crossanim.js');
const circle = [0, -1, 0.5, 2, 10, 10, 30];
const clip = (s = circle) => ({ ms: 300, frames: [[s], [s]] });
const anim = (s) => ({ leave: clip(s), arrive: clip(s) });

assert.deepStrictEqual(clean({ ...anim(), more: 1 }), anim(), 'only what’s known');
assert.deepStrictEqual(clean(anim([0, 0xffffff, 7, 99, -900, 5.55, -3])).leave.frames[0][0], [0, 0xffffff, 1, 40, -200, 5.6, 0], 'kept in range');
for (const s of [[4, 0, 1, 1, 0, 0, 1], [0, 0, 1, 1, 0, 0], [1, 0, 1, 1, 0, 0, 1], [2, 0, 1, 1, 0, 0], [0, 0, 1, 1, 0, 0, NaN], [0, 0, 1, 1, 0, 0, '1'], 'x']) assert.throws(() => clean(anim(s)), /crossing:/, JSON.stringify(s));
assert.throws(() => clean({ leave: clip() }), /frames/);
assert.throws(() => clean({ ...anim(), leave: { ms: 300, frames: Array(91).fill([circle]) } }), /90 frames/);
const poly = [1, 0, 1, 1, ...Array(260).fill(123.4)];
assert.throws(() => clean({ ...anim(), leave: { ms: 300, frames: Array(60).fill(Array(20).fill(poly)) } }), /200 KB/);

const b = { x: 0, y: 0, width: 100, height: 50 };
assert.deepStrictEqual(nearest({ x: 3, y: 20 }, b), { side: 'left', x: 0, y: 20 });
assert.deepStrictEqual(nearest({ x: 50, y: 48 }, b), { side: 'bottom', x: 50, y: 49 });

const sent = [], helper = Object.assign(new EventEmitter(), { send: (c, a) => sent.push([c, a]) });
const S = { system: 'win', t: (x) => x, d: { helper, settings: { kvm: {} } }, el: { screen: { getCursorScreenPoint: () => ({ x: 3, y: 20 }), getDisplayNearestPoint: () => ({ bounds: b }) } } };
const C = new CrossAnim(S);
const plug = (id) => { const h = { id, alive: () => true, onStop: (f) => { h.stop = f; } }; return { h, api: C.api(h) }; };
const one = plug('one'), two = plug('two');
assert.deepStrictEqual(sent, [], 'nothing until one is set');
one.api.set(anim());
assert.deepStrictEqual(sent.pop(), ['crossAnim', { anim: anim() }]);
helper.emit('ready');
assert.strictEqual(sent.pop()[0], 'crossAnim', 'told again to a helper that started anew');
one.api.preview({ arriving: true });
assert.deepStrictEqual(sent.pop(), ['crossAnimPlay', { x: 0, y: 20, side: 'left', leaving: false }]);
two.api.set(anim());
sent.length = 0;
one.h.stop();
assert.deepStrictEqual(sent, [], 'the last one’s stays');
two.h.stop();
assert.deepStrictEqual(sent, [['crossAnim', { anim: null }]], 'stopped: TwinDesk’s own again');
one.api.set(anim());
S.d.settings.kvm.crossAnim = false;
assert.ok(/off/.test(one.api.why()));
assert.throws(() => one.api.preview(), /off/);
console.log('crossanim: ok');
