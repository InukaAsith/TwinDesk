// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Key presets in Multi-device: the mesh's own kvm.js of each platform, driven by several computers in
// turn. No physical keys or applications are touched.
// Run with node shared/test/key-presets-mesh.js  (NODE_PATH as in CI)
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { PresetInput } = require('../preset-input');
const { LockKey } = require('../cursorlock');
const P = require('../protocol');
const T = P.T;
const ROOT = path.join(__dirname, '..', '..');
const PLATFORMS = [['mac', 'mac'], ['windows', 'win'], ['linux', 'linux']];
const PEERS = { mac: P.OS.MAC, win: P.OS.WIN, linux: P.OS.LINUX, phone: P.OS.ANDROID };

function fixture(platform, os, rules, { mods = true, active = 'p', modMap } = {}) {
  const module = require(`../../${platform}/mesh/kvm`);
  const kvm = Object.create((module.Kvm || module).prototype);
  const settings = {
    kvm: {},
    keys: { swapCtrlCmd: true, lockKeys: 'F14', modMap, presets: { active, profiles: [{ id: 'p', name: 'P', icon: 0, mods, explicitIME: false, rules }] } },
  };
  const f = { kvm, settings, events: [], phone: [], locks: 0 };
  const send = (ev) => f.events.push(ev);
  Object.assign(kvm, {
    settings,
    getSettings: () => settings,
    mode: 'driven',
    partner: 'mac',
    sub: null,
    keys: { code: (_down, code) => code, reset() {}, refresh() {} },
    presetInput: new PresetInput(os, send, () => {}),
    lockKey: new LockKey(() => settings.keys.lockKeys),
    toggleLock: () => f.locks++,
    local: { handle: (ev) => f.phone.push(ev) },
    fileRecv: { onRelease() {} },
    drop: { dragIn: {}, release() {} },
    _peerOs: (id) => PEERS[id],
    _injectEv: send,
  });
  Object.defineProperty(kvm, 'cfg', { value: settings.kvm });
  f.input = (m, from = kvm.partner) => (os === 'mac' ? kvm._onK : kvm._inject).call(kvm, m, from);
  f.tap = (...codes) => {
    for (const code of codes) f.input({ t: T.K_KEY_DOWN, code });
    for (const code of codes.reverse()) f.input({ t: T.K_KEY_UP, code });
  };
  f.codes = () => f.events.splice(0).map((e) => e.code || e.t);
  // Another computer takes over: home and driven again, as _setMode does it
  f.from = (id) => { kvm.partner = id; kvm.presetInput.reset(true); };
  return f;
}

for (const [platform, os] of PLATFORMS) {
  test(`${platform}: a preset works for every computer that drives this one, each with its own Ctrl/Command swap`, () => {
    const f = fixture(platform, os, [['F8', 'key:F9'], ['AltLeft', 'key:ControlLeft'], ['F7', 'none']]);
    for (const peer of ['mac', 'win', 'linux']) {
      f.from(peer);
      f.tap('F8');
      assert.deepEqual(f.codes(), ['F9', 'F9'], peer);
      f.tap('F7');
      assert.deepEqual(f.codes(), [], peer + ': a disabled key');
      f.tap('AltLeft');
      assert.deepEqual(f.codes(), ['ControlLeft', 'ControlLeft'], peer);
      f.tap('MetaLeft');
      const out = P.keySwapNeeded(os, PEERS[peer]) ? 'ControlLeft' : 'MetaLeft';
      assert.deepEqual(f.codes(), [out, out], peer + ': not in the preset');
    }
  });

  test(`${platform}: Default settings map left and right modifier keys apart`, () => {
    const f = fixture(platform, os, [], { active: 'base', modMap: { on: true, keys: { AltLeft: 'ShiftLeft' } } });
    f.tap('AltLeft');
    f.tap('AltRight');
    assert.deepEqual(f.codes(), ['ShiftLeft', 'ShiftLeft', 'AltRight', 'AltRight']);
    f.settings.keys.modMap.on = false;
    f.tap('AltLeft');
    assert.deepEqual(f.codes(), ['AltLeft', 'AltLeft']);
  });

  test(`${platform}: only the computer that drives, and never a phone's keys`, () => {
    const f = fixture(platform, os, [['F8', 'none']]);
    f.input({ t: T.K_KEY_DOWN, code: 'F8' }, 'linux');
    assert.deepEqual(f.codes(), [], 'not the one driving');
    f.from('phone');
    f.tap('F8');
    assert.deepEqual(f.codes(), ['F8', 'F8']);
  });

  test(`${platform}: a click with a modifier held isn't a tap of it`, () => {
    const f = fixture(platform, os, [['AltLeft', 'copy']]);
    f.input({ t: T.K_KEY_DOWN, code: 'AltLeft' });
    f.input({ t: T.K_DOWN, b: 0 });
    f.input({ t: T.K_UP, b: 0 });
    f.input({ t: T.K_KEY_UP, code: 'AltLeft' });
    assert.ok(!f.events.some((e) => e.code === 'KeyC'));
    f.codes();
    f.tap('AltLeft');
    assert.ok(f.events.some((e) => e.code === 'KeyC'), 'a tap alone copies');
  });

  test(`${platform}: the lock key still locks, also as a preset's target`, () => {
    const f = fixture(platform, os, [['F8', 'key:F14']]);
    f.tap('F14');
    assert.equal(f.locks, 1);
    f.tap('F8');
    assert.equal(f.locks, 2);
    assert.deepEqual(f.codes(), []);
  });

  test(`${platform}: the window's preload, ipc and page have the presets`, () => {
    const read = (name) => fs.readFileSync(path.join(ROOT, platform, 'mesh', name), 'utf8');
    const mac = os === 'mac';
    assert.match(read(mac ? 'preload-control.js' : 'preload-app.js'), /recordPresetKey/);
    assert.match(read('ipc.js'), /registerRecorder\(ipcMain, ctx\.kvm\)/);
    const page = read(mac ? 'control.html' : 'app.html');
    const at = ['ui-key-presets.css', 'deck-icons.js', '/key-presets.js', '/ui-key-presets.js', 'ui-keyboard.js'].map((x) => page.indexOf(x));
    assert.ok(at.every((x, i) => x > 0 && (!i || x > at[i - 1])), 'loaded in order: ' + at);
  });
}

for (const [platform, os] of PLATFORMS.slice(1)) {
  test(`${platform}: keys passed on to a phone keep their meaning there`, () => {
    const f = fixture(platform, os, [['F8', 'none'], ['AltLeft', 'key:ControlLeft']]);
    f.kvm.sub = { to: 'phone' };
    f.tap('F8');
    f.tap('AltLeft');
    f.tap('MetaLeft');
    assert.deepEqual(f.phone.map((e) => e.code), ['F8', 'F8', 'AltLeft', 'AltLeft', 'ControlLeft', 'ControlLeft']);
    assert.deepEqual(f.events, []);
  });

  test(`${platform}: the mesh's settings keep the presets`, () => {
    const { normalize, apply } = require(`../../${platform}/mesh/settings`);
    const { presets } = fixture(platform, os, [['F8', 'shot']]).settings.keys;
    const prefs = normalize({});
    assert.ok(apply(prefs, 'keys', { presets }));
    assert.deepEqual(normalize(prefs).keys.presets, presets);
  });
}
