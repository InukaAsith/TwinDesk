// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Search's commands (shared/ui/ui-search.js) in the real Windows (or Linux) window, both modes: what is offered with a
// device and without, that each goes through the call its button makes, a setting switched from the list, "turn off …",
// Enter twice for Sleep, only paired devices to connect to, and nothing left once it closes.
// Run: <electron> shared/test/search-window.js   (TWINDESK_PLATFORM=linux for Linux's pages)
'use strict';
if (!process.versions.electron) {
  console.log('search-window: run with Electron to check the actual window');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const PLATFORM = process.env.TWINDESK_PLATFORM === 'linux' ? 'linux' : 'windows';
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-search-window-')));
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
setTimeout(() => { console.error('search-window timed out'); app.exit(1); }, 90000).unref();

async function testMode(mode) {
  const dir = path.join(ROOT, mode);
  const model = require(path.join(dir, 'settings.js'));
  const settings = model.normalize({ ui: { tab: 'connection', language: 'en' }, setup: { done: true } });
  const base = {
    ...settings, device: { id: 'local', name: 'This PC' }, peer: null,
    link: { state: 'idle' }, paired: null, guests: [], found: [], addresses: ['192.0.2.10'],
    discovery: { on: true }, stream: {}, wake: { peers: {} }, input: 'home', kvmState: { helper: '' },
    clipboard: { ...settings.clipboard, enabled: true, history: [{ at: 1, dir: 'in', text: 'copied' }] }, camera: { on: false }, vcam: {},
    pcScreen: { ...settings.pcScreen, mode: 'off', monitors: [], extendPx: [1920, 1080], mac: { accept: false }, vdd: { checked: true, installed: true } }, pcApps: {}, apps: { list: [] },
    terminal: { ...settings.terminal, server: {} },
    files: { ...settings.files, received: '/tmp', smb: {}, incoming: [], drag: {}, clip: {} },
    notifs: { ...settings.notifs, receive: true, history: [{ id: 'n', at: 1, appName: 'App', title: 'Hello', body: 'code 123456' }], apps: [] },
    phone: { nearby: [], assets: 0, settings: settings.phone },
    setup: { missing: [], show: false }, net: { ...settings.net, radio: 'on' },
    web: { cfg: { ...settings.web }, devices: [] }, hub: { ...settings.hub, connected: false }, about: { app: { name: 'TwinDesk', version: '2.5.0' }, pc: {} }, updates: {}, mesh: {}, peers: [],
  };
  let state = base;
  const errors = [];
  const win = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: {
    preload: path.join(dir, 'preload-app.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false,
  } });
  win.webContents.on('console-message', ({ message }) => { if (/Uncaught|render .*:|build .*:/.test(message)) errors.push(message); });
  const push = async () => { win.webContents.send('state', { ...state, ui: settings.ui }); await delay(120); };
  require(path.join(dir, 'ipc.js'))({
    settings, buildState: () => ({ ...state, ui: settings.ui }), save() {}, push, onLanguage() {}, sound: { setSpeakers() {}, apply() {} },
    phone: { assetsView: () => ({ wallpaper: '', apps: [] }) }, link: { peerOs: 'win' }, peerApps: { refresh() {} }, apps: { refresh() {} },
    hub: Object.assign(() => ({ act() {} }), { bus: { onPeer() {}, on() {} } }), phoneHub: () => ({ act() {} }),
  });
  const read = (code) => win.webContents.executeJavaScript(code);
  try {
    await win.loadFile(path.join(dir, 'app.html'), { query: { language: 'en' } });
    for (let i = 0; i < 100 && !(await read('!!UI.state')); i++) await delay(30);
    // The calls, written down instead of made.
    await read(`window.did = []; UI.api = new Proxy({ ...UI.api }, { get: (o, k) => (typeof o[k] === 'function' && !/^(on[A-Z]|getState|setTab)/.test(k) ? (...a) => { did.push([k, ...a]); return Promise.resolve(); } : o[k]) }); 0`);
    const key = (k, o = {}) => read(`did.length = 0; document.querySelector('.search-input').dispatchEvent(new KeyboardEvent('keydown', ${JSON.stringify({ key: k, bubbles: true, cancelable: true, ...o })})); 0`);
    const isOpen = () => read('!!document.querySelector(".search-overlay")');
    const type = async (q) => { if (!(await isOpen())) await read('UI.search()'); await read(`{ const i = document.querySelector('.search-input'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input')); } 0`); };
    const rows = () => read('[...document.querySelectorAll(".search-item")].map((l) => [...l.children].filter((c) => !c.matches("svg, .search-ic")).map((c) => c.textContent).join("|"))');
    const foot = () => read('document.querySelector(".search-foot").textContent');
    const did = async () => { const d = await read('did.splice(0)'); return d; };
    // To the first command (they are under the settings), and run it.
    const down = async (q) => {
      await type(q);
      const n = await read('[...document.querySelectorAll(".search-item")].findIndex((l) => l.classList.contains("search-cmds"))');
      for (let i = 0; i < n; i++) await key('ArrowDown');
      return (await rows())[Math.max(0, n)];
    };
    const run = async (q) => { await down(q); await key('Enter'); return did(); };
    const has = (list, x) => assert.ok(list.includes(x), `${mode}: ${x} in ${list.join(', ')}`);

    // Nothing connected: TwinDesk's own only.
    await push(); await type('');
    let l = await rows();
    has(l, 'File Shelf|TwinDesk');
    assert.ok(!l.some((x) => /^(Ring|Disconnect|Send files|Lock)\|/.test(x)), `${mode}: no device, nothing for one`);
    await key('Escape');
    assert.strictEqual(await isOpen(), false);
    assert.deepStrictEqual(await run('dark theme'), [['setLook', { theme: 'dark' }]]);
    assert.strictEqual(await isOpen(), false, 'a command closes it');

    // An Android phone.
    const ph = { id: 'ph', name: 'Pixel', os: 'android' };
    state = { ...base, peer: ph, peers: [{ ...ph, connected: true, selected: true, state: 'connected' }], mesh: { selectedId: 'ph' }, link: { state: 'connected', macName: 'Pixel' }, session: { ...ph, role: 'guest' }, peerSession: { ...ph, role: 'guest' },
      phone: { ...base.phone, connected: ph, nearby: [{ ...ph, connected: true }, { id: 'ph2', name: 'Old phone', os: 'android', connected: false }], info: {}, bridge: { state: 'ready', windows: [] }, ctl: { can: { ring: true, lock: true } }, qs: { wifi: true, torch: false, ringer: 'ring' } },
      found: [{ id: 'stranger', name: 'Stranger', os: 'win' }, { id: 'pc2', name: 'Studio', os: 'win' }], guests: [{ id: 'pc2', name: 'Studio', os: 'win' }] };
    await push(); await type('');
    assert.strictEqual((await rows())[0], 'Show screen|Pixel');
    await type('ring phone');
    l = await rows();
    assert.ok(l[0].startsWith('Ring the phone|') && l.includes('Ring|Pixel'), `${mode}: the setting first, the command under it (${l.join(', ')})`);
    assert.deepStrictEqual(await run('ring phone'), [['deviceDo', { do: 'ring' }]]);
    assert.deepStrictEqual(await run('send files'), [['chooseSendFiles']]);
    assert.deepStrictEqual(await run('connect old phone'), [['connectPhone', 'ph2']]);
    assert.deepStrictEqual(await run('connect studio'), [['connectGuest', 'pc2']]);
    await type('connect stranger');
    assert.ok(!(await rows()).some((x) => x.includes('Stranger')), 'an unpaired device is never offered');
    assert.strictEqual(await down('flashlight'), 'Torch|Pixel|Off');
    await key('Enter');
    assert.deepStrictEqual(await did(), [['deviceDo', { do: 'qs', id: 'torch', on: true }]]);
    assert.ok((await rows()).includes('Torch|Pixel|On'), 'it stays open and shows the new state');
    assert.deepStrictEqual(await run('turn off wi-fi'), [['deviceDo', { do: 'qs', id: 'wifi', on: false }]]);
    await key('Escape');

    // A computer: Sleep is asked twice; moving off it forgets the first Enter.
    const pc = { id: 'pc2', name: 'Studio', os: 'win' };
    state = { ...base, peer: pc, peers: [{ ...pc, connected: true, selected: true, state: 'connected' }, { id: 'pc3', name: 'Attic', os: 'win', connected: true, state: 'connected' }], mesh: { selectedId: 'pc2' }, link: { state: 'connected', macName: 'Studio' }, session: { ...pc, role: 'guest' }, peerSession: { ...pc, role: 'guest' },
      peerCtl: { can: { ring: true, lock: true, sleep: true, bluetooth: true }, bluetooth: true } };
    await push();
    assert.strictEqual(await down('sleep studio'), 'Sleep|Studio');
    await key('Enter');
    assert.deepStrictEqual(await did(), []);
    assert.strictEqual(await foot(), 'Press Enter again');
    await key('Enter', { repeat: true });
    assert.deepStrictEqual(await did(), [], 'a held Enter is not a second one');
    await key('Enter');
    assert.deepStrictEqual(await did(), [['deviceDo', { do: 'sleep' }]]);
    if (mode.endsWith('mesh')) assert.deepStrictEqual(await run('use attic'), [['setActivePeer', 'pc3']]);

    // A setting: Enter opens its page, Ctrl+Enter switches it there.
    await type('clipboard');
    l = await rows();
    const at = l.findIndex((x) => /\|(On|Off)$/.test(x) && !x.includes('|Connection|')); // that page took its calls before the test did
    assert.ok(at >= 0, l.join(', '));
    for (let i = 0; i < at; i++) await key('ArrowDown');
    const name = l[at].replace(/\|(On|Off)$/, '');
    const was = l[at].endsWith('On');
    assert.ok((await foot()).includes(was ? 'Turn off' : 'Turn on'));
    await key('Enter', { ctrlKey: true });
    assert.strictEqual((await did()).length, 1, `${name}: its switch's own call, once`);
    assert.strictEqual((await rows())[at], `${name}|${was ? 'Off' : 'On'}`, 'its new state');
    await key('Enter');
    assert.strictEqual(await isOpen(), false, 'Enter opens its page');
    assert.ok(!(await did()).some(([c]) => c.startsWith('set')), 'and changes nothing');

    // How long opening and a key take, and nothing left after.
    const ms = await read('(() => { const a = performance.now(); UI.search(); const b = performance.now(); const i = document.querySelector(".search-input"); i.value = "send file"; i.dispatchEvent(new Event("input")); return [b - a, performance.now() - b].map(Math.round); })()');
    await key('Escape');
    assert.strictEqual(await read('document.querySelectorAll(".search-overlay, .search-item").length'), 0);
    assert.deepStrictEqual(errors, []);
    console.log(`search-window ${mode}: ok (opens in ${ms[0]} ms, a key ${ms[1]} ms)`);
  } finally {
    win.destroy();
    ipcMain.removeAllListeners();
    for (const channel of [...((ipcMain._invokeHandlers && ipcMain._invokeHandlers.keys()) || [])]) ipcMain.removeHandler(channel);
  }
}

app.whenReady().then(async () => {
  try {
    await testMode(PLATFORM);
    await testMode(PLATFORM + '/mesh');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
