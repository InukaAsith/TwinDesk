// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Full KVM: no native input lane on our own helper, not even before the service is up (the moves
// went past the service's return watch and the pointer never came back).
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const path = require('path');
process.env.TWINDESK_KVM_SOCK = path.join(__dirname, 'no-such-kvm.sock'); // the service isn't there (yet)

class Base extends EventEmitter {
  request(cmd, args) { return Promise.resolve({ cmd, ...args, port: 4242 }); }
  send() {}
}
const Helper = require('../fullkvm/route.js')(Base);

(async () => {
  const h = new Helper();
  assert.ok(h.svc, 'Full KVM is on in this checkout');
  assert.strictEqual(h.viaService, false);
  await assert.rejects(h.request('lane', { op: 'bind', lane: 1 }), /no native lane/);
  assert.deepStrictEqual(await h.request('info', {}), { cmd: 'info', port: 4242 }); // the rest still goes to ours
  h.svc.stop();

  const gate = require('../fullkvm-gate.js');
  gate.set(false); // the Login & admin plugin off: our helper's lane as ever
  const plain = new Helper();
  assert.strictEqual(plain.svc, null);
  assert.strictEqual((await plain.request('lane', { op: 'bind', lane: 1 })).port, 4242);
  // Turned on while it runs: the service is used (no native lane then); off again: ours, its lane as ever.
  plain.useService(true);
  assert.ok(plain.svc && !plain.svc.stopped, 'on: it connects to the service');
  await assert.rejects(plain.request('lane', { op: 'bind', lane: 1 }), /no native lane/);
  plain.useService(false);
  assert.strictEqual(plain.svc, null, 'off: the service let go (never connected here)');
  assert.strictEqual((await plain.request('lane', { op: 'bind', lane: 1 })).port, 4242);
  gate.set(true);
  console.log('fullkvm-lane: ok');
})().catch((e) => { console.error(e); process.exit(1); });
