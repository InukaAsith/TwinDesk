// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Camera as a plugin (shared/plugins/camera, Wave 4; Camera sharing merged in), with a stand-in CamShare and CamMulti:
//   positive  turned on, it tells the app Camera runs (ctx.app 'camera' running); made once Camera's switch turns on
//             (the app's 'settings' event), on the main's link (one-to-one) or mesh (Multi-device); the page's
//             actions (and macOS asked for the camera when sharing first turns on); Receive's pick taken while it
//             runs ('cameraFrom')
//   negative  nothing made while Camera's switch is off; off again, what runs stops; unknown actions ignored;
//             stopped: the app told Camera no longer runs, its last policy says nothing is shared and the link's
//             messages no longer reach it
//   manifest  it fits every system; General › Modules' Camera off keeps it off; no longer a module; no Camera
//             sharing plugin left; each main gates Camera on it (cameraOn, running, the phone views' cameraOff);
//             the page's tab goes while it's off
// Run with: node shared/test/plugin-camera.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const main = require('../plugins/camera/main.js');

function fakes() {
  const made = [];
  class CamShare {
    constructor(o) { this.o = o; this.calls = []; this.state = { sending: false, viewing: false }; made.push(this); }
    sendPolicy() { this.calls.push(['policy', this.o.cfg().share === true && this.o.cfg().on !== false]); }
    closeView() { this.calls.push(['close']); }
    stopSending(id) { this.calls.push(['stop', id]); }
    view(show) { this.calls.push(['view', show]); }
    setShare(on, ask) { this.calls.push(['share', on, typeof ask]); return ask ? ask() : undefined; }
    setDevice(id) { this.calls.push(['device', id]); }
    listDevices() { this.calls.push(['devices']); }
    dispose() { this.calls.push(['dispose']); }
  }
  class CamMulti extends CamShare {
    setFrom(id) { this.calls.push(['from', id]); }
    setShareTo(to) { this.calls.push(['shareTo', to]); }
  }
  return { made, CamShare, CamMulti };
}

function context(settings, osName = 'linux') {
  const c = { handlers: {}, stops: [], page: null, saved: 0, asked: 0 };
  c.ctx = {
    app: { ready: (n) => Hooks.ready(n), service: (n) => Hooks.service(n) },
    appSettings: () => ({
      get: () => settings.camera,
      save: () => { c.saved += 1; },
      onChange: (fn) => c.stops.push(Hooks.on('settings', (s) => s === 'camera' && fn())),
    }),
    hooks: { provide: (n, fn) => c.stops.push(Hooks.provide(n, 'Camera', fn)) },
    electron: { systemPreferences: { getMediaAccessStatus: () => 'not-determined', askForMediaAccess: async () => { c.asked += 1; return true; } } },
    system: { os: osName, language: () => 'en' },
    log: () => {},
    refresh: () => {},
    state: (fn) => { c.page = fn; },
    handle: (op, fn) => { c.handlers[op] = fn; },
    onStop: (fn) => c.stops.push(fn),
  };
  return c;
}

async function oneToOne() {
  Hooks._reset();
  const settings = { camera: { on: false, share: true } };
  const { made, CamShare, CamMulti } = fakes();
  const heard = {};
  const sent = [];
  const link = {
    on: (t, fn) => { (heard[t] = heard[t] || []).push(fn); },
    send: (m) => sent.push(m),
    connected: () => true, ble: () => false,
    closed: (fn) => { (heard.closed = heard.closed || []).push(fn); },
  };
  const shown = [];
  Hooks.serve('hud', { show: (kind, o) => shown.push([kind, o]) });
  const running = [];
  Hooks.serve('camera', { on: () => !!settings.camera.on, link, peerName: () => 'PC', running: (v) => running.push(v) });
  const c = context(settings, 'mac');
  await main.activate(c.ctx, { CamShare, CamMulti });
  assert.deepStrictEqual(running, [true], 'the app told Camera runs');

  // Off: nothing made; the page has the app's switch only.
  assert.strictEqual(made.length, 0);
  assert.strictEqual(c.page(), null);
  await c.handlers.do({ do: 'view' });

  // Camera turned on (the app's switch, then the event): made on the main's link, its policy sent.
  settings.camera.on = true;
  Hooks.emit('settings', 'camera');
  assert.strictEqual(made.length, 1);
  const cs = made[0];
  assert.ok(!(cs instanceof CamMulti), 'one-to-one: a CamShare');
  assert.strictEqual(cs.o.peerName(), 'PC');
  assert.strictEqual(cs.o.cfg(), settings.camera, 'the live settings');
  cs.o.save();
  assert.strictEqual(c.saved, 1);
  cs.o.popup('home', 'x', { key: 'Sharing' });
  assert.deepStrictEqual(shown, [['home', { key: 'Sharing' }]]);
  assert.deepStrictEqual(cs.calls.shift(), ['policy', true]);
  // The link's messages reach it through the plugin.
  let got = 0;
  cs.o.link.on('cam.open', () => { got += 1; });
  heard['cam.open'][0]({});
  assert.strictEqual(got, 1);

  // The page's actions; on a Mac, sharing asks macOS for the camera first.
  await c.handlers.do({ do: 'view', show: true });
  await c.handlers.do({ do: 'device', id: 'cam2' });
  await c.handlers.do({ do: 'share', on: true });
  await c.handlers.do({ do: 'stop', id: 'x' });
  await c.handlers.do({ do: 'shareTo', to: 'all' }); // Multi-device only
  await c.handlers.do({ do: 'vcamRemove' }); // the app's, not here
  assert.deepStrictEqual(cs.calls.splice(0), [['view', true], ['device', 'cam2'], ['share', true, 'function'], ['stop', undefined]]);
  assert.strictEqual(c.asked, 1, 'macOS asked');
  assert.strictEqual(Hooks.call('cameraFrom', 'a'), false, 'one-to-one: no picker');

  // Camera off: what runs stops, the other side hears it's not shared; loaded still.
  settings.camera.on = false;
  Hooks.emit('settings', 'camera');
  assert.deepStrictEqual(cs.calls.splice(0), [['close'], ['stop', undefined], ['policy', false]]);
  assert.strictEqual(made.length, 1);

  // Stopped (the plugin turned off) while sharing: its last policy says no; the link no longer reaches it.
  settings.camera.on = true;
  Hooks.emit('settings', 'camera');
  for (const fn of c.stops) fn();
  assert.deepStrictEqual(cs.calls.splice(0), [['close'], ['stop', undefined], ['policy', false], ['dispose']], 'its listeners on Electron go too');
  assert.strictEqual(settings.camera.on, true, 'the app’s switch untouched');
  assert.deepStrictEqual(running, [true, false], 'the app told Camera no longer runs');
  heard['cam.open'][0]({});
  assert.strictEqual(got, 1, 'stopped: not heard');
}

async function multiDevice() {
  Hooks._reset();
  const settings = { camera: { on: true, from: '' } };
  const { made, CamShare, CamMulti } = fakes();
  const bus = { on: [], peers: [] };
  const hub = {
    sessions: new Map([['b', { connected: true }]]),
    bus: { on: (t, fn) => bus.on.push([t, fn]), onPeer: (e, fn) => bus.peers.push([e, fn]), send: () => true, connectedIds: () => ['b'] },
  };
  Hooks.serve('camera', { on: () => !!settings.camera.on, hub });
  const c = context(settings);
  await main.activate(c.ctx, { CamShare, CamMulti });
  assert.strictEqual(made.length, 1);
  const cm = made[0];
  assert.ok(cm instanceof CamMulti, 'Multi-device: a CamMulti');
  assert.strictEqual(cm.o.CamShare, CamShare);
  assert.strictEqual(cm.o.hub.sessions, hub.sessions, 'the mesh’s sessions');
  assert.deepStrictEqual(cm.o.hub.bus.connectedIds(), ['b']);
  let got = 0;
  cm.o.hub.bus.on('cam.open', () => { got += 1; });
  bus.on[0][1]({}, 'b');
  assert.strictEqual(got, 1);
  // Receive's pick and the page's view with the camera picked at the top.
  assert.strictEqual(Hooks.call('cameraFrom', 'b'), true);
  await c.handlers.do({ do: 'view', id: 'b' });
  await c.handlers.do({ do: 'shareTo', to: ['b'] });
  await c.handlers.do({ do: 'stop', id: 'b' });
  await c.handlers.do({ do: 'share', on: true });
  assert.deepStrictEqual(cm.calls.splice(0), [['from', 'b'], ['from', 'b'], ['view', false], ['shareTo', ['b']], ['stop', 'b'], ['share', true, 'undefined']]);
  for (const fn of c.stops) fn();
  bus.on[0][1]({}, 'b');
  assert.strictEqual(got, 1, 'stopped: not heard');
  assert.strictEqual(Hooks.call('cameraFrom', 'b'), undefined, 'stopped: the app keeps the pick');
}

function manifest() {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'camera', 'twindesk-plugin.json'), 'utf8'));
  const r = M.manifest(raw, { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  for (const f of ['camshare.js', 'cam-multi.js', 'camera-send.html', 'camera-view.html', 'preload-camera.js']) assert.ok(fs.existsSync(path.join(__dirname, '..', 'plugins', 'camera', f)), f);
  const root = path.join(__dirname, '..', '..');
  assert.ok(!fs.existsSync(path.join(root, 'shared', 'plugins', 'cam-share')), 'no Camera sharing plugin left');
  assert.strictEqual(r.m.id, 'camera');
  assert.deepStrictEqual(main.migrate({ modules: { off: ['camera'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['audio'] } }), {});
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'camera') && Mods.MOVED.includes('camera'), 'no longer a module');
  assert.ok(Mods.scriptOn(['audio'], '../shared/ui-camera.js'), 'its page script always loads');
  const page = fs.readFileSync(path.join(root, 'shared', 'ui-camera.js'), 'utf8');
  assert.ok(/TdPlugin\('camera'\)\.places\(\['camera'\]\)/.test(page) && /hidden: \(s\) => \{ const p = camPlugin\(\); return !!p && !p\.running\(s\); \}/.test(page), 'its tab goes while it’s off');
  for (const sys of ['linux', 'windows', 'mac']) {
    assert.ok(/get cameraOn\(\) \{\n    if \(this\.cameraOff && this\.cameraOff\(\)\) return false;/.test(fs.readFileSync(path.join(root, sys, 'phoneview.js'), 'utf8')), `${sys}: a phone's camera off while it's off`);
    for (const f of [`${sys}/main.js`, `${sys}/mesh/main.js`]) {
      const src = fs.readFileSync(path.join(root, f), 'utf8');
      assert.ok(/\nlet cameraPlugin = false;/.test(src), `${f}: off until it runs`);
      assert.ok(/cameraPlugin && (!!settings\.camera\.on|settings\.camera\.on !== false)/.test(src), `${f}: Camera's switch only while it runs`);
      assert.ok(/running: cameraRunning|running: \(on\) => \{\n      cameraPlugin = !!on;/.test(src), `${f} serves running()`);
      assert.ok(/new PhoneViews\(\{[^\n]*cameraOff: \(\) => !cameraPlugin/.test(src), `${f}: the phone views follow it`);
    }
  }
}

(async () => {
  await oneToOne();
  await multiDevice();
  manifest();
  console.log('plugin-camera: ok');
})().catch((e) => { console.error(e); process.exit(1); });
