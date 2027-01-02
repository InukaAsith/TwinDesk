// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Android connection popup (shared/ui/ui-android.js) in the real Windows (or Linux) window, both modes:
// check, the pairing code and the app's download, Allow, Basic or Advanced, wireless debugging by
// QR code and by its six digits, what works at the end; and that closing stops what it started.
// Run: <electron> shared/test/android-guide-window.js   (TWINDESK_PLATFORM=linux; SHOTS=<folder> for pictures)
'use strict';
if (!process.versions.electron) {
  console.log('android-guide-window: run with Electron to check the actual window');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const PLATFORM = process.env.TWINDESK_PLATFORM === 'linux' ? 'linux' : 'windows';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-android-guide-'));
app.setPath('userData', temp);
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];
const watchdog = setTimeout(() => { console.error('android-guide-window timed out'); app.exit(1); }, 90000);

async function testMode(mode) {
  const dir = path.join(ROOT, mode);
  const model = require(path.join(dir, 'settings.js'));
  const settings = model.normalize({ ui: { tab: 'connection', language: 'en' }, setup: { done: true } });
  const base = {
    ...settings, device: { id: 'local', name: 'This PC' }, peer: null, link: { state: 'idle' }, paired: null, guests: [], found: [], addresses: ['192.0.2.10'],
    discovery: { on: true }, stream: {}, wake: { peers: {} }, input: 'home', kvmState: { helper: '' }, clipboard: { ...settings.clipboard, history: [] }, camera: { on: false }, vcam: {},
    pcScreen: { ...settings.pcScreen, mode: 'off', monitors: [], extendPx: [1920, 1080], mac: { accept: false }, vdd: { checked: true, installed: true } }, pcApps: {}, apps: { list: [] },
    terminal: { ...settings.terminal, server: {} }, files: { ...settings.files, received: '/tmp', smb: {}, incoming: [], drag: {}, clip: {} },
    notifs: { ...settings.notifs, history: [], apps: [] },
    phone: { nearby: [{ id: 'ph', name: 'Pixel', os: 'android' }, { id: 'ip', name: 'My iPhone', os: 'ios' }], assets: 0, settings: settings.phone },
    setup: { missing: [], show: false }, net: { ...settings.net, radio: 'on' }, web: { cfg: { ...settings.web }, devices: [] }, hub: { ...settings.hub, connected: false },
    about: { app: { name: 'TwinDesk', version: '2.5.0' }, pc: {} }, updates: {}, mesh: {}, peers: [],
  };
  let state = base;
  const win = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: {
    preload: path.join(dir, 'preload-app.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false,
  } });
  win.webContents.on('console-message', (e, _l, m) => {
    const message = e.message || m;
    if (/Uncaught|render .*:|build .*:/.test(message)) errors.push(`${mode}: ${message}`);
  });
  const push = () => win.webContents.send('state', { ...state, ui: settings.ui });
  const did = [];
  require(path.join(dir, 'ipc.js'))({
    notifs: {}, clip: {}, settings, buildState: () => ({ ...state, ui: settings.ui }), save() {}, push, onLanguage() {}, sound: { setSpeakers() {}, apply() {} },
    phone: { assetsView: () => ({ wallpaper: '', apps: [] }) }, pcApps: { ownApps: async () => [], apply() {}, input: { release() {} } },
    link: { peerOs: 'win' }, peerApps: { refresh() {}, apply() {} }, apps: { refresh() {} }, hub: Object.assign(() => ({ act() {} }), { bus: { onPeer() {}, on() {} } }), phoneHub: () => ({ act() {} }),
  });
  const answer = { qrPair: () => ({ url: 'twindesk://pair?id=x&n=PC&a=192.0.2.10&p=1&k=abc', until: Date.now() + 600000 }) };
  for (const ch of ['qrPair', 'adbQr', 'phoneRetry', 'phonePair', 'phoneInstallFull', 'connectPhone']) {
    ipcMain.removeHandler(ch);
    ipcMain.removeAllListeners(ch);
    ipcMain.handle(ch, (_e, a) => { if (ch !== 'qrPair') did.push([ch, a]); return answer[ch] ? answer[ch]() : null; });
  }
  const read = (code) => win.webContents.executeJavaScript(code);
  const title = () => read('(document.querySelector(".im-dialog h2") || {}).textContent || ""');
  const text = () => read('(document.querySelector(".im-dialog") || {}).textContent || ""');
  const shown = (sel) => read(`(() => { const e = document.querySelector(".im-dialog ${sel}"); return !!e && !!e.offsetParent; })()`);
  const click = async (label) => { assert.ok(await read(`(() => { const b = [...document.querySelectorAll('.im-dialog button')].find((x) => x.offsetParent && x.textContent.trim() === ${JSON.stringify(label)}); if (b) b.click(); return !!b; })()`), `${mode}: a ${label} button`); await delay(80); };
  const set = async (s) => { state = s; push(); await delay(550); };
  const until = async (want) => { for (let i = 0; i < 40 && !want.test(await title()); i++) await delay(100); assert.match(await title(), want, mode); };
  const shot = async (name) => { if (process.env.SHOTS) { await delay(150); fs.writeFileSync(path.join(process.env.SHOTS, `${PLATFORM}-${mode.replace(/\W/g, '-')}-${name}.png`), (await win.webContents.capturePage()).toPNG()); } };
  const phone = (bridge, info = {}, adb = { full: true }) => ({ ...base, peer: { id: 'ph', name: 'Pixel', os: 'android' }, session: { id: 'ph', name: 'Pixel', os: 'android', role: 'guest' }, link: { state: 'connected', macName: 'Pixel', rtt: 3 },
    phone: { ...base.phone, connected: { id: 'ph', name: 'Pixel', os: 'android' }, info: { maker: 'Google', caps: [], ...info }, bridge: { windows: [], ...bridge }, adb, top: [] } });
  try {
    await win.loadFile(path.join(dir, 'app.html'), { query: { language: 'en' } });
    for (let i = 0; i < 100 && !(await read('!!UI.state')); i++) await delay(30);
    await delay(300);
    await read(`document.querySelector('#page-connection .cx-big button').click()`);
    await until(/^Connect device/);
    assert.deepStrictEqual(await read(`[...document.querySelectorAll('.cx-tile')].map((b) => b.dataset.kind)`), ['pc', 'ios', 'android', 'web'], `${mode}: what to connect`);
    await read(`[...document.querySelectorAll('.cx-way button')][1].click()`);
    assert.ok(await shown('.cx-tail'), `${mode}: Tailscale's two steps`);
    await read(`[...document.querySelectorAll('.cx-way button')][0].click()`);
    await read(`document.querySelector('.cx-tile[data-kind=android]').click()`);
    await until(/^Connect an Android/);
    await shot('1-check');
    await click('Continue');
    await until(/^Scan with your phone/);
    await delay(300);
    assert.ok(await shown('.im-qr canvas'), `${mode}: the pairing code`);
    assert.deepStrictEqual(await read('[...document.querySelectorAll(".im-near .row .label")].map((b) => b.textContent)'), ['Pixel'], `${mode}: the Android phone near, not the iPhone`);
    await shot('2-pair');
    await click('TwinDesk isn’t on the phone yet?');
    await until(/^Get TwinDesk/);
    await shot('3-get');
    await click('Show the pairing code');
    await read(`document.querySelector('.im-near button[data-dev=ph]').click()`);
    assert.deepStrictEqual(did.pop(), ['connectPhone', 'ph']);

    // In session: how much, then wireless debugging.
    await set(phone({ state: 'idle' }));
    await until(/^How much/);
    await shot('4-choose');
    await click('Basic (No ADB, Accessibility)');
    assert.match(await text(), /Requires wireless debugging/);
    await click('Advanced (ADB)');
    await click('Continue');
    await until(/^Wireless debugging/);
    assert.deepStrictEqual(did.filter((x) => x[0] === 'phoneRetry').length, 1, `${mode}: asked for once`);
    assert.ok(!did.some((x) => x[0] === 'adbQr'), `${mode}: no code while it's only being reached`);
    await set({ ...phone({ state: 'needsPair', message: '' }), adbQr: { text: 'WIFI:T:ADB;S:a;P:b;;' } });
    assert.deepStrictEqual(did.filter((x) => x[0] === 'adbQr'), [['adbQr', true]], `${mode}: the code asked for once`);
    assert.ok(await shown('.im-qr canvas'), `${mode}: the debugging code`);
    assert.match(await text(), /tap Build number 7 times/);
    await shot('5-adb');
    await set({ ...phone({ state: 'needsPair', message: '' }, { maker: 'Xiaomi' }), adbQr: { done: 'timeout' } });
    assert.match(await text(), /Security settings/);
    await click('Try again');
    await click('Use the 6-digit code instead');
    assert.deepStrictEqual(did.filter((x) => x[0] === 'adbQr').pop(), ['adbQr', false], `${mode}: the QR code stops`);
    await read('document.querySelector(".im-code").value = "123 456"');
    await click('Pair');
    assert.deepStrictEqual(did.pop(), ['phonePair', { code: '123456', where: '' }]);
    await shot('6-code');
    await set({ ...phone({ state: 'ready', fullApk: true }, {}, { full: false }), adbQr: null });
    await until(/^Connected to Pixel/);
    await shot('7-done');
    await click('Install the full app');
    assert.strictEqual(did.pop()[0], 'phoneInstallFull');
    await click('Done');
    assert.ok(!(await read('!!document.querySelector(".im-dialog")')), `${mode}: closed`);

    // Alone, from the phone's Home; closing it stops the code.
    await set({ ...phone({ state: 'needsPair', message: '' }), adbQr: { text: 'WIFI:T:ADB;S:a;P:b;;' } });
    did.length = 0;
    await read('UI.android.connect("adb")');
    await until(/^Wireless debugging/);
    await click('Close');
    assert.deepStrictEqual(did.map((x) => [x[0], x[1]]).filter((x) => x[0] === 'adbQr'), [['adbQr', true], ['adbQr', false]], `${mode}: started and stopped`);
    // Disconnected with it open: it says so; the iPhone's popup still opens as it did.
    await read('UI.android.connect("adb")');
    await set(base);
    assert.match(await text(), /The phone isn’t connected/);
    await click('Close');
    await read('UI.iphone.connect()');
    await until(/^Connect an iPhone/);
    await click('Close');
  } finally { win.destroy(); ipcMain.eventNames().forEach((n) => ipcMain.removeAllListeners(n)); }
}

app.whenReady().then(async () => {
  // Both modes' ipc.js register the same names: one mode a run unless MODE is left out, then one after the other.
  const real = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (ch, fn) => { ipcMain.removeHandler(ch); real(ch, fn); };
  for (const m of [PLATFORM, `${PLATFORM}/mesh`]) await testMode(m);
  assert.deepStrictEqual(errors, []);
  clearTimeout(watchdog);
  console.log(`android-guide-window: ok (${PLATFORM})`);
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
