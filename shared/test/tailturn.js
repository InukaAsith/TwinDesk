// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The relay for a phone's screen sharing over Tailscale (shared/tailturn.js, shared/turn.js): who gets it, who may use it, and that
// it relays to this computer alone. The cable's relay (127.0.0.1) stays as it was. Run: node shared/test/tailturn.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Turn } = require('../turn.js');
const Tailnet = require('../tailnet.js');
const { TailTurn, TAIL_TURN_PORT } = require('../tailturn.js');

const usb = new Turn({ port: 47801 }), tail = new Turn({ port: TAIL_TURN_PORT, host: '100.101.102.103' });
assert.strictEqual(usb.ice().iceServers[0].urls, 'turn:127.0.0.1:47801?transport=tcp');
assert.strictEqual(tail.ice().iceServers[0].urls, `turn:100.101.102.103:${TAIL_TURN_PORT}?transport=tcp`);
assert.notStrictEqual(usb.password, tail.password);
for (const [t, yes, no] of [[usb, ['127.0.0.1'], ['192.168.1.9', '100.64.0.9', '']], [tail, ['100.64.0.9', '100.101.102.103'], ['192.168.1.9', '127.0.0.1', '8.8.8.8', '100.128.0.1', '']]]) {
  for (const ip of yes) assert.ok(t._allowedClient(ip), `${t.host} lets ${ip} in`);
  for (const ip of no) assert.ok(!t._allowedClient(ip), `${t.host} keeps ${ip || 'nobody'} out`);
}
assert.ok(tail._allowedPeer('100.101.102.103') && usb._allowedPeer('127.0.0.1'));
for (const ip of ['100.64.0.9', '8.8.8.8', '192.168.1.1', '127.0.0.1', '', undefined]) assert.ok(!tail._allowedPeer(ip), `never relays to ${ip}`);

const mine = Tailnet.mine;
try {
  Tailnet.mine = () => ['100.101.102.103', 'fd7a:115c:a1e0::1'];
  let on = true;
  const r = new TailTurn({ enabled: () => on }), phone = { os: 'android', address: '::ffff:100.64.0.9', transport: 'lan' };
  assert.ok(r.eligible(phone));
  for (const x of [null, { ...phone, os: 'win' }, { ...phone, address: '192.168.1.9' }, { ...phone, transport: 'ble' }]) assert.ok(!r.eligible(x));
  assert.strictEqual(r.iceFor(phone), null, 'nothing offered before it listens');
  on = false; assert.ok(!r.eligible(phone), 'Tailscale switched off'); on = true;
  Tailnet.mine = () => []; assert.ok(!r.eligible(phone), 'no Tailscale here');
} finally { Tailnet.mine = mine; }

// Every desktop host wires TailTurn into its server, shutdown path, and media senders.
const ROOT = path.join(__dirname, '..', '..');
for (const f of ['mac/server.js', 'mac/mesh/server.js', 'windows/server.js', 'windows/mesh/server.js', 'linux/server.js', 'linux/mesh/server.js']) {
  const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.match(s, /const ice = ctx\.ice \|\| ctx\.tailIce;/, `${f} sends tailIce`);
  assert.match(s, /this\.tailTurnWait/, `${f} waits for TailTurn`);
  assert.match(s, /ctx\.tailIce = !ctx\.ice && this\.tailIceFor \? this\.tailIceFor\(ctx\) : null;/, `${f} sets tailIce`);
}
for (const f of ['mac/main.js', 'mac/mesh/main.js', 'windows/main.js', 'windows/mesh/main.js', 'linux/main.js', 'linux/mesh/main.js']) {
  const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.match(s, /shared\/tailturn\.js'\)\.TailTurn/, `${f} creates TailTurn`);
  assert.match(s, /server\.tailTurnWait = \(ctx\) => .*\.waitFor\(ctx\);/, `${f} wires tailTurnWait`);
  assert.match(s, /server\.tailIceFor = \(ctx\) => .*\.iceFor\(ctx\);/, `${f} wires tailIceFor`);
  assert.match(s, /tailTurn\)\.stop\(\)|tailTurn\.stop\(\)/, `${f} stops TailTurn on quit`);
}
for (const f of ['mac/stream.js', 'mac/mesh/stream.js', 'mac/audio.js', 'linux/sender.js', 'linux/sound.js', 'windows/sender.js', 'windows/sound.js']) {
  const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.match(s, /\.ice \|\| .*\.tailIce/, `${f} uses tailIce`);
}
console.log('tailturn: ok');
