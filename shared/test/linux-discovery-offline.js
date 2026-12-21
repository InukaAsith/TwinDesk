// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// linux/discovery.js: while no IPv4 interface is up, 255.255.255.255 returns ENETUNREACH,
// EHOSTUNREACH or ENETDOWN on Linux; don't spam the log with send failures for that.
'use strict';

const assert = require('assert');
const os = require('os');
const { Discovery } = require('../../linux/discovery.js');

const origIfaces = os.networkInterfaces;
const origErr = console.error;
const logged = [];
console.error = (...args) => logged.push(args.join(' '));

try {
  // Offline: no external IPv4 interface up.
  os.networkInterfaces = () => ({ lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }] });
  const d = new Discovery({ id: 'a', name: 'A', port: 47800, fp: 'fp' });
  const makeSock = (code) => ({ send: (_b, _p, _a, cb) => cb(Object.assign(new Error(code), { code })) });

  for (const code of ['ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN']) {
    d.sock = makeSock(code);
    d._send({ t: 'beacon' }, '255.255.255.255');
  }
  assert.strictEqual(logged.length, 0, 'offline broadcast errors are suppressed');

  // Non-broadcast target still logs even offline.
  d.sock = makeSock('ENETUNREACH');
  d._send({ t: 'beacon' }, '203.0.113.255');
  assert.strictEqual(logged.length, 1, 'subnet broadcast error still logged');

  // Online: 255.255.255.255 error is still logged (once per address:code).
  logged.length = 0;
  os.networkInterfaces = () => ({ eth0: [{ family: 'IPv4', address: '203.0.113.10', netmask: '255.255.255.0', internal: false }] });
  d.sock = makeSock('ENETUNREACH');
  d._send({ t: 'beacon' }, '255.255.255.255');
  d._send({ t: 'beacon' }, '255.255.255.255');
  assert.strictEqual(logged.length, 1, 'online broadcast error logged once');
  console.log('linux-discovery-offline: ok');
} finally {
  os.networkInterfaces = origIfaces;
  console.error = origErr;
}
