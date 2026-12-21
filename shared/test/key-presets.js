// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node shared/test/key-presets.js. No physical keys or applications are touched.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const K = require('../key-presets');
const { PresetInput, registerRecorder } = require('../preset-input');
const P = require('../protocol');
const down = P.T.K_KEY_DOWN,
  up = P.T.K_KEY_UP;
const code = 'TD1-EAzpu5jorqTorr7nva4IoIZ_oIV_oEUf';
const defaults = K.decodeProfile(code);
const profile = (rules, opts) => ({ ...defaults, id: 'custom', mods: true, rules, ...opts });
const keys = (rules, opts) => ({ swapCtrlCmd: true, presets: { active: 'custom', profiles: [profile(rules, opts)] } });

test('TD1 preserves the preview format, Unicode, both sides and custom chords', () => {
  assert.equal(K.encodeProfile(defaults), code);
  assert.deepEqual(defaults.rules, [
    ['Fn', 'ime'],
    ['Alt+Shift', 'ime'],
    ['Control+Shift', 'ime'],
  ]);
  const p = {
    ...defaults,
    name: '工作 🎧',
    mods: true,
    rules: [...defaults.rules, ['AltRight', 'key:MetaRight'], ['Control+F8', 'key:Shift+Meta+4']],
  };
  assert.deepEqual(K.decodeProfile(' ' + K.encodeProfile(p) + ' '), p);
  for (const v of [
    code.slice(0, -1),
    code.replace('TD1', 'TD2'),
    code + 'a',
    'TD1-----',
    K.encodeProfile({ ...p, rules: [...p.rules, p.rules[0]] }),
  ])
    assert.throws(() => K.decodeProfile(v));
  for (const action of K.catalog) {
    const sample = { ...p, rules: [['F20', action]] };
    assert.deepEqual(K.decodeProfile(K.encodeProfile(sample)), sample);
  }
});

test('only explicitly permitted values from the disk or renderer survive', () => {
  for (const rule of [
    ['A', 'run'],
    ['Control+Alt+Alt+A', 'copy'],
    ['toString', 'ime'],
    ['F1', 'key:'],
    ['F1', 'key:Meta+AltRight'],
    ['Foo', 'none'],
  ]) {
    assert.equal(K.clean(keys([rule]).presets).active, 'base');
  }
  const saved = keys([['AltRight', 'key:ControlLeft']]).presets;
  for (const os of ['windows', 'linux']) {
    const { normalize, apply } = require('../../' + os + '/settings');
    const prefs = normalize({});
    assert.ok(apply(prefs, 'keys', { presets: saved }));
    assert.deepEqual(normalize(prefs).keys.presets, saved);
  }
  const fs = require('node:fs'),
    path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'twindesk-presets-'));
  try {
    const store = require('../../mac/store');
    store.init(dir);
    store.saveSettings({ keys: { modMap: { on: true, keys: { ControlLeft: 'ControlLeft' } }, presets: saved } });
    assert.deepEqual(store.loadSettings().keys.presets, saved);
    assert.equal(store.loadSettings().keys.modMap.keys.ControlLeft, 'ControlLeft');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function fixture(rules, os = 'mac') {
  const events = [],
    settings = keys(rules);
  const input = new PresetInput(
    os,
    (ev) => events.push(ev),
    () => {}
  );
  function key(code, isDown = true, phone = false) {
    const k = input.key(isDown, code, settings, true, phone);
    if (k) events.push({ t: isDown ? down : up, code: k.output, ...(k.managed ? { preset: true } : {}) });
  }
  const tap = (...chord) => {
    chord.forEach((c) => key(c));
    chord.reverse().forEach((c) => key(c, false));
  };
  return { events, input, settings, key, tap };
}

test('the same key can switch input once or control media, even when the preset changes mid-press', () => {
  const f = fixture([
    ['F8', 'ime'],
    ['F10', 'none'],
  ]);
  f.key('F8');
  f.settings.presets = keys([['F8', 'play']]).presets;
  f.key('F8');
  f.key('F8', false);
  f.tap('F8');
  assert.deepEqual(
    f.events.map((v) => v.code || v.t),
    ['nextInputSource', 'MediaPlayPause', 'MediaPlayPause']
  );
  f.events.length = 0;
  f.settings.presets = keys([['F8', 'none']]).presets;
  f.tap('F8');
  assert.deepEqual(f.events, []);
  f.key('F8', true, true);
  f.key('F8', false, true);
  assert.equal(f.events[0].code, 'F8');
});

test('modifier taps fire on last release, not when used for typing', () => {
  const f = fixture([...defaults.rules, ['Control+Shift+V', 'paste']]);
  f.key('ShiftRight');
  f.key('AltLeft');
  f.key('ShiftRight', false);
  assert.ok(f.events.every((v) => v.preset));
  f.key('AltLeft', false);
  f.tap('ControlRight', 'ShiftLeft');
  f.tap('Fn');
  assert.equal(f.events.filter((v) => v.t === 'nextInputSource').length, 3);
  f.events.length = 0;
  f.tap('ControlRight', 'ShiftLeft', 'KeyV');
  assert.deepEqual(
    f.events.map((v) => [v.t, v.code]),
    [
      [down, 'MetaRight'],
      [down, 'ShiftLeft'],
      [up, 'ShiftLeft'],
      [down, 'KeyV'],
      [up, 'KeyV'],
      [down, 'ShiftLeft'],
      [up, 'ShiftLeft'],
      [up, 'MetaRight'],
    ]
  );
});

test('record before swapping, suppress repeats and release keys on a handoff', () => {
  const f = fixture([['Control+F8', 'copy']]);
  const values = [];
  f.input.record((v) => values.push(v));
  f.tap('ControlLeft', 'F8');
  f.input.record((v) => values.push(v));
  f.tap('AltRight');
  f.input.record((v) => values.push(v));
  f.tap('ControlRight', 'ShiftLeft');
  assert.deepEqual(values, ['Control+F8', 'AltRight', 'Control+Shift']);
  assert.deepEqual(f.events, []);
  f.input.record((v) => values.push(v));
  f.input.reset();
  assert.equal(values.at(-1), '');
  f.tap('F8');
  assert.equal(f.events[0].code, 'F8');
});

test('two sources mapped to the same key share one down and one up', () => {
  const f = fixture([['AltLeft', 'key:MetaLeft']]);
  f.key('ControlLeft');
  f.key('AltLeft');
  f.key('ControlLeft', false);
  assert.equal(f.events.length, 1);
  f.settings.presets.active = 'base';
  f.key('AltLeft', false);
  assert.deepEqual(
    f.events.map((e) => [e.t, e.code]),
    [
      [down, 'MetaLeft'],
      [up, 'MetaLeft'],
    ]
  );
});

test('native receivers consume raw shortcuts and do not forward the trigger', () => {
  for (const [platform, os] of [
    ['mac', 'mac'],
    ['windows', 'win'],
    ['linux', 'linux'],
  ]) {
    const module = require('../../' + platform + '/kvm');
    const kvm = Object.create((module.Kvm || module).prototype);
    const settings = { keys: keys([['F8', 'ime']]), kvm: {} },
      events = [];
    const send = (ev) => events.push(ev);
    Object.assign(kvm, {
      settings,
      mode: 'driven',
      getSettings: () => settings,
      keys: { code: (_, key) => key },
      link: { peerOs: 'mac' },
      server: { current: { os: 'win' }, keySwap: () => true },
      presetInput: new PresetInput(os, send, () => {}),
      drop: { dragIn: {} },
      _lockKeyHere: () => false,
      _injectEv: send,
    });
    const inject = os === 'mac' ? kvm._onK : kvm._inject;
    for (const t of [down, down, up]) inject.call(kvm, { t, code: 'F8' });
    assert.deepEqual(
      events.map((e) => e.code || e.t),
      os === 'mac' ? ['nextInputSource'] : os === 'win' ? ['Fn', 'Fn'] : ['MetaLeft', 'Space', 'Space', 'MetaLeft']
    );
  }
});

test('closing the recorder immediately resumes input', async () => {
  const { input, tap, events } = fixture([]);
  let handle;
  registerRecorder({ handle: (_, fn) => (handle = fn) }, { presetInput: input });
  const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false, isFocused: () => true });
  const result = handle({ sender }, true);
  sender.emit('blur');
  assert.equal(await result, '');
  assert.equal(sender.listenerCount('destroyed'), 0);
  tap('KeyC');
  assert.equal(events.length, 2);
});

test('copying and sharing defaults keeps side-specific input shortcuts native', () => {
  const swap = P.mapKeyFromOtherPlatform;
  assert.deepEqual(K.inputDefaults('mac', swap), { rules: defaults.rules, explicitIME: true });
  assert.deepEqual(K.inputDefaults('linux', swap).rules, []);
  assert.deepEqual(K.inputDefaults('win', swap).rules, [['Fn', 'ime']]);
  for (const side of ['Left', 'Right']) {
    const src = 'Alt' + side;
    const mapped = (k) => (k === src ? 'ControlLeft' : swap(k));
    const inherited = K.inputDefaults('mac', mapped);
    assert.equal(inherited.explicitIME, false);
    assert.equal(K.lookup(inherited, 'Alt+Shift'), undefined);
    const copy = profile([[src, 'key:ControlLeft'], ...inherited.rules, ['F8', 'shot']], { explicitIME: inherited.explicitIME });
    const restored = K.decodeProfile(K.encodeProfile(copy));
    const f = fixture([]);
    f.settings.presets = keys(restored.rules, { explicitIME: restored.explicitIME }).presets;
    f.tap(src, 'ShiftLeft');
    assert.deepEqual(
      f.events.map((ev) => ev.code),
      ['ControlLeft', 'ShiftLeft', 'ShiftLeft', 'ControlLeft']
    );
    assert.ok(f.events.every((ev) => !ev.preset));
    f.events.length = 0;
    const other = side === 'Left' ? 'AltRight' : 'AltLeft';
    f.tap(other, 'ShiftRight');
    assert.deepEqual(
      f.events.map((ev) => ev.code),
      [other, 'ShiftRight', 'ShiftRight', other]
    );
    assert.ok(f.events.every((ev) => !ev.preset));
  }
});

test('preview and receiver share exact shortcuts and single-key fallback under modifiers', () => {
  const rules = [
    ['A', 'key:B'],
    ['F8', 'none'],
    ['F9', 'copy'],
    ['Control+A', 'key:V'],
  ];
  const p = profile(rules);
  assert.deepEqual(K.matchKey(p, 'A', 'Shift'), { dst: 'key:B', shortcut: false });
  assert.deepEqual(K.matchKey(p, 'A', 'Control'), { dst: 'key:V', shortcut: true });
  assert.equal(K.matchKey(p, 'F8', 'Shift').dst, 'none');
  assert.equal(K.matchKey(p, 'F9', 'Shift').dst, undefined);
  const f = fixture(rules);
  f.tap('ShiftLeft', 'KeyA');
  f.tap('ShiftLeft', 'F8');
  f.tap('ShiftLeft', 'F9');
  assert.deepEqual(
    f.events.filter((e) => e.t === down).map((e) => e.code),
    ['ShiftLeft', 'KeyB', 'ShiftLeft', 'ShiftLeft', 'F9']
  );
});

test('Linux rejects unsupported Fn outputs and passes through an old mapping', () => {
  assert.equal(K.supportsTarget('linux', 'key:Fn'), false);
  assert.equal(K.supportsTarget('linux', 'key:Shift+Fn'), false);
  assert.ok(K.supportsTarget('linux', 'ime'));
  assert.ok(K.supportsTarget('mac', 'key:Fn'));
  const f = fixture([['A', 'key:Fn']], 'linux');
  f.tap('KeyA');
  assert.deepEqual(
    f.events.map((e) => e.code),
    ['KeyA', 'KeyA']
  );
});

test('the preview receives physical modifier sides for a single completed chord', async () => {
  const f = fixture([]);
  let handle;
  registerRecorder({ handle: (_, fn) => (handle = fn) }, { presetInput: f.input });
  const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false, isFocused: () => true });
  for (const [codes, key] of [
    [['AltRight', 'ShiftLeft'], 'Alt+Shift'],
    [['ControlRight', 'KeyA'], 'Control+A'],
  ]) {
    const result = handle({ sender }, true);
    f.tap(...codes);
    assert.deepEqual(await result, { key, physical: codes.filter((c) => K.modKeys.includes(c)) });
  }
  assert.deepEqual(f.events, []);
});

test('localized starter presets survive validation and code sharing in every desktop language', () => {
  const i18n = require('../i18n');
  for (const locale of i18n.LANGUAGES) {
    const { t } = i18n.create(locale);
    const starters = K.defaults(t);
    const saved = K.clean(starters);
    assert.equal(saved.profiles.length, 2, locale);
    assert.ok(K.legalName(t('New preset') + ' 64'), locale);
    for (const { id, ...preset } of saved.profiles) {
      assert.deepEqual(K.decodeProfile(K.encodeProfile(preset)), preset, locale + '/' + id);
    }
  }
});

test('left Option can become Ctrl without changing right Option or the platform swap', () => {
  for (const host of ['mac', 'win', 'linux']) {
    for (const peer of ['mac', 'win', 'linux']) {
      const { input } = fixture([], host);
      const settings = keys([['AltLeft', 'key:ControlLeft']]);
      const swap = P.keySwapNeeded(host, peer);
      for (const [src, dst] of [
        ['AltLeft', 'ControlLeft'],
        ['AltRight', 'AltRight'],
        ['MetaRight', swap ? 'ControlRight' : 'MetaRight'],
      ]) {
        for (const down of [true, false]) {
          assert.equal(input.key(down, src, settings, swap, false).output, dst, peer + ' to ' + host + ', ' + src);
        }
      }
    }
  }
});
