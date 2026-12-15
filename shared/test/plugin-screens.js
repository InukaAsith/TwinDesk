// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share screen and Receive screen as plugins (shared/plugins/share-screen, receive-screen): the engines stay the app's
// (Apps' and ReZume's windows, Monitor 2's drops and TwinDesk Web's Extend use them) and read shared/screen-gate.js.
//   positive  turned on, each tells the app it runs (ctx.app 'shareScreen' / 'receiveScreen' running); on, a share
//             starts and Monitor 2 opens and asks the other to share
//   negative  until the main serves it, nothing; Share screen off: no share starts on any system's engine, whatever
//             asks (setMode, extend, a viewer's or phone's screen.ctl), stopping still works, and the Mac's setSharing
//             refuses all but Mac apps' (by 'apps'); Receive screen off: no Monitor 2 or PC screen window opens and
//             nothing asks the other to share, while a Mac's apps keep Monitor 2's hidden window; each turned off:
//             what was shared stops, the windows close; the tray's Screen items go one plugin at a time
//   manifest  each fits every system and lights up its page; General › Modules' off keeps it off; no longer modules;
//             each main turns the gates off until they run and serves running(); their pages, Overview's rows and the
//             TV page's Share screen go
// Run with: node shared/test/plugin-screens.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const Gate = require('../screen-gate.js');
const share = require('../plugins/share-screen/main.js');
const receive = require('../plugins/receive-screen/main.js');

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const stub = new Proxy(function () {}, { get: (t, k) => (k === 'prototype' ? {} : stub), apply: () => stub, construct: () => stub });
const load = Module._load;
Module._load = function (id, ...a) { return id === 'electron' ? stub : load.call(this, id, ...a); };
const PcScreens = { linux: require('../../linux/pcscreen.js'), windows: require('../../windows/pcscreen.js'), 'windows/mesh': require('../../windows/mesh/pcscreen.js') };
const Screens = { linux: require('../../linux/screen.js'), windows: require('../../windows/screen.js') };
const { PcView } = require('../../mac/pcview.js');
Module._load = load;
const cls = (m) => (typeof m === 'function' ? m : m.PcScreen);

async function plugins() {
  for (const [main, name] of [[share, 'shareScreen'], [receive, 'receiveScreen']]) {
    Hooks._reset();
    const running = [];
    const stops = [];
    const started = main.activate({ app: { ready: (n) => Hooks.ready(n) }, onStop: (fn) => stops.unshift(fn) });
    await tick();
    assert.deepStrictEqual(running, [], `${name}: waits for the app`);
    Hooks.serve(name, { running: (v) => running.push(v) });
    await started;
    for (const fn of stops) fn();
    assert.deepStrictEqual(running, [true, false], name);
  }
}

function shareOff() {
  for (const [sys, mod] of Object.entries(PcScreens)) {
    const P = cls(mod);
    let changed = 0;
    const pc = Object.create(P.prototype);
    Object.assign(pc, { mode: 'off', lastMode: 'mirror', busy: false, status: {}, settings: { pcScreen: { remote: true } }, vdd: { state: { checked: true, installed: true } }, onChange: () => { changed += 1; }, link: { ch: 0 } });
    Gate.set('share', false);
    pc.setMode('mirror');
    pc.setMode('last');
    pc.extend();
    pc._onCtl({ share: true });
    pc._onCtl({ share: true, mode: 'extend' });
    assert.strictEqual(pc.mode, 'off', `${sys}, off: nothing starts, whatever asks`);
    assert.ok(changed >= 3, `${sys}, off: the page hears it`);
    Gate.set('share', true);
  }
}

function receiveOff() {
  for (const [sys, Screen] of Object.entries(Screens)) {
    let made = 0;
    const sent = [];
    const s = Object.create(Screen.prototype);
    Object.assign(s, { win: null, remote: { on: false, remote: true }, link: { status: { state: 'connected' }, send: (m) => sent.push(m) }, _create() { made += 1; this.win = null; } });
    Gate.set('receive', false);
    s.open(false);
    s.control({ share: true });
    assert.strictEqual(made, 0, `${sys}, off: no Monitor 2`);
    assert.deepStrictEqual(sent, [], `${sys}, off: nothing asks the other to share`);
    s.control({ share: false });
    assert.strictEqual(sent.length, 1, `${sys}, off: stopping still goes`);
    Gate.set('receive', true);
    s.control({ share: true });
    assert.strictEqual(sent.length, 2, `${sys}, on: it asks`);
    assert.ok(Screen.all instanceof Set, `${sys}: every window kept, to close them all`);
  }
  let opened = 0;
  const v = Object.create(PcView.prototype);
  Object.assign(v, { _open() { opened += 1; }, _policy() {}, server: { current: { name: 'PC' }, sendToClient() {} }, remote: { on: false } });
  Gate.set('receive', false);
  v.show();
  v.control({ share: true });
  assert.strictEqual(opened, 0, 'the Mac, off: no PC screen window');
  Gate.set('receive', true);
  assert.ok(PcView.all instanceof Set);
}

function manifest() {
  const Mods = require('../modules.js');
  for (const [id, mod, pages, main] of [['share-screen', 'share', ['pc-mac', 'share'], share], ['receive-screen', 'receive', ['mac-pc', 'receive'], receive]]) {
    const r = M.manifest(JSON.parse(read(`shared/plugins/${id}/twindesk-plugin.json`)), { bundled: true });
    assert.ok(r.ok, r.why);
    for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, `${id} ${sys}`);
    assert.deepStrictEqual(r.m.places, pages);
    assert.deepStrictEqual(main.migrate({ modules: { off: [mod] } }), { $enabled: false });
    assert.deepStrictEqual(main.migrate({ modules: { off: ['cursor'] } }), {});
    assert.ok(!Mods.LIST.some((x) => x.id === mod) && Mods.MOVED.includes(mod), `${mod}: no longer a module`);
  }
  for (const s of ['ui-share.js', 'ui-display.js', 'ui-receive.js', 'ui-display-pc.js']) assert.ok(Mods.scriptOn(['cursor'], s), `${s} always loads`);
  for (const [f, id] of [['linux/ui-share.js', 'share-screen'], ['windows/ui-share.js', 'share-screen'], ['windows/mesh/ui-share.js', 'share-screen'], ['mac/ui-display.js', 'share-screen'], ['mac/mesh/ui-display.js', 'share-screen'], ['linux/ui-receive.js', 'receive-screen'], ['windows/ui-receive.js', 'receive-screen'], ['mac/ui-display-pc.js', 'receive-screen'], ['shared/ui-device-tv.js', 'share-screen']]) {
    assert.ok(read(f).includes(`!window.TdPlugin('${id}').running(s)`), `${f}: goes while ${id} is off`);
  }
  for (const sys of ['linux', 'windows', 'mac']) assert.ok(/const PLUGIN_OF = \{ '[a-z-]+': 'share-screen', '[a-z-]+': 'receive-screen' \}/.test(read(`${sys}/mesh/ui-overview.js`)), `${sys}: Overview's screen rows follow them`);
  for (const f of ['mac/ipc.js', 'mac/mesh/ipc.js']) assert.ok(/setSharing\(on, by\) \{\n      if \(on && by !== 'apps' && !ScreenGate\.share\) return;/.test(read(f)), `${f}: only Mac apps share while it's off`);
  for (const f of ['linux/main.js', 'windows/main.js', 'linux/mesh/main.js', 'windows/mesh/main.js', 'mac/main.js', 'mac/mesh/main.js']) {
    const src = read(f);
    assert.ok(/const ScreenGate = require\('[./]+\/shared\/screen-gate\.js'\);\nScreenGate\.set\('share', false\);\nScreenGate\.set\('receive', false\);/.test(src), `${f}: off until they run`);
    assert.ok(/Hooks\.serve\('shareScreen', \{\n    running: \(on\) => \{\n      if \(!ScreenGate\.set\('share', on\)\) return;\n      if \(!on[^\n]*(setMode\('off'\)|stopAll\(\)|setSharing\(false, 'plugin'\))/.test(src), `${f}: Share screen served, what's shared stops`);
    assert.ok(/Hooks\.serve\('receiveScreen', \{\n    running: \(on\) => \{\n      if \(!ScreenGate\.set\('receive', on\)\) return;\n      if \(!on\) for \(const v of [^\n]*\.all\) v\.close\(\);/.test(src), `${f}: Receive screen served, the windows close`);
    assert.ok(/\.\.\.\(ScreenGate\.share \? \[\] : \['share'\]\), \.\.\.\(ScreenGate\.receive \? \[\] : \['receive'\]\)/.test(src), `${f}: the tray's items follow them`);
    const items = src.slice(src.indexOf('    screen: [\n'), src.indexOf('    ],\n', src.indexOf('    screen: [\n')));
    assert.strictEqual((items.match(/of: 'share'/g) || []).length, 3, `${f}: Share Screen, Extend, Mirror are Share screen's`);
    assert.strictEqual((items.match(/of: 'receive'/g) || []).length, 1, `${f}: Receive Screen is Receive screen's`);
  }
  assert.ok(/stopAll\(\) \{ return Promise\.all\(this\.all\.map\(\(u\) => u\.setMode\('off'\)\)\); \}/.test(read('shared/pcscreen-set.js')), 'Multi-device: every device’s share stops');
}

(async () => {
  await plugins();
  shareOff();
  receiveOff();
  manifest();
  console.log('plugin-screens: ok');
})().catch((e) => { console.error(e); process.exit(1); });
