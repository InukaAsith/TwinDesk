// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a plugin adds to the real Windows, Linux or Mac window: its page and cards, General's section, the rows' controls,
// Restart needed; General one section at a time; the Plugins window; its own windows, TwinDesk's question and a layer in
// a phone's window. The plugin is fixtures/plugins/full, run by the real shared/plugins-app.js in a temporary folder.
// Run: <electron> shared/test/plugins-ui-window.js [windows|linux|mac|windows/mesh|linux/mesh|mac/mesh]   (SHOTS=<dir>: pictures)
'use strict';
if (!process.versions.electron) {
  console.log('plugins-ui-window: run with Electron to check the actual window');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
for (const n of ['uncaughtException', 'unhandledRejection']) process.on(n, (e) => { console.error(e); app.exit(1); }); // never Electron's dialog on the person's screen
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const mode = process.argv.find((a) => /^(windows|linux|mac)(\/mesh)?$/.test(a)) || 'windows';
const mac = mode.startsWith('mac');
const USER = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-plugins-ui-window-'));
app.setPath('userData', USER);
fs.cpSync(path.join(__dirname, 'fixtures/plugins/full'), path.join(USER, 'plugins/full'), { recursive: true });
const conf = (on) => fs.writeFileSync(path.join(USER, 'plugins.json'), JSON.stringify({ manual: true, installed: { full: { version: '1.0.0', name: 'Full', source: 'manual', on } } }));
conf(true);
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.error('plugins-ui-window timed out'); app.exit(1); }, 90000);
const errors = [];
const sent = []; // what reached the native helper

const Mods = require('../modules.js');
function pcWindow(dir) {
  const model = require(path.join(dir, 'settings.js'));
  const settings = model.normalize({ ui: { tab: 'connection', language: 'en' }, setup: { done: true } });
  let peer = { id: 'pc2', name: 'Other PC', os: 'win' };
  let caps = null; // a phone connected: its caps
  let webDevs = [];
  const state = () => ({
    ...settings, device: { id: 'local', name: 'This PC' }, peer, peers: [{ ...peer, connected: true, selected: true, state: 'connected' }],
    link: { state: 'connected', macName: peer.name, rtt: 3 }, session: { ...peer, role: 'guest' }, peerSession: { ...peer, role: 'guest' }, paired: null, guests: [], found: [], addresses: ['192.0.2.10'],
    discovery: { on: true }, stream: {}, wake: { peers: {} }, input: 'home', kvmState: { helper: '' },
    clipboard: { ...settings.clipboard, enabled: true, history: [] }, camera: { on: false }, vcam: {},
    pcScreen: { ...settings.pcScreen, mode: 'off', monitors: [], extendPx: [1920, 1080], mac: { accept: false }, vdd: { checked: true, installed: true } }, pcApps: {}, apps: { list: [] },
    terminal: { ...settings.terminal, server: {} }, files: { ...settings.files, received: '/tmp', smb: {}, incoming: [], drag: {}, clip: {} },
    notifs: { ...settings.notifs, history: [], apps: [] }, phone: { nearby: [], assets: 0, settings: settings.phone, ...(caps ? { connected: { id: peer.id, name: peer.name, os: peer.os }, info: { caps } } : {}) },
    setup: { missing: [], show: false }, net: { ...settings.net, radio: 'on' }, web: { running: webDevs.length > 0, cfg: { ...settings.web }, devices: webDevs },
    hub: { ...settings.hub, connected: false }, about: { app: { name: 'TwinDesk', version: '4.0.0' }, pc: {} }, updates: {}, mesh: { selectedId: peer.id },
    modules: Mods.view(settings.modules, []), ui: settings.ui,
  });
  const win = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: {
    preload: path.join(dir, 'preload-app.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
  win.webContents.on('console-message', ({ message }) => { if (/Uncaught|render .*:|build .*:/.test(message)) errors.push(message); });
  const push = () => win.webContents.send('state', state());
  require(path.join(dir, 'ipc.js'))({
    settings, buildState: state, save() {}, push, sound: { setSpeakers() {}, apply() {} }, onLanguage() {}, phone: { assetsView: () => ({ wallpaper: '', apps: [] }) },
    link: { peerOs: 'win' }, peerApps: { refresh() {} }, apps: { refresh() {} },
    hub: Object.assign(() => ({ act() {} }), { bus: { onPeer() {}, on() {} } }), phoneHub: () => ({ act() {} }),
    updates: { start() {}, setInstall() {} },
  });
  return { win, push, settings };
}
function macWindow(dir) { // as shared/test/kinds-mac-window.js
  const store = require(path.join(dir, 'store'));
  store.init(path.join(USER, 'store'));
  const settings = store.loadSettings();
  settings.ui.tab = 'connection'; settings.ui.setupDone = true; settings.ui.language = 'en';
  const base = {
    ...settings, macName: 'This Mac', macId: 'local', fp: '', version: '2.5.0',
    addresses: ['192.0.2.10'], serverError: null, paired: [], found: [],
    input: { where: 'home', message: '' }, pairing: null,
    permissions: { screen: 'granted', accessibility: true, inputMonitoring: true }, helper: { running: true },
    discovery: { on: true, error: '', localNetwork: true }, connect: { busy: false, message: '', error: false },
    guest: { status: { state: 'idle', message: '' }, hosts: [], pairing: null },
    sharing: { ...settings.sharing, displays: [], virtual: { ...settings.virtual, active: false }, pace: 'fast', bitrateMbps: settings.bitrateMbps, streamMaxHeight: settings.streamMaxHeight },
    streamInput: true, displayMode: 'extend', stream: {},
    clipboard: { ...settings.clipboard, enabled: true, history: [{ at: 1, dir: 'in', text: 'copied' }] }, audio: { ...settings.audio },
    phone: { nearby: [], settings: settings.phone, connected: null, top: [], assets: 0, bridge: { state: 'idle' } },
    phoneMedia: null, camera: { on: false }, vcam: { checked: true, supported: true },
    papps: { ...settings.papps, apps: [], windows: [], launch: {} }, apps: { ...settings.apps, list: [], launched: [] },
    terminal: { ...settings.terminal, toPc: {} }, files: { ...settings.files, clip: {}, incoming: [], sending: [], receiving: [], recent: [], sent: [], defaultFolder: '/Users/test/Downloads' },
    notifs: { ...settings.notifs, receive: true, history: [{ id: 'n', at: 1, appName: 'App', title: 'Hello', body: 'code 123456' }], apps: [] }, smb: { ...settings.smb },
    about: { app: { name: 'TwinDesk', version: '2.5.0' }, pc: {} }, web: { cfg: { ...(settings.web || {}) }, devices: [] },
    hub: { ...settings.hub, connected: false }, updates: {}, net: { ...settings.net, radio: 'on' },
    mount: { ...settings.mount, state: 'idle' }, wake: { peers: {} }, mesh: {}, peers: [],
  };
  const state = { ...base, client: { id: 'pc2', name: 'Other PC', os: 'win', role: 'guest', address: '192.0.2.20', rttMs: 3 }, peers: [{ id: 'pc2', name: 'Other PC', os: 'win', connected: true, selected: true, state: 'connected' }], mesh: { selectedId: 'pc2' }, modules: Mods.view(settings.modules, []) };
  const win = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: {
    preload: path.join(dir, 'preload-control.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false,
  } });
  win.webContents.on('console-message', ({ message }) => {
    if (/Uncaught|render .*:|build .*:/.test(message)) errors.push(message);
  });
  win.webContents.on('preload-error', (_e, _p, error) => errors.push(String(error)));
  const push = () => win.webContents.send('state', { ...state, ui: settings.ui });
  require(path.join(dir, 'ipc')).setupIpc({ settings, state: base, pushState: push, onLanguage() {},
    phone: { assetsView: () => ({ apps: [], wallpaper: '' }) },
    server: Object.assign(new (require('events').EventEmitter)(), { current: null, server: { current: null } }),
    hub: Object.assign(() => ({ act() {} }), { bus: { onPeer() {}, on() {} } }), phoneHub: () => ({ act() {} }),
    updates: { start() {}, setInstall() {} },
  });
  return { win, push, settings };
}

async function run() {
  const dir = path.join(ROOT, mode);
  const { win, push, settings } = mac ? macWindow(dir) : pcWindow(dir);
  ipcMain.removeHandler('plugins');
  const input = []; // what reaches the phone
  const views = Object.assign(new (require('events').EventEmitter)(), { views: new Map(), activeApp: '', _input: (_v, m) => input.push(m) });
  const link = Object.assign(new (require('events').EventEmitter)(), { current: { deviceId: 'phone1', name: 'Pixel', os: 'android' }, send: () => true });
  const plugins = require('../plugins-app.js').start({
    system: mac ? 'mac' : mode.startsWith('linux') ? 'linux' : 'win', link, modules: () => Mods.view(settings.modules, []), language: () => 'en', name: () => 'This PC', id: () => 'local', updates: () => false, log: (x) => { if (process.env.LOG) console.log(x); },
    deps: () => ({ settings, goTab: (tab) => win.webContents.send('go', tab), t: (x) => x, actions: {}, notifs: { history: [] }, phone: { info: {}, apps: [] }, views, hub: () => null, helper: { send: (...x) => sent.push(x), on() {}, removeListener() {}, request: async () => ({}) } }),
  }, () => win);
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const shot = async (name, w = win) => {
    if (!process.env.SHOTS) return;
    await delay(250);
    fs.writeFileSync(path.join(process.env.SHOTS, `${mode.replace('/', '-')}-plugins-${name}.png`), (await w.webContents.capturePage()).toPNG());
  };
  const until = async (what, fn, ms = 9000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = null; } if (v) return v; if (Date.now() > end) throw new Error('never: ' + what); await delay(40); } };
  const load = async () => { await win.loadFile(path.join(dir, mac ? 'control.html' : 'app.html'), { query: { language: 'en', ...plugins.query() } }); await until('the window', () => js('!!window.UI && !!UI.state')); };
  const push2 = setInterval(push, 200); // main sends its state when the window asks; here now and then
  const click = (sel, text) => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.offsetParent && (${text === undefined} || x.textContent.trim() === ${JSON.stringify(text || '')})); if (!b) throw new Error('no ' + ${JSON.stringify(sel + ' ' + (text || ''))}); b.click(); })()`);
  const got = () => js("UI.api.plugins({ do: 'call', id: 'full', op: 'got' })").then((r) => r.value || []);
  const op = (name, args) => js(`UI.api.plugins(${JSON.stringify({ do: 'call', id: 'full', op: name, args })})`);

  // ---- before it runs, then its page ----
  await load();
  push();
  assert.ok(await js("[...document.querySelectorAll('#nav .nav-item .label')].some((x) => x.textContent === 'Full')"), 'in the sidebar');
  assert.ok(await js("!!UI.tabs.find((d) => d.id === 'p-full-sheet')"));
  await js("UI.go('p-full-main')");
  await until('Starting', () => js("/Starting/.test(document.getElementById('page-p-full-main').textContent)"));
  await until('its cards', () => js("document.querySelectorAll('#page-p-full-main .card .row').length > 100"));
  assert.strictEqual(await js("document.querySelector('#page-p-full-main .plugin-icon').naturalWidth"), 1, 'its icon');
  await shot('1-page');
  const page = '#page-p-full-main';
  await click(page + ' .card .switch');
  await until('switched, and drawn again', async () => (await got()).some((x) => x[0] === 'on' && x[1] === true) && js(`document.querySelector('${page} .card .switch').checked`));
  // Off and on again, in the page's header.
  const power = `${page} .page-head .plugin-power`;
  await click(power);
  await until('off', () => js(`!document.querySelector('${power}').checked && document.querySelectorAll('${page} .card .row').length === 1`));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(USER, 'plugins.json'), 'utf8')).installed.full.on, false, 'kept');
  await shot('1b-off');
  await click(power);
  await until('on again', () => js(`document.querySelector('${power}').checked && document.querySelectorAll('${page} .card .row').length > 100`));
  await js(`(() => { const s = document.querySelector('${page} select'); s.value = '0'; s.dispatchEvent(new Event('change')); const i = document.querySelector('${page} input.plugin-input'); i.value = 'new'; i.dispatchEvent(new Event('change')); })()`);
  await click(page + ' .btn', 'Go');
  await until('select, input, button', async () => { const g = JSON.stringify(await got()); return g.includes('["mode","a"]') && g.includes('["name","new"]') && g.includes('["go",1]'); });
  await js("window.confirm = (x) => { window.asked = x; return false; }; 1");
  await click(page + ' .btn', 'Delete');
  await delay(100);
  assert.ok(await js("window.asked === 'Really?'") && !JSON.stringify(await got()).includes('["go",2]'), 'asked first');
  await js(`(() => { const b = [...document.querySelectorAll('${page} .btn')].find((x) => x.textContent === 'None'); b.focus(); b.click(); window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); })()`);
  await until('a shortcut recorded', async () => JSON.stringify(await got()).includes('["keys","Control+Shift+K"]'));
  await click(page + ' .btn', 'Fail');
  await until('what went wrong', () => js(`/it said no/.test(document.querySelector('${page} .note.bad').textContent)`));
  // Typing isn't lost when the plugin draws again.
  await js(`(() => { const i = document.querySelector('${page} input.plugin-input'); i.focus(); i.value = 'half'; i.dispatchEvent(new Event('input')); })()`);
  await op('on', { value: false });
  await delay(300);
  assert.strictEqual(await js(`document.querySelector('${page} input.plugin-input').value`), 'half');
  await js('document.activeElement.blur()');

  // ---- a card inside a tab of another page, one that breaks, one for no page ----
  await js("UI.go('camera')");
  assert.ok(await js("!document.querySelector('#page-camera .feature-art')"), 'no introduction over a plugin’s card');
  await js("document.querySelectorAll('#page-camera .tab-btn')[1].click()");

  await until('the card in Controller', () => js("(() => { const c = [...document.querySelectorAll('#page-camera .tab-pane:not([hidden]) .plugin-spot .card-title')]; return c.length === 1 && c[0].textContent === 'Key mapping' && /Space/.test(c[0].parentElement.textContent); })()"));
  await shot('2-card-in-tab');
  await js("UI.go('clipboard')");
  await delay(300);
  assert.ok(await js("document.querySelectorAll('#page-clipboard .card').length > 1 && !document.body.textContent.includes('Never shown')"), 'the page is whole');

  // ---- General: one section at a time ----
  await js("UI.go('general')");
  await until('General', () => js("!!document.querySelector('#page-general .sections.tabs')"));
  const shown = () => js("[...document.querySelectorAll('#page-general .sec-body > *')].filter((x) => x.offsetParent && x.getBoundingClientRect().height > 1).map((x) => x.querySelector('.card-title span').textContent)");
  assert.deepStrictEqual(await shown(), ['Permissions']);
  await click('#page-general .sec-link', 'Plugins & Modules');
  assert.deepStrictEqual(await shown(), ['Plugins & Modules']);
  await shot('3-general');

  // ---- Appearance: New badges and Update reminders ----
  await click('#page-general .sec-link', 'Appearance');
  const flip = (label) => js(`(() => { const i = document.querySelector('#page-general [aria-label="${label}"]'); i.click(); return i.checked; })()`);
  await js("[...document.querySelectorAll('#page-general .row')].find((r) => r.textContent.startsWith('New badges')).scrollIntoView({ block: 'center' })");
  await shot('3b-appearance');
  await until('a New badge', () => js("!!document.querySelector('#nav .new-pill')"));
  assert.strictEqual(await flip('New badges'), false);
  assert.ok(await js("!document.querySelector('.new-pill') && !UI.newPill('activity') && localStorage.getItem('td.new.off') === '1'"), 'no badges');
  assert.strictEqual(await flip('New badges'), true);
  await until('the badges are back', () => js("!!document.querySelector('#nav .new-pill')"));
  await flip('Update reminders');
  await until('kept', () => settings.updates.remind === false);

  // ---- Plugins in the sidebar, right above General; Arrange's switch hides it ----
  const nav = () => js("[...document.querySelectorAll('#nav > li')].filter((l) => !l.hidden).map((l) => l.classList.contains('sep') ? '-' : l.textContent.trim())");
  const above = async () => { const l = await nav(); const i = l.indexOf('General'); return [l[i - 1], l[i]]; };
  assert.deepStrictEqual(await above(), ['Plugins', 'General']);
  await js('UI.arrangeOpen()');
  await shot('3c-arrange');
  const arrange = async (button) => { await js("document.querySelector('.arrange-plugins .switch').click()"); await click('.arrange-actions .btn', button); };
  await arrange('Cancel');
  assert.deepStrictEqual(await above(), ['Plugins', 'General'], 'Cancel leaves it');
  await js('UI.arrangeOpen()');
  await arrange('Done');
  assert.ok(!(await nav()).includes('Plugins'), 'hidden');
  await load(); await until('drawn', nav);
  assert.ok(!(await nav()).includes('Plugins'), 'still hidden after a restart');
  await js('UI.arrangeOpen()');
  await arrange('Done');
  assert.deepStrictEqual(await above(), ['Plugins', 'General']);

  // ---- the speakers are listed only when they're needed ----
  await js("(() => { window.listed = 0; const m = navigator.mediaDevices, was = m.enumerateDevices.bind(m); m.enumerateDevices = () => { window.listed++; return was(); }; })()");
  push(); await delay(400);
  assert.strictEqual(await js('window.listed'), 0, 'connected, sound off: not listed');
  if (!mac) { settings.audio.send = true; push(); await until('sound on: listed', () => js('window.listed === 1')); settings.audio.send = false; }
  await js("UI.go('audio')");
  await until('the mixer lists them', () => js('window.listed >= 1'));
  await delay(300);
  assert.strictEqual(await js('window.listed'), 1, 'once');
  await js("UI.go('general')");
  await click('#page-general .sec-link', 'Rules');
  await until('its section', () => js("/Two rules/.test(document.querySelector('#page-general .plugin-spot').textContent)"));
  await shot('4-general-plugin');
  await js("UI.go('files')"); await js("UI.go('general')");
  assert.deepStrictEqual(await shown(), ['Rules'], 'kept while the window is open');

  // ---- scrolling on at a section's end: held back, then the next one ----
  const wheel = (dy, n = 1) => js(`(async () => { const c = document.getElementById('content'); for (let i = 0; i < ${n}; i++) { c.querySelector('#page-general').dispatchEvent(new WheelEvent('wheel', { deltaY: ${dy}, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 20)); } })()`);
  const list = await js("[...document.querySelectorAll('#page-general .sec-link')].filter((b) => !b.hidden).map((b) => b.textContent)");
  const put = (y) => js(`document.getElementById('content').scrollTop = ${y}`);
  await click('#page-general .sec-link', list[1]);
  await put(1e6);
  await delay(300);
  await wheel(100);
  assert.deepStrictEqual(await shown(), [list[1]], 'one notch at the end: held back');
  assert.ok(await js("/translateY\\(-/.test(document.querySelector('#page-general .sec-body').style.transform) || matchMedia('(prefers-reduced-motion: reduce)').matches"), 'and it leans');
  await delay(500);
  assert.strictEqual(await js("document.querySelector('#page-general .sec-body').style.transform"), '', 'let go: back');
  await wheel(100, 3);
  assert.deepStrictEqual(await shown(), [list[2]], 'scrolled on: the next one');
  await wheel(100, 8);
  assert.deepStrictEqual(await shown(), [list[2]], 'only one for one scroll');
  await delay(900);
  await put(0);
  await wheel(-100, 3);
  assert.deepStrictEqual(await shown(), [list[1]], 'up: the one before');
  assert.ok(await js("(() => { const c = document.getElementById('content'); return c.scrollTop + c.clientHeight >= c.scrollHeight - 2; })()"), 'at its end');
  await delay(900);
  await click('#page-general .sec-link', list[0]);
  await delay(300);
  await wheel(-100, 6);
  assert.deepStrictEqual(await shown(), [list[0]], 'nothing before the first');
  await js("UI.goSection('general', 'Startup')");
  await until('gone to', async () => (await shown())[0] === 'Startup');
  await js("UI.reveal([...document.querySelectorAll('#page-general .row')].find((x) => /Accent/.test(x.textContent)))");
  assert.deepStrictEqual(await shown(), ['Appearance'], 'a row found opens its section');
  win.setSize(700, 850);
  await delay(200);
  assert.ok(await js("document.querySelector('#page-general .sec-nav').getBoundingClientRect().height > 20"), 'narrow: the list is above');
  await shot('5-general-narrow');
  win.setSize(1100, 850);
  await delay(200);

  // ---- Open in the Plugins window: its page in the sidebar, never a window of its own ----
  await js("UI.go('files')");
  await js("UI.api.plugins({ do: 'open' })");
  const store = await until('the Plugins window', () => BrowserWindow.getAllWindows().find((w) => /plugins-window/.test(w.webContents.getURL())));
  const inStore = (code) => store.webContents.executeJavaScript(code, true);
  const toInstalled = (w) => until('Installed', () => w.webContents.executeJavaScript("(() => { const b = document.querySelector('[data-key=\"tab:installed\"]'); if (!b) return false; b.click(); return true; })()", true)); // it opens on Browse
  await toInstalled(store);
  const openIt = "document.querySelector('[data-key=\"open:full\"]')";
  await until('Open', () => inStore(`(() => { const b = ${openIt}; if (!b || b.disabled) return false; b.click(); return true; })()`));
  await until('its page, in the window', () => js("!!document.getElementById('page-p-full-main').offsetParent"));
  assert.strictEqual(BrowserWindow.getAllWindows().length, 2, 'no window of its own');
  await inStore("window.plugins.act({ do: 'set', id: 'full', on: false }).then(() => 1)");
  await load(); // as after a restart, without it
  await inStore("window.plugins.act({ do: 'set', id: 'full', on: true }).then(() => 1)");
  await until('Restart needed, and no Open yet', () => inStore(`!${openIt} && /Restart needed/.test(document.getElementById('list').textContent)`));
  await load();
  store.webContents.reload(); // a restart opens it anew
  await until('Open again', () => inStore(`(() => { const b = document.querySelector('[data-key="tab:installed"][aria-selected="false"]'); if (b) b.click(); return !!${openIt}; })()`));
  store.close();
  await until('closed', () => BrowserWindow.getAllWindows().length === 1);

  // ---- a page of its own html, over the window's page ----
  await js("UI.go('p-full-sheet')");
  // A new Mac's introduction is over everything: its page waits under it.
  if (await js("!!document.querySelector('.ti')")) for (let i = 0; i < 2; i++) { await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))"); await delay(100); }
  const view = await until('its page', () => win.contentView.children.find((v) => v.webContents && v.webContents !== win.webContents));
  await until('it runs', () => view.webContents.executeJavaScript("/seen/.test(document.getElementById('out').textContent)"));
  const rect = await js("(() => { const r = document.querySelector('.plugin-sheet').getBoundingClientRect(); return { x: Math.round(r.left), w: Math.round(r.width) }; })()");
  assert.ok(Math.abs(view.getBounds().x - rect.x) <= 1 && Math.abs(view.getBounds().width - rect.w) <= 1 && view.getBounds().height > 300, JSON.stringify([view.getBounds(), rect]));
  await js("(() => { const d = document.createElement('div'); d.id = 'cover'; d.style.cssText = 'position:fixed;inset:0;z-index:999'; document.body.append(d); })()");
  await until('out of the way of a dialog', () => !view.getVisible());
  await js("document.getElementById('cover').remove()");
  await until('back', () => view.getVisible());
  await js("UI.go('files')");
  await until('gone with its page', () => !view.getVisible());

  // ---- windows, the question, the phone's window ----
  await op('window');
  await until('its window', async () => { const g = JSON.stringify(await got()); return g.includes('["window","up"]') && g.includes('["window","no network"]'); });
  await op('windowSay', { text: 'hi' });
  await until('both ways', async () => JSON.stringify(await got()).includes('["window","heard hi"]'));
  await op('windowClose');
  await until('closed', async () => JSON.stringify(await got()).includes('window closed'));

  const asking = op('cap', { path: 'confirm', args: [{ title: 'Delete 3 files?', body: 'From the phone.', detail: 'a.txt\nb.txt', timeout: 8000 }] });
  const box = await until('the question', () => BrowserWindow.getAllWindows().find((w) => /plugin-confirm/.test(w.webContents.getURL())));
  await until('drawn', () => box.webContents.executeJavaScript("/Delete 3 files/.test(document.body.textContent) && [...document.querySelectorAll('button')].filter((b) => !b.hidden).length === 3"));
  await delay(700);
  await shot('6-confirm', box);
  box.webContents.focus();
  for (const type of ['keyDown', 'char', 'keyUp']) box.webContents.sendInputEvent({ type, keyCode: 'Return' });
  assert.deepStrictEqual(await asking, { ok: true, value: 'deny' }, 'Enter never allows');

  // The screen: TwinDesk's own words, the plugin's reason under them, and a no by the keyboard. It isn't asked again at once.
  const why = await op('look', { display: 'none' });
  assert.ok(!why.ok, 'no such display, or no picture on this computer');
  if (/No such display/.test(why.error)) {
    const looking = op('look', { why: 'To <b>read</b> it' });
    const eye = await until('its question', () => BrowserWindow.getAllWindows().find((w) => /plugin-confirm/.test(w.webContents.getURL())));
    await until('its words', () => eye.webContents.executeJavaScript("/See this computer’s screen\\?/.test(document.body.innerText) && document.body.innerText.includes('Its reason: To <b>read</b> it') && [...document.querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.id).join() === 'always,hour,once,deny'"));
    assert.ok(await eye.webContents.executeJavaScript("document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('button')].every((b) => b.getBoundingClientRect().bottom <= innerHeight)"), 'every button in sight');
    await delay(700);
    await shot('7-screen', eye);
    eye.webContents.focus();
    for (const type of ['keyDown', 'char', 'keyUp']) eye.webContents.sendInputEvent({ type, keyCode: 'Return' });
    assert.deepStrictEqual(await looking, { ok: false, error: 'not allowed' }, 'Enter never allows');
    assert.deepStrictEqual(await op('look'), { ok: false, error: 'not allowed' });
    assert.ok(!BrowserWindow.getAllWindows().some((w) => /plugin-confirm/.test(w.webContents.getURL())), 'not asked again at once');
  }

  // The mouse and keyboard: asked the same way, and a no sends nothing.
  const pressing = op('hit', { keys: 'Ctrl+S', why: 'To <b>save</b> it' });
  const hand = await until('the question for them', () => BrowserWindow.getAllWindows().find((w) => /plugin-confirm/.test(w.webContents.getURL())));
  await until('its words', () => hand.webContents.executeJavaScript("/Use this computer’s mouse and keyboard\\?/.test(document.body.innerText) && /as if it were you/.test(document.body.innerText) && document.body.innerText.includes('Its reason: To <b>save</b> it') && [...document.querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.id).join() === 'always,hour,once,deny'"));
  assert.ok(await hand.webContents.executeJavaScript("document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('button')].every((b) => b.getBoundingClientRect().bottom <= innerHeight)"), 'every button in sight');
  await delay(700);
  await shot('8-input', hand);
  hand.webContents.focus();
  for (const type of ['keyDown', 'char', 'keyUp']) hand.webContents.sendInputEvent({ type, keyCode: 'Return' });
  assert.deepStrictEqual(await pressing, { ok: false, error: 'not allowed' }, 'Enter never allows');
  assert.deepStrictEqual(sent, [], 'nothing sent');

  // Taken back: the question goes, and it's a no.
  const back = op('withdraw');
  await until('the second question', () => BrowserWindow.getAllWindows().find((w) => /plugin-confirm/.test(w.webContents.getURL())));
  assert.deepStrictEqual(await back, { ok: true, value: 'deny' });
  await until('no question left', () => !BrowserWindow.getAllWindows().some((w) => /plugin-confirm/.test(w.webContents.getURL())));

  // In the corner, without taking the keyboard.
  await op('corner');
  const small = await until('the small window', () => BrowserWindow.getAllWindows().find((w) => /small\.html/.test(w.webContents.getURL()) && w.isVisible()));
  const area = require('electron').screen.getDisplayMatching(small.getBounds()).workArea, at = small.getBounds();
  assert.ok(Math.abs(at.x + at.width + 16 - area.x - area.width) <= 2 && Math.abs(at.y + at.height + 16 - area.y - area.height) <= 2, JSON.stringify([at, area]));
  assert.ok(!small.isFocused(), 'it never takes the keyboard');
  await op('windowClose');

  // A floating one: at the top edge over everything, see-through, growing from its edge.
  const { screen } = require('electron');
  const named = (re) => BrowserWindow.getAllWindows().find((w) => re.test(w.webContents.getURL()));
  await op('float', { at: 'top', over: true, transparent: true, width: 220, height: 34 });
  const bar = await until('the floating window', () => { const w = named(/small\.html/); return w && w.isVisible() && w; });
  const b0 = screen.getDisplayMatching(bar.getBounds()).bounds;
  const least = (w, h) => (process.platform === 'win32' ? [Math.max(32, w), Math.max(39, h)] : [w, h]); // Windows' own; the rest is cut off
  const top = (w, h) => { const b = bar.getBounds(); return String([b.width, b.height]) === String(least(w, h)) && Math.abs(b.x + w / 2 - b0.x - b0.width / 2) <= 1 && (b.y === b0.y || process.platform === 'linux'); };
  assert.ok(top(220, 34), JSON.stringify([bar.getBounds(), b0]));
  assert.ok(!bar.isFocused() && bar.isAlwaysOnTop());
  await op('floatDo', { what: 'place', arg: { width: 460, height: 180 } });
  await until('grown from its edge', () => top(460, 180));
  await until('drawn too', () => bar.webContents.executeJavaScript('innerWidth === 460'));
  await shot('8-float', bar);
  // Files dropped on it: their paths go to the plugin, never to the page; without the files capability nowhere.
  bar.webContents.debugger.attach();
  const drop = async () => { for (const type of ['dragEnter', 'dragOver', 'drop']) await bar.webContents.debugger.sendCommand('Input.dispatchDragEvent', { type, x: 40, y: 20, data: { items: [], files: [__filename], dragOperationsMask: 1 } }); };
  await bar.webContents.executeJavaScript("addEventListener('dragover', (e) => e.preventDefault()); addEventListener('drop', (e) => { e.preventDefault(); TwinDesk.drop([...e.dataTransfer.files]); }); 1");
  await drop();
  await until('dropped', async () => JSON.stringify(await got()).includes('["drop"'));
  assert.ok(JSON.stringify(await got()).includes(JSON.stringify(['drop', [__filename]])), 'its path, to the plugin');
  bar.webContents.debugger.detach();
  assert.ok(/needs files/.test((await op('floatDo', { what: 'drag', arg: ['relative.txt'] })).error || '') === false, 'it has files');
  assert.strictEqual((await op('floatDo', { what: 'drag', arg: ['relative.txt'] })).value, false, 'no file: no drag');
  // TwinDesk's question is never under it: it goes while one is open, and comes back.
  const over = op('cap', { path: 'confirm', args: [{ title: 'Over it?', timeout: 6000 }] });
  await until('out of the way', () => named(/plugin-confirm/) && !bar.isVisible());
  await op('floatDo', { what: 'show' });
  assert.ok(!bar.isVisible(), 'nor can it come back over the question');
  named(/plugin-confirm/).close();
  assert.deepStrictEqual(await over, { ok: true, value: 'deny' });
  await until('back', () => bar.isVisible());
  await op('floatDo', { what: 'hide' });
  await op('floatDo', { what: 'close' });
  // A thin strip along an edge: a plugin's portal.
  await op('float', { at: 'left', transparent: true, width: 2, height: 300 });
  const strip = await until('the strip', () => { const w = named(/small\.html/); return w && w !== bar && w.isVisible() && w; });
  assert.deepStrictEqual([strip.getBounds().width, strip.getBounds().height], least(2, 300));
  await op('floatDo', { what: 'close' });
  const ds = (await op('displays')).value;
  assert.ok(ds.length === screen.getAllDisplays().length && ds.some((d) => d.primary) && ds.every((d) => typeof d.id === 'string' && d.width > 0 && d.work.width > 0 && d.notch === null), JSON.stringify(ds));

  const pw = new BrowserWindow({ show: false, width: 420, height: 800, webPreferences: { preload: path.join(dir.replace(/[\\/]mesh$/, ''), 'preload-phoneview.js'), contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
  await pw.loadFile(path.join(dir.replace(/[\\/]mesh$/, ''), 'phoneview.html'), { query: { kind: 'screen', title: 'Pixel' } });
  const v = { id: 5, kind: 'screen', app: '', title: 'Pixel', win: pw, size: { width: 1000, height: 2000 } };
  views.views.set(5, v);
  views.emit('change');
  await until('told of it', async () => JSON.stringify(await got()).includes('["phone window","screen"]'));
  await op('layer', { win: 5 });
  await until('the layer', async () => JSON.stringify(await got()).includes('"up":true'));
  assert.ok(await pw.webContents.executeJavaScript("typeof twindeskLayer === 'undefined' && typeof twindeskLayers === 'undefined' && !!document.querySelector('.ctl[title=\"Full\"]') && document.querySelector('.full-dot').getBoundingClientRect().width === 12"), 'in a world of its own');
  const key = (type, code) => pw.webContents.sendInputEvent({ type, keyCode: code });
  pw.webContents.focus();
  key('keyDown', 'W'); key('keyUp', 'W');
  await until('W is a finger', () => input.filter((m) => m.t === 'touch').length === 2);
  assert.deepStrictEqual(input.filter((m) => m.t === 'touch').map((m) => [m.action, m.pointer, m.x, m.y]), [[0, 3, 250, 1000], [1, 3, 250, 1000]]);
  await shot('7-phone', pw);
  assert.strictEqual(await pw.webContents.executeJavaScript("(() => { const b = document.querySelector('.ctl[title=\"Full\"]'), s = getComputedStyle(b), i = b.querySelector('svg').getBoundingClientRect(); return `${s.borderTopWidth} ${s.backgroundColor} ${i.width}`; })()"), '0px rgba(0, 0, 0, 0) 15', 'its button looks as the window’s own');
  // A button it kept is let go over the title bar; two buttons at once; a mouse the layer doesn't want stays the window's.
  const pads = () => op('got').then((r) => (r.value || []).filter((x) => x[0] === 'layer' && x[1].mouse).map((x) => x[1].mouse));
  const spot = await pw.webContents.executeJavaScript("(() => { const s = document.getElementById('status'); s.remove(); const r = document.getElementById('screen').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()");
  const mouse = (type, button, modifiers, y = spot.y) => pw.webContents.sendInputEvent({ type, x: spot.x, y, button, modifiers, clickCount: 1 });
  mouse('mouseMove', 'left', []);
  mouse('mouseDown', 'middle', ['middleButtonDown']); mouse('mouseDown', 'right', ['middleButtonDown', 'rightButtonDown']);
  mouse('mouseUp', 'middle', ['rightButtonDown']); mouse('mouseUp', 'right', [], 8);
  await until('every press and release', async () => (await pads()).length >= 4);
  assert.deepStrictEqual(await pads(), ['mousedown 1', 'mousedown 2', 'mouseup 1', 'mouseup 2']);
  // Put there and taken away before it had started: gone, not left behind with the window's keys.
  await op('layerBrief', { win: 5 });
  await delay(400);
  assert.strictEqual(await pw.webContents.executeJavaScript("document.querySelectorAll('.full-dot').length"), 1);
  await op('layerOff');
  await until('gone', () => pw.webContents.executeJavaScript("!document.querySelector('.full-dot')"));
  input.length = 0;
  key('keyDown', 'W'); key('keyUp', 'W');
  await delay(150);
  assert.ok(!input.some((m) => m.t === 'touch'), 'its keys are the phone’s again');

  // ---- the Plugins window: its rows, and Restart needed ----
  await js("UI.api.plugins({ do: 'open', known: [] })");
  const pl = await until('the Plugins window', () => BrowserWindow.getAllWindows().find((w) => /plugins-window/.test(w.webContents.getURL())));
  const pjs = (c) => pl.webContents.executeJavaScript(c);
  await toInstalled(pl);
  await until('the plugin', () => pjs("!!document.querySelector('[data-key=\"on:full\"]')"));
  assert.ok(await pjs("document.getElementById('bar').hidden"));
  await pjs("document.querySelector('[data-key=\"on:full\"]').click()");
  await until('Restart needed', () => pjs("!document.getElementById('bar').hidden && /Restart needed/.test(document.getElementById('list').textContent) && !!document.querySelector('[data-key=restart]')"));
  await shot('8-plugins', pl);
  await js("UI.goSection('general', 'Plugins & Modules')");
  await until('General says it too', () => js("(() => { const c = [...document.querySelectorAll('#page-general .sec-body > *')].find((x) => x.offsetParent); return /Restart/.test(c.textContent) && [...c.querySelectorAll('.btn')].some((b) => b.offsetParent && b.textContent === 'Restart'); })()"));
  await js("UI.go('p-full-main')");
  await until('off', () => js("!document.querySelector('#page-p-full-main .plugin-power').checked && /Off/.test(document.querySelector('#page-p-full-main .card').textContent)"));

  // ---- loaded again with it off: nothing of it ----
  await load();
  assert.ok(await js("!UI.pluginGeneral && !window.PluginRows && !UI.tabs.some((d) => d.plugin)"), 'nothing extra');
  clearInterval(push2);
  assert.deepStrictEqual(errors, []);
  console.log(`plugins-ui-window (${mode}): ok`);
  app.exit(0);
}
app.whenReady().then(run).catch((e) => { console.error(e); app.exit(1); });
