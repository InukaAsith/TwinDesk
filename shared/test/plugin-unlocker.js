// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Unlock other computers as a plugin (shared/plugins/unlocker; the Mac and Windows): the unlocker stays the app's
// (shared/unlock-client.js) and reads the plugin through its plugin() option.
//   positive  turned on, it tells the app it runs (ctx.app 'unlocker' running); with it and the switch on, a computer
//             hears this one's key, and Unlock asks it
//   negative  until the main serves it, nothing; with the plugin off, the switch on: the computer hears no key,
//             Unlock asks nothing, its asks are answered no; the switch and the keys kept; changed() tells the
//             computers at once; turned off: the app told
//   manifest  it fits the Mac and Windows only and lights up Overview and the mesh manager; each main gives the
//             unlocker plugin(), serves running() and reports no unlocker to the window while it's off
// Run with: node shared/test/plugin-unlocker.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const { unlockClient } = require('../unlock-client.js');
const main = require('../plugins/unlocker/main.js');

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

async function plugin() {
  Hooks._reset();
  const running = [];
  const stops = [];
  const started = main.activate({ app: { ready: (n) => Hooks.ready(n) }, onStop: (fn) => stops.unshift(fn) });
  await tick();
  assert.deepStrictEqual(running, [], 'waits for the app');
  Hooks.serve('unlocker', { running: (v) => running.push(v) });
  await started;
  for (const fn of stops) fn();
  assert.deepStrictEqual(running, [true, false]);
}

async function client() {
  let plug = false;
  const key = 'k'.repeat(16);
  const settings = { unlocker: { on: true, keys: { pc1: key } } };
  const link = new EventEmitter();
  link.sent = [];
  link.send = (m) => link.sent.push(m);
  link.current = { deviceId: 'pc1', name: 'PC', os: 'windows' };
  const signer = { kind: 'hello', can: async () => true };
  const c = unlockClient({ link, signer, settings: () => settings, save() {}, name: () => 'Mac', plugin: () => plug });
  c.changed();
  assert.deepStrictEqual(link.sent.filter((m) => m.t === 'unlock.hi').pop(), { t: 'unlock.hi', key: '' }, 'off: the computer hears no key');
  link.emit('unlock.state', { on: true, set: true, locked: true, name: 'PC' });
  link.sent.length = 0;
  c.want('pc1');
  assert.ok(!link.sent.some((m) => m.t === 'unlock.want'), 'off: Unlock asks nothing');
  link.emit('unlock.ask', { nonce: 'n1', key });
  await tick();
  assert.ok(link.sent.some((m) => m.t === 'unlock.no' && m.why === 'off'), 'off: its asks are answered no');
  assert.strictEqual(settings.unlocker.on, true, 'the switch kept');
  assert.strictEqual(settings.unlocker.keys.pc1, key, 'the keys kept');
  plug = true;
  link.sent.length = 0;
  c.changed();
  assert.deepStrictEqual(link.sent.filter((m) => m.t === 'unlock.hi').pop(), { t: 'unlock.hi', key }, 'on: the computer hears the key at once');
  c.want('pc1');
  assert.ok(link.sent.some((m) => m.t === 'unlock.want' && m.key === key), 'on: Unlock asks');
}

function manifest() {
  const r = M.manifest(JSON.parse(read('shared/plugins/unlocker/twindesk-plugin.json')), { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.ok(!M.fit(r.m, 'linux', '3.3.4').ok, 'not on Linux (no signer there)');
  assert.deepStrictEqual(r.m.places, ['overview', 'meshmgr']);
  for (const f of ['windows/main.js', 'windows/mesh/main.js', 'mac/main.js', 'mac/mesh/main.js']) {
    const src = read(f);
    assert.ok(/\nlet unlockerPlugin = false;/.test(src) && /unlockClient\(\{\n    plugin: \(\) => unlockerPlugin,/.test(src), `${f}: the unlocker follows it`);
    assert.ok(/unlocker && unlockerPlugin \? unlocker\.state\(\) : null/.test(src), `${f}: no unlocker in the window while it's off`);
    assert.ok(/Hooks\.serve\('unlocker', \{\n    running: \(on\) => \{\n      unlockerPlugin = !!on;\n      if \(unlocker\) unlocker\.changed\(\);/.test(src), `${f} serves running(); the computers hear it`);
  }
}

(async () => {
  await plugin();
  await client();
  manifest();
  console.log('plugin-unlocker: ok');
})().catch((e) => { console.error(e); process.exit(1); });
