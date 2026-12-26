// SPDX-License-Identifier: GPL-3.0-only
// Exercise actual one-to-one message ordering without a desktop, sockets or keyboard injection.
'use strict';
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const P = require('../protocol.js');
const T = P.T;

function computer(platform) {
  const load = Module._load;
  Module._load = function (id, ...args) {
    if (id === 'electron') return {};
    if (id === './pointeraccel.js') return { watch() {}, get: () => ({}) };
    if (id === '../shared/kvm-map.js') return { KvmMap: class extends EventEmitter {
      zones() { return null; }
      reset() {}
      sendDisplays() {}
      land(v) { return v; }
    } };
    return load.call(this, id, ...args);
  };
  try {
    const Kvm = require('../../' + platform + '/kvm.js');
    const link = Object.assign(new EventEmitter(), {
      status: { state: 'connected' }, authed: true, peerOs: P.OS.WIN, lastRx: Date.now(),
      bufferedAmount: 0, hosting: false, lane: () => null, send: () => true,
    });
    const helper = Object.assign(new EventEmitter(), { send() {}, request: async () => ({}), stop() {} });
    const settings = { kvm: { linked: true, beDriven: true, driveOther: true, mouse: true,
      keyboard: true, pcSide: 'left', linkedBy: {} }, keys: {}, files: {} };
    const kvm = new Kvm({ link, helper, settings, fileRecv: { onRelease() {} }, fileDrop: {},
      clip: { sendIfChanged() {} }, onChange() {} });
    kvm.keys.refresh = () => {};
    return { kvm, link };
  } finally {
    Module._load = load;
  }
}

async function test(platform) {
  const { kvm, link } = computer(platform);
  let num = false;
  kvm.caps.get = async () => ({ num });
  kvm.caps.set = async (_, value) => { if (typeof value === 'boolean') num = value; };
  const receive = (t, args) => link.emit(t, { t, ...args });
  receive(T.KVM_TAKE, { route: 1, mouse: false });
  receive(T.KVM_CAPS, { num: true });
  assert.equal(num, true, platform + ': first accepted take syncs Num Lock');
  receive(T.KVM_RELEASE, { route: 1 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(num, false, 'release restores our own Num Lock');
  receive(T.KVM_HOME, { route: 1 });
  receive(T.KVM_CAPS, { num: true });
  assert.equal(num, false, 'unsolicited home is ignored');

  receive(T.KVM_TAKE, { route: 2, mouse: false });
  receive(T.KVM_RELEASE, { route: 2 });
  receive(T.KVM_CAPS, { num: true });
  assert.equal(num, false, 'late state after release is ignored');
  await new Promise(resolve => setImmediate(resolve));

  for (const toggle of [false, true, false]) {
    num = true;
    kvm._take({});
    if (toggle) kvm._driveEvent({ t: T.K_KEY_DOWN, code: 'NumLock' });
    receive(T.KVM_HOME, { route: kvm.route });
    receive(T.KVM_CAPS, { num: false });
    assert.equal(num, !toggle, 'only a forwarded toggle can change Num Lock on return');
  }
}

(async () => {
  for (const platform of ['linux', 'windows']) await test(platform);
  console.log('kvm-numlock: ok');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
