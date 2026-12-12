// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone unlock as a plugin (shared/plugins/phone-unlock; Windows and Linux): the unlock host stays the app's (it serves
// the computers that unlock this one too); only its phones read the plugin, through settings.fullkvm.phonePlugin, which
// the mains mirror and the login screen's host reads from its copy of the settings.
//   positive  turned on, it tells the app Phone unlock runs (ctx.app 'phoneUnlock' running); with it on, a phone is
//             let in (its state says nothing is off)
//   negative  until the main serves it, nothing; with it off, a phone is told this computer doesn't allow phones,
//             while a computer allowed to unlock still is; the login screen's host reads it too; Phone unlock's own
//             switches are kept; turned off: the app told
//   manifest  it fits Windows and Linux only and lights up Phone unlock; General › Modules' Phone unlock off keeps it
//             off; no longer a module (Login & admin keeps its page script); each main mirrors it into the settings
//             from the start and serves running(); its page goes while it's off
// Run with: node shared/test/plugin-phone-unlock.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const { unlockHost } = require('../fullkvm/unlock-host.js');
const main = require('../plugins/phone-unlock/main.js');

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

async function plugin() {
  Hooks._reset();
  const running = [];
  const c = { stops: [] };
  const ctx = { app: { ready: (n) => Hooks.ready(n) }, onStop: (fn) => c.stops.unshift(fn) };
  const started = main.activate(ctx);
  await tick();
  assert.deepStrictEqual(running, [], 'waits for the app');
  Hooks.serve('phoneUnlock', { running: (v) => running.push(v) });
  await started;
  assert.deepStrictEqual(running, [true]);
  for (const fn of c.stops.splice(0)) fn();
  assert.deepStrictEqual(running, [true, false]);
}

// The host as fullkvm/manager.js makes it (its phones(): Allow phones, while the plugin runs), on a one-to-one link.
async function host() {
  const settings = { fullkvm: { unlock: true, unlockPhones: true, unlockComputers: true, phonePlugin: false } };
  const f = () => settings.fullkvm;
  const said = async (os) => {
    const link = new EventEmitter();
    link.sent = [];
    link.send = (m) => link.sent.push(m);
    link.current = { deviceId: os + '-1', name: os, os, transport: 'tcp', address: '192.168.1.9' };
    unlockHost({
      helper: { svc: null }, link, name: () => 'nitro',
      on: () => !!f().unlock, asks: () => false,
      phones: () => !!(f().unlockPhones && f().phonePlugin !== false),
      computers: () => !!f().unlockComputers,
    });
    link.emit('welcome');
    link.emit('unlock.hi', {}); // the phone's (or computer's) hello: it hears what it may do here
    await tick();
    return link.sent.filter((m) => m.t === 'unlock.state').pop();
  };
  assert.strictEqual((await said('android')).off, 'This computer doesn’t allow phones to unlock it', 'off: a phone is told no');
  assert.notStrictEqual((await said('windows')).off, 'This computer doesn’t allow computers to unlock it', 'off: a computer allowed still is');
  assert.strictEqual(settings.fullkvm.unlockPhones, true, 'Allow phones kept');
  settings.fullkvm.phonePlugin = true;
  assert.notStrictEqual((await said('android')).off, 'This computer doesn’t allow phones to unlock it', 'on: a phone is let in');
}

function manifest() {
  const r = M.manifest(JSON.parse(read('shared/plugins/phone-unlock/twindesk-plugin.json')), { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.ok(!M.fit(r.m, 'mac', '3.3.4').ok, 'not on the Mac (it has no Phone unlock)');
  assert.deepStrictEqual(r.m.places, ['biounlock']);
  assert.deepStrictEqual(main.migrate({ modules: { off: ['phoneunlock'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['fullkvm'] } }), {});
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'phoneunlock') && Mods.MOVED.includes('phoneunlock'), 'no longer a module');
  assert.ok(Mods.scriptOn(['fullkvm'], 'ui-fullkvm.js'), 'its page script always loads (Login & admin is a plugin too)');
  assert.ok(/id: 'biounlock',\n    hidden: \(s\) => !!window\.TdPlugin && \(!window\.TdPlugin\('phone-unlock'\)\.running\(s\) \|\| !window\.TdPlugin\('full-kvm'\)\.running\(s\)\)/.test(read('shared/ui-fullkvm.js')), 'its page goes while it’s off, or Login & admin is');
  for (const f of ['linux/fullkvm/manager.js', 'windows/fullkvm/manager.js']) {
    assert.ok(/phones: \(\) => !!\(ctx\.settings && ctx\.settings\(\)\.fullkvm && ctx\.settings\(\)\.fullkvm\.unlockPhones && ctx\.settings\(\)\.fullkvm\.phonePlugin !== false\)/.test(read(f)), `${f}: phones only while it runs`);
  }
  assert.ok(/phones: \(\) => !\(settings\.fullkvm && \(settings\.fullkvm\.unlockPhones === false \|\| settings\.fullkvm\.phonePlugin === false\)\)/.test(read('shared/fullkvm/headless.js')), 'the login screen: phones only while it runs');
  for (const f of ['linux/settings.js', 'windows/settings.js']) assert.ok(/phonePlugin: bool\(\(s\.fullkvm \|\| \{\}\)\.phonePlugin, true\)/.test(read(f)), `${f} keeps the mirror`);
  for (const f of ['linux/main.js', 'windows/main.js', 'linux/mesh/main.js', 'windows/mesh/main.js']) {
    const src = read(f);
    assert.ok(/const phoneUnlockRuns = \(on\) => \{\n    const f = settings\.fullkvm \|\| \(settings\.fullkvm = \{\}\);\n    if \(f\.phonePlugin === !!on\) return;\n    f\.phonePlugin = !!on;\n    saveSettings\(\);/.test(src), `${f}: mirrors it and saves`);
    assert.ok(/\{ const pu = plugins\.plugins\.get\('phone-unlock'\); phoneUnlockRuns\(!!\(pu && pu\.fit\.ok && plugins\.wanted\(pu\)\)\); \}\n  Hooks\.serve\('phoneUnlock', \{ running: phoneUnlockRuns \}\);/.test(src), `${f}: from the start (a plugin off never runs), then running()`);
  }
}

(async () => {
  await plugin();
  await host();
  manifest();
  console.log('plugin-phone-unlock: ok');
})().catch((e) => { console.error(e); process.exit(1); });
