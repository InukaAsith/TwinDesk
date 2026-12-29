// TwinDesk — GPL-3.0, see LICENSE.
// Phone hop (hop/twindesk-hop.js, docs/phone-hop.md): which address the helper on the
// phone forwards to, which ports, and what it reads from adb and ss.
// Run: node shared/test/phone-hop.test.js
'use strict';

const assert = require('assert');
const { parsePhoneAddrs, pickTarget, parseListenPorts, forwards, sameNet, wifiSide, hint } = require('../../hop/twindesk-hop.js');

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
assert.deepStrictEqual(pickTarget(addrs, ['10.0.0.5', '192.168.153.20']), { iface: 'rndis0', address: '192.168.153.20', phone: '192.168.153.104' });
// No tethering: none (adb reverse).
assert.strictEqual(pickTarget(addrs, ['172.17.0.1', '10.0.0.5']), null);
// On the phone's Wi-Fi as well as its cable: the cable first.
assert.deepStrictEqual(pickTarget(addrs, ['10.42.17.30', '192.168.153.20']), { iface: 'rndis0', address: '192.168.153.20', phone: '192.168.153.104' });
// Only on the phone's Wi-Fi (or hotspot): that network is the computer's side then.
assert.deepStrictEqual(pickTarget(addrs, ['10.42.17.30']), { iface: 'wlan0', address: '10.42.17.30', phone: '10.42.17.155' });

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

// Where the far phone reaches phone A: its Wi-Fi, not the cable, not mobile data.
const target = pickTarget(addrs, ['192.168.153.20']);
assert.deepStrictEqual(wifiSide(addrs, target), ['10.42.17.155']);
assert.deepStrictEqual(hint(target, ['10.42.17.155'], 47802, 1000), { v: 1, via: ['192.168.153.104'], at: ['10.42.17.155'], turn: 47802, until: 16000 });
assert.deepStrictEqual(hint(null, ['10.42.17.155'], 47802, 0).via, ['127.0.0.1']); // through adb reverse

// TwinDesk's side (shared/phonehop.js, linux/wired.js and linux/mesh/wired.js).
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-hop-'));
const load = Module._load;
Module._load = function (id, ...a) { return id === 'electron' ? { app: { getPath: () => dir } } : load.call(this, id, ...a); };
const phoneHop = require('../phonehop.js');
phoneHop._setDir(dir);
const file = path.join(dir, phoneHop.FILE);
assert.strictEqual(phoneHop.match('192.168.153.104'), null, 'no note, no hop');
fs.writeFileSync(file, JSON.stringify(hint(target, ['10.42.17.155'], 47802)));
assert.ok(phoneHop.match('192.168.153.104'), 'a session from phone A comes through the hop');
assert.ok(phoneHop.match('::ffff:192.168.153.104'));
assert.strictEqual(phoneHop.match('192.168.153.20'), null);
const base = { iceTransportPolicy: 'relay', iceServers: [{ urls: 'turn:127.0.0.1:47802?transport=tcp', username: 'td', credential: 'x' }] };
const ice = phoneHop.ice(base, phoneHop.match('192.168.153.104'));
assert.deepStrictEqual(ice.iceServers.map((x) => x.urls), ['turn:127.0.0.1:47802?transport=tcp', 'turn:10.42.17.155:47802?transport=tcp']);
assert.strictEqual(ice.iceServers[1].credential, 'x');
assert.strictEqual(base.iceServers.length, 1, 'the base stays as it was');
assert.strictEqual(phoneHop.ice(base, null), base);
assert.strictEqual(phoneHop.match('192.168.153.104', Date.now() + 60000), null, 'stale after the hop stops writing');
fs.writeFileSync(file, '{"v":1,"via":["x"],"at":[],"turn":0}');
assert.strictEqual(phoneHop.match('192.168.153.104'), null, 'not a note');
fs.writeFileSync(file, JSON.stringify(hint(target, ['10.42.17.155'], 47802)));

const { EventEmitter } = require('events');
for (const d of ['linux', 'linux/mesh']) {
  const { Wired } = require(path.join(__dirname, '..', '..', d, 'wired.js'));
  const sessions = [];
  const peer = new EventEmitter();
  peer.all = () => sessions;
  peer.ctxOf = () => null;
  const raw = { current: null };
  const w = new Wired({ adb: { available: false }, raw, peer, getId: () => 'me', getName: () => 'PC' });
  let started = 0;
  w._relay = () => { started++; return Promise.resolve(); };
  w._ice = () => base;
  const far = { os: 'android', address: '192.168.153.104', transport: 'ip' };
  assert.strictEqual(raw.iceFor(far), null, `${d}: relay not up yet`);
  assert.strictEqual(started, 1, `${d}: a hop session starts the relay`);
  w.turnOk = true;
  assert.deepStrictEqual(raw.iceFor(far).iceServers.length, 2, `${d}: the relay, at the hop too`);
  assert.strictEqual(raw.iceFor({ os: 'android', address: '10.0.0.9', transport: 'ip' }), null, `${d}: Wi-Fi as before`);
  assert.strictEqual(raw.iceFor({ os: 'android', address: '127.0.0.1', transport: 'ip' }).iceServers.length, 1, `${d}: the cable as before`);
  assert.strictEqual(raw.iceFor({ os: 'win', address: '192.168.153.104', transport: 'ip' }), null, `${d}: phones only`);
  // A session that began before the relay was up gets it at the next poll.
  const late = { ...far };
  sessions.push(late); raw.current = late;
  w._hopIce();
  assert.ok(late.ice, `${d}: given the relay later`);
  w.turn.stop && w.turn.stop();
}
Module._load = load;
fs.rmSync(dir, { recursive: true, force: true });

console.log('phone-hop ok');
process.exit(0);
