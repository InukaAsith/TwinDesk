// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume as a plugin (shared/plugins/rezume, Wave 4) and what it stands on: a section of the app's own
// settings (ctx.appSettings: read live, changed through the app's apply, saved as it is, told of other
// changes through shared/app-hooks.js events), the tray's items (ctx.tray, host.trayItems), the app's
// language (ctx.system.language). Then ReZume itself with a stand-in engine: off until turned on (nothing
// loaded), the other side's policy answered while off, loaded when its switch turns on there or from a pair,
// the page's actions, a taken document kept from the receivers (fileReceived), Multi-device's partner,
// the HUD, the wireless-debugging helper and live documents waiting for Wi-Fi.
// Run with: node shared/test/plugin-rezume.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Hooks = require('../app-hooks.js');
const P = require('../protocol.js');
const { PluginHost } = require('../plugin-host.js');
const main = require('../plugins/rezume/main.js');
const { normalize } = require('../rezume-settings.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-rezume-plugin-'));
const quiet = () => {};
const tick = () => new Promise((r) => setTimeout(r, 5));

async function hostTest() {
  Hooks._reset();
  const bdir = path.join(tmp, 'b', 'sec');
  fs.mkdirSync(bdir, { recursive: true });
  fs.writeFileSync(path.join(bdir, 'twindesk-plugin.json'), JSON.stringify({ id: 'sec', name: 'Section', version: '1.0.0', default: true, needs: ['settings', 'tray'] }));
  fs.writeFileSync(path.join(bdir, 'main.js'), `exports.activate = (ctx) => {
    const S = ctx.appSettings('feat');
    globalThis.__S = S; globalThis.__heard = 0; globalThis.__lang = ctx.system.language();
    S.onChange(() => { globalThis.__heard += 1; });
    ctx.tray.items(() => (S.get().on ? [{ label: 'Do it', click: () => { globalThis.__clicked = true; } }, { bad: 1 }] : []));
  };`);
  const settings = { feat: { on: false, n: 1 } };
  const changes = [];
  const h = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: path.join(tmp, 'b'), dataDir: tmp, log: quiet, push: () => {}, services: {
    legacy: () => settings, language: () => 'es',
    settingsChange: (section, partial) => { changes.push([section, partial]); if (partial) settings[section] = { ...settings[section], ...partial }; return true; },
  } });
  h.start();
  const S = globalThis.__S;
  assert.strictEqual(globalThis.__lang, 'es');
  assert.strictEqual(S.get(), settings.feat, 'the live section');
  assert.strictEqual(S.set({ on: true }), true);
  assert.deepStrictEqual(settings.feat, { on: true, n: 1 });
  S.get().n = 2;
  S.save();
  assert.deepStrictEqual(changes, [['feat', { on: true }], ['feat', null]], 'save: as it is');
  Hooks.emit('settings', 'other');
  Hooks.emit('settings', 'feat');
  assert.strictEqual(globalThis.__heard, 1, 'only its section');
  const items = h.trayItems();
  assert.deepStrictEqual(items.map((i) => i.label), ['Do it'], 'checked');
  assert.deepStrictEqual(h.trayItems('other').length, 0);
  items[0].click();
  assert.ok(globalThis.__clicked);
  await h.act({ do: 'set', id: 'sec', on: false });
  Hooks.emit('settings', 'feat');
  assert.strictEqual(globalThis.__heard, 1, 'stopped: not told');
  assert.deepStrictEqual(h.trayItems(), []);
}

function fakeLink() {
  const on = new Map();
  const link = {
    sent: [], peerNow: { os: 'win', name: 'PC' },
    on: (t, fn) => { if (!on.has(t)) on.set(t, []); on.get(t).push(fn); },
    send: (m) => link.sent.push(m),
    peer: () => link.peerNow,
    welcome() {}, closed() {},
    hear: (t, m) => { for (const fn of on.get(t) || []) fn(m); },
  };
  return link;
}

async function pluginTest() {
  Hooks._reset();
  const settings = { rezume: normalize({}) };
  const link = fakeLink();
  const made = [];
  const shown = [];
  const state = { tray: null, page: null, handlers: {}, stops: [] };
  let actStopped = 0;
  class Engine {
    constructor(o) { this.o = o; this.applied = 0; this.ev = {}; this.view = { connected: true, on: true }; this.calls = []; made.push(this); }
    on(e, fn) { this.ev[e] = fn; }
    apply() { this.applied += 1; }
    received(b) { return b.kind === 'rezume'; }
    take() { this.calls.push('take'); } dismiss() { this.calls.push('dismiss'); } push() { this.calls.push('push'); }
    allow(list, app, on) { this.calls.push(['allow', list, app, on]); } forget(list, app) { this.calls.push(['forget', list, app]); }
    shutdown() { this.calls.push('shutdown'); }
  }
  function Shelf(o) { this.o = o; this.shutdown = () => { this.closed = true; }; }
  const app = {
    link,
    activity: () => ({ detect: () => null, appIcon: () => '', stop: () => { actStopped += 1; } }),
    openPhoneApp: () => {}, phone: () => ({ bridge: null, apps: [{ id: 'x' }] }),
    files: { send: () => true, expect: () => {} },
    live: { tls: () => null, mounter: null, wifi: async () => false },
    window: null, peerName: () => 'PC', shelf: { appIcon: '/icon.png' },
    solo: { blocked: () => 'pick', view: () => ({ with: '', devices: [] }), choose: (id) => { app.chose = id; } },
  };
  Hooks.serve('rezume', app);
  Hooks.serve('hud', { show: (kind, o) => shown.push([kind, o]) });
  const ctx = {
    t: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), log: quiet, refresh: () => {},
    system: { language: () => 'en' },
    electron: { shell: { openExternal: () => {}, openPath: () => {} }, app: { getPath: () => tmp } },
    app: { ready: (n) => Hooks.ready(n), service: (n) => Hooks.service(n) },
    appSettings: () => ({
      get: () => settings.rezume,
      set: (v) => { settings.rezume = v; return true; },
      save: () => { state.saved = (state.saved || 0) + 1; },
      onChange: (fn) => { state.onChange = fn; },
    }),
    hooks: { provide: (n, fn) => state.stops.push(Hooks.provide(n, 'ReZume', fn)) },
    tray: { items: (fn) => { state.tray = fn; } },
    state: (fn) => { state.page = fn; },
    handle: (op, fn) => { state.handlers[op] = fn; },
    onStop: (fn) => state.stops.push(fn),
  };
  await main.activate(ctx, { engine: Engine, shelf: Shelf });

  // Off: nothing made; the other side's policy is answered as off.
  assert.strictEqual(made.length, 0);
  link.hear(P.T.RZ_POLICY, { on: true });
  assert.deepStrictEqual(link.sent, [{ t: P.T.RZ_POLICY, on: false, web: false, docs: false, apps: false, push: false }]);
  assert.deepStrictEqual(state.page(), { ...settings.rezume, connected: false, mesh: 'pick', meshWith: { with: '', devices: [] } });
  assert.deepStrictEqual(state.tray(), []);
  assert.strictEqual(Hooks.call('fileReceived', { kind: 'rezume' }), false, 'off: nothing taken');

  // Turned on from its page: loaded, with the app's parts.
  state.handlers.set({ on: true, bogus: 1 });
  assert.strictEqual(settings.rezume.on, true);
  assert.ok(!('bogus' in settings.rezume), 'checked as the app does');
  assert.strictEqual(made.length, 1);
  const rz = made[0];
  assert.strictEqual(rz.applied, 1);
  assert.notStrictEqual(rz.o.link, link, 'the engine hears the link through a gate (stopped: let go of)');
  rz.o.link.send({ t: 'x' });
  assert.deepStrictEqual(link.sent.pop(), { t: 'x' }, 'sends as the link does');
  assert.strictEqual(rz.o.cfg(), settings.rezume, 'the live settings');
  rz.o.save();
  assert.strictEqual(state.saved, 1, 'records saved as they are');
  assert.deepStrictEqual(rz.o.phoneApps(), [{ id: 'x' }]);
  assert.strictEqual(rz.o.adb(), null, 'no phone through wireless debugging');
  assert.strictEqual(rz.o.cacheDir, path.join(tmp, 'TwinDesk ReZume'));
  await assert.rejects(rz.o.live.mount({}), /could not be reached over Wi-Fi/);
  link.sent.length = 0;
  link.hear(P.T.RZ_POLICY, { on: true });
  assert.deepStrictEqual(link.sent, [], 'on: the engine answers, not the plugin');
  // Again on: applied, not made twice; a pair's change does the same.
  state.handlers.set({ web: false });
  state.onChange();
  assert.strictEqual(made.length, 1);
  assert.strictEqual(rz.applied, 3);

  // The page's actions, the tray, a document taken, the HUD, the partner.
  state.handlers.do({ a: 'take' });
  state.handlers.do({ a: 'allow', list: 'files', app: 'Word', on: true });
  state.handlers.do({ a: 'forget', list: 'windows' });
  assert.deepStrictEqual(rz.calls, ['take', ['allow', 'files', 'Word', true], ['forget', 'windows', '']]);
  rz.view = { connected: true, incoming: { title: 'Report' }, last: { title: 'Page' }, send: true };
  const items = state.tray();
  assert.deepStrictEqual(items.map((i) => i.label), ['Continue Report from PC', 'Send Page to PC']);
  items[1].click();
  assert.strictEqual(rz.calls.at(-1), 'push');
  settings.rezume.tray = false;
  assert.deepStrictEqual(state.tray(), [], 'its tray switch off');
  assert.strictEqual(Hooks.call('fileReceived', { kind: 'rezume' }), true);
  assert.strictEqual(Hooks.call('fileReceived', { kind: 'send' }), false);
  rz.ev.opened({ how: 'sent', title: 'Doc' });
  assert.deepStrictEqual(shown, [['home', { key: 'Sent to {name}: {title}', vars: { name: 'PC', title: 'Doc' } }]]);
  state.handlers.do({ a: 'with', id: 'phone-1' });
  assert.strictEqual(app.chose, 'phone-1');

  // Stopped: everything let go; the other side's policy no longer answered here.
  for (const fn of state.stops) fn();
  assert.ok(rz.calls.includes('shutdown'));
  const before = link.sent.length;
  link.hear(P.T.RZ_POLICY, { on: true });
  assert.strictEqual(link.sent.length, before, 'stopped: not heard');
  assert.strictEqual(actStopped, 1);
  assert.strictEqual(Hooks.has('fileReceived'), false);

  // The phone through wireless debugging.
  const shells = [];
  const adb = main.phoneAdb({ state: 'ready', serial: 'S', adb: { shell: async (s, cmd) => { shells.push(cmd); return { out: '  mResumedActivity: ActivityRecord{1 u0 com.spotify.music/.MainActivity t1}' }; } } });
  assert.strictEqual(await adb.front(), 'com.spotify.music');
  await adb.openUrl("https://x.y/a'b");
  assert.ok(shells[1].includes("'https://x.y/a'\\''b'"), 'quoted for the shell');
  assert.strictEqual(main.phoneAdb({ state: 'connecting', serial: 'S' }), null);

  // A module switched off stays off.
  assert.deepStrictEqual(main.migrate({ modules: { off: ['rezume'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: [] } }), {});
}

(async () => {
  await hostTest();
  await pluginTest();
  await tick();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-rezume: ok');
})().catch((e) => { console.error(e); process.exit(1); });
