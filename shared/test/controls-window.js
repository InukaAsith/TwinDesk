// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The controls (shared/ui/ui-controls.js) in the real Windows (or Linux) window: buttons' icons, the menus every <select>
// opens (mouse, keys, letters), the tabs' icons and the language picker.
// Run: <electron> shared/test/controls-window.js [windows|linux|windows/mesh|linux/mesh]   (SHOTS=<dir>: pictures)
'use strict';
if (!process.versions.electron) {
  console.log('controls-window: run with Electron to check the actual page');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-controls-'));
app.setPath('userData', temp);
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];
setTimeout(() => { console.error('controls-window timed out'); app.exit(1); }, 60000);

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
  const win = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: {
    preload: path.join(dir, 'preload-app.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false,
  } });
  win.webContents.on('console-message', ({ message }) => {
    if (/Uncaught|render .*:|build .*:/.test(message)) errors.push(`${mode}: ${message}`);
  });
  win.webContents.on('preload-error', (_e, _p, error) => errors.push(String(error)));
  const push = () => win.webContents.send('state', { ...state, ui: settings.ui });
  const cleared = [];
  const ctx = {
    notifs: { clearHistory: () => cleared.push('notifs') }, clip: { clearHistory: () => cleared.push('clip') },
    settings, buildState: () => ({ ...state, ui: settings.ui }), save() {}, push, onLanguage() {}, sound: { setSpeakers() {}, apply() {} },
    phone: { assetsView: () => ({ wallpaper: '', apps: [] }) },
    pcApps: { ownApps: async () => [{ id: 'notes', name: 'Notes', icon: '' }, { id: 'secrets', name: 'Secrets', icon: '' }], apply() {}, input: { release() {} } }, // Apps it can open
    link: { peerOs: 'win' }, peerApps: { refresh() {}, apply() {} }, apps: { refresh() {} },
    hub: Object.assign(() => ({ act() {} }), { bus: { onPeer() {}, on() {} } }), phoneHub: () => ({ act() {} }),
  };
  require(path.join(dir, 'ipc.js'))(ctx);
  const read = (code) => win.webContents.executeJavaScript(code);
  try {
    await win.loadFile(path.join(dir, 'app.html'), { query: { language: 'en' } });
    for (let i = 0; i < 100 && !(await read('!!UI.state')); i++) await delay(30);
    const visible = () => read('UI.tabs.filter((d) => !d.navHidden && !d.web && !(d.hidden && d.hidden(UI.state))).map((d) => d.id)');
    const navShown = () => read('[...document.querySelectorAll("#nav .nav-item[data-base]")].filter((b) => !b.parentElement.hidden).map((b) => b.getAttribute("aria-controls").slice(5))');
    const open = () => read('[...document.querySelectorAll("#pages > .page")].filter((p) => !p.hidden).map((p) => p.id.slice(5))');
    const text = (id) => read(`document.getElementById('page-${id}').textContent`);
    const shownBtns = (id) => read(`[...document.querySelectorAll('#page-${id} .dv-actions button')].filter((b) => !b.hidden).map((b) => b.textContent.trim())`);

    const session = (kind) => {
      const pad = kind === 'ipad';
      const peer = kind === 'computer' ? { id: 'pc2', name: 'Other PC', os: 'win' }
        : { id: 'ph', name: pad ? 'My iPad' : kind === 'ios' ? 'My iPhone' : kind === 'tv' ? 'Living room TV' : 'Pixel', os: kind === 'android' || kind === 'tv' ? 'android' : 'ios' };
      const s = { ...base, peer, peers: [{ ...peer, connected: true, selected: true, state: 'connected' }], mesh: { selectedId: peer.id },
        link: { state: 'connected', macName: peer.name, rtt: 3 } };
      s.session = { ...peer, role: 'guest' }; // the PC's and Windows' peer
      s.peerSession = s.session; // Linux's (its s.session is the desktop's)
      if (kind === 'computer') {
        s.peerCtl = { can: { ring: true, lock: true, sleep: true, bluetooth: true, dnd: true, volume: true }, bluetooth: true, dnd: false, volume: 0.4 };
        return s;
      }
      const info = kind === 'tv' ? { maker: 'Google', model: 'Chromecast', release: '14', caps: ['tv'], app: '3.2.1', display: { w: 1920, h: 1080 } }
        : kind === 'android' ? { battery: 65, maker: 'Google', model: 'Pixel 8', release: '15' }
        : { battery: 80, charging: true, maker: 'Apple', model: pad ? 'iPad Air' : 'iPhone 15', release: '18.1', platform: pad ? 'ipados' : 'ios' };
      s.phone = { ...base.phone, nearby: [{ id: peer.id, name: peer.name, os: peer.os, connected: true }], connected: { ...peer, rttMs: 4 }, info,
        bridge: { state: kind === 'android' ? 'ready' : 'off', windows: [] },
        ctl: kind === 'android' ? { can: { ring: true, lock: true } } : { can: { ring: true, ringStop: true } },
        qs: kind === 'android' ? { wifi: true, bluetooth: false } : null, top: [] };
      return s;
    };
    const as = async (kind) => { state = session(kind); push(); await delay(120); };
    const go = async (id) => { win.webContents.send('go', id); await delay(80); };

    const shot = async (name) => { if (process.env.SHOTS) { await delay(250); fs.writeFileSync(path.join(process.env.SHOTS, `controls-${mode.replace('/', '-')}-${name}.png`), (await win.webContents.capturePage()).toPNG()); } };

    // An Android phone: nothing going on, no card; then everything at once, in order, at the top.
    for (const b of ['Skip intro', 'Skip']) { await read(`[...document.querySelectorAll('button')].filter((b) => b.textContent === '${b}').forEach((b) => b.click())`); await delay(700); }

    // Buttons: the icon by the words, again when they change; red when it takes something away; alone until pointed at.
    const b = await read(`(() => {
      const x = UI.button('Copy', () => {}); const r = UI.button('Remove', () => {}, 'small'); const g = UI.button('Forget', () => {}, 'small grow'); const n = UI.button('Something else', () => {}, 'grow');
      const out = [x.textContent, x.dataset.ic, r.classList.contains('red'), g.classList.contains('grow'), g.textContent, n.classList.contains('grow')];
      x.textContent = 'Done'; out.push(x.textContent, x.dataset.ic, x.querySelectorAll('svg').length); x.textContent = 'Copied'; out.push(x.textContent, x.querySelectorAll('svg').length);
      document.querySelector('.page:not([hidden])').append(g); const thin = g.offsetWidth; g.focus(); window.__g = g; out.push(thin); return out;
    })()`);
    assert.deepStrictEqual(b.slice(0, 11), ['Copy', 'copy', true, true, 'Forget', false, 'Done', 'check', 1, 'Copied', 0]);
    assert.ok(b[11] <= 40, 'the icon alone: ' + b[11]);
    await read('__g.remove()');

    // A <select> opens TwinDesk's menu; its value and change event are as before.
    await as('computer'); await go('files'); await delay(400);
    const down = () => read(`{ const s = window.__s; s.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })); } 0`);
    const items = () => read(`[...document.querySelectorAll('.menu .menu-item')].map((x) => x.innerText.trim())`);
    const key = (k, on = '.menu') => read(`document.querySelector('${on}').dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', bubbles: true, cancelable: true }))`);
    await read(`{ window.__got = []; const c = UI.select([{ value: 'a', label: 'Automatic' }, { value: 'b', label: 'Bright' }, { value: 'c', label: 'Off' }], (v) => __got.push(v)); c.set('b'); c.el.id = 'test-select'; document.querySelector('.page:not([hidden]) .page-head').append(c.el); window.__s = c.el; } 0`);
    await delay(150);
    await down();
    assert.deepStrictEqual(await items(), ['Automatic', 'Bright', 'Off']);
    assert.strictEqual(await read(`document.querySelector('.menu-item.on').innerText.trim()`), 'Bright', 'on the one chosen');
    assert.ok(await read(`(() => { const m = document.querySelector('.menu').getBoundingClientRect(); return m.left >= 0 && m.right <= innerWidth && m.bottom <= innerHeight; })()`), 'inside the window');
    await shot('menu');
    await read(`document.querySelectorAll('.menu-item')[2].click()`);
    assert.deepStrictEqual(await read('[__got, __s.value, document.querySelectorAll(".menu").length, document.activeElement === __s]'), [['c'], 'c', 0, true]);
    await key('Enter', '#test-select'); await key('ArrowUp'); await key('ArrowUp'); await key('Enter');
    await key(' ', '#test-select'); await key('b'); await key('Enter');
    await key('Enter', '#test-select'); await key('Escape');
    assert.deepStrictEqual(await read('[__got, __s.value, document.querySelectorAll(".menu").length]'), [['c', 'a', 'b'], 'b', 0]);
    await down(); await down();
    assert.strictEqual(await read('document.querySelectorAll(".menu").length'), 0, 'a second click closes it');
    await read('__s.remove()');

    // The tabs have icons; the languages wait for the button.
    assert.ok(await read(`[...document.querySelectorAll('.page:not([hidden]) .tab-btn')].every((x) => x.querySelector('svg path'))`));
    await read(`UI.goSection('general', 'Language')`); await delay(300);
    const lang = await read(`(() => { const p = document.querySelector('.lang-picks'); const n = p.children.length; const go = document.querySelector('.lang-go'); const a = go.hidden; p.querySelector('[lang=de]').click(); const c = go.hidden; p.querySelector('[lang=en]').click(); return [n, a, c, go.hidden]; })()`);
    assert.deepStrictEqual(lang, [16, true, false, true]);

    // Every page builds, none with a button of two icons shown.
    const two = await read(`UI.buildPages(); [...document.querySelectorAll('.btn')].filter((x) => [...x.querySelectorAll(':scope > svg')].filter((y) => getComputedStyle(y).display !== 'none').length > 1).map((x) => x.textContent)`);
    assert.deepStrictEqual(two, []);
    assert.deepStrictEqual(errors, []);
    console.log(`controls-window ${mode}: all passed`);
  } finally {
    win.destroy();
  }
}

const MODE = process.argv.find((a) => /^(windows|linux)(\/mesh)?$/.test(a)) || 'windows';
app.whenReady().then(() => testMode(MODE)).then(() => app.exit(0), (e) => { console.error(e, errors); app.exit(1); });
