// TwinDesk — GPL-3.0, see LICENSE.
// Phone bridge (bridge/twindesk-bridge.js, docs/phone-bridge.md): which address the helper on the
// phone forwards to, which ports, and what it reads from adb and ss.
// Run: node shared/test/phone-bridge.test.js
'use strict';

const assert = require('assert');
const { parsePhoneAddrs, pickTarget, parseListenPorts, forwards, sameNet } = require('../../bridge/twindesk-bridge.js');

// `ip -4 -o addr show` on a phone on another phone's hotspot (wlan0) that USB-tethers the computer.
const addrs = parsePhoneAddrs([
  '1: lo    inet 127.0.0.1/8 scope host lo\\       valid_lft forever preferred_lft forever',
  '23: wlan0    inet 10.42.17.155/24 brd 10.42.17.255 scope global wlan0\\       valid_lft forever preferred_lft forever',
  '31: rndis0    inet 192.168.153.104/24 brd 192.168.153.255 scope global rndis0\\       valid_lft forever preferred_lft forever',
  '40: ccmni4    inet 100.75.142.252/8 scope global ccmni4\\       valid_lft forever preferred_lft forever',
  '41: v4-rmnet0@rmnet0    inet 192.0.0.4/32 scope global v4-rmnet0',
].join('\n'));
assert.deepStrictEqual(addrs.map((a) => a.iface), ['wlan0', 'rndis0', 'ccmni4', 'v4-rmnet0']);
assert.deepStrictEqual(addrs[1], { iface: 'rndis0', address: '192.168.153.104', prefix: 24 });

assert.ok(sameNet('192.168.153.20', '192.168.153.104', 24));
assert.ok(!sameNet('192.168.154.20', '192.168.153.104', 24));
assert.ok(sameNet('10.1.2.3', '10.200.0.1', 8));

// The computer's address on the cable network.
assert.deepStrictEqual(pickTarget(addrs, ['10.0.0.5', '192.168.153.20']), { iface: 'rndis0', address: '192.168.153.20' });
// No tethering: none (adb reverse).
assert.strictEqual(pickTarget(addrs, ['172.17.0.1', '10.0.0.5']), null);
// On the phone's Wi-Fi as well as its cable: the cable first.
assert.deepStrictEqual(pickTarget(addrs, ['10.42.17.30', '192.168.153.20']), { iface: 'rndis0', address: '192.168.153.20' });
// Only on the phone's Wi-Fi (or hotspot): that network is the computer's side then.
assert.deepStrictEqual(pickTarget(addrs, ['10.42.17.30']), { iface: 'wlan0', address: '10.42.17.30' });

// TwinDesk's listening ports, on every address only (127.0.0.1 ones are its own).
const ss = [
  'LISTEN 0      511          0.0.0.0:47800      0.0.0.0:*    users:(("twindesk",pid=112152,fd=152))',
  'LISTEN 0      511          0.0.0.0:41699      0.0.0.0:*    users:(("twindesk",pid=113613,fd=17))',
  'LISTEN 0      511        127.0.0.1:38123      0.0.0.0:*    users:(("twindesk",pid=112152,fd=60))',
  'LISTEN 0      4096               *:47802            *:*    users:(("twindesk",pid=112152,fd=70))',
  'LISTEN 0      4096         0.0.0.0:22         0.0.0.0:*    users:(("sshd",pid=900,fd=3))',
  'LISTEN 0      511             [::]:5173          [::]:*    users:(("node",pid=7,fd=20))',
].join('\n');
assert.deepStrictEqual(parseListenPorts(ss), [41699, 47800, 47802]);
assert.deepStrictEqual(parseListenPorts(''), []);

// Each port to the computer, same number; through adb reverse, a port of the phone's own.
assert.deepStrictEqual(forwards([47800, 41699], '192.168.153.20'), [[47800, '192.168.153.20', 47800], [41699, '192.168.153.20', 41699]]);
assert.deepStrictEqual(forwards([47800, 41699], null, new Map([[47800, 35989]])), [[47800, '127.0.0.1', 35989]]); // 41699: no reverse port yet
assert.deepStrictEqual(forwards([47800], null), []);

console.log('phone-bridge ok');
