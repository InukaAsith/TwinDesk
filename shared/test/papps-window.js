// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Phone apps page and the phone window's tray in real windows (Windows' or Linux's, one-to-one and
// Multi-device): the profiles' apps with their badge, the menu by right-click, a long press and the Menu
// key, Manage… offering its switch first and asking again before it changes anything, the lists of states;
// then the tray over the picture: opened, a tile fetched on hover, stopped, Escape, its keys kept from the
// phone. adb and the phone are made up.
// Run: <electron> shared/test/papps-window.js   (TWINDESK_PLATFORM=linux; SHOTS=<folder> keeps pictures)
'use strict';
if (!process.versions.electron) {
  console.log('papps-window: run with Electron to check the actual pages');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const PLATFORM = process.env.TWINDESK_PLATFORM === 'linux' ? 'linux' : 'windows';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-papps-window-'));
app.setPath('userData', temp);
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];
setTimeout(() => { console.error('papps-window timed out'); app.exit(1); }, 90000).unref();
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function watch(win, name) {
  win.webContents.on('console-message', ({ message }) => { if (/Uncaught|render .*:|build .*:|Refused to/.test(message) && !/remote method 'soundSpeakers'/.test(message)) errors.push(`${name}: ${message}`); });
  win.webContents.on('preload-error', (_e, _p, error) => errors.push(String(error)));
}
async function shot(win, name) {
  if (!process.env.SHOTS) return;
  await delay(700); // past the page's animations
  fs.writeFileSync(path.join(process.env.SHOTS, `${name}.png`), (await win.webContents.capturePage()).toPNG());
}
const until = async (fn, what) => { for (let i = 0; i < 80; i++) { if (await fn()) return; await delay(50); } assert.fail(`never: ${what}`); };

async function page(mode) {
  const dir = path.join(ROOT, mode);
  const settings = require(path.join(dir, 'settings.js')).normalize({ ui: { tab: 'connection', language: 'en' }, setup: { done: true } });
  const calls = [];
  const dump = (pkg, sys) => `Packages:\n  Package [${pkg}] (1):\n    versionName=2.24.1\n    flags=[ ${sys ? 'SYSTEM ' : ''}HAS_CODE ]\n    User 0: installed=true stopped=false enabled=0\n    User 999: installed=true stopped=false enabled=0\n`;
  const adb = { run: async (a) => {
    const c = a.slice(3).join(' ');
    calls.push(c);
    const ok = (out) => ({ code: 0, out, err: '' });
    if (c === 'pm list users') return ok('UserInfo{0:Me:c13} running\nUserInfo{10:Work profile:10b0} running\nUserInfo{999:XSpace:800010} running');
    if (/query-activities.*999.*LAUNCHER/.test(c)) return ok('com.whatsapp/.Main');
    if (c === 'pm list packages -3 --user 999') return ok('package:com.whatsapp');
    if (/HOME/.test(c)) return ok('com.home.app/.L');
    if (/input_method/.test(c)) return ok('com.kb.app/.S');
    if (/sms_default|dialer_default/.test(c)) return ok('com.sms.app');
    if (/^dumpsys package/.test(c)) return ok(dump(c.split(' ').pop(), /android/.test(c)));
    if (/list packages -s -d/.test(c)) return ok('package:com.android.stk');
    if (/list packages -s/.test(c)) return ok('package:com.android.stk\npackage:com.android.systemui');
    if (/^pm clear/.test(c)) return ok('Success');
    return ok('');
  } };
  const phone = { apps: [{ id: 'com.whatsapp', name: 'WhatsApp', icon: PNG }, { id: 'com.zed.app', name: 'Zed', icon: PNG }], users: [], profiles: [], assetsView() { return { wallpaper: '', apps: this.apps }; } };
  phone.bridge = { server: { current: { deviceId: 'ph' } }, state: 'ready', serial: 'SER', adb, phone };
  const opened = [];
  const conn = { id: 'ph', name: 'Pixel', os: 'android' };
  const build = () => ({
    ...settings, device: { id: 'local', name: 'This PC' }, peer: conn, peers: [{ ...conn, connected: true, selected: true, state: 'connected' }], mesh: { selectedId: 'ph' },
    link: { state: 'connected', macName: 'Pixel', rtt: 3 }, session: { ...conn, role: 'guest' }, peerSession: { ...conn, role: 'guest' }, paired: null, guests: [], found: [], addresses: [], discovery: { on: true }, stream: {}, wake: { peers: {} }, input: 'home', kvmState: { helper: '' },
    clipboard: { ...settings.clipboard, history: [] }, camera: { on: false }, vcam: {}, pcScreen: { ...settings.pcScreen, mode: 'off', monitors: [], extendPx: [1920, 1080], mac: { accept: false }, vdd: { checked: true, installed: true } }, pcApps: {}, apps: { list: [] },
    terminal: { ...settings.terminal, server: {} }, files: { ...settings.files, received: '/tmp', smb: {}, incoming: [], drag: {}, clip: {} }, notifs: { ...settings.notifs, history: [], apps: [] },
    phone: { nearby: [{ ...conn, connected: true }], connected: { ...conn, rttMs: 4 }, assets: 1, settings: settings.phone, info: { battery: 65 }, bridge: { state: 'ready', windows: [] }, ctl: { can: {} }, top: [] },
    setup: { missing: [], show: false }, net: { ...settings.net, radio: 'on' }, web: { cfg: { ...settings.web }, devices: [] }, hub: { ...settings.hub, connected: false }, about: { app: { name: 'TwinDesk', version: '1' }, pc: {} }, updates: {},
  });
  const win = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: { preload: path.join(dir, 'preload-app.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
  watch(win, mode);
  const push = () => win.webContents.send('state', build());
  require(path.join(dir, 'ipc.js'))({
    settings, buildState: build, save() {}, push, onLanguage() {}, phone, phoneViews: { openApp: (id, name) => opened.push([id, name]), pin() {} },
    link: { peerOs: 'win' }, peerApps: { refresh() {} }, apps: { refresh() {} }, hub: Object.assign(() => ({ act() {} }), { bus: { onPeer() {}, on() {} } }), phoneHub: () => ({ act() {} }),
  });
  const read = (code) => win.webContents.executeJavaScript(code);
  try {
    await win.loadFile(path.join(dir, 'app.html'), { query: { language: 'en' } });
    await until(() => read('!!UI.state'), 'the window');
    push();
    await delay(150);
    win.webContents.send('go', 'papps');
    const tiles = () => read(`[...document.querySelectorAll('#page-papps .app-tile')].map((b) => b.textContent)`);
    await until(async () => (await tiles()).length === 3, 'the cloned app');
    assert.deepStrictEqual(await tiles(), ['WhatsApp', 'WhatsAppClone', 'Zed'], mode);
    // What opening the page costs: these, once for a connection. Not again with the state, or when it's opened again.
    assert.deepStrictEqual(calls.map((c) => c.split(' ').slice(0, 3).join(' ')), ['pm list users', 'dumpsys user', 'cmd package query-activities', 'pm list packages'], mode);
    for (let i = 0; i < 10; i++) push();
    win.webContents.send('go', 'connection');
    await delay(100);
    win.webContents.send('go', 'papps');
    await delay(600);
    assert.strictEqual(calls.length, 4, `${mode}: nothing asked again`);
    assert.match(await read(`document.querySelector('#page-papps').innerText`), /Work profile: paused or locked/);
    await delay(500);
    await shot(win, `${mode.replace('/', '-')}-apps`);
    const tile = (i) => `document.querySelectorAll('#page-papps .app-tile')[${i}]`;
    await read(`${tile(1)}.click()`);
    assert.deepStrictEqual(opened.pop(), ['com.whatsapp@999', 'WhatsApp (Clone)']);

    // The menu: right-click, the Menu key, a long press (which doesn't open the app).
    const menu = () => read(`[...document.querySelectorAll('.arrange-menu button')].map((b) => b.textContent)`);
    const items = PLATFORM === 'windows' ? ['Open', 'App info on the phone', 'Pin to Start', 'Manage…', 'Force stop'] : ['Open', 'App info on the phone', 'Manage…', 'Force stop'];
    await read(`${tile(1)}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 400, clientY: 300 }))`);
    assert.deepStrictEqual(await menu(), items);
    await delay(100);
    await shot(win, `${mode.replace('/', '-')}-menu`);
    await read(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    assert.deepStrictEqual(await menu(), []);
    await read(`${tile(0)}.focus(); ${tile(0)}.dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true }))`);
    assert.deepStrictEqual(await menu(), items);
    await read(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
    await delay(650);
    await read(`${tile(0)}.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 300, clientY: 300 }))`);
    await delay(750);
    assert.deepStrictEqual(await menu(), items, 'a long press');
    await read(`${tile(0)}.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); ${tile(0)}.click()`);
    assert.strictEqual(opened.length, 0, 'the press let go isn’t a click');

    // Manage…: the switch first, then the buttons; Clear storage asks again and says what's lost.
    const press = (sel, label) => read(`(() => { const b = [...document.querySelectorAll('${sel} button')].find((x) => x.textContent === ${JSON.stringify(label)} && !x.disabled); if (!b) return false; b.click(); return true; })()`);
    assert.ok(await press('.arrange-menu', 'Manage…'));
    const pop = () => read(`(document.querySelector('.papps-pop') || { innerText: '' }).innerText`);
    await until(async () => /Turn on/.test(await pop()), 'the offer to turn it on');
    assert.match(await pop(), /com\.whatsapp[\s\S]*2\.24\.1/);
    await shot(win, `${mode.replace('/', '-')}-offer`);
    assert.ok(await press('.papps-pop', 'Turn on'));
    await until(async () => /Clear storage/.test(await pop()), 'the buttons');
    assert.deepStrictEqual(settings.phone.manageApps, ['ph']);
    for (const b of ['Force stop', 'Clear storage', 'Turn off', 'Uninstall']) assert.ok((await pop()).includes(b), b);
    await shot(win, `${mode.replace('/', '-')}-manage`);
    assert.ok(await press('.papps-pop', 'Clear storage'));
    assert.match(await pop(), /can’t be undone/);
    assert.ok(!calls.some((c) => /^pm clear/.test(c)), 'not yet');
    await shot(win, `${mode.replace('/', '-')}-confirm`);
    assert.ok(await press('.papps-pop', 'Clear storage'));
    await until(async () => /Its storage is cleared/.test(await pop()), 'done');
    assert.ok(calls.includes('pm clear --user 0 com.whatsapp'));
    await until(() => press('.papps-pop', 'Uninstall'), 'Uninstall');
    assert.match(await pop(), /Keep its data/);
    await read(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    assert.strictEqual(await pop(), '');
    assert.ok(!calls.some((c) => /^pm uninstall/.test(c)));

    // Turned off, and what came with the phone.
    push();
    const names = () => read(`[...document.querySelectorAll('#page-papps .papps-list .row')].map((r) => r.querySelector('.label').textContent + ' ' + r.querySelector('.pill').textContent)`);
    assert.ok(await press('#page-papps .papps-bar', 'Turned off'));
    await until(async () => (await names()).length === 1, 'the turned-off list');
    assert.deepStrictEqual(await names(), ['com.android.stk Turned off']);
    assert.ok(await press('#page-papps .papps-bar', 'System'));
    assert.strictEqual((await names()).length, 2);
    await delay(100);
    await shot(win, `${mode.replace('/', '-')}-system`);
  } finally {
    win.destroy();
    ipcMain.removeAllListeners();
    for (const ch of [...(ipcMain._invokeHandlers ? ipcMain._invokeHandlers.keys() : [])]) ipcMain.removeHandler(ch);
  }
}

async function trayWindow() {
  const { PhoneTray } = require('../phonetray.js');
  const P = require('../protocol.js');
  const seen = [];
  let recv = null;
  const hub = Object.assign(new EventEmitter(), {
    taps: new Set(), act() {}, settings: { media: true, files: false }, state: { media: { perm: 'ok', backup: true }, files: { perm: 'ok', one: true } }, phone: { deviceId: 'ph', os: 'android' },
    backupOpts: { receiver: () => ({ recentOf: () => [], progress: () => ({ got: 400000, total: 900000 }), stopBatch() {}, expectBackup: (batch, to, on) => { recv = { batch, to, on }; } }) },
    server: { sendToClient: (m) => {
      if (m.t === P.T.MEDIA_LIST) setImmediate(() => { for (const fn of hub.taps) fn({ ...m, items: [1, 2, 3, 4, 5, 6].map((n) => ({ id: `${n}`, name: `IMG_${n}.jpg`, size: 900000, video: n === 2 })) }); });
      if (m.t === P.T.MEDIA_THUMB) setImmediate(() => { for (const id of m.ids) for (const fn of hub.taps) fn({ t: m.t, id, data: PNG }); });
    } },
  });
  const win = new BrowserWindow({ show: false, width: 420, height: 800, webPreferences: { preload: path.join(ROOT, PLATFORM, 'preload-phoneview.js'), sandbox: true, contextIsolation: true, offscreen: true, backgroundThrottling: false } });
  watch(win, 'tray');
  const drags = [];
  const tray = new PhoneTray({ hub: () => hub, dev: () => 'ph', adb: () => null, send: (m) => win.webContents.send('phoneview:tray', m), startDrag: (f) => drags.push(f), root: path.join(temp, 'tray') });
  ipcMain.on('phoneview:in', (_e, m) => { seen.push(m); if (m && m.t === 'tray') tray.handle(m); });
  const read = (code) => win.webContents.executeJavaScript(code);
  try {
    await win.loadFile(path.join(ROOT, PLATFORM, 'phoneview.html'), { query: { kind: 'screen', title: 'Pixel', language: 'en', controls: 'side' } });
    if (PLATFORM === 'windows') assert.ok(await read(`!!document.querySelector('#panel .ctl[data-k="tray"]')`), 'on the side panel');
    await read(`document.querySelector('.ctl[data-k="tray"]').click()`);
    await until(() => read(`document.querySelectorAll('.td-tray .file canvas').length === 6`), 'the photos and their pictures');
    assert.match(await read(`document.querySelector('.td-tray').innerText`), /Phone Files is off on this computer/);
    const first = `document.querySelector('.td-tray .file')`;
    await read(`${first}.dispatchEvent(new PointerEvent('pointerenter'))`);
    await until(() => recv, 'hover fetches a small one');
    await until(() => read(`!${first}.querySelector('progress').hidden && /MB|KB/.test(${first}.querySelector('.note').textContent)`), 'its progress');
    await shot(win, `${PLATFORM}-tray`);
    await read(`${first}.querySelector('.stop').click()`);
    await until(() => read(`${first}.querySelector('progress').hidden`), 'stopped');
    recv = null;
    await read(`${first}.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true }))`);
    await until(() => recv, 'a drag fetches it');
    const f = path.join(recv.to, 'IMG_1.jpg');
    fs.writeFileSync(f, 'x');
    recv.on({ ok: true, placed: [f] });
    assert.deepStrictEqual(drags, [f]);
    seen.length = 0;
    await read(`${first}.focus(); ${first}.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', bubbles: true, cancelable: true })); ${first}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))`);
    await delay(80);
    assert.strictEqual(await read(`!document.querySelector('.td-tray')`), true, 'Escape closes it');
    assert.ok(!seen.some((m) => m.t === 'key'), 'its keys don’t reach the phone');
    assert.strictEqual(hub.taps.size, 0);
  } finally {
    tray.close(true);
    win.destroy();
    ipcMain.removeAllListeners();
  }
}

app.whenReady().then(async () => {
  try {
    for (const mode of [PLATFORM, `${PLATFORM}/mesh`]) { await page(mode); console.log(`papps-window ${mode}: passed`); }
    await trayWindow();
    assert.deepStrictEqual(errors, [], 'no page throws');
    console.log(`papps-window ${PLATFORM} tray: passed`);
    app.exit(0);
  } catch (e) { console.error(e, errors); app.exit(1); }
});
