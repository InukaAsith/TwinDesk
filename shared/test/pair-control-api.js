// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/mesh-control-api.js createPairControlApi: the Local API's /v1/pair, /v1/audio and /v1/kvm in
// one-to-one, for the one other device ("peer"), read from and written to this computer's settings the
// way the window changes them (each platform's pairsync.js FEATURES).
// Run with: node shared/test/pair-control-api.js
'use strict';

const assert = require('assert');
const path = require('path');
const { createPairControlApi, PEER } = require('../mesh-control-api.js');

for (const os of ['mac', 'windows', 'linux']) {
  const { FEATURES } = require(path.join(__dirname, '..', '..', os, 'pairsync.js'));
  const settings = { clipboard: { send: true, receive: false }, notifs: {}, audio: { send: false, receive: true, micSend: false, volume: 0.5 }, kvm: { driveOther: true, beDriven: false }, terminal: {}, files: {}, apps: {}, papps: {}, pcApps: {}, macApps: {} };
  const switches = [], audio = [];
  const kvm = { mode: 'home' };
  const off = new Set(); // the plugins switched off (shared/plugin-host.js running)
  const api = createPairControlApi({
    running: (id) => !off.has(id),
    features: FEATURES, settings: () => settings, kvm: () => kvm,
    setSwitch: (f, dir, on) => { switches.push([f, dir, on]); const p = FEATURES[f][dir]; settings[p[0]][p[1]] = on; },
    setAudio: (partial) => { audio.push(partial); Object.assign(settings.audio, partial); },
  });

  // GET /v1/pair: the one device, its switches from the settings
  const pairs = api.pair.get();
  assert.deepStrictEqual(Object.keys(pairs), [PEER], os);
  assert.deepStrictEqual(pairs.peer.clipboard, { out: true, in: false }, os);
  assert.deepStrictEqual(pairs.peer.cursor, { out: true, in: false }, os);
  assert.ok(!('rezume' in pairs.peer) && !('mic' in pairs.peer), `${os}: only the Multi-device tab's switches`);

  // POST /v1/pair: changed as the window does
  const r = api.pair.post({ id: 'peer', feature: 'clipboard', in: true });
  assert.strictEqual(r.ok, true, os);
  assert.deepStrictEqual(switches.pop(), ['clipboard', 'in', true], os);
  assert.strictEqual(r.body.clipboard.in, true, os);
  assert.strictEqual(api.pair.post({ id: 'other', feature: 'clipboard', in: true }).error, 'unknown device', os);
  assert.strictEqual(api.pair.post({ id: 'peer', feature: 'rezume', in: true }).error, 'feature', os);

  // GET/POST /v1/audio
  assert.deepStrictEqual(api.audio.get().peers, { peer: { out: false, in: true } }, os);
  assert.strictEqual(api.audio.get().volume, 0.5, os);
  const a = api.audio.post({ micSend: true, peers: { peer: { out: true } } });
  assert.strictEqual(a.ok, true, os);
  assert.deepStrictEqual(audio.pop(), { micSend: true }, os);
  assert.deepStrictEqual(switches.pop(), ['audio', 'out', true], os);
  assert.strictEqual(a.body.micSend, true, os);
  assert.strictEqual(api.audio.post({ volume: 2 }).ok, false, os);

  // A switch's plugin off: shown with plugin: false, not changed; cursor (the app's own) still is
  off.add('clipboard'); off.add('audio');
  assert.deepStrictEqual(api.pair.get().peer.clipboard, { out: true, in: true, plugin: false }, os);
  assert.ok(!('plugin' in api.pair.get().peer.cursor), os);
  const before = switches.length;
  assert.deepStrictEqual(api.pair.post({ id: 'peer', feature: 'clipboard', in: false }), { ok: false, status: 409, error: 'plugin off: clipboard' }, os);
  assert.strictEqual(api.audio.get().plugin, false, os);
  assert.strictEqual(api.audio.post({ micSend: false }).status, 409, os);
  assert.strictEqual(api.audio.post({ peers: { peer: { in: false } } }).error, 'plugin off: audio', os);
  assert.strictEqual(switches.length, before, `${os}: nothing changed while off`);
  assert.strictEqual(settings.clipboard.receive, true, os);
  assert.strictEqual(api.pair.post({ id: 'peer', feature: 'cursor', in: true }).ok, true, os);
  off.clear();
  assert.ok(!('plugin' in api.audio.get()), os);

  // GET /v1/kvm: home, then driving the other device
  assert.deepStrictEqual(api.kvm.get(), { mode: 'home', partner: null, selected: 'peer' }, os);
  kvm.mode = 'driving';
  assert.deepStrictEqual(api.kvm.get(), { mode: 'driving', partner: 'peer', selected: 'peer' }, os);
}
console.log('pair-control-api: ok');
