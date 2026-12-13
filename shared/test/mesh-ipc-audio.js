// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// windows/mesh/ipc.js and linux/mesh/ipc.js: an Audio change that doesn't come from the window (a script
// through the Local API's POST /v1/audio, or the other computer's pair sync) applies the microphone as
// the window's does, not only the sound (#482).
// Run with: node shared/test/mesh-ipc-audio.js
'use strict';

const assert = require('assert');
const Module = require('module');
const path = require('path');

const handlers = {};
const electron = { ipcMain: { handle: (n, fn) => { handlers[n] = fn; }, on() {} }, dialog: {}, shell: {}, BrowserWindow: {}, clipboard: {}, Menu: {}, app: { getPath: () => '/tmp' } };
const realLoad = Module._load;
Module._load = function (request) { return request === 'electron' ? electron : realLoad.apply(this, arguments); };

for (const os of ['windows', 'linux']) {
  for (const k of Object.keys(handlers)) delete handlers[k];
  const file = path.join(__dirname, '..', '..', os, 'mesh', 'ipc.js');
  delete require.cache[require.resolve(file)];
  const calls = [];
  const s = { audio: { send: false, receive: false, micSend: false, micReceive: false, volume: 1 } };
  const ctx = {
    settings: s, save: () => {}, push: () => {},
    sound: { apply: () => calls.push('sound') },
    loadMic: () => ({ apply: () => calls.push('mic') }),
    hub: {}, kvm: {}, screen: {}, clip: {},
  };
  const ipc = require(file)(ctx);
  // a script (or the other computer) turns this computer's microphone on
  ipc.set('audio', { micSend: true });
  assert.deepStrictEqual(calls, ['sound', 'mic'], `${os}: the microphone is applied, not only the sound`);
  assert.strictEqual(s.audio.micSend, true);
  // the window's own switch: the same
  calls.length = 0;
  handlers.setAudio(null, { micSend: false });
  assert.deepStrictEqual(calls, ['sound', 'mic'], `${os}: the window's`);
}
Module._load = realLoad;
console.log('mesh-ipc-audio: ok');
