// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/autophone.js: a paired phone that comes nearby is asked once; not one let go, busy, older or over Bluetooth.
// Run: node shared/test/autophone.js
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const { autoPhone, kick, GONE_MS } = require('../autophone.js');

let on = false, idle = true, t = 1e6, list = [], asked = [], timers = [];
const e = new EventEmitter(), pm = new EventEmitter();
const run = () => { for (const f of timers.splice(0)) f(); };
const change = (l) => { if (l) list = l; e.emit('change'); run(); const a = asked; asked = []; return a; };
const p = (x = {}) => ({ id: 'p', name: 'Pixel', address: '192.0.2.5', connected: false, free: true, ...x });
autoPhone({ on: () => on, nearby: () => list, idle: () => idle, invite: (a) => asked.push(a), changes: [e], powerMonitor: pm, now: () => t, setTimer: (f) => timers.push(f) });

assert.deepStrictEqual(change([p()]), [], 'off: nothing');
on = true; kick(); run();
assert.ok(asked.length > 1 && asked.every((a) => a === '192.0.2.5'), 'turned on: asked now, more than once'); asked = [];
assert.deepStrictEqual(change(), [], 'still there: not again');
change([p({ connected: true })]);
assert.deepStrictEqual(change([p()]), [], 'let go: stays so');
change([]); t += 60000;
assert.deepStrictEqual(change([p()]), [], 'a short absence isn’t a return');
change([]); t += GONE_MS + 1;
assert.ok(change([p()]).length, 'back after a while: asked');
// Hours in the list with no change in between, then one: not new.
t += 10 * GONE_MS;
assert.deepStrictEqual(change(), []);
const fresh = (x) => { change([]); t += GONE_MS + 1; return change([p(x)]); };
assert.deepStrictEqual(fresh({ free: false }), [], 'in another session');
assert.deepStrictEqual(change([p()]), [], '… and free later: not taken then');
assert.deepStrictEqual(fresh({ free: undefined }), [], 'an older phone app');
assert.deepStrictEqual(fresh({ address: 'ble:3' }), [], 'Bluetooth only');
assert.deepStrictEqual(fresh({ address: 'blp:3' }), [], 'Bluetooth only');
idle = false;
assert.deepStrictEqual(fresh(), [], 'this computer has a session');
idle = true;
assert.deepStrictEqual(change(), [], '… and when it ends, nothing starts by itself');
// It connects after the first ask: no more asks.
change([]); t += GONE_MS + 1; list = [p()]; e.emit('change'); timers.shift()(); list = [p({ connected: true })]; e.emit('change'); run();
assert.strictEqual(asked.length, 1); asked = [];
// Awake again: one let go stays so; one that was only nearby is asked.
list = [p()]; pm.emit('resume'); assert.deepStrictEqual(change(), []);
fresh({ free: false }); pm.emit('resume'); assert.ok(change([p()]).length);
on = false; fresh(); assert.deepStrictEqual(change([p({ id: 'q' })]), [], 'off again');
console.log('autophone: ok');
