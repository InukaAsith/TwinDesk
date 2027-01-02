// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio › Microphone on Linux without pactl (#1031): the .deb depends on pulseaudio-utils (the only
// package with pactl: PipeWire's pipewire-pulse has none), mic.js says to install it and forgets
// that once pactl makes the TwinDesk Microphone, and the card says it on the receive side for a
// phone (Android, iPhone) and a computer alike instead of its usual hint.
// Run with: node shared/test/mic-pactl.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const childProcess = require('child_process');
const { EventEmitter } = require('events');

const root = path.join(__dirname, '..', '..');

// The .deb's dependencies.
const build = fs.readFileSync(path.join(root, 'linux', 'installer', 'build.js'), 'utf8');
assert.ok(/'pulseaudio-utils'/.test(build), 'the .deb depends on pulseaudio-utils');
assert.ok(!/pipewire-pulse'/.test(build), 'pipewire-pulse has no pactl: it must not stand in for pulseaudio-utils');

// mic.js with pactl missing, then there.
let pactlThere = false;
const calls = [];
const realExecFile = childProcess.execFile;
childProcess.execFile = (cmd, args, opts, cb) => {
  if (cmd !== 'pactl') return realExecFile(cmd, args, opts, cb);
  calls.push(args.join(' '));
  if (!pactlThere) return setImmediate(() => cb(Object.assign(new Error('spawn pactl ENOENT'), { code: 'ENOENT' })));
  const out = args[0] === 'list' ? '' : args[1] === 'module-null-sink' ? '536870913' : '536870914';
  setImmediate(() => cb(null, out));
};
class FakeWin extends EventEmitter {
  constructor() { super(); this.webContents = { send() {} }; }
  loadFile() {}
  isDestroyed() { return false; }
  destroy() {}
}
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { BrowserWindow: FakeWin, ipcMain: new EventEmitter() };
  return load.call(this, id, ...args);
};
const { Mic } = require('../mic.js');
Module._load = load;

// The card, in a small UI of its own.
function card() {
  const rows = new Map();
  const el = () => ({ hidden: false });
  const sw = () => ({ set() {} });
  const sel = () => ({ options() {}, set() {} });
  const ui = {
    api: { setAudio() {} },
    switch: sw, select: sel,
    row: (label) => { const r = { ...el(), hint: '', setHint(h) { this.hint = h; } }; rows.set(label, r); return r; },
    card: () => el(),
    deviceKind: (s) => s.kind,
    peer: () => ({ name: 'Phone' }),
  };
  const i18n = { t: (k, v) => String(k).replace(/\{(\w+)\}/g, (_, n) => (v && v[n] != null ? v[n] : n === 'name' ? 'Phone' : n === 'me' ? 'PC' : '{' + n + '}')) };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'shared', 'ui-mic.js'), 'utf8'), { UI: ui, I18n: i18n });
  const c = ui.micCard();
  return { ...c, recv: () => rows.get('Use Phone’s microphone on PC').hint };
}

(async () => {
  const cfg = { micSend: false, micReceive: true, micDevice: '', micOut: '' };
  const link = new EventEmitter();
  link.status = { state: 'connected' };
  link.send = () => {};
  const mic = new Mic({ link, cfg: () => cfg, platform: 'linux' });
  await mic.apply();
  const missing = mic.status.error;
  assert.ok(/pulseaudio-utils/.test(missing), 'it says which package has pactl: ' + missing);
  assert.ok(!/\(PipeWire: pipewire-pulse\)/.test(missing), 'not pipewire-pulse, which has no pactl');
  assert.strictEqual(mic.modules.length, 0);

  // The card says so on the receive side, for every kind of device.
  for (const kind of ['android', 'ios', 'computer']) {
    const c = card();
    const phone = { bridge: { state: 'ready', iosMic: { on: true } } };
    c.update({ kind, audio: { ...cfg, mic: { error: missing, linux: true, peerAccepts: true } }, phone });
    assert.strictEqual(c.recv(), missing, kind + ': the card says pactl is missing');
    // Off: its usual hint, not the error.
    c.update({ kind, audio: { ...cfg, micReceive: false, mic: { error: missing, linux: true } }, phone });
    assert.notStrictEqual(c.recv(), missing, kind + ': off, no error');
  }
  // Another error (the Mac's microphone permission, on the send side) stays off the receive row.
  const c = card();
  c.update({ kind: 'android', audio: { ...cfg, mic: { error: 'Allow TwinDesk to use the microphone', linux: true } }, phone: { bridge: { state: 'ready' } } });
  assert.ok(/TwinDesk Microphone/.test(c.recv()), 'its usual hint: ' + c.recv());

  // pactl installed: the next apply makes the TwinDesk Microphone, and the error goes.
  pactlThere = true;
  await mic.apply();
  assert.strictEqual(mic.modules.length, 2, 'sink and source loaded');
  assert.ok(calls.some((a) => a.includes('module-null-sink')) && calls.some((a) => a.includes('module-remap-source')));
  assert.strictEqual(mic.status.error, '', 'the error is gone');

  // The sound sharing's message names the package too.
  const loop = fs.readFileSync(path.join(root, 'linux', 'loopback.js'), 'utf8');
  assert.ok(/install pulseaudio-utils/.test(loop), 'loopback.js names pulseaudio-utils');

  console.log('mic-pactl: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
