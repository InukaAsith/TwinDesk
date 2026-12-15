// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Keyboard presets are local to the receiving computer. TD1 is an offline, versioned
// representation of one preset, with a checksum for incomplete or mistyped copies.
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.KeyPresets = make();
})(globalThis, function () {
  'use strict';
  // Indices in these lists are part of TD1. Append new codes without reordering.
  const modKeys = ['ControlLeft', 'ControlRight', 'MetaLeft', 'MetaRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight'];
  const groups = [
    ['Modifier keys', [...modKeys, 'Fn', 'CapsLock', 'ContextMenu']],
    ['Function keys', Array.from({ length: 20 }, (_, i) => 'F' + (i + 1))],
    [
      'Common keys',
      [
        'Escape',
        'Tab',
        'Space',
        'Backspace',
        'Delete',
        'Enter',
        'Home',
        'End',
        'Insert',
        'PageUp',
        'PageDown',
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
        'PrintScreen',
        'ScrollLock',
        'Pause',
      ],
    ],
    ['Letters and numbers', Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')],
    ['Symbols', ['Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'Semicolon', 'Quote', 'Backquote', 'Comma', 'Period', 'Slash']],
  ];
  const codes = groups.flatMap((g) => g[1]);
  const mods = ['Control', 'Alt', 'Shift', 'Meta'];

  const catalog = [
    'ime',
    'shot',
    'apps',
    'desk',
    'copy',
    'paste',
    'undo',
    'search',
    'prev',
    'play',
    'next',
    'mute',
    'quieter',
    'louder',
    'lock',
    'none',
  ];
  const maxProfiles = 64,
    maxRules = 256;
  const legalName = (name) =>
    typeof name === 'string' &&
    name === name.trim() &&
    name.length > 0 &&
    name.length <= 20 &&
    !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name) &&
    name.isWellFormed();
  const shortCode = (code) => code.replace(/^(Key(?=[A-Z]$)|Digit(?=[0-9]$))/, '');
  const domCode = (k) => (/^[A-Z]$/.test(k) ? 'Key' + k : /^[0-9]$/.test(k) ? 'Digit' + k : k);
  const kind = (k) => k.replace(/(Left|Right)$/, '');
  const chordOf = (held) => mods.filter((k) => held.has(k + 'Left') || held.has(k + 'Right')).join('+');
  const lookup = (p, k) => p?.rules.find(([from]) => from === k)?.[1];
  // Exact shortcuts win. A plain physical remap (including disabling a key)
  // also applies under modifiers, but a single-key action does not.
  function matchKey(profile, src, held = '') {
    if (held) {
      const exact = lookup(profile, held + '+' + src);
      if (exact) return { dst: exact, shortcut: true };
    }
    const single = lookup(profile, src);
    const physical = single === 'none' || (single?.startsWith('key:') && !single.includes('+'));
    return { dst: !held || physical ? single : undefined, shortcut: false };
  }

  function supportsTarget(os, dst) {
    return os !== 'linux' || !(dst === 'key:Fn' || dst.endsWith('+Fn'));
  }

  // TD1 stores modifier chords without sides. Copy only shortcuts that work
  // on both sides. For asymmetric mappings the Mac helper handles the rest.
  function inputDefaults(os, mapped) {
    if (os !== 'mac') return { rules: os === 'win' ? [['Fn', 'ime']] : [], explicitIME: true };
    const rules = [['Fn', 'ime']];
    const sides = new Map(mods.map((m) => [m, ['Left', 'Right'].map((side) => kind(mapped(m + side)))]));
    const symmetric = mods.every((m) => sides.get(m)[0] === sides.get(m)[1]);
    for (const key of ['Alt+Shift', 'Control+Shift', 'Shift+Meta', 'Control+Alt', 'Alt+Meta', 'Control+Meta']) {
      const [a, b] = key.split('+').map((m) => sides.get(m));
      if (a.every((x) => b.every((y) => isInputChord([x, y])))) rules.push([key, 'ime']);
    }
    return { rules, explicitIME: symmetric };
  }

  function isInputChord(keys) {
    const set = new Set(keys);
    return set.size === 2 && set.has('Shift') && (set.has('Alt') || set.has('Meta'));
  }
  function validKey(value, output = false) {
    if (typeof value !== 'string' || value.length > 56) return false;
    const parts = value.split('+');
    const key = parts.at(-1);
    if (mods.includes(key)) {
      if (output || parts.length < 2) return false;
    } else {
      if (!codes.includes(key) || (parts.length > 1 && modKeys.includes(key))) return false;
      parts.pop();
    }
    return parts.join('+') === mods.filter((m) => parts.includes(m)).join('+') && !parts.includes('');
  }
  function validRule(pair) {
    if (!Array.isArray(pair) || pair.length !== 2) return false;
    const [src, dst] = pair;
    return validKey(src) && typeof dst === 'string' && (catalog.includes(dst) || (dst.startsWith('key:') && validKey(dst.slice(4), true)));
  }
  function clean(value) {
    if (!Array.isArray(value?.profiles)) return null;
    const profiles = [];
    for (const p of value.profiles.slice(0, maxProfiles)) {
      if (
        typeof p?.id !== 'string' ||
        !/^[a-z0-9-]{1,40}$/.test(p.id) ||
        p.id === 'base' ||
        !legalName(p.name) ||
        profiles.some((q) => q.id === p.id || q.name === p.name) ||
        !Number.isInteger(p.icon) ||
        p.icon < 0 ||
        p.icon > 7 ||
        !Array.isArray(p.rules) ||
        p.rules.length > maxRules ||
        !p.rules.every(validRule) ||
        new Set(p.rules.map((r) => r[0])).size !== p.rules.length
      )
        continue;
      profiles.push({
        id: p.id,
        name: p.name,
        icon: p.icon,
        mods: p.mods === true,
        explicitIME: p.explicitIME === true,
        rules: p.rules.map(([k, v]) => [k, v]),
      });
    }
    const active = profiles.some((p) => p.id === value.active) ? value.active : 'base';
    return { active, profiles };
  }
  function defaults(t) {
    return {
      active: 'base',
      profiles: [
        {
          id: 'work',
          name: t('Office'),
          icon: 1,
          mods: true,
          rules: [
            ['CapsLock', 'ime'],
            ['AltRight', 'key:AltLeft'],
            ['ContextMenu', 'key:MetaRight'],
            ['F8', 'shot'],
            ['Control+Shift+V', 'paste'],
          ],
        },
        {
          id: 'media',
          name: t('Media controls'),
          icon: 2,
          mods: false,
          rules: [
            ['F7', 'prev'],
            ['F8', 'play'],
            ['F9', 'next'],
            ['F10', 'mute'],
            ['F11', 'quieter'],
            ['F12', 'louder'],
          ],
        },
      ],
    };
  }
  function actionKeys(os) {
    const mac = os === 'mac',
      win = os === 'win',
      cmd = mac ? 'Meta' : 'Control';
    return {
      ime: mac ? '' : win ? 'Fn' : 'Meta+Space',
      shot: mac ? 'Shift+Meta+4' : win ? 'Shift+Meta+S' : 'PrintScreen',
      apps: mac ? 'Meta+Tab' : 'Alt+Tab',
      desk: mac ? 'Meta+F3' : 'Meta+D',
      copy: cmd + '+C',
      paste: cmd + '+V',
      undo: cmd + '+Z',
      search: mac ? 'Meta+Space' : win ? 'Meta+S' : 'Meta',
      prev: 'MediaTrackPrevious',
      play: 'MediaPlayPause',
      next: 'MediaTrackNext',
      mute: 'AudioVolumeMute',
      quieter: 'AudioVolumeDown',
      louder: 'AudioVolumeUp',
      lock: mac ? 'Control+Meta+Q' : 'Meta+L',
      none: '',
    };
  }
  const encoder = new TextEncoder();
  function checksum(bytes) {
    let crc = 0xffff;
    for (const byte of bytes) {
      crc ^= byte << 8;
      for (let i = 0; i < 8; i++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
    }
    return crc;
  }
  function encodeProfile(p) {
    const name = encoder.encode(p.name);
    const bytes = [p.icon | (p.mods ? 8 : 0) | (p.explicitIME ? 16 : 0), name.length, ...name];
    function pushKey(key) {
      const parts = key.split('+');
      const mask = mods.reduce((v, m, i) => (parts.includes(m) ? v | (1 << i) : v), 0);
      if (mask) bytes.push(128 + mask);
      const k = parts.at(-1);
      bytes.push(mods.includes(k) ? 127 : codes.indexOf(k));
    }
    for (const [src, dst] of p.rules) {
      pushKey(src);
      if (dst.startsWith('key:')) pushKey(dst.slice(4));
      else bytes.push(160 + catalog.indexOf(dst));
    }
    const crc = checksum(bytes);
    bytes.push(crc >> 8, crc & 255);
    return (
      'TD1-' +
      btoa(String.fromCharCode(...bytes))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/, '')
    );
  }
  function decodeProfile(raw) {
    const code = raw.replace(/\s/g, '');
    if (!/^TD1-[a-zA-Z0-9_-]{7,6000}$/.test(code)) throw Error();
    const payload = code.slice(4).replaceAll('-', '+').replaceAll('_', '/');
    const bytes = Uint8Array.from(atob(payload), (c) => c.charCodeAt(0));
    const end = bytes.length - 2;
    if (bytes[0] > 31 || checksum(bytes.subarray(0, end)) !== bytes[end] * 256 + bytes[end + 1]) throw Error();
    let pos = 2 + bytes[1];
    if (pos > end || pos > 82) throw Error();
    const name = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(2, pos));
    if (name !== name.trim() || !legalName(name)) throw Error();
    function read() {
      if (pos >= end) throw Error();
      return bytes[pos++];
    }
    function readKey(out) {
      let id = read();
      if (out && id >= 160 && id < 160 + catalog.length) return catalog[id - 160];
      let parts = [];
      if (id > 128 && id <= 143) {
        parts = mods.filter((m, i) => id & (1 << i));
        id = read();
      }
      if (id === 127) {
        if (out || parts.length < 2) throw Error();
      } else {
        if (!codes[id] || (parts.length && modKeys.includes(codes[id]))) throw Error();
        parts.push(codes[id]);
      }
      return (out ? 'key:' : '') + parts.join('+');
    }
    const rules = [],
      seen = new Set();
    while (pos < end) {
      const src = readKey(false),
        dst = readKey(true);
      if (seen.has(src) || !validRule([src, dst])) throw Error();
      seen.add(src);
      rules.push([src, dst]);
    }
    const p = { name, icon: bytes[0] & 7, mods: !!(bytes[0] & 8), explicitIME: !!(bytes[0] & 16), rules };
    if (rules.length > maxRules || encodeProfile(p) !== code) throw Error();
    return p;
  }

  return {
    modKeys,
    groups,
    codes,
    mods,
    catalog,
    maxProfiles,
    maxRules,
    legalName,
    validKey,
    validRule,
    clean,
    defaults,
    shortCode,
    domCode,
    kind,
    chordOf,
    lookup,
    matchKey,
    supportsTarget,
    inputDefaults,
    isInputChord,
    actionKeys,
    encodeProfile,
    decodeProfile,
  };
});
