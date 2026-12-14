// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's own HTML page in a real, sandboxed TwinDesk window (Linux's, the same renderer code everywhere):
// served from tdplugin://, it calls its plugin's ops and gets its state and the app's colours through the
// window; and what the sandbox and its policy keep from it: the network, the window, storage, another
// plugin's files, navigating the window. Off: gone; loaded again: the page again.
// Run: linux/node_modules/electron/dist/electron shared/test/plugin-frame-window.js
'use strict';
if (!process.versions.electron) {
  console.log('plugin-frame-window: run with Electron to check the real window');
  return;
}
const { app, BrowserWindow, ipcMain, nativeTheme } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Frame = require('../plugin-frame.js');
const { PluginHost } = require('../plugin-host.js');

Frame.register();
const ROOT = path.resolve(__dirname, '../..');
const dir = path.join(ROOT, 'linux');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-frame-window-'));
app.setPath('userData', temp);
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.error('plugin-frame-window: timed out'); app.exit(1); }, 60000);

// The plugin: a page that calls its op, shows its state, and tries what it mustn't.
const P = path.join(temp, 'plugins', 'notes');
fs.mkdirSync(path.join(P, 'ui'), { recursive: true });
fs.writeFileSync(path.join(P, 'twindesk-plugin.json'), JSON.stringify({ id: 'notes', name: 'Notes', version: '1.0.0', engines: { api: 1 }, platforms: ['linux'], main: 'main.js', needs: [], page: { title: 'Notes', html: 'ui/index.html' } }));
fs.writeFileSync(path.join(P, 'main.js'), `exports.activate = (ctx) => {
  let n = 1;
  ctx.handle('hi', async (a) => ({ said: 'hi ' + a.name }));
  ctx.handle('bump', async () => { n += 1; ctx.refresh(); return n; });
  ctx.state(() => ({ n }));
};`);
fs.writeFileSync(path.join(P, 'ui', 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><script src="/_td/page.js"></script>
<style>html, body { margin: 0; background: transparent; color: var(--td-text); } #tall { height: 700px; background: var(--td-card); }</style></head>
<body><h1 id="h">Notes</h1><div id="out"></div><div id="st"></div><div id="tall"></div><script src="app.js"></script></body></html>`);
fs.writeFileSync(path.join(P, 'ui', 'app.js'), `TwinDesk.onState(function (s) { document.getElementById('st').textContent = 'n=' + (s && s.n); });
TwinDesk.call('hi', { name: 'frame' }).then(function (r) { document.getElementById('out').textContent = r.said; });`);
// Another plugin's file the page mustn't load.
const O = path.join(temp, 'plugins', 'other');
fs.mkdirSync(O, { recursive: true });
fs.writeFileSync(path.join(O, 'twindesk-plugin.json'), JSON.stringify({ id: 'other', name: 'Other', version: '1.0.0', engines: { api: 1 }, platforms: ['linux'], main: 'main.js', needs: [], page: { title: 'Other', html: 'x.html' } }));
fs.writeFileSync(path.join(O, 'main.js'), 'exports.activate = () => {};');
fs.writeFileSync(path.join(O, 'x.html'), 'x');
fs.writeFileSync(path.join(O, 'steal.js'), 'window.stolen = true;');

app.whenReady().then(async () => {
  try {
    nativeTheme.themeSource = 'dark'; // a dark window, as on Ryzen9 (Glass: its cards are see-through)
    let win = null;
    const push = () => { if (win && !win.isDestroyed()) win.webContents.send('state', buildState()); };
    const host = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: path.join(ROOT, 'shared', 'plugins'), userDir: path.join(temp, 'plugins'), dataDir: temp, services: {}, push: () => push(), log: () => {} });
    host.start();
    assert.ok((await host.act({ do: 'set', id: 'notes', on: true })).ok);
    assert.ok((await host.act({ do: 'set', id: 'other', on: true })).ok);
    Frame.handle(host);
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
    const errors = [];
    win.webContents.on('console-message', ({ message }) => { if (/Uncaught|Refused|blocked/i.test(message)) errors.push(message); });
    await win.loadFile(path.join(dir, 'app.html'), { query: { language: 'en', plugins: host.pageQuery() } });
    for (let i = 0; i < 100 && !(await win.webContents.executeJavaScript('!!UI.state')); i++) await delay(30);
    push();
    win.webContents.send('go', 'plugin-notes');
    const frameOf = () => win.webContents.mainFrame.frames.find((f) => f.url.startsWith('tdplugin://notes/'));
    for (let i = 0; i < 100 && !frameOf(); i++) await delay(50);
    let f = frameOf();
    assert.ok(f, 'the page is loaded in its frame');
    assert.match(f.url, /^tdplugin:\/\/notes\/ui\/index\.html\?v=1\.0\.0-\d+&scheme=dark$/, 'its address: the version it started as, and the window\'s scheme');
    const inFrame = (code) => frameOf().executeJavaScript(code);
    // Polled while the page may still be loading (or loading again): an element not there yet is '', not an error.
    const textOf = (id) => inFrame(`(document.getElementById(${JSON.stringify(id)}) || {}).textContent || ''`).catch(() => '');
    for (let i = 0; i < 100 && (await textOf('out')) !== 'hi frame'; i++) await delay(50);

    // Its plugin's op, its state, the app's colours, its height.
    assert.strictEqual(await inFrame('document.getElementById("out").textContent'), 'hi frame', 'TwinDesk.call ran its op');
    assert.strictEqual(await inFrame('document.getElementById("st").textContent'), 'n=1', 'its state');
    await inFrame("TwinDesk.call('bump')");
    for (let i = 0; i < 60 && (await textOf('st')) !== 'n=2'; i++) await delay(50);
    assert.strictEqual(await inFrame('document.getElementById("st").textContent'), 'n=2', 'its state again when it changed');
    assert.ok((await inFrame("getComputedStyle(document.documentElement).getPropertyValue('--td-accent')")).trim(), 'the app\'s colours');
    const h = await win.webContents.executeJavaScript("document.querySelector('iframe.pframe').getBoundingClientRect().height");
    assert.ok(h > 700, `its height follows its content (${h})`);
    // Dark window, see-through page (body transparent, --td-card nearly so): drawn dark, not on a white
    // canvas (Ryzen9's Shared notepad: light text on white when the frame's colour scheme differed).
    const r = await win.webContents.executeJavaScript("(() => { const b = document.querySelector('iframe.pframe').getBoundingClientRect(); return { x: Math.round(b.x + 40), y: Math.round(b.y + 300), width: 200, height: 100 }; })()");
    await delay(300);
    const img = await win.webContents.capturePage(r);
    const px = img.toBitmap();
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += (px[i] + px[i + 1] + px[i + 2]) / 3;
    const mean = sum / (px.length / 4);
    assert.ok(mean < 110, `the page's see-through area is dark (mean ${Math.round(mean)} of 255)`);
    assert.strictEqual(await inFrame('getComputedStyle(document.documentElement).colorScheme'), 'dark', 'the page in the window\'s scheme');
    assert.strictEqual(await win.webContents.executeJavaScript("getComputedStyle(document.querySelector('iframe.pframe')).colorScheme"), 'dark', 'and its frame');
    assert.match(await inFrame("TwinDesk.call('nope').then(() => 'ran', (e) => e.message)"), /no nope/, 'an op it hasn\'t: refused');
    assert.strictEqual(await inFrame("TwinDesk.call('bad op!').then(() => 'ran', (e) => e.message)"), 'bad call');

    // What it mustn't: the network, its own files by fetch, the window, storage, other plugins' files, the window's place.
    assert.strictEqual(await inFrame("fetch('https://example.com/').then(() => 'fetched', () => 'blocked')"), 'blocked', 'no network');
    assert.strictEqual(await inFrame("fetch('tdplugin://notes/ui/app.js').then(() => 'fetched', () => 'blocked')"), 'blocked', 'no fetch at all (connect-src none)');
    assert.strictEqual(await inFrame("(() => { try { return parent.document ? 'reached' : 'no'; } catch (e) { return 'blocked'; } })()"), 'blocked', 'not into the window');
    assert.strictEqual(await inFrame("(() => { try { localStorage.setItem('x', 1); return 'stored'; } catch (e) { return 'blocked'; } })()"), 'blocked', 'no storage (no same origin)');
    assert.strictEqual(await inFrame("String(window.origin)"), 'null', 'an opaque origin');
    await inFrame("(() => { const s = document.createElement('script'); s.src = 'tdplugin://other/steal.js'; document.head.append(s); })()");
    await delay(300);
    assert.strictEqual(await inFrame('String(window.stolen)'), 'undefined', 'another plugin\'s script refused');
    await inFrame("(() => { try { top.location = 'https://example.com/'; } catch (e) {} })()");
    await delay(300);
    assert.match(win.webContents.getURL(), /^file:.*linux\/app\.html/, 'the window stays where it is');
    assert.ok(!(await win.webContents.executeJavaScript('typeof window.TwinDesk')).includes('object'), 'its helper is in its frame only');

    // Off: no frame; on again: its page again, loaded afresh.
    const firstUrl = f.url;
    assert.ok((await host.act({ do: 'set', id: 'notes', on: false })).ok);
    push();
    for (let i = 0; i < 60 && (await win.webContents.executeJavaScript("!document.querySelector('iframe.pframe').hidden")); i++) await delay(50);
    assert.strictEqual(await win.webContents.executeJavaScript("document.querySelector('iframe.pframe').hidden"), true, 'off: gone');
    assert.strictEqual(Frame.respond(host, 'tdplugin://notes/ui/index.html').status, 409, 'and not served');
    await delay(20);
    assert.ok((await host.act({ do: 'set', id: 'notes', on: true })).ok);
    push();
    for (let i = 0; i < 100 && !(frameOf() && frameOf().url !== firstUrl); i++) await delay(50);
    assert.notStrictEqual(frameOf().url, firstUrl, 'on again: loaded afresh');
    for (let i = 0; i < 100 && (await textOf('out')) !== 'hi frame'; i++) await delay(50);
    assert.strictEqual(await inFrame('document.getElementById("out").textContent'), 'hi frame');

    // Left out: what the page tried and was refused above, and the window's other pages asking this harness for
    // services it doesn't stand in for (sound, and the like).
    const unexpected = errors.filter((e) => !/example\.com|steal\.js|tdplugin:\/\/notes\/ui\/app\.js|top\.location|navigat|Error invoking remote method/i.test(e));
    assert.deepStrictEqual(unexpected, [], 'no other errors');
    console.log('plugin-frame-window: ok');
    app.exit(0);
  } catch (e) {
    console.error(e);
    app.exit(1);
  }
});
