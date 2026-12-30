// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/ifaces.js: one look at the adapters serves everyone for KEEP_MS, a change is seen after it,
// and what the state and discovery ask goes through it.
// Run with: node shared/test/ifaces.js
'use strict';

const assert = require('assert');
const os = require('os');

const real = os.networkInterfaces, clock = performance.now;
let now = 1000, looks = 0;
const nic = (address) => ({ Ethernet: [{ family: 'IPv4', address, netmask: '255.255.255.0', internal: false }] });
let nics = nic('192.168.1.5');
performance.now = () => now;
os.networkInterfaces = () => { looks++; if (!nics) throw new Error('no adapters'); return nics; };
try {
  const { interfaces, KEEP_MS } = require('../ifaces.js');
  const D = require('../../windows/discovery.js');
  const { ifaceFor } = require('../lantype.js');
  const Tailnet = require('../tailnet.js');

  assert.strictEqual(D.interfaces()[0].address, '192.168.1.5');
  assert.strictEqual(ifaceFor('192.168.1.9'), 'Ethernet');
  Tailnet.mine();
  interfaces();
  assert.strictEqual(looks, 1, 'one look for a whole state');

  nics = nic('10.0.0.7');
  now += KEEP_MS - 1;
  assert.strictEqual(D.interfaces()[0].address, '192.168.1.5', 'kept');
  now += 1;
  assert.strictEqual(D.interfaces()[0].address, '10.0.0.7', 'another network is seen');
  assert.strictEqual(looks, 2);

  now += KEEP_MS;
  nics = null;
  assert.throws(() => interfaces(), /no adapters/);
  nics = nic('10.0.0.8');
  assert.strictEqual(D.interfaces()[0].address, '10.0.0.8', 'asked again after a failure');

  os.networkInterfaces = () => nic('172.16.0.2');
  assert.strictEqual(D.interfaces()[0].address, '172.16.0.2', 'a test’s own adapters at once');
} finally {
  os.networkInterfaces = real;
  performance.now = clock;
}
console.log('ifaces: ok');
