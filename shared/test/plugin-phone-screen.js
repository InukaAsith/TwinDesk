// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone screen as a plugin (shared/plugins/phone-screen): the engine (each system's PhoneViews, the mesh relays)
// stays the app's; only its screen windows read shared/phone-screen-gate.js.
//   positive  turned on, it tells the app Phone screen runs (ctx.app 'phoneScreen' running); on, a screen opens and
//             another computer is served our phone's screen
//   negative  until the main serves it, nothing; while off no screen window opens on any system, whatever asks
//             (Show, a cable, a relay, the Mac's iPhone screen), before the cable's own session gives way; the open
//             screens close and nothing else does (apps, the camera and the sound keep theirs, and still open);
//             another computer asking for our phone's screen is told no, and what it was shown ends; turned off: the
//             app told
//   manifest  it fits each system and lights up Mirroring; General › Modules' Phone screen off keeps it off; no
//             longer a module; each main turns the gate off until it runs and serves running(); its pages, the Show
//             screen buttons and tiles, the cable tiles and the Mac's tray item go
// Run with: node shared/test/plugin-phone-screen.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const P = require('../protocol.js');
const Gate = require('../phone-screen-gate.js');
const main = require('../plugins/phone-screen/main.js');

const T = P.T;
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const stub = new Proxy(function () {}, { get: (t, k) => (k === 'prototype' ? {} : stub), apply: () => stub, construct: () => stub });
const load = Module._load;
Module._load = function (id, ...a) { return id === 'electron' ? stub : load.call(this, id, ...a); };
const Views = {
  linux: require('../../linux/phoneview.js').PhoneViews,
  windows: require('../../windows/phoneview.js').PhoneViews,
  mac: require('../../mac/phoneview.js').PhoneViews,
};
Module._load = load;
const { ScreenHost } = require('../phone-relay.js');

async function plugin() {
  Hooks._reset();
  const running = [];
  const c = { stops: [] };
  const ctx = { app: { ready: (n) => Hooks.ready(n) }, onStop: (fn) => c.stops.unshift(fn) };
  const started = main.activate(ctx);
  await tick();
  assert.deepStrictEqual(running, [], 'waits for the app');
  Hooks.serve('phoneScreen', { running: (v) => running.push(v) });
  await started;
  assert.deepStrictEqual(running, [true]);
  for (const fn of c.stops.splice(0)) fn();
  assert.deepStrictEqual(running, [true, false]);
}

// A PhoneViews without its windows: what _open was asked for, and which views close.
function fake(sys) {
  const opened = [];
  const closed = [];
  const views = new Map([[1, { id: 1, kind: 'screen' }], [2, { id: 2, kind: 'app' }], [3, { id: 3, kind: 'camera' }], [4, { id: 4, kind: 'sound' }]]);
  const v = Object.create(Views[sys].prototype);
  Object.assign(v, {
    views, opened, closed,
    bridge: { serial: '' }, // no wireless debugging: _open hands the window to onNoAdb (main.js)
    onNoAdb: (o) => { opened.push(o.kind); return true; },
    cableFor: () => ({ udid: 'u1', control: true }),
    onUsbScreen: () => opened.push('cable gives way'),
    close: (id) => { closed.push(views.get(id).kind); views.delete(id); },
    server: { current: { os: 'android', name: 'Pixel' } },
    phone: { info: {} },
  });
  return v;
}

function views() {
  for (const sys of Object.keys(Views)) {
    Gate.set(false);
    const v = fake(sys);
    assert.strictEqual(v.openScreen(), false, `${sys}, off: Show refused`);
    assert.strictEqual(v.openCable('ph', 'iPhone'), false, `${sys}, off: a cable refused`);
    if (v.openRelay) assert.strictEqual(v.openRelay({ host: 'h', id: 'i' }), undefined, `${sys}, off: a relay refused`);
    if (v.openIosScreen) v.openIosScreen({});
    assert.strictEqual(v._open({ kind: 'screen', title: 'x' }), null, `${sys}, off: no screen window, whatever asked`);
    assert.deepStrictEqual(v.opened, [], `${sys}, off: nothing opened, the cable's session left as it was`);
    v._open({ kind: 'app', app: 'com.x', title: 'x' });
    assert.deepStrictEqual(v.opened, ['app'], `${sys}, off: apps still open`);
    v.closeScreens();
    assert.deepStrictEqual(v.closed, ['screen'], `${sys}: only the screen closes`);
    assert.deepStrictEqual([...v.views.values()].map((x) => x.kind), ['app', 'camera', 'sound']);
    Gate.set(true);
    v.opened.length = 0;
    v._open({ kind: 'screen', title: 'x' });
    assert.deepStrictEqual(v.opened, ['screen'], `${sys}, on: a screen opens`);
  }
}

function relay() {
  const bus = new EventEmitter();
  bus.sent = [];
  bus.send = (to, m) => bus.sent.push([to, m]);
  const hub = { bus, sessions: new Map(), on() {} };
  const host = new ScreenHost({ hub });
  const key = 'a'.repeat(32);
  Gate.set(false);
  bus.emit(T.IOS_SCREEN_WANT, { key, id: 'ph', on: true }, 'mac');
  assert.deepStrictEqual(bus.sent.map(([to, m]) => [to, m.on, m.error]), [['mac', false, 'Phone screen is off on that computer']], 'off: another computer is told no');
  assert.strictEqual(host.viewers.size, 0);
  Gate.set(true);
  bus.sent.length = 0;
  bus.emit(T.IOS_SCREEN_WANT, { key, id: 'ph', on: true }, 'mac');
  assert.ok(!bus.sent.some(([, m]) => m.error === 'Phone screen is off on that computer'), 'on: not refused for it (here: no such phone)');
  const ended = [];
  host._end = (v, why) => ended.push([v.key, why]);
  host.viewers.set(key, { key, from: 'mac' });
  host.endAll();
  assert.deepStrictEqual(ended, [[key, 'Phone screen is off on that computer']], 'off: what it was shown ends');
}

function manifest() {
  const root = path.join(__dirname, '..', '..');
  const r = M.manifest(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'phone-screen', 'twindesk-plugin.json'), 'utf8')), { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.deepStrictEqual(r.m.places, ['mirror', 'ios-mirror']);
  assert.deepStrictEqual(main.migrate({ modules: { off: ['mirror'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['cursor'] } }), {});
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'mirror') && Mods.MOVED.includes('mirror'), 'no longer a module');
  for (const s of ['ui-mirror.js', 'ui-ios-screen.js']) assert.ok(Mods.scriptOn(['cursor'], s), `${s} always loads`);
  const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const OFF = /window\.TdPlugin\('phone-screen'\)\.running\(s\)/;
  for (const f of ['shared/ui-mirror.js', 'shared/ui-ios-screen.js', 'shared/ui-device-android.js', 'shared/ui-device-ios.js', 'mac/ui-phone.js', 'linux/mesh/ui-phone.js', 'windows/mesh/ui-phone.js']) assert.ok(OFF.test(read(f)), `${f}: its screen goes while it's off`);
  for (const f of ['shared/ui-device-android.js', 'shared/ui-device-ios.js']) assert.strictEqual(read(f).split("TdPlugin('phone-screen')").length - 1, 2, `${f}: the button and the tile`);
  for (const f of ['linux/main.js', 'windows/main.js', 'linux/mesh/main.js', 'windows/mesh/main.js', 'mac/main.js', 'mac/mesh/main.js']) {
    const src = read(f);
    assert.ok(/const PhoneScreenGate = require\('[./]+\/shared\/phone-screen-gate\.js'\);\nPhoneScreenGate\.set\(false\);/.test(src), `${f}: off until it runs`);
    assert.ok(/Hooks\.serve\('phoneScreen', \{\n    running: \(on\) => \{\n      if \(!PhoneScreenGate\.set\(on\)\) return;\n      if \(!on[^\n]*closeScreens\(\);/.test(src), `${f} serves running() and closes the screens`);
  }
  for (const f of ['linux/mesh/main.js', 'windows/mesh/main.js', 'mac/mesh/main.js']) {
    const src = read(f);
    assert.ok(/ScreenHost\.active;\n      if \(!on && host\) host\.endAll\(\);/.test(src), `${f}: what it showed elsewhere ends`);
    assert.ok(/ios && PhoneScreenGate\.on \? (svc\.)?ios\.screens\(\)/.test(src), `${f}: the cable tiles go`);
  }
  assert.ok(/phone \? \(PhoneScreenGate\.on \? \{ label: t\('Show Phone Screen'\)[^\n]*: null\)/.test(read('mac/main.js')), 'the Mac: its tray item goes');
}

(async () => {
  await plugin();
  views();
  relay();
  manifest();
  Gate.set(true);
  console.log('plugin-phone-screen: ok');
})().catch((e) => { console.error(e); process.exit(1); });
