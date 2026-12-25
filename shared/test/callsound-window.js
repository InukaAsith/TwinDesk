// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The hidden call sound window for real (Electron, with Chromium's own test microphone): 20 ms pieces of
// the microphone come out at the right rate, mute silences them, and it closes with nothing left behind.
//   electron shared/test/callsound-window.js
'use strict';

const assert = require('assert');
const os = require('os');
const fs = require('fs');
const path = require('path');
if (!process.versions.electron) { console.log('callsound-window: runs with Electron only'); process.exit(0); }
const { app, ipcMain, BrowserWindow } = require('electron');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-callsound-'));
app.setPath('userData', dir);
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
app.commandLine.appendSwitch('mute-audio');
app.on('window-all-closed', () => {});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const { CallSound } = require('../callsound.js');
  const s = new CallSound({ adb: {}, serial: () => null });
  let pieces = [];
  const w = s.makeWindow({ sound: (b) => pieces.push(b), failed: (e) => { throw new Error(e); } });
  await w.ready;
  w.send({ pcm: Buffer.alloc(641, 1) }); // an odd size: the half sample waits for the next one
  w.send({ pcm: Buffer.alloc(639, 1) });
  await wait(300);
  pieces = [];
  await wait(2000);
  assert(pieces.length > 80 && pieces.length < 125, `about 100 pieces in 2 s, got ${pieces.length}`);
  assert(pieces.every((p) => p.length === 640));
  assert(pieces.some((p) => p.some((x) => x)), 'the test microphone is heard');
  w.send({ mute: true });
  await wait(400);
  pieces = [];
  await wait(1500);
  assert(pieces.every((p) => !p.some((x) => x)), 'muted: silence');
  w.close();
  assert.strictEqual(BrowserWindow.getAllWindows().length, 0);
  assert.strictEqual(ipcMain.listenerCount('callsound:mic') + ipcMain.listenerCount('callsound:state'), 0);
  console.log('callsound-window: the microphone, mute and closing passed');
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
