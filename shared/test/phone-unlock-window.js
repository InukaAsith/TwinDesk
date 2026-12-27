// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Unlock in the real phone window (shared/phone-unlock-ui.js): shown only while the phone is locked, in the
// title bar in Notifications' place without making it wider; what's typed goes to the phone once and nowhere else.
// Run: <electron> shared/test/phone-unlock-window.js   (TWINDESK_PLATFORM=linux|mac; SHOTS=<dir> keeps pictures)
'use strict';
if (!process.versions.electron) { console.log('phone-unlock-window: run with Electron to check the actual window'); return; }
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dir = path.resolve(__dirname, '../..', process.env.TWINDESK_PLATFORM || 'windows');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-unlock-')));
app.on('window-all-closed', () => {});
app.commandLine.appendSwitch('disable-gpu');
setTimeout(() => { console.error('phone-unlock-window timed out'); app.exit(1); }, 40000);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sent = [];
app.whenReady().then(async () => {
  ipcMain.on('phoneview:in', (_e, m) => sent.push(m));
  await check('screen');
  await check('app');
  console.log(`phone-unlock-window (${path.basename(dir)}): ok`);
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });

async function check(kind) {
  sent.length = 0;
  const win = new BrowserWindow({ show: false, width: 380, height: 780, frame: false, webPreferences: { preload: path.join(dir, 'preload-phoneview.js'), sandbox: true, contextIsolation: true, offscreen: true } });
  await win.loadFile(path.join(dir, 'phoneview.html'), { query: { kind, title: 'Phone' } });
  const js = (c) => win.webContents.executeJavaScript(c);
  const say = async (ch, m) => { win.webContents.send('phoneview:' + ch, m); await wait(120); };
  const shot = async (n) => { if (!process.env.SHOTS) return; await wait(300); fs.writeFileSync(path.join(process.env.SHOTS, n + '.png'), (await win.webContents.capturePage()).toPNG()); };
  const seen = () => js(`(() => { const vis = (e) => !!e && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0; const q = (s) => document.querySelector(s);
    return { pill: vis(q('.pu-pill')), bar: vis(q('.tools [data-k="unlock"], #b-unlock')), bell: vis(q('.tools [data-k="notifications"], #b-notifs')), card: vis(q('.pu-card')), width: q('.tools').getBoundingClientRect().width, note: (q('.pu-note') || {}).textContent }; })()`);
  await say('size', { width: 380, height: 740 });
  assert.ok(sent.some((m) => m.t === 'lockcheck'), 'asked with the first picture');
  const open = await seen();
  assert.deepStrictEqual([open.pill, open.bar, open.bell], [false, false, kind === 'screen'], 'nothing while it is open');
  await say('status', { lock: { locked: true, secure: true } });
  await js(`document.getElementById('status').hidden = true`);
  const locked = await seen();
  assert.deepStrictEqual([locked.pill, locked.bar, locked.bell], [true, true, false]);
  if (kind === 'screen') assert.strictEqual(locked.width, open.width, 'the title bar is no wider');
  await shot(kind + '-1-locked');
  // A real click: the window takes the focus back to its hidden field after one, except from this box.
  const at = await js(`(() => { const r = document.querySelector('.tools [data-k="unlock"], #b-unlock').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
  for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, button: 'left', clickCount: 1, ...at });
  await wait(250);
  assert.ok((await seen()).card);
  await shot(kind + '-2-ask');
  sent.length = 0;
  for (const c of 'a$1') { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: c }); win.webContents.sendInputEvent({ type: 'char', keyCode: c }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: c }); }
  await wait(200);
  assert.strictEqual(await js(`document.activeElement.className + ':' + document.querySelector('.pu-input').value`), 'pu-input:a$1', 'typed in the box');
  assert.deepStrictEqual(sent.filter((m) => m.t !== 'lockcheck'), [], 'typing here is not typed on the phone');
  await js(`document.querySelector('.pu-input').value = 'a$1'; document.querySelector('.pu-card').requestSubmit()`);
  await wait(100);
  assert.deepStrictEqual(sent.filter((m) => m.t === 'nav'), [{ t: 'nav', key: 'unlock', pin: 'a$1' }]);
  await say('status', { lock: { locked: true, secure: true, done: true, why: 'wrong' } });
  assert.match((await seen()).note, /Still locked/);
  await shot(kind + '-3-wrong');
  await say('status', { lock: { locked: false, secure: true, done: true } });
  const after = await seen();
  assert.deepStrictEqual([after.pill, after.card, after.bar, after.bell], [false, false, false, kind === 'screen']);
  // With this computer's fingerprint saved for the phone: asked at once, and the PIN is there when it's cancelled.
  sent.length = 0;
  await say('status', { lock: { locked: true, secure: true, by: 'hello' } });
  await js(`document.querySelector('.tools [data-k="unlock"], #b-unlock').click()`);
  await wait(150);
  assert.deepStrictEqual(sent.filter((m) => m.t === 'nav'), [{ t: 'nav', key: 'unlock', finger: true }]);
  assert.match((await seen()).note, /Windows Hello/);
  await shot(kind + '-4-finger');
  await say('status', { lock: { locked: true, secure: true, done: true, by: '', why: 'pin' } });
  assert.match((await seen()).note, /PIN or password/);
  assert.deepStrictEqual([sent.filter((m) => m.t === 'nav').length, await js(`document.querySelector('.pu-input').disabled`)], [1, false], 'not asked again by itself');
  await say('status', { lock: { locked: false, secure: true, done: true } });
  assert.strictEqual((await seen()).card, false);
  if (kind === 'app') {
    // The Mac says it waits for the unlock, with no picture yet: asked at once.
    sent.length = 0;
    await say('status', { error: 'x', errorKey: 'Wake and unlock the phone to open this app.' });
    assert.ok(sent.some((m) => m.t === 'lockcheck'), 'asked while it waits for the unlock');
    // An app that answers a click though the phone is locked: no button over it, the title bar's stays.
    await say('status', { lock: { locked: true, secure: true } });
    assert.ok((await seen()).pill);
    await js(`document.querySelector('canvas').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }))`);
    await say('video', { config: false, key: false, pts: 0, data: new Uint8Array(4) });
    await wait(1400);
    const works = await seen();
    assert.deepStrictEqual([works.pill, works.bar], [false, true]);
  }
  win.destroy();
}
