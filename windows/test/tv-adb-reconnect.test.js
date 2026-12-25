// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PhoneBridge } = require('../mesh/phone-bridge.js');

test('a TV keeps its ADB preference while input falls back to Accessibility', () => {
  const preference = { input: 'adb', inputPicked: true, tvAdb: true };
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
  assert.deepEqual(preference, { input: 'adb', inputPicked: true, tvAdb: true });

  preference.input = 'phone';
  assert.equal(bridge.ctl, bridge.input);
  bridge.tellVia();
  assert.equal(messages.at(-1), 'phone');
});

test('off (the default): a TV is as any phone, and its Accessibility stays the choice', () => {
  const messages = [];
  const bridge = Object.assign(Object.create(PhoneBridge.prototype), {
    getSettings: () => ({ phone: { input: 'adb', inputPicked: true } }),
    phone: { info: { caps: ['tv'] } },
    server: { current: { os: 'android' }, sendToClient: (message) => messages.push(message) },
    control: null,
  });
  assert.equal(bridge.tvAdb, false);
  bridge.tellVia();
  assert.equal(messages[0].via, 'adb');
  assert.ok(!('tv' in messages[0]));
});

async function reconnect(ports, lastPort) {
  const address = '192.0.2.10';
  const attempts = [];
  let connected = false;
  const bridge = Object.assign(Object.create(PhoneBridge.prototype), {
    getSettings: () => ({ phone: { input: 'adb', inputPicked: true, tvAdb: true } }),
    phone: { info: { caps: ['tv'] } },
    server: { current: { os: 'android' } },
    adbAddress: () => address,
    lastPort: new Map([[address, lastPort]]),
    _findDevice: async () => connected ? address + ':43210' : null,
    _set: () => {},
    _startControl: async () => { assert.equal(bridge.serial, address + ':43210'); },
    adb: {
      available: true,
      mdns: async () => [
        { type: 'connect', address: '192.0.2.11', port: 43211 },
        { type: 'pairing', address, port: 43212 },
        ...ports.map((port) => ({ type: 'connect', address, port })),
      ],
      connect: async (host, port) => {
        attempts.push([host, port]);
        connected = port === 43210;
        return { ok: connected };
      },
    },
  });

  await bridge._step();
  assert.ok(attempts.length <= 3);
  assert.ok(attempts.every(([host, port]) => host === address && ports.includes(port)));
  assert.equal(bridge.lastPort.get(address), 43210);
  assert.equal(bridge.serial, address + ':43210');
  return attempts;
}

test('TV ADB reconnect uses the paired TV address and skips pairing services', async () => {
  assert.deepEqual(await reconnect([43210]), [['192.0.2.10', 43210]]);
});

test('a fresh TV port remains reachable when the mDNS cache contains stale ports', async () => {
  await reconnect([43210, 43213, 43214, 43215], 43213);
});
