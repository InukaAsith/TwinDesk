// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The switch at the top of the computer's Deck page, in the real windows with the real Deck service
// (shared/deck.js) and a fake phone: a click turns the Deck off and on at once, the phone is told,
// and the page stays there to turn it on again.
// Run: <electron> shared/test/deck-switch-window.js [windows|windows/mesh|linux|linux/mesh|mac|mac/mesh]
'use strict';
if (!process.versions.electron) {
  console.log('deck-switch-window: run with Electron to check the actual pages');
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
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-deck-switch-'));
app.setPath('userData', temp);
app.commandLine.appendSwitch('disable-gpu');
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const watchdog = setTimeout(() => { console.error('deck-switch-window timed out'); app.exit(1); }, 45000);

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
  const win = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: {
    preload: path.join(dir, mac ? 'preload-control.js' : 'preload-app.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false,
  } });
  const errors = [];
  win.webContents.on('console-message', ({ message }) => { if (/Uncaught|(render|build) deck:/.test(message)) errors.push(message); });
  let deck = null;
  const peer = { id: 'ph', name: 'Pixel', os: 'android' };
  const state = () => ({
    ...settings, device: { id: 'local', name: 'This PC' }, macName: 'This Mac', macId: 'local', peer, client: { ...peer, role: 'guest' },
    session: { ...peer, role: 'guest' }, peerSession: { ...peer, role: 'guest' }, peers: [{ ...peer, connected: true, selected: true, state: 'connected' }], mesh: { selectedId: 'ph' },
    link: { state: 'connected', macName: 'Pixel', rtt: 3 }, guests: [], found: [], paired: mac ? [] : null, addresses: [], discovery: { on: true }, stream: {}, wake: { peers: {} },
    guest: { status: { state: 'idle' }, hosts: [] }, connect: {}, input: mac ? { where: 'home' } : 'home', kvmState: { helper: '' }, helper: { running: true }, permissions: {},
    phone: { nearby: [{ ...peer, connected: true }], assets: 0, settings: settings.phone, connected: { ...peer, rttMs: 4 }, info: { battery: 60 }, bridge: { state: 'off', windows: [] }, ctl: { can: {} }, top: [] },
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
  win.webContents.send('go', 'deck'); await delay(300);
  const SW = '#page-deck .page-head input[type=checkbox], #page-deck .page-head [role=switch]';
  const look = () => read(`(() => { const p = document.getElementById('page-deck'), s = p.querySelector(${JSON.stringify(SW)}); return { open: !p.hidden, sw: !!s, on: !!s && (s.checked === true || s.getAttribute('aria-checked') === 'true') }; })()`);
  const shot = async (n) => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, `${mode.replace('/', '-')}-${n}.png`), (await win.webContents.capturePage()).toPNG()); };
  const last = () => phone.sent.filter((m) => m.t === 'deck.offer').pop();
  assert.deepStrictEqual(await look(), { open: true, sw: true, on: true }, `${mode}: its page, switched on`);
  await shot('on');
  await read(`document.querySelector(${JSON.stringify(SW)}).click()`); await delay(300);
  assert.strictEqual(settings.deckOff, true, `${mode}: kept`);
  assert.strictEqual(last().off, true, `${mode}: the phone is told`);
  assert.deepStrictEqual(await look(), { open: true, sw: true, on: false }, `${mode}: off, its page still open`);
  await shot('off');
  await read(`document.querySelector(${JSON.stringify(SW)}).click()`);
  await delay(30);
  assert.strictEqual((await look()).open, true, `${mode}: still open while the phone answers`);
  await delay(300);
  assert.strictEqual(settings.deckOff, false);
  assert.ok(!last().off, `${mode}: offered again`);
  assert.deepStrictEqual(await look(), { open: true, sw: true, on: true }, `${mode}: on again`);
  assert.deepStrictEqual(errors, []);
  if (!mac) { // kept over a restart
    const { normalize } = require(path.join(dir, 'settings.js'));
    assert.strictEqual(normalize({ deckOff: true }).deckOff, true);
    assert.strictEqual(normalize({}).deckOff, false, 'on unless turned off');
  }
  console.log(`deck-switch-window ${mode}: passed`);
}

app.whenReady().then(main).then(() => { clearTimeout(watchdog); app.exit(0); }, (e) => { console.error(e); app.exit(1); });
