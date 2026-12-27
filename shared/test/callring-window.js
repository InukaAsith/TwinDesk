// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The call window's ring (shared/callring.js), muted: sounds while a call rings, ends when it's answered or silenced,
// and callwin.js says when. electron shared/test/callring-window.js
'use strict';
if (!process.versions.electron) {
  console.log('callring-window: run with Electron to hear out the actual window');
  return;
}
const assert = require('assert');
const { app, BrowserWindow } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'td-ring-')));
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, webPreferences: { autoplayPolicy: 'no-user-gesture-required' } });
  w.webContents.setAudioMuted(true);
  await w.loadFile(path.join(__dirname, '../callpop.html')).catch(() => {});
  const run = (js) => w.webContents.executeJavaScript(js);
  await run(`window.__n = []; const A = AudioContext; window.AudioContext = class extends A { constructor(o) { super(o); window.__n.push(this); } }; 0`);
  await run('CallRing.set(true)');
  await new Promise((r) => setTimeout(r, 400));
  assert.deepStrictEqual(await run('[CallRing.on, __n.length, __n[0].state]'), [true, 1, 'running']);
  await run('CallRing.set(true)');
  assert.strictEqual(await run('__n.length'), 1, 'one ring, however often the state comes');
  await run('CallRing.set(false)');
  await new Promise((r) => setTimeout(r, 300));
  assert.deepStrictEqual(await run('[CallRing.on, __n[0].state]'), [false, 'closed']);
  await run('CallRing.set(true, "Not here"); CallRing.set(false); 0');
  await new Promise((r) => setTimeout(r, 300));
  assert.strictEqual(await run('__n.filter((c) => c.state !== "closed").length'), 0, 'answered before the speaker was found');
  console.log('callring: ok');
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
setTimeout(() => app.exit(2), 20000);
