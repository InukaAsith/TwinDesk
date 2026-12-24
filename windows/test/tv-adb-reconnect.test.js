// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PhoneBridge } = require('../mesh/phone-bridge.js');

test('a TV keeps its ADB preference while input falls back to Accessibility', () => {
  const preference = { input: 'adb', inputPicked: true };
  const messages = [];
  const bridge = Object.assign(Object.create(PhoneBridge.prototype), {
    getSettings: () => ({ phone: preference }),
    phone: { info: { caps: ['tv'] } },
    server: { current: { os: 'android' }, sendToClient: (message) => messages.push(message.via) },
    input: {},
    phoneInput: true,
    control: { closed: false },
  });

  assert.equal(bridge.ctl, bridge.control);
  bridge.tellVia();
  bridge.control.closed = true;
  assert.equal(bridge.ctl, bridge.input);
  bridge.tellVia();
  bridge.control = { closed: false };
  assert.equal(bridge.ctl, bridge.control);
  bridge.tellVia();
  assert.deepEqual(messages, ['adb', 'phone', 'adb']);
  assert.deepEqual(preference, { input: 'adb', inputPicked: true });

  preference.input = 'phone';
  assert.equal(bridge.ctl, bridge.input);
  bridge.tellVia();
  assert.equal(messages.at(-1), 'phone');
});

test('TV ADB reconnect uses the paired TV address and skips pairing services', async () => {
  const address = '192.0.2.10';
  const attempts = [];
  let connected = false;
  const bridge = Object.assign(Object.create(PhoneBridge.prototype), {
    getSettings: () => ({ phone: { input: 'adb', inputPicked: true } }),
    phone: { info: { caps: ['tv'] } },
    server: { current: { os: 'android' } },
    adbAddress: () => address,
    lastPort: new Map(),
    _findDevice: async () => connected ? address + ':43210' : null,
    _startControl: async () => { assert.equal(bridge.serial, address + ':43210'); },
    adb: {
      available: true,
      mdns: async () => [
        { type: 'connect', address: '192.0.2.11', port: 43211 },
        { type: 'pairing', address, port: 43212 },
        { type: 'connect', address, port: 43210 },
      ],
      connect: async (host, port) => {
        attempts.push([host, port]);
        connected = true;
        return { ok: true };
      },
    },
  });

  await bridge._step();
  assert.deepEqual(attempts, [[address, 43210]]);
  assert.equal(bridge.lastPort.get(address), 43210);
  assert.equal(bridge.serial, address + ':43210');
});
