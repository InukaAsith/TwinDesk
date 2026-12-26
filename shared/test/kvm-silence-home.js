// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The driven computer hears nothing from its driver for KVM_SILENCE_MS (a Wi-Fi hiccup) and takes its
// input back: it tells the driver too, so the driver comes home instead of driving it blind until the
// emergency keys (two real windows/kvm.js state machines, a link that only went quiet).
// Run with: node shared/test/kvm-silence-home.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');
const P = require('../protocol.js');

const load = Module._load;
const mock = function (id, ...args) {
  if (id === 'electron') return {};
  if (id === '../shared/kvm-map.js') return { KvmMap: class extends EventEmitter { zones() { return null; } reset() {} sendDisplays() {} toPeer(v) { return v; } } };
  return load.call(this, id, ...args);
};
Module._load = mock;
const Kvm = require('../../windows/kvm.js');
Module._load = load;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out');
    await wait(2);
  }
};

function computer() {
  const link = Object.assign(new EventEmitter(), {
    status: { state: 'connected' }, authed: true, peerOs: P.OS.WIN, lastRx: Date.now(), bufferedAmount: 0, hosting: false,
  });
  link.lane = () => null;
  link.send = (m) => {
    const copy = JSON.parse(JSON.stringify(m));
    setTimeout(() => { link.other.lastRx = Date.now(); link.other.emit(copy.t, copy); }, 5);
    return true;
  };
  const helper = Object.assign(new EventEmitter(), { send() {}, request: async () => ({}), stop() {} });
  const settings = { kvm: { speed: 1, linked: true, beDriven: true, driveOther: true, mouse: true, keyboard: true, pcSide: 'left', linkedBy: {} }, keys: { swapCtrlCmd: false }, files: {} };
  Module._load = mock;
  const kvm = new Kvm({ link, helper, settings, fileRecv: { onRelease() {} }, fileDrop: {}, clip: { sendIfChanged() {} }, onChange() {} });
  Module._load = load;
  return { link, kvm };
}

(async () => {
  const quiet = console.log;
  console.log = (...m) => { if (!/^\[(lane|kvm)\]/.test(String(m[0]))) quiet(...m); };
  const a = computer();
  const b = computer();
  a.link.other = b.link;
  b.link.other = a.link;

  a.kvm._take({ side: 'left', offset: 0.5 });
  await until(() => b.kvm.mode === 'driven' && a.kvm.mode === 'driving');
  b.link.lastRx = b.kvm.sharedAt = Date.now() - P.KVM_SILENCE_MS - 100; // B heard nothing from A for a while; the socket stays open
  await until(() => b.kvm.mode === 'home', 1000);
  await until(() => a.kvm.mode === 'home', 1000); // A heard B let go: it isn't left driving B blind

  a.kvm._setMode('home', '');
  b.kvm._setMode('home', '');
  console.log = quiet;
  console.log('kvm-silence-home: ok');
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
