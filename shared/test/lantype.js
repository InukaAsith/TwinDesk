// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for shared/lantype.js (#140): the interface on the other device's subnet, and its kind.
// Run with: node shared/test/lantype.js
'use strict';

const assert = require('assert');
const { ifaceFor, kindOf, rankOf, v4 } = require('../lantype.js');

const ifs = {
  lo: [{ family: 'IPv4', address: '127.0.0.1', netmask: '255.0.0.0', internal: true }],
  enp3s0: [{ family: 'IPv4', address: '192.168.1.5', netmask: '255.255.255.0', internal: false }],
  wlan0: [{ family: 'IPv4', address: '10.0.0.7', netmask: '255.255.0.0', internal: false }],
  bridge0: [{ family: 'IPv4', address: '10.77.44.1', netmask: '255.255.255.252', internal: false }],
  en0: [{ family: 'IPv4', address: '192.168.0.50', netmask: '255.255.255.0', internal: false }],
  en14: [{ family: 'IPv4', address: '192.168.0.199', netmask: '255.255.255.0', internal: false }],
};
const macPorts = {
  en0: 'Wi-Fi',
  en14: 'USB 10/100/1000 LAN',
  bridge0: 'Thunderbolt Bridge',
  en5: 'Thunderbolt Ethernet',
};

// v4 strict octet bounds
assert.strictEqual(v4('10.77.44.2'), 0x0a4d2c02);
assert.strictEqual(v4('::ffff:10.77.44.2'), 0x0a4d2c02);
assert.strictEqual(v4('256.0.0.1'), null);
assert.strictEqual(v4('999.1.1.1'), null);
assert.strictEqual(v4('10.77.44.300'), null);

assert.strictEqual(ifaceFor('192.168.1.200', ifs), 'enp3s0');
assert.strictEqual(ifaceFor('::ffff:10.0.4.4', ifs), 'wlan0');
assert.strictEqual(ifaceFor('8.8.8.8', ifs), ''); // routed, not on a subnet here
assert.strictEqual(ifaceFor('ble:aa:bb', ifs), ''); // Bluetooth

// Longest-prefix matching when subnets overlap (e.g., /16 vs /30)
const overlapIfs = {
  broad: [{ family: 'IPv4', address: '10.77.0.1', netmask: '255.255.0.0', internal: false }],
  bridge0: [{ family: 'IPv4', address: '10.77.44.1', netmask: '255.255.255.252', internal: false }],
};
assert.strictEqual(ifaceFor('10.77.44.2', overlapIfs), 'bridge0');
assert.strictEqual(ifaceFor('10.77.1.5', overlapIfs), 'broad');

// macOS kinds and rankings
assert.strictEqual(kindOf('bridge0', 'darwin', macPorts), 'Thunderbolt');
assert.strictEqual(kindOf('en14', 'darwin', macPorts), 'Ethernet');
assert.strictEqual(kindOf('en5', 'darwin', macPorts), 'Ethernet');
assert.strictEqual(kindOf('en0', 'darwin', macPorts), 'Wi-Fi');
assert.strictEqual(rankOf('10.77.44.2', { ifaces: ifs, platform: 'darwin', ports: macPorts }), 4);
assert.strictEqual(rankOf('192.168.0.79', { ifaces: { en14: ifs.en14 }, platform: 'darwin', ports: macPorts }), 3);
assert.strictEqual(rankOf('192.168.0.89', { ifaces: { en0: ifs.en0 }, platform: 'darwin', ports: macPorts }), 2);
assert.strictEqual(rankOf('8.8.8.8', { ifaces: ifs, platform: 'darwin', ports: macPorts }), 1);
assert.strictEqual(rankOf('127.0.0.1', { ifaces: ifs, platform: 'darwin', ports: macPorts }), 0);
assert.strictEqual(rankOf('256.77.44.2', { ifaces: ifs, platform: 'darwin', ports: macPorts }), 0);

// Link-local 169.254.x.x: Thunderbolt bridge ranks 4; non-bridge Ethernet or unknown ranks 0
const tbLinkLocalIfs = {
  bridge0: [{ family: 'IPv4', address: '169.254.10.1', netmask: '255.255.0.0', internal: false }],
};
assert.strictEqual(rankOf('169.254.10.2', { ifaces: tbLinkLocalIfs, platform: 'darwin', ports: macPorts }), 4);
const ethLinkLocalIfs = {
  en14: [{ family: 'IPv4', address: '169.254.20.1', netmask: '255.255.0.0', internal: false }],
};
assert.strictEqual(rankOf('169.254.20.2', { ifaces: ethLinkLocalIfs, platform: 'darwin', ports: macPorts }), 0);
assert.strictEqual(rankOf('169.254.99.9', { ifaces: ifs, platform: 'darwin', ports: macPorts }), 0);

// Windows: generic "Ethernet 2" name must NOT mask a Thunderbolt Networking InterfaceDescription
assert.strictEqual(kindOf('Ethernet 2', 'win32', { 'Ethernet 2': 'Thunderbolt(TM) Networking' }), 'Thunderbolt');
assert.strictEqual(kindOf('Ethernet 2', 'win32', { 'Ethernet 2': 'Realtek PCIe GbE Family Controller' }), 'Ethernet');
assert.strictEqual(kindOf('Wi-Fi', 'win32', {}), 'Wi-Fi');
assert.strictEqual(kindOf('WLAN', 'win32', {}), 'Wi-Fi');
assert.strictEqual(kindOf('vEthernet (WSL)', 'win32', {}), 'Ethernet');
assert.strictEqual(kindOf('', 'win32', {}), '');
// Windows in Chinese names its adapters 以太网 / 以太网 3 and WLAN / 无线局域网: the cable was shown as Wi-Fi.
assert.strictEqual(kindOf('以太网 3', 'win32', {}), 'Ethernet');
assert.strictEqual(kindOf('以太网', 'win32', {}), 'Ethernet');
assert.strictEqual(kindOf('无线局域网', 'win32', {}), 'Wi-Fi');

// Linux: generic usb0 displays Ethernet and ranks 3 (not 4), keeping Thunderbolt classification consistent
const linuxUsbIfs = {
  usb0: [{ family: 'IPv4', address: '10.99.0.1', netmask: '255.255.255.0', internal: false }],
};
assert.strictEqual(kindOf('usb0', 'linux'), 'Ethernet');
assert.strictEqual(rankOf('10.99.0.2', { ifaces: linuxUsbIfs, platform: 'linux' }), 3);

console.log('lantype: ok');
