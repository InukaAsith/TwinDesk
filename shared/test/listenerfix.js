// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notification access given again when Android doesn't run it (shared/listenerfix.js).
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const { watch } = require('../listenerfix.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const ran = [];
  const bridge = Object.assign(new EventEmitter(), { serial: 's', state: 'connecting', adb: { shell: async (s, c) => { ran.push(c); } } });
  const phone = Object.assign(new EventEmitter(), { info: { unbound: false } });
  watch(bridge, phone, 'a/a.N', { waitMs: 10 });
  phone.emit('info'); await wait(40);
  assert.strictEqual(ran.length, 0, 'listening, or switched off by the person');
  phone.info = { unbound: true };
  phone.emit('info'); await wait(40);
  assert.strictEqual(ran.length, 0, 'no wireless debugging');
  bridge.state = 'ready';
  bridge.emit('change'); phone.info = { unbound: false }; await wait(40);
  assert.strictEqual(ran.length, 0, 'it came back by itself');
  phone.info = { unbound: true };
  bridge.emit('change'); bridge.emit('change'); await wait(40);
  assert.deepStrictEqual(ran, ['cmd notification disallow_listener a/a.N; cmd notification allow_listener a/a.N']);
  phone.emit('info'); await wait(40);
  assert.strictEqual(ran.length, 1, 'once');
  console.log('listenerfix ok');
})().catch((e) => { console.error(e); process.exit(1); });
