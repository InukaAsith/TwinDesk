// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Apps as a plugin (shared/plugins/apps): the engines stay the app's and read their switches through a view of the
// settings (shared/feature-off.js gatedSettings) that reads them off while the plugin is off.
//   positive  turned on, it tells the app Apps runs (ctx.app 'apps' running); once on, the other PC's apps are taken
//             here again (papp.policy accepts), Move windows moves, the Mac offers its apps
//   negative  until the main serves it, nothing; while off the view reads the switches off (the settings untouched,
//             written through to them), the other side hears they're not taken, Move windows does nothing, the
//             Mac offers no apps; ReZume's windows still come; turned off: the app told
//   manifest  it fits each system and lights up Apps; General › Modules' Apps off keeps it off; no longer a module;
//             each main reads the switches through the view and serves running(); its tab and Overview's rows go
// Run with: node shared/test/plugin-apps.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const P = require('../protocol.js');
const { gatedSettings } = require('../feature-off.js');
const main = require('../plugins/apps/main.js');

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const stub = new Proxy(function () {}, { get: (t, k) => (k === 'prototype' ? {} : stub), apply: () => stub, construct: () => stub });
const load = Module._load;
Module._load = function (id, ...a) { return id === 'electron' ? stub : load.call(this, id, ...a); };
const PeerApps = require('../../windows/peerapps.js');
const { Apps: MacApps } = require('../../mac/apps.js');
const { moveOut } = require('../movewin.js');
Module._load = load;

async function plugin() {
  Hooks._reset();
  const running = [];
  const c = { stops: [] };
  const ctx = { app: { ready: (n) => Hooks.ready(n) }, onStop: (fn) => c.stops.unshift(fn) };
  const started = main.activate(ctx);
  await tick();
  assert.deepStrictEqual(running, [], 'waits for the app');
  Hooks.serve('apps', { running: (v) => running.push(v) });
  await started;
  assert.deepStrictEqual(running, [true]);
  for (const fn of c.stops.splice(0)) fn();
  assert.deepStrictEqual(running, [true, false]);
}

function view() {
  const settings = { pcApps: { allow: true, moveWindows: true, moveKey: 'ControlRight' }, macApps: { on: true }, ui: { x: 1 } };
  let off = true;
  const v = gatedSettings(() => settings, () => off, { pcApps: { allow: false, moveWindows: false }, macApps: { on: false } });
  assert.deepStrictEqual(v.pcApps, { allow: false, moveWindows: false, moveKey: 'ControlRight' }, 'off: read off, the rest as it is');
  assert.strictEqual(v.macApps.on, false);
  assert.strictEqual(v.ui, settings.ui, 'other sections as they are');
  assert.deepStrictEqual(settings.pcApps, { allow: true, moveWindows: true, moveKey: 'ControlRight' }, 'the settings untouched');
  v.extra = 1;
  assert.strictEqual(settings.extra, 1, 'written through to the settings');
  assert.ok('pcApps' in v && Object.keys(v).includes('macApps'));
  off = false;
  assert.strictEqual(v.pcApps, settings.pcApps, 'on: the settings themselves');
  return { settings, setOff: (x) => { off = x; }, v };
}

function engines() {
  const { settings, setOff, v } = view();
  // The other PC's apps here (Windows' PeerApps): its policy follows the view.
  setOff(true);
  const link = new EventEmitter();
  link.status = { state: 'connected' };
  link.peerOs = P.OS.WINDOWS;
  link.sent = [];
  link.send = (m) => link.sent.push(m);
  const peer = new PeerApps({ link, settings: v, popup() {}, peerName: () => 'PC', onChange() {} });
  link.emit('welcome');
  assert.strictEqual(link.sent.pop().accept, false, 'off: its apps aren’t taken here');
  peer.acceptReZume(true);
  assert.strictEqual(link.sent.pop().accept, true, 'ReZume’s windows still come');
  peer.acceptReZume(false);
  link.sent.length = 0;
  setOff(false);
  peer.apply();
  assert.strictEqual(link.sent.filter((m) => m.t === P.T.PAPP_POLICY).pop().accept, true, 'on: taken');
  assert.ok(link.sent.some((m) => m.t === P.T.PAPPS_LIST), 'on: its list asked for');
  assert.strictEqual(settings.macApps.on, true);

  // Move windows (shared/movewin.js) with the switch read off: nothing moves.
  setOff(true);
  return moveOut({ settings: v, macAccepts: true, moved: new Map(), link }, 42).then((r) => {
    assert.strictEqual(r, false, 'off: Move windows does nothing');
    // The Mac offering its apps (mac/apps.js): off through its settings view, or its pair's switch.
    const ms = { apps: { offer: true, moveWindows: true }, papps: { on: true }, sharing: { on: true } };
    let mOff = true;
    const mv = gatedSettings(() => ms, () => mOff, { apps: { offer: false, moveWindows: false }, papps: { on: false } });
    const server = new EventEmitter();
    server.sendToClient = () => {};
    const helper = { request: () => Promise.resolve({}), on() {}, send() {} };
    const mac = new MacApps({ server, helper, displays: {}, stream: new EventEmitter(), getSettings: () => mv });
    assert.strictEqual(mac.enabled, false, 'off: the Mac offers no apps');
    mOff = false;
    assert.strictEqual(mac.enabled, true, 'on: it does');
  });
}

function manifest() {
  const root = path.join(__dirname, '..', '..');
  const dir = path.join(__dirname, '..', 'plugins', 'apps');
  const r = M.manifest(JSON.parse(fs.readFileSync(path.join(dir, 'twindesk-plugin.json'), 'utf8')), { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.deepStrictEqual(r.m.places, ['apps']);
  assert.deepStrictEqual(main.migrate({ modules: { off: ['apps'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['mirror'] } }), {});
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'apps') && Mods.MOVED.includes('apps'), 'no longer a module');
  assert.ok(Mods.scriptOn(['mirror'], 'ui-apps.js'), 'its page script always loads');
  for (const sys of ['linux', 'windows', 'mac']) {
    assert.ok(/hidden: \(s\) => !!AppsPlugin\(\) && !AppsPlugin\(\)\.running\(s\)/.test(fs.readFileSync(path.join(root, sys, 'ui-apps.js'), 'utf8')), `${sys}: its tab goes while it's off`);
    assert.ok(/PLUGGED = \[[^\]]*'apps'/.test(fs.readFileSync(path.join(root, sys, 'mesh', 'ui-overview.js'), 'utf8')), `${sys}: Overview's Apps rows go while it's off`);
  }
  for (const f of ['linux/main.js', 'windows/main.js', 'linux/mesh/main.js', 'windows/mesh/main.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(/\nlet appsPlugin = false;/.test(src) && /const appsSettings = require\([^)]*feature-off\.js'\)\.gatedSettings\(\(\) => settings, \(\) => !appsPlugin,/.test(src), `${f}: the view`);
    assert.ok(/new PcApps\(\{[^}]*settings: appsSettings/.test(src) && /new PeerApps\(\{\n?\s*link[^,]*, settings: appsSettings/.test(src), `${f}: the engines read it`);
    assert.ok(!/settings\.pcApps\.moveWindows\) (pcApps\.moveOut|return)/.test(src) && /appsSettings\.pcApps\.moveWindows/.test(src), `${f}: Move windows through it`);
    assert.ok(/Hooks\.serve\('apps', \{\n    running: \(on\) => \{\n      appsPlugin = !!on;\n      pcApps\.apply\(\);\n      pcApps\.input\.release\(\);\n      peerApps\.apply\(\);/.test(src), `${f} serves running()`);
  }
  for (const f of ['linux/mesh/main.js', 'windows/mesh/main.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.strictEqual((src.match(/appsPlugin && consent\.get\(/g) || []).length, 3, `${f}: each device's own pair too`);
  }
  for (const f of ['mac/services.js', 'mac/mesh/services.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(/let appsOff = true;/.test(src) && /appsRunning\(on\) \{/.test(src), `${f}: the view and its switch`);
    assert.ok(!/new (Apps|PcApps|AppSend)\(\{[^}]*getSettings: s[,\s}]/.test(src), `${f}: the Apps engines read the view`);
  }
  assert.strictEqual((fs.readFileSync(path.join(root, 'mac/mesh/services.js'), 'utf8').match(/!appsOff && consent\.get\(/g) || []).length, 3, 'the Mac: each device’s own pair too');
  for (const f of ['mac/main.js', 'mac/mesh/main.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(/svc\.appsView\.apps\.moveWindows/.test(src) && /Hooks\.serve\('apps', \{\n    running: \(on\) => \{\n      svc\.appsRunning\(on\);/.test(src), `${f}: Move windows through the view; serves running()`);
  }
}

(async () => {
  await plugin();
  await engines();
  manifest();
  console.log('plugin-apps: ok');
})().catch((e) => { console.error(e); process.exit(1); });
