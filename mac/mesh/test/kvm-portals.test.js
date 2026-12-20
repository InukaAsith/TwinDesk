// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Cursor portals in Multi-device (mesh/kvm.js): two Macs on a real mesh, each with its Kvm and a recorded
// helper. Off, nothing is watched and Hold key to switch stays; on, the helper watches the portal and the
// hold key steps aside; a crossing through it takes the other Mac, which places the pointer with
// placePortal and arms the way back on that range only; going back sends the pointer home.
// Run with: node mac/mesh/test/kvm-portals.test.js  (NODE_PATH as in CI; electron is stubbed here)
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');

const electronStub = new Proxy(function stub() {}, {
  get(t, key) {
    if (key === Symbol.toPrimitive) return () => '';
    if (key === 'then') return undefined;
    if (key === 'getPath') return () => os.tmpdir();
    return electronStub;
  },
  apply() { return electronStub; },
  construct() { return electronStub; },
});
const realLoad = Module._load;
Module._load = function patched(request) {
  if (request === 'electron') return electronStub;
  return realLoad.apply(this, arguments);
};

const P = require('../../../shared/protocol.js');
const { Kvm } = require('../kvm.js');
const LayoutSync = require('../layout-sync.js');
const store = require('../store.js');
const { runTests } = require('../../../windows/mesh/test/lib/run.js');
const { node, close, waitFor, pair, linked } = require('./lib/mesh.js');

store.init(fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-kvm-portals-')));
const T = P.T;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class RecHelper extends EventEmitter {
  constructor() { super(); this.running = true; this.sent = []; this.capabilities = { version: 3, localDisplays: true }; }
  send(name, args) { this.sent.push({ name, args }); }
  request(name, args) {
    this.sent.push({ name, args });
    return Promise.resolve(name === 'portalCapabilities' ? this.capabilities : {});
  }
  stop() {}
  last(name) { for (let i = this.sent.length - 1; i >= 0; i--) if (this.sent[i].name === name) return this.sent[i].args; return undefined; }
}

function mac(n, displays) {
  const settings = {
    kvm: { mouse: true, keyboard: true, driveOther: true, beDriven: true, linked: true, linkedBy: {}, resistancePx: 0, speed: 1,
      gestures: true, crossingModifier: 'Shift', portalsOn: false, portalsByPeer: {} },
    keys: { hotkey: 'AltRight', lockKeys: 'F14' },
    phone: {},
  };
  const helper = new RecHelper();
  const fileSend = Object.assign(new EventEmitter(), { dragOn: false, anyPeerDrag: false, peerDragOf: () => false, planDrag: () => null, startDrag: () => null, cancelDrag() {} });
  const drop = { dragIn: { armDrag() {}, onDriven() {}, cancel() {} }, cancelDrag() {}, armDrag() {} };
  const layoutSync = new LayoutSync({
    bus: n.hub.bus, mesh: n.mesh, selfId: n.id,
    storage: { get: () => settings.layout, set: (l) => { settings.layout = l; } },
    knownIds: () => n.hub.peers().map((p) => p.id),
    myDisplays: () => displays,
    onChange: () => {},
  });
  const kvm = new Kvm({ hub: n.hub, layoutSync, helper, getSettings: () => settings, clipboard: { sendIfChanged: () => true }, input: { releaseAll() {} }, drop, fileSend });
  return { settings, helper, layoutSync, kvm };
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('a portal from A’s display 1 right edge to B’s display 9 bottom edge: off, on, across and back', async () => {
  const A = await node('A');
  const B = await node('B');
  try {
    await pair(B, A);
    await waitFor(() => linked(A, B), 'linked');
    const a = mac(A, [{ id: '1', name: 'Built-in', x: 0, y: 0, w: 1000, h: 600, primary: true }]);
    const b = mac(B, [{ id: '9', name: 'Studio', x: 0, y: 0, w: 2000, h: 1000, primary: true }]);
    a.layoutSync.displaysChanged(); b.layoutSync.displaysChanged();
    await waitFor(() => (a.layoutSync.allDisplays()[B.id] || []).length && (b.layoutSync.allDisplays()[A.id] || []).length, 'displays exchanged');
    await sleep(50);

    // Off: nothing watched, the hold key as set.
    a.kvm.config();
    assert.deepStrictEqual(a.helper.last('kvmConfig').portals, []);
    assert.strictEqual(a.helper.last('kvmConfig').crossingModifier, 'Shift');

    // Saved, on: watched, the hold key off.
    const rule = { id: 'p1', source: { display: '1', side: 'right', from: 0.2, to: 0.6 }, target: { display: '9', side: 'bottom', from: 0.5, to: 1 }, modifiers: [], key: '' };
    assert.ok(a.kvm.setPortals([rule], B.id), 'saved');
    assert.strictEqual(a.kvm.setPortals([rule], 'nobody'), false, 'only a connected computer');
    a.settings.kvm.portalsOn = true;
    a.kvm.config();
    const cfg = a.helper.last('kvmConfig');
    assert.strictEqual(cfg.portals.length, 1);
    assert.strictEqual(cfg.crossingModifier, '', 'Hold key to switch steps aside');
    assert.strictEqual(cfg.driveOther, true);
    const view = a.kvm.view.portals;
    assert.strictEqual(view.supported, true);
    assert.strictEqual(view.peers[0].id, B.id);
    assert.strictEqual(view.peers[0].rules[0].id, 'p1');

    // Across: B places the pointer on its range and arms the way back there only.
    const takes = [];
    B.hub.bus.on(T.KVM_TAKE, (m) => takes.push(m));
    a.helper.emit('event', 'portal', { id: cfg.portals[0].id, offset: 0.4 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven');
    assert.strictEqual(a.kvm.mode, 'driving');
    assert.strictEqual(takes[0].portal.target.display, '9');
    assert.strictEqual(takes[0].portal.offset, 0.75, 'halfway along the source is halfway along the target');
    assert.strictEqual(takes[0].side, 'bottom', 'an older app places it on that side instead');
    const place = b.helper.last('placePortal');
    assert.strictEqual(place.display, '9');
    assert.strictEqual(place.offset, 0.75);
    assert.strictEqual(b.helper.last('place'), undefined, 'no ordinary place');
    const arm = b.helper.last('armReturn');
    assert.deepStrictEqual(arm.sides, ['bottom']);
    assert.strictEqual(arm.portal.display, '9');
    assert.strictEqual(arm.zones, '0.500000-1.000000');

    // Back: home, no offset (A's pointer returns where it left).
    const homes = [];
    A.hub.bus.on(T.KVM_HOME, (m) => homes.push(m));
    b.helper.emit('event', 'return', { side: 'bottom', offset: 0.8 });
    await waitFor(() => a.kvm.mode === 'home', 'A home');
    assert.strictEqual(b.kvm.mode, 'home');
    assert.strictEqual(homes[0].offset, undefined);
    assert.strictEqual(b.kvm.portalReturn, null);

    // Off again: not watched.
    a.settings.kvm.portalsOn = false;
    a.kvm.config();
    assert.deepStrictEqual(a.helper.last('kvmConfig').portals, []);
    a.helper.emit('event', 'portal', { id: cfg.portals[0].id, offset: 0.4 });
    await sleep(100);
    assert.strictEqual(a.kvm.mode, 'home', 'a portal event while off is refused');
  } finally {
    close(A, B);
  }
});

test('two portals: in through one, back through the other, the keys only coming back', async () => {
  const A = await node('A');
  const B = await node('B');
  try {
    await pair(B, A);
    await waitFor(() => linked(A, B), 'linked');
    const a = mac(A, [{ id: '1', name: 'Built-in', x: 0, y: 0, w: 1000, h: 600, primary: true }]);
    const b = mac(B, [{ id: '9', name: 'Studio', x: 0, y: 0, w: 2000, h: 1000, primary: true },
      { id: '8', name: 'Side', x: 2000, y: 0, w: 1000, h: 1000, primary: false }]);
    a.layoutSync.displaysChanged(); b.layoutSync.displaysChanged();
    await waitFor(() => (a.layoutSync.allDisplays()[B.id] || []).length === 2 && (b.layoutSync.allDisplays()[A.id] || []).length === 1, 'displays exchanged');
    await sleep(50);

    const p1 = { id: 'p1', source: { display: '1', side: 'top', from: 0, to: 0.5 }, target: { display: '9', side: 'bottom', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
    const p2 = { id: 'p2', source: { display: '1', side: 'top', from: 0.5, to: 1 }, target: { display: '8', side: 'bottom', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
    assert.ok(a.kvm.setPortals([p1, p2], B.id), 'saved');
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back';
    a.kvm.config();
    const cfg = a.helper.last('kvmConfig');
    assert.deepStrictEqual(cfg.portals.map((r) => r.modifiers), [[], []], 'no keys going there on an open edge');
    assert.strictEqual(a.kvm.view.portals.keys, 'back');

    // In through p1: B arms both portals as ways back, each with its keys.
    a.helper.emit('event', 'portal', { id: cfg.portals[0].id, offset: 0.25 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven');
    const arm = b.helper.last('armReturn');
    assert.deepStrictEqual(arm.portals.map((x) => [x.display, x.side, x.modifiers]), [['9', 'bottom', ['Command']], ['8', 'bottom', ['Command']]]);
    assert.strictEqual(arm.portal.display, '9', 'an older helper keeps the way it came');

    // Back through p2 (index 1), a quarter along: A places the pointer a quarter along p2's stretch.
    const homes = [];
    A.hub.bus.on(T.KVM_HOME, (m) => homes.push(m));
    b.helper.emit('event', 'return', { side: 'bottom', offset: 0.9, portal: 1, portalOffset: 0.25 });
    await waitFor(() => a.kvm.mode === 'home', 'A home');
    assert.deepStrictEqual(homes[0].portal, { id: 'p2', offset: 0.25 });
    const place = a.helper.last('placePortal');
    assert.strictEqual(place.display, '1');
    assert.strictEqual(place.side, 'top');
    assert.strictEqual(place.offset, 0.625);

    // In through p1 and back through p1: as before, the pointer where it left.
    a.helper.emit('event', 'portal', { id: cfg.portals[0].id, offset: 0.25 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven again');
    b.helper.emit('event', 'return', { side: 'bottom', offset: 0.3, portal: 0, portalOffset: 0.5 });
    await waitFor(() => homes.length === 2, 'home again');
    assert.strictEqual(homes[1].portal, undefined);

    // Over an ordinary edge: the portals still lead back, beside the edges.
    a.kvm._take({ where: { side: 'left', offset: 0.5 } }, B.id);
    await waitFor(() => b.kvm.mode === 'driven', 'B driven without a portal');
    const armEdge = b.helper.last('armReturn');
    assert.strictEqual(armEdge.portalOnly, false);
    assert.deepStrictEqual(armEdge.portals.map((x) => x.display), ['9', '8']);
    b.helper.emit('event', 'return', { side: 'bottom', offset: 0.9, portal: 1, portalOffset: 0.5 });
    await waitFor(() => homes.length === 3, 'home through a portal');
    assert.deepStrictEqual(homes[2].portal, { id: 'p2', offset: 0.5 });
    assert.strictEqual(a.helper.last('placePortal').offset, 0.75);
  } finally {
    close(A, B);
  }
});

test('local portals between displays on this Mac: validation, warp without switching, modifiers kept, missing display ignored', async () => {
  const A = await node('A');
  try {
    let displays = [
      { id: '10', name: 'Left', x: -1920, y: 0, w: 1920, h: 1080, primary: false },
      { id: '11', name: 'Built-in', x: 0, y: 98, w: 1512, h: 982, primary: true },
      { id: '12', name: 'Right', x: 1512, y: 0, w: 1920, h: 1080, primary: false },
    ];
    const a = mac(A, displays);
    a.layoutSync.myDisplays = () => displays;
    a.layoutSync.displaysChanged();
    await sleep(50);

    // Local destination is offered when this Mac has 2+ displays, even with no other computer connected.
    const view0 = a.kvm.view.portals;
    assert.strictEqual(view0.peers.length, 1);
    assert.strictEqual(view0.peers[0].id, 'self');
    assert.strictEqual(view0.peers[0].local, true);

    // Same-display and missing-display local rules are rejected.
    const sameDisplay = { id: 'bad1', source: { display: '10', side: 'left', from: 0, to: 1 }, target: { display: '10', side: 'right', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
    const missingDisplay = { id: 'bad2', source: { display: '10', side: 'left', from: 0, to: 1 }, target: { display: '99', side: 'right', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
    assert.strictEqual(a.kvm.setPortals([sameDisplay], 'self'), false, 'same display refused');
    assert.strictEqual(a.kvm.setPortals([missingDisplay], 'self'), false, 'missing display refused');

    // Valid local wrap-around rules with Command held.
    const lr = { id: 'lr', source: { display: '10', side: 'left', from: 0.2, to: 0.8 }, target: { display: '12', side: 'right', from: 0.1, to: 0.7 }, modifiers: ['Command'], key: '' };
    const rl = { id: 'rl', source: { display: '12', side: 'right', from: 0, to: 1 }, target: { display: '10', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
    a.settings.kvm.portalsByPeer.offline = [lr];
    assert.strictEqual(a.kvm.setPortals([lr, rl], 'self'), false, 'a saved remote portal already owns this edge');
    delete a.settings.kvm.portalsByPeer.offline;
    // Rules saved by an older version have no names: the first read names them and saves them.
    a.settings.kvm.portalsByPeer.self = [lr];
    a.kvm.portalView();
    assert.strictEqual(a.settings.kvm.portalsByPeer.self[0].source.name, 'Left', 'old rule named on first read');
    assert.strictEqual(a.settings.kvm.portalsByPeer.self[0].target.name, 'Right');
    delete a.settings.kvm.portalsByPeer.self;
    assert.strictEqual(a.kvm.setPortals([lr, rl], 'self'), true, 'local rules saved');

    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back'; // must NOT strip modifiers from local portals
    a.kvm.config();
    const cfg = a.helper.last('kvmConfig');
    assert.strictEqual(cfg.driveOther, true, 'helper watches edges for local portals even with no remote peer');
    assert.strictEqual(cfg.portals.length, 2);
    assert.strictEqual(cfg.portals[0].local, true);
    assert.deepStrictEqual(cfg.portals[0].modifiers, ['Command'], 'local portal keeps its held modifier');
    assert.strictEqual(cfg.portals[0].target.display, '12');

    // Saved with display names; when the OS swaps the ids of Left and Right, the portals follow the monitors.
    assert.strictEqual(a.settings.kvm.portalsByPeer.self[0].source.name, 'Left', 'saved with the display name');
    const named = displays;
    displays = [{ ...named[0], id: '12' }, named[1], { ...named[2], id: '10' }];
    a.layoutSync.displaysChanged();
    await sleep(50);
    a.kvm.config();
    const swapped = a.helper.last('kvmConfig').portals;
    assert.strictEqual(swapped.length, 2);
    assert.strictEqual(swapped[0].source.display, '12', 'Left is now 12');
    assert.strictEqual(swapped[0].target.display, '10', 'Right is now 10');
    // Right gone and a second display named Left: the ends named Right are unmatched, nothing reaches the helper.
    displays = [{ ...named[0], id: '12' }, named[1], { ...named[2], id: '10', name: 'Left' }];
    a.layoutSync.displaysChanged();
    await sleep(50);
    a.kvm.config();
    assert.deepStrictEqual(a.helper.last('kvmConfig').portals, []);
    const shown = a.kvm.portalView().peers.find((p) => p.id === 'self').rules;
    assert.ok(shown[0].target.unmatched && shown[1].source.unmatched, 'the ends named Right show as unavailable');
    assert.ok(!shown[0].source.unmatched, 'an id that still has its name is kept');
    displays = named;
    a.layoutSync.displaysChanged();
    await sleep(50);
    a.kvm.config();

    assert.strictEqual(a.kvm.portalIds.has(cfg.portals[0].id), false, 'local warps never select a remote session');
    a.settings.kvm.linked = false;
    a.kvm.config();
    assert.deepStrictEqual(a.helper.last('kvmConfig').portals, []);
    a.settings.kvm.linked = true;

    // An older v3 helper supports remote portals but must never receive local rules as remote captures.
    a.helper.capabilities = { version: 3 };
    a.helper.emit('ready');
    await waitFor(() => !a.kvm.helperLocalPortals, 'old v3 helper');
    assert.strictEqual(a.kvm.portalView().supported, true);
    assert.deepStrictEqual(a.kvm.portalView().peers, []);
    assert.deepStrictEqual(a.helper.last('kvmConfig').portals, []);
    assert.strictEqual(a.kvm.setPortals([lr, rl], 'self'), false);
    a.helper.capabilities.localDisplays = true;
    a.helper.emit('ready');
    await waitFor(() => a.kvm.helperLocalPortals, 'local-capable helper');

    // Disconnecting display 12 removes local portals referencing it from kvmConfig.
    displays = displays.slice(0, 2);
    a.layoutSync.displaysChanged();
    a.kvm.config();
    assert.deepStrictEqual(a.helper.last('kvmConfig').portals, [], 'rules with disconnected displays are ignored');
  } finally {
    close(A);
  }
});

test('hold-key fluidity: held Command crosses to peer and stays live for immediate return without re-pressing', async () => {
  const A = await node('A');
  const B = await node('B');
  try {
    await pair(B, A);
    await waitFor(() => linked(A, B), 'linked');
    const a = mac(A, [{ id: '1', name: 'Built-in', x: 0, y: 0, w: 1000, h: 600, primary: true }]);
    const b = mac(B, [{ id: '9', name: 'Studio', x: 0, y: 0, w: 2000, h: 1000, primary: true }]);
    a.layoutSync.displaysChanged(); b.layoutSync.displaysChanged();
    await waitFor(() => (a.layoutSync.allDisplays()[B.id] || []).length && (b.layoutSync.allDisplays()[A.id] || []).length, 'displays exchanged');
    await sleep(50);

    const rule = { id: 'cmd1', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
    assert.ok(a.kvm.setPortals([rule], B.id), 'saved');
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'both';
    a.kvm.config();
    const cfg = a.helper.last('kvmConfig');

    // Cross while Command (bit 1) is already held before capture starts.
    const takes = [];
    B.hub.bus.on(T.KVM_TAKE, (m) => takes.push(m));
    a.helper.emit('event', 'portal', { id: cfg.portals[0].id, offset: 0.5, crossingFlags: 1 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven');
    await waitFor(() => a.helper.sent.some((c) => c.name === 'crossingWatch'), 'A starts watching modifier changes');

    assert.strictEqual(takes[0].portalMods, true, 'KVM_TAKE advertises portal modifier state');
    assert.strictEqual(takes[0].crossingFlags, 1, 'held Command travels with KVM_TAKE');
    assert.deepStrictEqual(b.helper.last('crossingFlags'), { flags: 1 }, 'B helper immediately sees held Command for return');
    const arm = b.helper.last('armReturn');
    assert.deepStrictEqual(arm.portals[0].modifiers, ['Command'], 'return portal requires Command');

    // Releasing and re-pressing Command while driving streams k.mod live to B.
    a.helper.emit('event', 'ev', { ev: { t: T.K_CROSSING_MODIFIERS, flags: 0 } });
    await waitFor(() => b.helper.last('crossingFlags')?.flags === 0, 'B sees Command released');
    a.helper.emit('event', 'ev', { ev: { t: T.K_CROSSING_MODIFIERS, flags: 1 } });
    await waitFor(() => b.helper.last('crossingFlags')?.flags === 1, 'B sees Command held again');

    // Returning home resets B helper crossingFlags to 0.
    b.helper.emit('event', 'return', { side: 'left', offset: 0.5, portal: 0, portalOffset: 0.5 });
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'both home');
    assert.deepStrictEqual(b.helper.last('crossingFlags'), { flags: 0 }, 'B clears crossingFlags on release');
  } finally {
    close(A, B);
  }
});

runTests(tests);
