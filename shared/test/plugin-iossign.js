// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk iPhone as a plugin (shared/plugins/iossign, Wave 3): the app's services (shared/app-hooks.js,
// ctx.app: served by a main after the plugins start), a module that was off staying off (migrate
// $enabled), its files moving into its folder, and its actions through the plugin.
// Run with: node shared/test/plugin-iossign.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const { PluginHost } = require('../plugin-host.js');
const main = require('../plugins/iossign/main.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-iossign-plugin-'));
const quiet = () => {};
const tick = () => new Promise((r) => setTimeout(r, 5));

async function servicesTest() {
  Hooks._reset();
  assert.strictEqual(Hooks.service('iphones'), null);
  let got = null;
  const waiting = Hooks.ready('iphones').then((v) => { got = v; });
  await tick();
  assert.strictEqual(got, null, 'not served yet: it waits');
  const phones = { link: { on() {}, send() {}, current: null }, near: null, usbSerials: () => [] };
  Hooks.serve('iphones', phones);
  await waiting;
  assert.strictEqual(got, phones);
  assert.strictEqual(await Hooks.ready('iphones'), phones, 'served: at once');
}

async function hostTest() {
  Hooks._reset();
  const bdir = path.join(tmp, 'b');
  fs.mkdirSync(path.join(bdir, 'mod'), { recursive: true });
  fs.writeFileSync(path.join(bdir, 'mod', 'twindesk-plugin.json'), JSON.stringify({ id: 'mod', name: 'Was a module', version: '1.0.0', default: true, needs: ['app'] }));
  fs.writeFileSync(path.join(bdir, 'mod', 'main.js'), `
    exports.migrate = (old) => ((old.modules.off || []).includes('mod') ? { $enabled: false } : {});
    exports.activate = async (ctx) => { globalThis.__phones = await ctx.app.ready('iphones'); };`);
  const make = (name, off) => {
    const dataDir = path.join(tmp, name);
    fs.mkdirSync(dataDir, { recursive: true });
    return new PluginHost({ system: 'mac', version: '3.3.4', bundledDir: bdir, dataDir, log: quiet, push: () => {}, services: { legacy: () => ({ modules: { off } }) } });
  };
  // Switched off in General › Modules: off as a plugin too, and it stays so.
  const off = make('off', ['mod']);
  off.start();
  assert.strictEqual(off.view().list[0].enabled, false);
  assert.strictEqual(off.view().list[0].running, false);
  const again = make('off', []);
  again.start();
  assert.strictEqual(again.view().list[0].enabled, false, 'taken once: the next start keeps it off');
  // On: it waits for the main to serve what it needs.
  const on = make('on', []);
  on.start();
  assert.strictEqual(on.view().list[0].running, true);
  assert.strictEqual(globalThis.__phones, undefined);
  Hooks.serve('iphones', { x: 1 });
  await tick();
  assert.deepStrictEqual(globalThis.__phones, { x: 1 });
  for (const h of [off, again, on]) h.stopAll();
}

async function pluginTest() {
  Hooks._reset();
  // Its files move from the app's folder into its own; a module that was off stays off.
  const app = path.join(tmp, 'app');
  const data = path.join(app, 'plugin-data', 'iossign');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(app, 'ios-signing.json'), '{"on":true}');
  fs.writeFileSync(path.join(app, 'ios-signing.bin'), 'sealed');
  assert.deepStrictEqual(main.migrate({ modules: { off: [] } }, { dataDir: () => data, appDir: app }), {});
  assert.ok(!fs.existsSync(path.join(app, 'ios-signing.json')) && fs.readFileSync(path.join(data, 'ios-signing.json'), 'utf8') === '{"on":true}');
  assert.strictEqual(fs.readFileSync(path.join(data, 'ios-signing.bin'), 'utf8'), 'sealed');
  assert.deepStrictEqual(main.migrate({ modules: { off: ['iossign'] } }, {}), { $enabled: false });

  // Activated: the main's iPhones, its folder, its state and actions.
  const handlers = {};
  let state = null;
  const stops = [];
  let made = null;
  const sign = { view: { on: false, available: true }, act: (o) => handlers.__acted = o, close: () => stops.push('closed'), set: () => {} };
  const ctx = {
    app: { ready: async (n) => (n === 'iphones' ? { link: 'L', near: 'N', usbSerials: 'U' } : null) },
    electron: { dialog: { showMessageBox: async () => ({ response: 0 }) }, safeStorage: 'S' },
    dataDir: () => data,
    refresh: () => {},
    onStop: (fn) => stops.push(fn),
    state: (fn) => { state = fn; },
    handle: (op, fn) => { handlers[op] = fn; },
  };
  await main.activate(ctx, { create: (o) => { made = o; return sign; } });
  assert.deepStrictEqual([made.link, made.near, made.usbSerials, made.safeStorage, made.app.getPath()], ['L', 'N', 'U', 'S', data]);
  assert.deepStrictEqual(state(), { on: false, available: true });
  handlers.act({ a: 'refresh' });
  assert.deepStrictEqual(handlers.__acted, { a: 'refresh' });
  handlers.act({ a: 'set', on: true });
  assert.deepStrictEqual(handlers.__acted, { a: 'refresh' }, 'turning it on only through its dialog');
  for (const fn of stops.filter((f) => typeof f === 'function')) fn();
  assert.ok(stops.includes('closed'));

  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'iossign', 'twindesk-plugin.json'), 'utf8'));
  const r = M.manifest(raw, { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.strictEqual(M.fit(M.manifest(raw).m, 'mac', '3.3.4').ok, false, 'app and electron are first-party');
}

(async () => {
  await servicesTest();
  await hostTest();
  await pluginTest();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-iossign: ok');
})().catch((e) => { console.error(e); process.exit(1); });
