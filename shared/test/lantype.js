// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for shared/lantype.js (#140): the interface on the other device's subnet, and its kind.
// Run with: node shared/test/lantype.js
'use strict';

const assert = require('assert');
const { ifaceFor, kindOf, rankOf } = require('../lantype.js');

const ifs = {
  lo: [{ family: 'IPv4', address: '127.0.0.1', netmask: '255.0.0.0', internal: true }],
  enp3s0: [{ family: 'IPv4', address: '192.168.1.5', netmask: '255.255.255.0', internal: false }],
  wlan0: [{ family: 'IPv4', address: '10.0.0.7', netmask: '255.255.0.0', internal: false }],
};
assert.strictEqual(ifaceFor('192.168.1.200', ifs), 'enp3s0');
assert.strictEqual(ifaceFor('::ffff:10.0.4.4', ifs), 'wlan0');
assert.strictEqual(ifaceFor('8.8.8.8', ifs), ''); // routed, not on a subnet here
assert.strictEqual(ifaceFor('ble:aa:bb', ifs), ''); // Bluetooth
assert.strictEqual(kindOf('Ethernet 2', 'win32'), 'Ethernet');
assert.strictEqual(kindOf('Wi-Fi', 'win32'), 'Wi-Fi');
assert.strictEqual(kindOf('WLAN', 'win32'), 'Wi-Fi');
assert.strictEqual(kindOf('vEthernet (WSL)', 'win32'), 'Ethernet');
assert.strictEqual(kindOf('Thunderbolt Networking', 'win32'), 'Thunderbolt');
assert.strictEqual(kindOf('', 'win32'), '');
// Windows in Chinese names its adapters 以太网 / 以太网 3 and WLAN / 无线局域网: the cable was shown as Wi-Fi.
assert.strictEqual(kindOf('以太网 3', 'win32'), 'Ethernet');
assert.strictEqual(kindOf('以太网', 'win32'), 'Ethernet');
assert.strictEqual(kindOf('无线局域网', 'win32'), 'Wi-Fi');
// macOS hardware port classification & priority ranking: Thunderbolt Bridge > Ethernet > Wi-Fi > routed > link-local.
const macPorts = { bridge0: 'Thunderbolt Bridge', en14: 'USB 10/100/1000 LAN', en1: 'Wi-Fi', en0: 'Ethernet' };
const macIfs = {
  bridge0: [
    { family: 'IPv4', address: '10.77.44.1', netmask: '255.255.255.252', internal: false },
    { family: 'IPv4', address: '169.254.10.1', netmask: '255.255.0.0', internal: false },
  ],
  en14: [{ family: 'IPv4', address: '192.168.0.199', netmask: '255.255.255.0', internal: false }],
  en1: [{ family: 'IPv4', address: '192.168.1.50', netmask: '255.255.255.0', internal: false }],
};
assert.strictEqual(kindOf('bridge0', 'darwin', macPorts), 'Thunderbolt');
assert.strictEqual(kindOf('en14', 'darwin', macPorts), 'Ethernet');
assert.strictEqual(kindOf('en1', 'darwin', macPorts), 'Wi-Fi');
const rank = (ip) => rankOf(ip, { ifaces: macIfs, platform: 'darwin', ports: macPorts });
assert.strictEqual(rank('10.77.44.2'), 4);      // static TB4 bridge
assert.strictEqual(rank('169.254.10.2'), 4);    // auto-assigned macOS TB4 link-local bridge
assert.strictEqual(rank('192.168.0.89'), 3);    // Ethernet
assert.strictEqual(rank('192.168.1.99'), 2);    // Wi-Fi
assert.strictEqual(rank('100.64.0.5'), 1);      // routed / Tailscale
assert.strictEqual(rankOf('169.254.99.9', { ifaces: { en14: macIfs.en14 }, platform: 'darwin', ports: macPorts }), 0); // unrelated link-local
assert.strictEqual(rank('ble:aa:bb'), 0);
console.log('lantype: ok');
