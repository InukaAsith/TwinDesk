// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone unlock's page in the real Mac window (mac/ui-macunlock.js), with made-up states: hidden in a build
// without the feature, every risky step asks first, Cancel does nothing, Remove everything runs the undo.
// Run: <electron> shared/test/mac-unlock-window.js   (SHOTS=<dir> keeps pictures)
'use strict';
if (!process.versions.electron) { console.log('mac-unlock-window: run with Electron to check the actual window'); return; }
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '../..'), OUT = process.env.SHOTS, dir = path.join(ROOT, 'mac');
const USER = fs.mkdtempSync(path.join(os.tmpdir(), 'td-shots-'));
app.setPath('userData', USER); app.on('window-all-closed', () => {}); app.commandLine.appendSwitch('disable-gpu');
setTimeout(() => { console.error('timed out'); app.exit(1); }, 90000);
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const src = fs.readFileSync(path.join(ROOT, 'shared/test/plugins-ui-window.js'), 'utf8');
app.whenReady().then(async () => {
  const errors = [];
  const Mods = require(path.join(ROOT, 'shared/modules.js'));
  const req = (p) => require(p.startsWith('.') ? path.join(ROOT, 'shared/test', p) : p);
  const make = new Function('require', 'path', 'USER', 'BrowserWindow', 'errors', 'Mods', src.slice(src.indexOf('function macWindow'), src.indexOf('async function run()')) + '; return macWindow;')(req, path, USER, BrowserWindow, errors, Mods);
  let u = null; const calls = [];
  const base = { enabled: false, allowPhones: false, on: false, installed: false, left: false, busy: '', error: '', failed: '', keys: [], phones: [], locked: false };
  ipcMain.handle('macUnlock', (_e, op, arg) => { calls.push([op, arg]); return u; });
  const { win, settings } = make(dir);
  const js = (c) => win.webContents.executeJavaScript(c, true);
  await win.loadFile(path.join(dir, 'control.html'), { query: { language: 'en' } });
  await delay(1500);
  let ax = true;
  // the window's own state, with the unlock part made up
  let last; const send = win.webContents.send.bind(win.webContents);
  win.webContents.send = (ch, s, ...r) => { if (ch === 'state') { last = s; s = { ...s, macUnlock: u, permissions: { screen: 'granted', accessibility: ax, inputMonitoring: true } }; } send(ch, s, ...r); };
  const base_state = await js('UI.api.getState ? UI.api.getState() : UI.state');
  const push = async () => { win.webContents.send('state', last || base_state); await delay(500); };
  const nav = () => js("[...document.querySelectorAll('#nav .nav-item')].filter(x=>x.offsetParent).map(x=>x.textContent.trim())");
  await push();
  assert.ok(!(await nav()).some((x) => /Phone unlock/.test(x)), 'hidden without the feature');
  const shot = async (n) => { if (!OUT) return; await delay(400); fs.writeFileSync(path.join(OUT, n + '.png'), (await win.webContents.capturePage()).toPNG()); };
  const show = async (n, v, a = true) => { u = v && { ...base, ...v }; ax = a; await push(); await push(); await shot(n);
    };
  u = { ...base }; await push();
  await js("[...document.querySelectorAll('button')].filter((b)=>b.textContent.trim()==='Skip').forEach((b)=>b.click())"); await delay(2500);
  await js("UI.go('macunlock')"); await delay(500);
  const phone = { id: 'p1', name: 'Pixel 9', cls: 'phone', set: false, local: true };
  const key = { id: 'k1abcdefgh', name: 'Pixel 9', kind: 'fingerprint', fp: '4F2A 9C01', here: true };
  const onState = { enabled: true, allowPhones: true, on: true, installed: true };
  await show('1-off', {});
  await js("document.querySelector('#page-macunlock .switch, #page-macunlock input[type=checkbox]').click()"); await shot('2-turn-on-question');
  assert.ok(await js("!!document.querySelector('.pair-pop.mesh-pop')"), 'asked first');
  const pops = () => js("JSON.stringify([...document.querySelectorAll('.pair-pop')].map((p)=>p.className+':'+[...p.querySelectorAll('button')].map((b)=>b.textContent+'/'+b.className)))");
  console.log('before', await pops()); await js("document.querySelector('.pair-pop.mesh-pop button').click()"); await delay(300); console.log('after', await pops());
  assert.ok(!calls.some((c) => c[0] === 'install' || c[0] === 'on'), 'cancel does nothing');
  assert.strictEqual(await js("document.querySelectorAll('.pair-pop.mesh-pop').length"), 0, 'cancel closes it');
  await show('3-ready', { ...onState, keys: [key], phones: [{ ...phone, set: true }] });
  await show('4-add-phone', { ...onState, phones: [phone] });
  await show('5-waiting-for-permission', { ...onState, keys: [key] }, false);
  await show('6-not-working', { ...onState, keys: [key], failed: 'The Mac didn’t take it. Tap Unlock again, then press any letter and Return on the Mac' });
  const click = (t) => js(`[...document.querySelectorAll('#page-macunlock button')].find((b)=>b.offsetParent&&b.textContent.trim()===${JSON.stringify(t)}).click()`);
  await click('Remove everything'); await shot('7-remove-everything-question');
  await js("[...document.querySelectorAll('.pair-pop.mesh-pop .btn')].pop().click()"); await delay(300);
  assert.ok(calls.some((c) => c[0] === 'uninstall'), 'undo runs');
  settings.ui.theme = 'light'; await show('8-after-failed-undo', { left: true, error: 'failed' });
  assert.deepStrictEqual(errors, []);
  console.log('mac-unlock-window: ok'); app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
