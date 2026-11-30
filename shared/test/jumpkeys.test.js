// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/jumpkeys.js: 2 to 4 keys only, no repeats; captured keys jump while driving; global shortcuts at home.
// Run: node shared/test/jumpkeys.test.js
'use strict';
const assert = require('assert');
const J = require('../jumpkeys.js');

assert.ok(J.valid('Control+Alt+1'));
assert.ok(J.valid('Alt+J'));
assert.ok(J.valid('Control+Alt+Shift+K'));
assert.ok(!J.valid('J'), 'one key');
assert.ok(!J.valid('Control+Alt+Shift+Command+K'), 'five keys');
assert.ok(!J.valid('Control+Alt'), 'modifiers only');
assert.ok(!J.valid('A+B'), 'two plain keys');
assert.deepStrictEqual(J.clean({ a: 'Alt+1', b: 'Alt+1', c: 'X', self: 'Control+Alt+H' }), { a: 'Alt+1', self: 'Control+Alt+H' });
assert.deepStrictEqual(J.clean(null), {});

const jumped = [];
const k = new J.JumpKeys(() => ({ B: 'Control+Alt+2' }), (id) => jumped.push(id));
assert.strictEqual(k.intercept({ t: 'k.kd', code: 'ControlLeft' }), false);
assert.strictEqual(k.intercept({ t: 'k.kd', code: 'AltLeft' }), false);
assert.strictEqual(k.intercept({ t: 'k.kd', code: 'Digit2' }), true);
assert.deepStrictEqual(jumped, ['B']);
assert.strictEqual(k.intercept({ t: 'k.ku', code: 'Digit2' }), true, 'its release is used up too');
assert.strictEqual(k.intercept({ t: 'k.kd', code: 'Digit3' }), false);

const reg = new Map();
const gs = { register: (a, fn) => { if (a === 'Alt+9') return false; reg.set(a, fn); return true; }, unregister: (a) => reg.delete(a) };
const g = new J.GlobalJumps(gs, (id) => jumped.push(id));
g.sync({ C: 'Alt+3', D: 'Alt+9' });
assert.deepStrictEqual([...reg.keys()], ['Alt+3']);
assert.ok(g.errors.D);
reg.get('Alt+3')();
assert.deepStrictEqual(jumped, ['B', 'C']);
g.sync(null);
assert.strictEqual(reg.size, 0);
console.log('jumpkeys: ok');
