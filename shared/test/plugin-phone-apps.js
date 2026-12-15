// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone apps as a plugin (shared/plugins/phone-apps): the Apps page and Install Apps (./install.js), with a stand-in
// phone bridge and Electron's dialog:
//   positive  .apk files go to adb one by one, its state and popups say how it went, the app list is asked for again;
//             Install Apps picks files and installs them on the phone picked now; its state is what the page shows,
//             and a change draws it again
//   negative  without wireless debugging nothing runs; only .apk files that are there go; a second Install Apps while
//             one is going does nothing; no phone, no Electron, or a bridge that throws: refused; picking nothing
//             installs nothing; turned off: Install Apps refused and the page no longer drawn
//   sysApps   Preinstalled apps: listed, removed and restored on the phone picked now; a bad package name, one the
//             phone needs, an unknown request, no phone or wireless debugging not ready: refused and nothing run;
//             turned off: refused
//   manifest  it fits each system; its page lights up the Apps tab; the module switched off in General › Modules
//             keeps it off; no longer a module; nothing of the app's installs apps itself or lists the phone's
//             preinstalled apps (Connection no longer has them)
// Run with: node shared/test/plugin-phone-apps.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const A = require('../plugins/phone-apps/install.js');
const main = require('../plugins/phone-apps/main.js');

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

function fakeBridge(answers, over = {}) {
  const ran = [], popups = [], sent = [];
  const b = {
    serial: 'phone:5555', state: 'ready', ran, popups, sent,
    adb: { run: async (args) => { ran.push(args); return answers.shift() || { out: 'Success', err: '' }; } },
    server: { sendToClient: (m) => sent.push(m) },
    emit: (name, kind, p) => name === 'popup' && popups.push([kind, p]),
    ...over,
  };
  return b;
}

async function installs(dir) {
  const a = path.join(dir, 'Notes.apk'), b = path.join(dir, 'Game.APK'), txt = path.join(dir, 'readme.txt');
  // One app: installed, its name in the popup, the list asked for again.
  let br = fakeBridge([]);
  const states = [];
  let job = { now: null, change: () => states.push(job.now.state) };
  await A.install(br, [a], job);
  assert.deepStrictEqual(br.ran, [['-s', 'phone:5555', 'install', '-r', a]]);
  assert.strictEqual(job.now.state, 'done');
  assert.deepStrictEqual(states, ['installing', 'done'], 'each change said');
  assert.deepStrictEqual(br.popups[0], ['driven', { key: 'Installed {app} on the phone', vars: { app: 'Notes' } }]);
  await tick(1100);
  assert.strictEqual(br.sent[0].t, 'phone.apps.list');

  // Two, one fails: only .apk files that are there go, the reason in words.
  br = fakeBridge([{ out: 'Success' }, { out: '', err: 'adb: failed to install: Failure [INSTALL_FAILED_OLDER_SDK: Requires newer sdk version]' }]);
  job = {};
  await A.install(br, [a, txt, b, 'relative.apk', path.join(dir, 'missing.apk')], job);
  assert.strictEqual(br.ran.length, 2, 'only the two .apk files there');
  assert.strictEqual(job.now.state, 'failed');
  assert.deepStrictEqual(br.popups[0], ['home', { key: 'Couldn’t install {app} ({error})', vars: { app: 'Game', error: { key: 'This app needs a newer Android.' } } }]);
  assert.strictEqual(A.reason('Failure [INSTALL_FAILED_WHATEVER]'), 'INSTALL_FAILED_WHATEVER');

  // Without wireless debugging nothing runs.
  br = fakeBridge([], { state: 'connecting' });
  await A.install(br, [a], {});
  assert.strictEqual(br.ran.length, 0);
  assert.deepStrictEqual(br.popups[0], ['home', { key: 'Set up wireless debugging first.' }]);
  // One going: another does nothing.
  br = fakeBridge([]);
  await A.install(br, [a], { now: { state: 'installing' } });
  assert.strictEqual(br.ran.length, 0, 'busy: nothing more');
}

function context() {
  const c = { handlers: {}, stops: [], page: null, refreshed: 0, logs: [] };
  c.ctx = {
    app: { ready: (n) => Hooks.ready(n) },
    t: (s) => s,
    refresh: () => { c.refreshed += 1; },
    log: (x) => c.logs.push(x),
    state: (fn) => { c.page = fn; },
    handle: (op, fn) => { c.handlers[op] = fn; },
    onStop: (fn) => c.stops.unshift(fn),
  };
  c.stop = () => { for (const fn of c.stops.splice(0)) fn(); };
  return c;
}

// Electron's dialog: answers with these files (none: cancelled).
const electron = (files, asked = []) => ({
  BrowserWindow: { getFocusedWindow: () => null },
  dialog: { showOpenDialog: async (o) => { asked.push(o); return files ? { canceled: false, filePaths: files } : { canceled: true, filePaths: [] }; } },
});

async function plugin(dir) {
  const a = path.join(dir, 'Notes.apk');
  Hooks._reset();
  let br = fakeBridge([]);
  Hooks.serve('phoneLink', { apps: () => ({ bridge: () => br }) });
  const c = context();
  const asked = [];
  await main.activate(c.ctx, { electron: electron([a], asked) });
  // Positive: nothing yet; Install Apps picks .apk files and installs them on the phone picked now.
  assert.deepStrictEqual(c.page(), { install: null });
  const before = c.refreshed;
  assert.strictEqual(c.handlers.install(), true);
  await tick(20);
  assert.strictEqual(asked.length, 1);
  assert.deepStrictEqual(asked[0].filters[0].extensions, ['apk'], 'Android apps only');
  assert.deepStrictEqual(br.ran, [['-s', 'phone:5555', 'install', '-r', a]]);
  assert.strictEqual(c.page().install.state, 'done', 'the page shows how it went');
  assert.ok(c.refreshed >= before + 2, 'drawn again as it changed');
  // Another phone picked since: that one gets it.
  const other = fakeBridge([], { serial: 'other:5555' });
  br = other;
  assert.strictEqual(c.handlers.install(), true);
  await tick(20);
  assert.strictEqual(other.ran[0][1], 'other:5555');

  // Negative: one going, another refused.
  let release;
  br = fakeBridge([], { adb: { run: () => new Promise((r) => { release = r; }) } });
  assert.strictEqual(c.handlers.install(), true);
  await tick(20);
  assert.strictEqual(c.page().install.state, 'installing');
  assert.strictEqual(c.handlers.install(), false, 'busy');
  release({ out: 'Success' });
  await tick(20);
  // No phone: refused.
  br = null;
  assert.strictEqual(c.handlers.install(), false, 'no phone');

  // Turned off: refused, the page not drawn again.
  br = fakeBridge([]);
  c.stop();
  const after = c.refreshed;
  assert.strictEqual(c.handlers.install(), false, 'off');
  assert.strictEqual(c.refreshed, after);
}

async function refusals(dir) {
  // Picking nothing installs nothing.
  Hooks._reset();
  const br = fakeBridge([]);
  Hooks.serve('phoneLink', { apps: () => ({ bridge: () => br }) });
  let c = context();
  await main.activate(c.ctx, { electron: electron(null) });
  assert.strictEqual(c.handlers.install(), true);
  await tick(20);
  assert.strictEqual(br.ran.length, 0, 'cancelled');
  assert.strictEqual(c.page().install, null);
  c.stop();
  // No Electron; a bridge that throws; a main that serves no Phone apps.
  Hooks._reset();
  Hooks.serve('phoneLink', { apps: () => ({ bridge: () => br }) });
  c = context();
  await main.activate(c.ctx, {});
  assert.strictEqual(c.handlers.install(), false, 'no Electron');
  c.stop();
  Hooks._reset();
  Hooks.serve('phoneLink', { apps: () => ({ bridge: () => { throw new Error('no phone yet'); } }) });
  c = context();
  await main.activate(c.ctx, { electron: electron([path.join(dir, 'Notes.apk')]) });
  assert.strictEqual(c.handlers.install(), false, 'a bridge that throws');
  c.stop();
  Hooks._reset();
  Hooks.serve('phoneLink', {});
  c = context();
  await main.activate(c.ctx, { electron: electron([path.join(dir, 'Notes.apk')]) });
  assert.strictEqual(c.handlers.install(), false, 'none served');
  c.stop();
}

async function sysApps() {
  Hooks._reset();
  let br = fakeBridge([
    { code: 0, out: 'package:com.a.gone\npackage:com.b.on\npackage:android\n' },
    { code: 0, out: 'package:com.b.on\npackage:android\n' },
    { code: 0, out: '' },
    { code: 0, out: 'Success' },
    { code: 0, out: 'Package com.a.gone installed for user: 0' },
  ]);
  Hooks.serve('phoneLink', { apps: () => ({ bridge: () => br }) });
  const c = context();
  await main.activate(c.ctx, {});
  // Positive: listed with their state, removed and restored on the phone picked now.
  const l = await c.handlers.sysApps({ a: 'list' });
  assert.strictEqual(l.ok, true);
  assert.deepStrictEqual(l.apps.map((x) => [x.pkg, x.state, x.keep]), [['android', 'on', true], ['com.a.gone', 'removed', false], ['com.b.on', 'on', false]]);
  assert.deepStrictEqual(await c.handlers.sysApps({ a: 'remove', pkg: 'com.b.on' }), { ok: true });
  assert.deepStrictEqual(await c.handlers.sysApps({ a: 'restore', pkg: 'com.a.gone' }), { ok: true });
  assert.deepStrictEqual(br.ran.slice(3), [['-s', 'phone:5555', 'shell', 'pm uninstall -k --user 0 com.b.on'], ['-s', 'phone:5555', 'shell', 'cmd package install-existing --user 0 com.a.gone']]);
  // Negative: nothing run for a bad name, one the phone needs or an unknown request.
  const ran = br.ran.length;
  assert.strictEqual((await c.handlers.sysApps({ a: 'remove', pkg: 'x; reboot' })).ok, false);
  assert.strictEqual((await c.handlers.sysApps({ a: 'remove', pkg: 'com.android.systemui' })).ok, false);
  assert.strictEqual((await c.handlers.sysApps({ a: 'wipe' })).ok, false);
  assert.strictEqual((await c.handlers.sysApps(null)).ok, false);
  assert.strictEqual(br.ran.length, ran, 'nothing run');
  // Wireless debugging not ready, then no phone: refused.
  br = fakeBridge([], { state: 'connecting' });
  assert.strictEqual((await c.handlers.sysApps({ a: 'list' })).ok, false);
  assert.strictEqual(br.ran.length, 0);
  br = null;
  assert.strictEqual((await c.handlers.sysApps({ a: 'remove', pkg: 'com.b.on' })).ok, false);
  // Turned off: refused.
  br = fakeBridge([]);
  c.stop();
  assert.strictEqual((await c.handlers.sysApps({ a: 'list' })).ok, false);
  assert.strictEqual(br.ran.length, 0);
}

function manifest() {
  const dir = path.join(__dirname, '..', 'plugins', 'phone-apps');
  const r = M.manifest(JSON.parse(fs.readFileSync(path.join(dir, 'twindesk-plugin.json'), 'utf8')), { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.deepStrictEqual(r.m.ui, ['ui.js', 'ui.css']);
  const ui = fs.readFileSync(path.join(dir, 'ui.js'), 'utf8');
  assert.ok(/places\(\['papps'\]\)/.test(ui), 'Apps lights up when it’s turned on or off');
  assert.ok(/id: 'papps'/.test(ui) && /hidden: \(s\) => !A\(s\)/.test(ui), 'its page, gone while it’s off');
  assert.deepStrictEqual(main.migrate({ modules: { off: ['papps'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['mirror'] } }), {});
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'papps'), 'no longer a module');
  assert.ok(Mods.normalize({ off: ['papps'] }).off.includes('papps'));
  // Only the plugin installs apps: the mains serve the bridge, nothing else of the app's installs.
  const root = path.join(__dirname, '..', '..');
  assert.ok(!fs.existsSync(path.join(root, 'shared', 'apkinstall.js')));
  assert.ok(!fs.existsSync(path.join(root, 'shared', 'sysapps.js')));
  assert.ok(!/sysApps|Preinstalled apps/.test(fs.readFileSync(path.join(root, 'shared', 'ui-adb.js'), 'utf8')), 'Connection no longer draws Preinstalled apps');
  assert.ok(/'sysApps'/.test(ui) && /sysCard\.hidden = !ready/.test(ui), 'the Apps page draws them, only with ADB ready');
  assert.ok(!/id: 'papps'/.test(fs.readFileSync(path.join(root, 'shared', 'ui-mirror.js'), 'utf8')), 'Mirroring no longer draws Apps');
  for (const sys of ['linux', 'windows', 'mac']) {
    for (const f of [`${sys}/main.js`, `${sys}/mesh/main.js`]) assert.ok(/apps: \(\) => \(\{ bridge: /.test(fs.readFileSync(path.join(root, f), 'utf8')), `${f} serves Phone apps’ bridge`);
    for (const f of [`${sys}/ipc.js`, `${sys}/mesh/ipc.js`, `${sys}/phone-bridge.js`, `${sys}/mesh/phone-bridge.js`]) {
      const src = fs.readFileSync(path.join(root, f), 'utf8');
      assert.ok(!/apkinstall|phoneInstallApps|appInstall/.test(src), `${f} installs no apps itself`);
      assert.ok(!/sysapps|sysApps/.test(src), `${f} lists no preinstalled apps itself`);
    }
  }
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apk-'));
  for (const f of ['Notes.apk', 'Game.APK', 'readme.txt']) fs.writeFileSync(path.join(dir, f), 'x');
  await installs(dir);
  await plugin(dir);
  await refusals(dir);
  await sysApps();
  manifest();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('plugin-phone-apps: ok');
})().catch((e) => { console.error(e); process.exit(1); });
