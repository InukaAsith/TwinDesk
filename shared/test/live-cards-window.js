// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The cards of a device's Home that come and go by themselves (shared/ui/ui-live-cards.js) in the real Windows
// (or Linux) window: none of them while there's nothing, each while its state has something, all of them as a
// line in Customize, first in a saved layout too, and hidden for good once hidden.
// Run: <electron> shared/test/live-cards-window.js [windows|linux|windows/mesh|linux/mesh]   (SHOTS=<dir>: pictures)
'use strict';
if (!process.versions.electron) {
  console.log('live-cards-window: run with Electron to check the actual page');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-live-cards-'));
app.setPath('userData', temp);
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];
setTimeout(() => { console.error('live-cards-window timed out'); app.exit(1); }, 60000);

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

    const live = () => read(`[...document.querySelectorAll('.page:not([hidden]) .hg-live')].filter((f) => f.offsetHeight > 0).map((f) => f.dataset.id.slice(5))`);
    const words = (id) => read(`document.querySelector('.page:not([hidden]) .hg-live[data-id="live:${id}"]').innerText`);
    const shot = async (name) => { if (process.env.SHOTS) { await delay(250); fs.writeFileSync(path.join(process.env.SHOTS, `live-${mode.replace('/', '-')}-${name}.png`), (await win.webContents.capturePage()).toPNG()); } };
    const having = async (more) => { state = { ...state, ...more }; push(); await delay(150); };
    const row = (id, st, dir) => ({ id, dir, name: id + '.zip', peerName: 'Pixel', state: st, error: '', at: Date.now(), files: 1, filesDone: 0, bytes: 1000, moved: 400, speed: 10, left: 60, now: [], can: ['cancel'] });

    // An Android phone: nothing going on, no card; then everything at once, in order, at the top.
    for (const b of ['Skip intro', 'Skip']) { await read(`[...document.querySelectorAll('button')].filter((b) => b.textContent === '${b}').forEach((b) => b.click())`); await delay(700); }
    await as('android'); await go('overview');
    assert.deepStrictEqual(await live(), [], 'nothing going on');
    await having({
      hub: { ...state.hub, connected: true, calls: true, messages: true, unread: 3, call: { state: 'active', dir: 'in', name: 'Ada', number: '1', since: Date.now() - 5000 }, backup: { state: 'copying', left: 12 } },
      phone: { ...state.phone, info: { ...state.phone.info, battery: 9 }, bridge: { state: 'ready', windows: [{ id: 1, kind: 'camera' }, { id: 2, kind: 'app', title: 'Maps' }] } },
      pcScreen: { ...state.pcScreen, status: 'live' }, drop: { on: true, unread: 2, rev: 1 },
      web: { ...state.web, running: true, devices: [{ id: 'w', name: 'Kitchen', online: true }, { id: 'x', name: 'Old', online: false }] },
      files: { ...state.files, transfers: [row('o:1', 'waiting', 'out'), row('b:2', 'active', 'in'), row('f:3', 'done', 'in')] },
    });
    const on = await live();
    const want = ['call', 'battery', 'webcam', 'screen', 'share', 'messages', 'drop', 'waiting', 'transfers', 'backup', 'web'];
    assert.deepStrictEqual(on, want, 'all of them, in order');
    assert.match(await words('call'), /Ada/);
    assert.match(await words('screen'), /Maps/);
    assert.ok(/o:1/.test(await words('waiting')) && !/b:2|f:3/.test(await words('waiting')), 'only what waits');
    assert.ok(/b:2/.test(await words('transfers')) && !/o:1|f:3/.test(await words('transfers')), 'only what is on its way');
    assert.ok(/Kitchen/.test(await words('web')) && !/Old/.test(await words('web')));
    assert.ok(await read(`document.querySelector('.page:not([hidden]) .hg-live').getBoundingClientRect().top < document.querySelector('.page:not([hidden]) .dv-hero').getBoundingClientRect().top`), 'above the phone');
    await shot('on');

    // The missed call after it, for an hour.
    await having({ hub: { ...state.hub, call: null, ended: { name: 'Ada', missed: true, at: Date.now() } } });
    assert.ok((await live()).includes('missed') && !(await live()).includes('call'));
    await having({ hub: { ...state.hub, ended: { name: 'Ada', missed: true, at: Date.now() - 2 * 3600000 } } });
    assert.ok(!(await live()).includes('missed'));

    // Customize: every one has a line that says when it shows; one hidden stays hidden.
    await as('android');
    assert.deepStrictEqual(await live(), []);
    await read(`document.querySelector('.page:not([hidden]) .hm-edit').click()`);
    await delay(100);
    const all = await live();
    for (const id of [...want, 'missed']) assert.ok(all.includes(id), id + ' in Customize');
    assert.match(await words('transfers'), /Transfers\s+Shows while files are on their way/);
    await shot('customize');
    await read(`document.querySelector('.page:not([hidden]) .hg-live[data-id="live:drop"] .hg-tools button').click(); [...document.querySelectorAll('.hg-menu button')].find((b) => b.textContent === 'Hide').click()`);
    await delay(100);
    assert.ok(!(await live()).includes('drop'), 'hidden');
    await read(`[...document.querySelectorAll('.page:not([hidden]) .hg-bar button')].find((b) => b.textContent === 'Done').click()`);
    await having({ drop: { on: true, unread: 2, rev: 2 } });
    assert.deepStrictEqual(await live(), [], 'hidden while it has something too');

    // A computer's; and a layout saved before these cards were there: they come first, the rest as left.
    await read(`localStorage.setItem('td.deck.overview', JSON.stringify([{ id: 'ov2', w: 12, h: 3 }, { id: 'ov1', w: 6, h: 3 }]))`);
    await win.loadFile(path.join(dir, 'app.html'), { query: { language: 'en' } });
    for (let i = 0; i < 100 && !(await read('!!UI.state')); i++) await delay(30);
    await as('computer'); await go('overview');
    await having({ camera: { on: true, viewing: true, sending: true, sources: [{ id: 'pc2', name: 'Other PC', os: 'win' }] }, stream: { ...state.stream, state: 'on' },
      apps: { ...state.apps, open: 2 }, audio: { ...state.audio, mic: { sending: true, receiving: true } }, pads: { on: true, playing: 'pc2', used: true, devices: [{ id: 'pc2', name: 'Other PC' }] } });
    assert.deepStrictEqual(await live(), ['webcam', 'camera', 'mic', 'receive', 'apps', 'pad']);
    const order = await read(`[...document.querySelectorAll('.page:not([hidden]) .hg-card')].map((f) => f.dataset.id)`);
    const first = order.findIndex((x) => !x.startsWith('live:'));
    assert.ok(first > 5 && order.slice(first, first + 2).join() === 'ov2,ov1' && !order.slice(first).some((x) => x.startsWith('live:')), order.join());
    await shot('computer');
    for (const kind of ['tv', 'ios']) { await as(kind); await go('overview'); assert.deepStrictEqual(await live(), [], kind); }
    assert.deepStrictEqual(errors, []);
    console.log(`live-cards-window ${mode}: all passed`);
  } finally {
    win.destroy();
  }
}

const MODE = process.argv.find((a) => /^(windows|linux)(\/mesh)?$/.test(a)) || 'windows';
app.whenReady().then(() => testMode(MODE)).then(() => app.exit(0), (e) => { console.error(e, errors); app.exit(1); });
