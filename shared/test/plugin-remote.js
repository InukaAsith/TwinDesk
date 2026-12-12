// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Remote as a plugin (shared/plugins/remote): the engine (shared/phone-remote.js) stays the app's, as Keyboard's voice
// typing uses it too; the plugin tells the app whether Remote runs.
//   positive  turned on, it tells the app Remote runs (ctx.app 'remote' running); once on, the phone's touchpad and
//             keys reach this computer and the phone hears Remote is allowed
//   negative  until the main serves it, nothing; while off, the phone's moves and keys are refused, it hears Remote
//             is off, what it held is let go, Real gamepad reads off; the settings untouched; Keyboard's voice
//             typing goes on; turned off: the app told
//   manifest  it fits each system and lights up Remote; General › Modules' Remote off keeps it off; no longer a
//             module; each main gates Remote on it (loading, the engine's remoteOff, running); its tab goes while off
// Run with: node shared/test/plugin-remote.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const P = require('../protocol.js');
const T = P.T;
const { PhoneRemote } = require('../phone-remote.js');
const main = require('../plugins/remote/main.js');

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

async function plugin() {
  Hooks._reset();
  const running = [];
  const c = { stops: [] };
  const ctx = { app: { ready: (n) => Hooks.ready(n) }, onStop: (fn) => c.stops.unshift(fn) };
  const started = main.activate(ctx);
  await tick();
  assert.deepStrictEqual(running, [], 'waits for the app');
  Hooks.serve('remote', { running: (v) => running.push(v) });
  await started;
  assert.deepStrictEqual(running, [true]);
  for (const fn of c.stops.splice(0)) fn();
  assert.deepStrictEqual(running, [true, false]);
}

function engine() {
  const server = new EventEmitter();
  server.current = { os: P.OS.ANDROID, name: 'Pixel' };
  server.sent = [];
  server.sendToClient = (m) => server.sent.push(m);
  const helper = { sent: [], send: (op, a) => helper.sent.push([op, a]), request: () => Promise.resolve({}) };
  const settings = { remote: { allow: true, pad: true }, kvm: { keyboard: true } };
  let pluginOn = false;
  const r = new PhoneRemote({ server, helper, getSettings: () => settings, atHome: () => true, remoteOff: () => !pluginOn });
  const injected = () => helper.sent.filter(([op]) => op === 'inject').length;
  // Off: refused, the phone hears it's off; the gamepad reads off; voice typing goes on.
  server.emit(`t:${T.REMOTE_HELLO}`, {});
  assert.strictEqual(server.sent.pop().off, true, 'off: the phone hears it');
  server.emit(`t:${T.REMOTE_MOVE}`, { dx: 5, dy: 5 });
  server.emit(`t:${T.REMOTE_KEY_DOWN}`, { code: 'KeyA' });
  assert.strictEqual(injected(), 0, 'off: nothing reaches this computer');
  assert.strictEqual(r.padOn, false, 'off: no Real gamepad');
  assert.strictEqual(r.view.allow, false);
  server.emit(`t:${T.REMOTE_KEY_DOWN}`, { code: 'KeyB', voice: true });
  assert.strictEqual(injected(), 1, 'voice typing is Keyboard’s: it goes on');
  // On: taken.
  pluginOn = true;
  r.pluginChanged();
  const st = server.sent.filter((m) => m.t === T.REMOTE_STATE).pop();
  assert.strictEqual(st.allowed, true, 'on: the phone hears it’s allowed');
  server.emit(`t:${T.REMOTE_MOVE}`, { dx: 5, dy: 5 });
  assert.strictEqual(injected(), 2, 'on: taken');
  // Off again with a key held: let go.
  server.emit(`t:${T.REMOTE_KEY_DOWN}`, { code: 'KeyC' });
  pluginOn = false;
  r.pluginChanged();
  assert.ok(helper.sent.some(([op]) => op === 'releaseAll'), 'off: what it held is let go');
  assert.strictEqual(server.sent.filter((m) => m.t === T.REMOTE_STATE).pop().off, true);
  assert.deepStrictEqual(settings.remote, { allow: true, pad: true }, 'settings untouched');
  // Multi-device's wrapper passes it on.
  const per = require('../perphone.js');
  const set = per.phoneRemote({ PhoneRemote, opts: {}, wanted: () => false, phones: () => null });
  assert.strictEqual(typeof set.pluginChanged, 'function');
}

function manifest() {
  const root = path.join(__dirname, '..', '..');
  const dir = path.join(__dirname, '..', 'plugins', 'remote');
  const r = M.manifest(JSON.parse(fs.readFileSync(path.join(dir, 'twindesk-plugin.json'), 'utf8')), { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.deepStrictEqual(main.migrate({ modules: { off: ['remote'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['mirror'] } }), {});
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'remote') && Mods.MOVED.includes('remote'), 'no longer a module');
  assert.ok(Mods.scriptOn(['mirror'], '../shared/ui-remote.js'), 'its page script always loads');
  const page = fs.readFileSync(path.join(root, 'shared', 'ui-remote.js'), 'utf8');
  assert.ok(/remotePlugin\(\)\.places\(\['remote'\]\)/.test(page) && /hidden: \(s\) => \{ const p = remotePlugin\(\); return !!p && !p\.running\(s\); \}/.test(page), 'its tab goes while it’s off');
  for (const sys of ['linux', 'windows', 'mac']) {
    for (const f of [`${sys}/main.js`, `${sys}/mesh/main.js`]) {
      const src = fs.readFileSync(path.join(root, f), 'utf8');
      assert.ok(/\nlet remotePlugin = false;/.test(src), `${f}: off until it runs`);
      assert.ok(/remoteOff: \(\) => !remotePlugin/.test(src), `${f}: the engine follows it`);
      assert.ok(/remotePlugin && settings\.remote\.allow/.test(src), `${f}: loaded for Remote only while it runs`);
      assert.ok(/Hooks\.serve\('remote', \{\n    running: \(on\) => \{\n      remotePlugin = !!on;\n      (const r = (svc\.)?loadRemote\(\);\n      if \(r\) r\.pluginChanged\(\);|if \(on\) loadRemote\(\);\n      if \(phoneRemote\) phoneRemote\.pluginChanged\(\);)/.test(src), `${f} serves running()`);
      // Multi-device (Linux, Windows): turned off, the phones' Remotes made so far let go even though none is wanted now.
      if (/mesh/.test(f) && sys !== 'mac') assert.ok(/if \(phoneRemote\) phoneRemote\.pluginChanged\(\);/.test(src), `${f}: off reaches the Remotes made`);
    }
  }
}

(async () => {
  await plugin();
  engine();
  manifest();
  console.log('plugin-remote: ok');
})().catch((e) => { console.error(e); process.exit(1); });
