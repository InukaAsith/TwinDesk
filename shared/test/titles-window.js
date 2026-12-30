// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The titles in the real windows with nothing connected: General's stays at the top with what passes under it blurred,
// once it's scrolled; Home's welcome goes with the page.
// Run: <electron> shared/test/titles-window.js [windows|windows/mesh|linux|linux/mesh|mac|mac/mesh]
'use strict';
if (!process.versions.electron) {
  console.log('titles-window: run with Electron to check the actual pages');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startDeck } = require('../deck.js');
const mode = process.argv.find((a) => /^(windows|linux|mac)(\/mesh)?$/.test(a)) || 'windows';
const mac = mode.startsWith('mac');
const dir = path.resolve(__dirname, '../..', mode);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-titles-'));
app.setPath('userData', temp);
app.commandLine.appendSwitch('disable-gpu');
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const watchdog = setTimeout(() => { console.error('titles-window timed out'); app.exit(1); }, 45000);

async function main() {
  let settings;
  if (mac) {
    const store = require(path.join(dir, 'store'));
    store.init(temp);
    settings = store.loadSettings();
    Object.assign(settings.ui, { tab: 'connection', setupDone: true, language: 'en' });
  } else {
    settings = require(path.join(dir, 'settings.js')).normalize({ ui: { tab: 'connection', language: 'en' }, setup: { done: true } });
  }
  const phone = Object.assign(new EventEmitter(), { current: { id: 'ph', name: 'Pixel', os: 'android' }, sent: [] });
  phone.sendToClient = (m) => { phone.sent.push(m); if (m.t === 'deck.offer' && !m.off) setTimeout(() => phone.emit('t:deck.hello', {}), 60); };
  const win = new BrowserWindow({ show: false, width: 1000, height: 400, webPreferences: {
    preload: path.join(dir, mac ? 'preload-control.js' : 'preload-app.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false,
  } });
  const errors = [];
  win.webContents.on('console-message', ({ message }) => { if (/Uncaught|(render|build) (home|general):/.test(message)) errors.push(message); });
  let deck = null;
  const peer = null;
  const state = () => ({
    ...settings, device: { id: 'local', name: 'This PC' }, macName: 'This Mac', macId: 'local', peer, client: null,
    session: null, peerSession: null, peers: [], mesh: { selectedId: '' },
    link: { state: 'idle' }, guests: [], found: [], paired: mac ? [] : null, addresses: [], discovery: { on: true }, stream: {}, wake: { peers: {} },
    guest: { status: { state: 'idle' }, hosts: [] }, connect: {}, input: mac ? { where: 'home' } : 'home', kvmState: { helper: '' }, helper: { running: true }, permissions: {},
    phone: { nearby: [], assets: 0, settings: settings.phone, connected: null, info: null, bridge: { state: 'off', windows: [] }, ctl: { can: {} }, top: [] },
    net: { ...settings.net, radio: 'on' }, web: { cfg: { ...settings.web }, devices: [] }, hub: { ...settings.hub, connected: false }, about: { app: { name: 'TwinDesk', version: '3.4.1' }, pc: {} },
    ...(mac ? {} : { // what the other pages of Windows' and Linux's window read
      clipboard: { ...settings.clipboard, history: [] }, camera: { on: false }, vcam: {}, pcApps: {}, apps: { list: [] },
      pcScreen: { ...settings.pcScreen, mode: 'off', monitors: [], extendPx: [1920, 1080], mac: { accept: false }, vdd: { checked: true, installed: true } },
      terminal: { ...settings.terminal, server: {} }, files: { ...settings.files, received: '', smb: {}, incoming: [], drag: {}, clip: {} },
      notifs: { ...settings.notifs, history: [], apps: [] },
    }),
    setup: { missing: [], show: false }, updates: {}, ui: settings.ui, deck: deck ? deck.view() : null,
  });
  const push = () => { if (!win.isDestroyed()) win.webContents.send('state', state()); };
  const sys = { caps: () => ({ audio: true, windows: true }), apps: async () => [], audio: async () => null, state: async () => ({}) };
  deck = startDeck({ platform: 'win', helper: { send() {}, request: async () => ({}) }, server: phone, settings: () => settings, saveSettings() {}, readClipboard: () => '', onChange: push, sys });
  const common = { settings, onLanguage() {}, hub: Object.assign(() => ({ act() {} }), { bus: { onPeer() {}, on() {} } }), phoneHub: () => ({ act() {} }), phone: { assetsView: () => ({ wallpaper: '', apps: [] }) } };
  if (mac) require(path.join(dir, 'ipc')).setupIpc({ ...common, state: state(), pushState: push, deck, server: Object.assign(new EventEmitter(), { current: null, server: { current: null } }) });
  else require(path.join(dir, 'ipc.js'))({ ...common, buildState: state, save() {}, push, deck: () => deck, link: { peerOs: 'win' } });
  const read = (code) => win.webContents.executeJavaScript(code);
  await win.loadFile(path.join(dir, mac ? 'control.html' : 'app.html'), { query: { language: 'en' } });
  for (let i = 0; i < 100 && !(await read('!!UI.state')); i++) await delay(30);
  push(); await delay(200);
  await win.webContents.insertCSS('.ti, .tw { display: none !important; }'); // the welcome covers the pages
  const shot = async (n) => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, `${mode.replace('/', '-')}-${n}.png`), (await win.webContents.capturePage()).toPNG()); };
  const at = async (page, y) => {
    win.webContents.send('go', page); await delay(500);
    return read(`(async () => {
      const box = document.getElementById('content'); box.scrollTop = 0;
      await new Promise((r) => setTimeout(r, 120));
      const head = document.querySelector('#page-${page} .page-head'), from = head.getBoundingClientRect().top;
      box.scrollTop = ${y};
      await new Promise((r) => setTimeout(r, 250));
      const b = getComputedStyle(head, '::before');
      return { scrolled: box.scrollTop, moved: Math.round(from - head.getBoundingClientRect().top), blur: b.content === 'none' ? 0 : /blur/.test(b.backdropFilter) ? Number(b.opacity) : 0, glass: document.documentElement.classList.contains('glass') };
    })()`);
  };
  const top = await at('general', 0);
  assert.strictEqual(top.glass, true, `${mode}: on glass`);
  assert.strictEqual(top.blur, 0, `${mode}: nothing under it yet`);
  await shot('general-top');
  const down = await at('general', 230);
  await shot('general');
  assert.ok(down.scrolled > 40 && down.moved < 40, `${mode}: General's title stays (${JSON.stringify(down)})`);
  assert.strictEqual(down.blur, 1, `${mode}: blurred under it`);
  const home = await at('home', 150);
  await shot('home');
  assert.ok(home.scrolled > 40 && home.moved === Math.round(home.scrolled), `${mode}: Home's goes with the page (${JSON.stringify(home)})`);
  assert.deepStrictEqual(errors, []);
  console.log(`titles-window ${mode}: passed`);
}

app.whenReady().then(main).then(() => { clearTimeout(watchdog); app.exit(0); }, (e) => { console.error(e); app.exit(1); });
