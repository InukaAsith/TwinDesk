// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The silence count (shared/silence.js): from the crossing, then from the last look that found something new.
// The clock set back or forward is in kvm-first-crossing.js, with the real state machines.
// Run with: node shared/test/silence.js
'use strict';

const assert = require('assert');
const { Silence } = require('../silence.js');

let clock = 0;
const s = new Silence(() => clock);
const look = (rx) => { clock += 250; return s.ms(rx); };

assert.strictEqual(look(5), 250, 'an idle link: from the crossing, however old its last message');
assert.strictEqual(look(5), 500, 'still nothing');
assert.strictEqual(look(9000), 0, 'heard');
assert.strictEqual(look(9000), 250, 'then from there');
assert.strictEqual(look(7), 0, 'heard, by a clock that was set back');
assert.strictEqual(look(7), 250, 'then from there');
s.start();
assert.strictEqual(look(7), 250, 'the next crossing starts again');
console.log('silence: ok');
