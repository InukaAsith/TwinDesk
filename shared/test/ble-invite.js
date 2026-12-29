// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A computer's call to an iPhone over Bluetooth says whether a person pressed Connect: after Disconnect on the iPhone it
// answers only that (ios/TwinDesk/Core/Core.swift bleInvite), not the calls a computer makes by itself.
'use strict';
const assert = require('assert');
const { BleHost } = require('../blepipe.js');

const sent = [];
const helper = { on() {}, off() {}, send: (cmd, m) => { sent.push([cmd, m.dev, JSON.parse(m.msg)]); }, request: async () => ({}) };
const host = new BleHost({ helper, server: { blePorts: new Map() }, info: () => ({ id: 'pc' }) });
host.guests.set('D1', { id: 'phone', name: 'iPhone', os: 'ios', at: 0 });
const last = () => sent.pop();

assert.strictEqual(host.invite('phone'), true);
assert.deepStrictEqual(last(), ['bleCtrl', 'D1', { op: 'invite' }], 'by itself: as ever');
host.invite('phone', true);
assert.deepStrictEqual(last(), ['bleCtrl', 'D1', { op: 'invite', user: 1 }], 'a person asked');
assert.strictEqual(host.invite('other', true), false, 'not linked');
assert.strictEqual(sent.length, 0);

// Each system's discovery passes it on: the phone's tile is a person, autophone.js is not.
for (const os of ['windows', 'linux', 'mac']) {
  const { Discovery } = require(`../../${os}/discovery.js`);
  const d = Object.create(Discovery.prototype), got = [];
  const x = { list: () => [{ id: 'phone', address: 'ble:D1' }], invite: (id, user) => got.push([id, user]) };
  d.extras = [x]; d.extra = x;
  d.invite('ble:D1');
  d.invite('ble:D1', true);
  d.invite('ble:D2');
  assert.deepStrictEqual(got, [['phone', true], ['phone', false]], os);
}
console.log('ble-invite: ok');
