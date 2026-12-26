// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The first crossing after a while at home, on a link that was idle: the other computer was last heard
// longer ago than KVM_SILENCE_MS and its answer takes a moment. The pointer stays across instead of
// coming home with "stopped answering"; one that never answers still brings it home (KVM_TAKE_TIMEOUT_MS),
// and so does one that goes quiet later, whatever the clock is set to meanwhile (two real state machines
// each time).
// Run with: node shared/test/kvm-first-crossing.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');
const P = require('../protocol.js');

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return {};
  if (id === '../shared/kvm-map.js') return { KvmMap: class extends EventEmitter { zones() { return null; } reset() {} sendDisplays() {} toPeer(v) { return v; } } };
  return load.call(this, id, ...args);
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const helper = () => Object.assign(new EventEmitter(), { running: true, send() {}, request: async () => ({ ok: true }), stop() {} });
const ANSWER_MS = 400; // there and back: longer than the watch's 250 ms

// One-to-one, Windows and Linux.
function single(file) {
  const Kvm = require(file);
  const make = () => {
    const link = Object.assign(new EventEmitter(), {
      status: { state: 'connected' }, authed: true, peerOs: P.OS.WIN, lastRx: Date.now(), bufferedAmount: 0, hosting: false,
    });
    link.lane = () => null;
    link.send = (m) => {
      const copy = JSON.parse(JSON.stringify(m));
      if (link.up !== false) setTimeout(() => { link.other.lastRx = Date.now(); link.other.emit(copy.t, copy); }, ANSWER_MS / 2);
      return true;
    };
    const settings = { kvm: { speed: 1, linked: true, beDriven: true, driveOther: true, mouse: true, keyboard: true, pcSide: 'left', linkedBy: {} }, keys: { swapCtrlCmd: false }, files: {} };
    const kvm = new Kvm({ link, helper: helper(), settings, fileRecv: { onRelease() {} }, fileDrop: {}, clip: { sendIfChanged() {} }, onChange() {} });
    return { kvm, link };
  };
  const a = make();
  const b = make();
  a.link.other = b.link;
  b.link.other = a.link;
  return { a: a.kvm, b: b.kvm, heard: a.link, cut: () => { b.link.up = false; }, take: () => a.kvm._take({ side: 'left', offset: 0.5 }) };
}

// One-to-one, on a Mac.
function singleMac() {
  const { Kvm } = require('../../mac/kvm.js');
  const make = () => {
    const server = new EventEmitter();
    server.current = { deviceId: 'peer', name: 'Peer', lastRx: Date.now(), transport: 'ip' };
    server.sendToClient = (m) => {
      const copy = JSON.parse(JSON.stringify(m));
      if (server.up !== false) setTimeout(() => { server.other.current.lastRx = Date.now(); server.other.emit(`t:${copy.t}`, copy); }, ANSWER_MS / 2);
    };
    const settings = { kvm: { ...KVM, pcSide: 'top', along: 0 }, keys: KEYS };
    const kvm = new Kvm({ server, helper: helper(), getSettings: () => settings, clipboard: { sendIfChanged() {} }, input: { releaseAll() {} }, drop: drop(), fileSend: fileSend() });
    return { kvm, server };
  };
  const a = make();
  const b = make();
  a.server.other = b.server;
  b.server.other = a.server;
  return { a: a.kvm, b: b.kvm, heard: a.server.current, cut: () => { b.server.up = false; }, take: () => a.kvm._take({ where: { side: 'top', offset: 0.5 } }) };
}

const KVM = { mouse: true, keyboard: true, driveOther: true, beDriven: true, linked: true, linkedBy: {}, portalsOn: false, portalsByPeer: {}, resistancePx: 120, speed: 1, ble: true };
const KEYS = { hotkey: 'AltRight', lockKeys: 'F14' };
const fileSend = () => Object.assign(new EventEmitter(), { dragOn: false, anyPeerDrag: false, peerDragOf: () => false, planDrag: () => null });
const drop = () => ({ dragIn: { dragging: false, onDriven() {}, cancel() {} }, cancelDrag() {}, armDrag() {} });

// Multi-device. phone: B is an Android phone this computer drives itself; its bridge here answers for it at
// once (phone-bridge.js), so the answer says nothing about when the phone was last heard.
function mesh(Kvm, isMac, phone) {
  const make = (selfId, peerId) => {
    const sess = { id: peerId, connected: true, peerOs: P.OS.MAC, transport: 'ip', lastRx: Date.now(), displayName: () => peerId, name: peerId, lane: () => null };
    const bus = new EventEmitter();
    bus.onPeer = () => {};
    bus.connectedIds = () => [peerId];
    bus.send = (id, m) => {
      const copy = JSON.parse(JSON.stringify(m));
      if (phone) {
        if (copy.t === P.T.KVM_TAKE) setImmediate(() => bus.emit(P.T.KVM_ACCEPT, { t: P.T.KVM_ACCEPT, route: copy.route }, peerId));
      } else if (bus.up !== false) setTimeout(() => { bus.other.sess.lastRx = Date.now(); bus.other.bus.emit(copy.t, copy, selfId); }, ANSWER_MS / 2);
      return true;
    };
    const hub = Object.assign(new EventEmitter(), { device: { id: selfId }, bus, sessions: new Map([[peerId, sess]]), selectedId: peerId, select: () => true, setBusy() {}, peers: () => [] });
    const settings = { kvm: { ...KVM }, keys: { ...KEYS, swapCtrlCmd: false }, files: {} };
    const layoutSync = { selfId, allDisplays: () => ({}), neighbors: () => ({}), edgeConfig: () => ({ sides: [], zones: 'none' }), cross: () => null, sideTo: () => null, land: (_s, o) => o };
    const kvm = new Kvm({
      hub, layoutSync, helper: helper(), getSettings: () => settings, settings, clipboard: { sendIfChanged() {} }, clip: { sendIfChanged() {} },
      input: { releaseAll() {} }, drop: drop(), fileSend: fileSend(), fileRecv: { onRelease() {} }, fileDrop: {}, dragRecv: null, onChange() {},
    });
    return { kvm, bus, sess };
  };
  const a = make('A', 'B');
  const b = make('B', 'A');
  a.bus.other = b;
  b.bus.other = a;
  const at = { side: 'left', offset: 0.5 };
  return { a: a.kvm, b: b.kvm, heard: a.sess, cut: () => { b.bus.up = false; }, take: () => a.kvm._take(isMac ? { where: at } : at, 'B') };
}

// The computer's clock (every case runs at once, step by step, so they share it).
const realNow = Date.now;
let shift = 0;
Date.now = () => realNow() + shift;

const stale = () => Date.now() - P.KVM_SILENCE_MS - 1000;

async function check(name, make) {
  const s = make();
  await wait(ANSWER_MS); // what they say to each other at the start is over
  s.heard.lastRx = stale();
  s.take();
  await wait(ANSWER_MS + 300);
  assert.strictEqual(s.a.mode, 'driving', `${name}: the pointer stays across while the answer is on its way (${s.a.message})`);
  assert.strictEqual(s.b.mode, 'driven', `${name}: and the other computer took it`);
  shift = 5000; // the clock set forward isn't a silence
  await wait(400);
  assert.strictEqual(s.a.mode, 'driving', `${name}: the pointer stays across when the clock is set forward (${s.a.message})`);
  shift = -3600000; // set back, it doesn't hide one
  s.cut(); // … then nothing more from it
  await wait(P.KVM_SILENCE_MS + 700);
  assert.strictEqual(s.a.mode, 'home', `${name}: one that goes quiet later still brings it home`);

  const dead = make();
  await wait(ANSWER_MS); // what they say to each other at the start is over
  dead.heard.lastRx = stale();
  dead.cut();
  dead.take();
  await wait(P.KVM_TAKE_TIMEOUT_MS + 300);
  assert.strictEqual(dead.a.mode, 'home', `${name}: one that never answers still brings it home`);
}

async function checkPhone(name, make) {
  const s = make();
  await wait(ANSWER_MS); // what they say to each other at the start is over
  s.heard.lastRx = stale();
  s.take();
  await wait(700);
  assert.strictEqual(s.a.mode, 'driving', `${name}, phone: the pointer stays across until the phone is heard again (${s.a.message})`);
  await wait(P.KVM_SILENCE_MS); // … and it never is
  assert.strictEqual(s.a.mode, 'home', `${name}, phone: one that isn't heard at all still brings it home`);
}

(async () => {
  const log = console.log;
  console.log = (...m) => { if (!/^\[(lane|kvm|drag)\]/.test(String(m[0]))) log(...m); };
  const runs = [
    check('Mac', singleMac),
    check('Windows', () => single('../../windows/kvm.js')),
    check('Linux', () => single('../../linux/kvm.js')),
  ];
  for (const [name, dir] of [['Mac', 'mac'], ['Windows', 'windows'], ['Linux', 'linux']]) {
    const m = require(`../../${dir}/mesh/kvm.js`);
    const isMac = dir === 'mac';
    runs.push(check(`${name}, Multi-device`, () => mesh(isMac ? m.Kvm : m, isMac, false)));
    runs.push(checkPhone(`${name}, Multi-device`, () => mesh(isMac ? m.Kvm : m, isMac, true)));
  }
  const failed = (await Promise.allSettled(runs)).filter((r) => r.status === 'rejected');
  for (const f of failed) console.error(f.reason.message.split('\n')[0]);
  console.log = log;
  if (!failed.length) console.log('kvm-first-crossing: ok');
  process.exit(failed.length ? 1 : 0);
})();
