// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Proximity lock as a plugin (shared/plugins/proximity-lock): the lock stays the app's and reads
// shared/proximity-gate.js, as if General › Security's switch were off while the plugin is off.
//   positive  turned on, it tells the app Proximity lock runs (ctx.app 'proximityLock' running); with it and the
//             switch on, Linux's session watcher starts
//   negative  until the main serves it, nothing; with the plugin off, the switch on watches nothing, and turning
//             the plugin off stops the watcher; the switch itself is kept; turned off: the app told
//   manifest  it fits every system and lights up General; each main turns the gate off until it runs and serves
//             running() (a countdown going on ends); General's Security card goes while it's off
// Run with: node shared/test/plugin-proximity-lock.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const Gate = require('../proximity-gate.js');
const main = require('../plugins/proximity-lock/main.js');

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

let watchers = 0;
let stopped = 0;
const load = Module._load;
Module._load = function (id, ...a) {
  if (id === 'electron') return { powerMonitor: new EventEmitter(), BrowserWindow: function () {}, screen: {} };
  if (/proximity-lock-linux\.js$/.test(id)) return { watchLinuxSession: () => { watchers += 1; return { supported: true, unlocked: () => true, stop: () => { stopped += 1; } }; } };
  return load.call(this, id, ...a);
};
const { installProximityLock } = require('../proximity-lock-desktop.js');
Module._load = load;

async function plugin() {
  Hooks._reset();
  const running = [];
  const stops = [];
  const started = main.activate({ app: { ready: (n) => Hooks.ready(n) }, onStop: (fn) => stops.unshift(fn) });
  await tick();
  assert.deepStrictEqual(running, [], 'waits for the app');
  Hooks.serve('proximityLock', { running: (v) => running.push(v) });
  await started;
  for (const fn of stops) fn();
  assert.deepStrictEqual(running, [true, false]);
}

function lock() {
  const settings = { app: { proximityLock: true } };
  const server = new EventEmitter();
  server.sockets = new Set();
  server.current = null;
  const local = { os: 'linux', can: () => ({ lock: true }), do: async () => ({ ok: true }) };
  Gate.set(false);
  const l = installProximityLock({ server, pairing: { list: () => [] }, settings, i18n: { t: (x) => x }, occupied: () => false, onChange() {}, local });
  assert.strictEqual(watchers, 0, 'plugin off, switch on: nothing watched');
  Gate.set(true);
  l.apply();
  assert.strictEqual(watchers, 1, 'both on: the session watcher starts');
  Gate.set(false);
  l.apply();
  assert.strictEqual(stopped, 1, 'plugin off: the watcher stops');
  assert.strictEqual(settings.app.proximityLock, true, 'the switch kept');
  l.shutdown();
  Gate.set(true);
}

function manifest() {
  const r = M.manifest(JSON.parse(read('shared/plugins/proximity-lock/twindesk-plugin.json')), { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.deepStrictEqual(r.m.places, ['general']);
  for (const f of ['shared/proximity-lock-desktop.js', 'mac/proximity-lock.js']) assert.ok(read(f).includes('enabled: () => ProximityGate.on && settings.app.proximityLock === true'), `${f}: off while the plugin is`);
  for (const f of ['linux/ui-general.js', 'windows/ui-general.js', 'mac/ui-general.js']) assert.ok(/securityCard\.hidden = !!window\.TdPlugin && !window\.TdPlugin\('proximity-lock'\)\.running\(s\)/.test(read(f)), `${f}: its card goes while it's off`);
  for (const f of ['linux/main.js', 'windows/main.js', 'linux/mesh/main.js', 'windows/mesh/main.js', 'mac/main.js', 'mac/mesh/main.js']) {
    const src = read(f);
    assert.ok(/const ProximityGate = require\('[./]+\/shared\/proximity-gate\.js'\);\nProximityGate\.set\(false\);/.test(src), `${f}: off until it runs`);
    assert.ok(/Hooks\.serve\('proximityLock', \{\n    running: \(on\) => \{\n      if \(!ProximityGate\.set\(on\)\) return;\n      if \(!on && proximityLock\) proximityLock\.cancel\(\);/.test(src), `${f} serves running(); a countdown ends`);
  }
}

(async () => {
  await plugin();
  lock();
  manifest();
  console.log('plugin-proximity-lock: ok');
})().catch((e) => { console.error(e); process.exit(1); });
