// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin page's tabs and buttons in a real TwinDesk window (Linux's; the same renderer code everywhere): cards
// that name a tab under a tab bar, one tab at a time, the window's own Settings card in the last; a row with
// several buttons; a button that asks first (Cancel: nothing runs) and one that switches tab once it ran (the
// Agent's Conversations › Continue); a page without tabs has no bar.
// Run: linux/node_modules/electron/dist/electron shared/test/plugin-page-tabs-window.js
'use strict';
if (!process.versions.electron) {
  console.log('plugin-page-tabs-window: run with Electron to check the real window');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PluginHost } = require('../plugin-host.js');

const ROOT = path.resolve(__dirname, '../..');
const dir = path.join(ROOT, 'linux');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-tabs-window-'));
app.setPath('userData', temp);
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.error('plugin-page-tabs-window: timed out'); app.exit(1); }, 60000);

const mk = (id, main, extra = {}) => {
  const d = path.join(temp, 'plugins', id);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'twindesk-plugin.json'), JSON.stringify({ id, name: id, version: '1.0.0', engines: { api: 1 }, platforms: ['linux'], main: 'main.js', needs: [], page: { title: id }, ...extra }));
  fs.writeFileSync(path.join(d, 'main.js'), main);
};
mk('tabbed', `exports.activate = (ctx) => {
  const done = [];
  ctx.handle('del', async () => { done.push('del'); ctx.refresh(); return true; });
  ctx.handle('cont', async () => { done.push('cont'); ctx.refresh(); return true; });
  ctx.page(() => [
    { title: 'Talk', tab: 'Chat', rows: [{ label: 'done: ' + done.join(',') }] },
    { title: 'Past', tab: 'Conversations', rows: [{ label: 'First', buttons: [
      { label: 'Continue', op: 'cont', tab: 'Chat', primary: true },
      { label: 'Delete', op: 'del', confirm: 'Delete it?' },
    ] }] },
    { title: 'Setup', tab: 'Settings', rows: [{ label: 'x', value: 'y' }] },
  ]);
};`, { settings: [{ key: 'loose', type: 'bool', label: 'A setting not placed', default: false }] });
mk('plain', `exports.activate = (ctx) => { ctx.page(() => [{ title: 'Only', rows: [{ label: 'one' }] }]); };`);

app.whenReady().then(async () => {
  try {
    let win = null;
    const push = () => { if (win && !win.isDestroyed()) win.webContents.send('state', buildState()); };
    const host = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: path.join(ROOT, 'shared', 'plugins'), userDir: path.join(temp, 'plugins'), dataDir: temp, services: {}, push: () => push(), log: () => {} });
    host.start();
    assert.ok((await host.act({ do: 'set', id: 'tabbed', on: true })).ok);
    assert.ok((await host.act({ do: 'set', id: 'plain', on: true })).ok);
    ipcMain.handle('plugin', (_e, a) => host.act(a));

    const model = require(path.join(dir, 'settings.js'));
    const settings = model.normalize({ ui: { tab: 'general' }, setup: { done: true } });
    const base = {
      ...settings, device: { id: 'local', name: 'nitro' }, peer: null, link: { state: 'idle' }, paired: null, guests: [], found: [], addresses: ['192.0.2.10'],
      discovery: { on: true }, stream: {}, wake: { peers: {} }, input: 'home', kvmState: { helper: '' }, clipboard: { ...settings.clipboard, history: [] }, camera: { on: false }, vcam: {},
      pcScreen: { ...settings.pcScreen, mode: 'off', monitors: [], extendPx: [1920, 1080], mac: { accept: false } }, pcApps: {}, apps: { list: [] },
      terminal: { ...settings.terminal, server: {} }, files: { ...settings.files, received: '/tmp', smb: {}, incoming: [], drag: {}, clip: {} },
      notifs: { ...settings.notifs, history: [], apps: [] }, phone: { nearby: [], assets: 0, settings: settings.phone }, setup: { missing: [], show: false },
      net: { ...settings.net, radio: 'on' }, hub: { ...settings.hub, connected: false }, about: { app: { name: 'TwinDesk', version: '3.3.4' }, pc: {} }, updates: {}, mesh: {}, peers: [],
    };
    const buildState = () => ({ ...base, ui: settings.ui, plugins: host.view() });
    require(path.join(dir, 'ipc.js'))({
      settings, buildState, save() {}, push, onLanguage() {}, phone: { assetsView: () => ({ wallpaper: '', apps: [] }) },
      link: { peerOs: 'linux' }, peerApps: { refresh() {} }, apps: { refresh() {} }, hub: () => ({ act() {} }), phoneHub: () => ({ act() {} }), plugins: () => host,
    });
    win = new BrowserWindow({ show: false, width: 1100, height: 900, webPreferences: { preload: path.join(dir, 'preload-app.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
    await win.loadFile(path.join(dir, 'app.html'), { query: { language: 'en', plugins: host.pageQuery() } });
    for (let i = 0; i < 100 && !(await win.webContents.executeJavaScript('!!UI.state')); i++) await delay(30);
    push();
    const js = (code) => win.webContents.executeJavaScript(code);
    const PAGE = "document.querySelector('[id=\"page-plugin-tabbed\"]') || document.querySelector('#page-plugin-tabbed')";
    win.webContents.send('go', 'plugin-tabbed');
    for (let i = 0; i < 100 && !(await js(`!!(${PAGE}) && !!(${PAGE}).querySelector('.ptabs .seg')`)); i++) await delay(50);
    // Which cards show (by title), and the bar's tabs.
    const shown = () => js(`[...(${PAGE}).querySelectorAll('.card-wrap')].filter((c) => !c.hidden && c.offsetParent !== null).map((c) => (c.querySelector('.card-title') || {}).textContent || '')`);
    const tabsOf = () => js(`[...(${PAGE}).querySelectorAll('.ptabs .seg button')].map((b) => [b.textContent, b.classList.contains('on')])`);
    assert.deepStrictEqual(await tabsOf(), [['Chat', true], ['Conversations', false], ['Settings', false]], 'a bar of its tabs, the first chosen');
    assert.deepStrictEqual(await shown(), ['Talk'], 'one tab at a time');
    await js(`(${PAGE}).querySelectorAll('.ptabs .seg button')[2].click(); true`);
    await delay(100);
    assert.deepStrictEqual(await shown(), ['Setup', 'Settings'], 'Settings: its card, and the window\'s own Settings card in the last tab');
    await js(`(${PAGE}).querySelectorAll('.ptabs .seg button')[1].click(); true`);
    await delay(100);
    assert.deepStrictEqual(await shown(), ['Past']);
    // A row with two buttons.
    const btns = await js(`[...(${PAGE}).querySelectorAll('.card-wrap:not([hidden]) .row button')].map((b) => b.textContent)`);
    assert.deepStrictEqual(btns, ['Continue', 'Delete']);
    // Delete asks: Cancel runs nothing, OK runs it.
    await js(`window.__asked = []; window.confirm = (q) => { window.__asked.push(q); return false; }; true`);
    await js(`[...(${PAGE}).querySelectorAll('.card-wrap:not([hidden]) .row button')][1].click(); true`);
    await delay(200);
    assert.deepStrictEqual(await js('window.__asked'), ['Delete it?'], 'it asked');
    push();
    await delay(100);
    await js(`(${PAGE}).querySelectorAll('.ptabs .seg button')[0].click(); true`);
    await delay(100);
    assert.match((await shown()).join(), /Talk/);
    assert.strictEqual(await js(`[...(${PAGE}).querySelectorAll('.card-wrap')].find((c) => /Talk/.test(c.textContent)).textContent.includes('done: del')`), false, 'Cancel: nothing ran');
    await js(`(${PAGE}).querySelectorAll('.ptabs .seg button')[1].click(); true`);
    await delay(100);
    await js(`window.confirm = (q) => { window.__asked.push(q); return true; }; true`);
    await js(`[...(${PAGE}).querySelectorAll('.card-wrap:not([hidden]) .row button')][1].click(); true`);
    for (let i = 0; i < 40 && !(await js(`(${PAGE}).textContent.includes('done: del')`)); i++) { push(); await delay(50); }
    assert.ok(await js(`(${PAGE}).textContent.includes('done: del')`), 'OK: it ran');
    assert.deepStrictEqual(await shown(), ['Past'], 'and stays on its tab');
    // Continue: runs, then shows the Chat tab.
    await js(`[...(${PAGE}).querySelectorAll('.card-wrap:not([hidden]) .row button')][0].click(); true`);
    for (let i = 0; i < 40 && (await shown()).join() !== 'Talk'; i++) { push(); await delay(50); }
    assert.deepStrictEqual(await shown(), ['Talk'], 'Continue: the Chat tab once it ran');
    assert.ok(await js(`(${PAGE}).textContent.includes('done: del,cont')`));
    assert.deepStrictEqual(await tabsOf(), [['Chat', true], ['Conversations', false], ['Settings', false]], 'the bar follows');
    // A page without tabs: no bar, every card.
    win.webContents.send('go', 'plugin-plain');
    await delay(300);
    const PLAIN = "document.querySelector('#page-plugin-plain')";
    assert.strictEqual(await js(`(${PLAIN}).querySelector('.ptabs').hidden`), true, 'no tabs: no bar');
    assert.ok(await js(`(${PLAIN}).textContent.includes('one')`));
    console.log('plugin-page-tabs-window: ok');
    app.exit(0);
  } catch (e) {
    console.error(e);
    app.exit(1);
  }
});
