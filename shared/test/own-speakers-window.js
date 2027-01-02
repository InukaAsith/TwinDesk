// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's own speakers (Audio, shared/ui/ui-sound-mix.js) in the real Windows (or Linux) window: all the page has with
// nothing connected, This device in the mixer with a device, the one part that works over Bluetooth once the page's switch
// is on; no speaker listed while it's off; and the settings drawn as pictures.
// Run: <electron> shared/test/own-speakers-window.js [windows|linux|windows/mesh|linux/mesh]   (SHOTS=<dir>: pictures)
'use strict';
if (!process.versions.electron) {
  console.log('own-speakers-window: run with Electron to check the actual page');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-own-speakers-'));
app.setPath('userData', temp);
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];
setTimeout(() => { console.error('own-speakers-window timed out'); app.exit(1); }, 60000);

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
  const own = { mode: 'system', outs: [], def: '' }; // shared/own-sound.js, as the page sees it
  const view = () => ({ mode: own.mode, outs: own.outs, playing: false, unsupported: '' });
  const said = () => { state = { ...state, audio: { ...state.audio, own: view() } }; push(); };
  const ownApi = { mode(m) { own.mode = m; said(); }, set(o) { own.outs = o; said(); }, setDefault(d) { own.def = d; } };
  const push = () => win.webContents.send('state', { ...state, ui: settings.ui });
  const cleared = [];
  const ctx = {
    notifs: { clearHistory: () => cleared.push('notifs') }, clip: { clearHistory: () => cleared.push('clip') },
    ownSound: () => ownApi, settings, buildState: () => ({ ...state, ui: settings.ui }), save() {}, push, onLanguage() {}, sound: { setSpeakers() {}, apply() {} },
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

    const shot = async (name) => { if (process.env.SHOTS) { await delay(700); fs.writeFileSync(path.join(process.env.SHOTS, `own-${mode.replace('/', '-')}-${name}.png`), (await win.webContents.capturePage()).toPNG()); } };
    const push2 = async (more) => { state = { ...state, ...more }; push(); await delay(150); };
    // What the page shows: the card (usable: not dimmed, not inert), the page's switch, the speakers with a slider.
    const seen = () => read(`(() => { const c = document.querySelector('#page-audio .smx-own'); const vis = (e) => !!e && e.offsetHeight > 0;
      return { card: vis(c) && getComputedStyle(c).opacity === '1' && !c.closest('[inert]'), master: vis(document.querySelector('#page-audio > .page-head .switch')), on: c.querySelector('.switch').checked,
        speakers: [...c.querySelectorAll('.smx-outs .smx-out')].filter(vis).map((r) => r.innerText.split('\\n')[0].trim()), system: vis(c.querySelector('.smx-sysrow')) }; })()`);
    await read(`navigator.mediaDevices.enumerateDevices = async () => { window.lists = (window.lists || 0) + 1; return [
      { kind: 'audiooutput', deviceId: 'default', label: 'Default - Headphones (Bluetooth)' }, { kind: 'audiooutput', deviceId: 'hp', label: 'Headphones (Bluetooth)' },
      { kind: 'audiooutput', deviceId: 'tv', label: 'SAMSUNG (HD Audio)' }, { kind: 'audiooutput', deviceId: 'desk', label: 'Desk speakers' }]; }; 0`);
    const lists = () => read('window.lists || 0');
    for (const b of ['Skip intro', 'Skip']) { await read(`[...document.querySelectorAll('button')].filter((b) => b.textContent === '${b}').forEach((b) => b.click())`); await delay(700); }

    // Nothing connected: the card works, the page's own switch isn't there, and no speaker is listed while it's off.
    await push2({ audio: { ...state.audio, send: false, receive: false, own: view() } });
    await go('audio');
    assert.deepStrictEqual(await seen(), { card: true, master: false, on: false, speakers: [], system: false });
    assert.strictEqual(await lists(), 0, 'off: the speakers are not listed');
    await shot('alone-off');
    await read(`document.querySelector('#page-audio .smx-own .switch').click()`); await delay(300);
    assert.strictEqual(own.mode, 'custom', 'switched on with nothing connected');
    assert.strictEqual(own.def, 'hp', 'the default speaker is told: never a copy on it');
    assert.deepStrictEqual(await seen(), { card: true, master: false, on: true, speakers: ['SAMSUNG (HD Audio)', 'Desk speakers'], system: true });
    await read(`document.querySelector('#page-audio .smx-own .smx-outs input[type=checkbox]').click()`); await delay(200);
    assert.deepStrictEqual(own.outs, [{ id: 'tv', vol: 1, delay: 0 }]);
    await shot('alone-on');

    assert.strictEqual(await read(`[...document.querySelectorAll('#page-audio > *, #page-audio .page-body > *')].filter((e) => e.offsetHeight > 0 && !e.matches('.page-head, .page-body, .smx-own')).length`), 0, 'nothing else on the page');

    // With a device: no card, This device is the mixer's first section (System default or Choose devices).
    const parts = () => read(`(() => { const ok = (e) => !!e && e.offsetHeight > 0; const usable = (e) => !e.closest('[inert]') && !e.closest('.smx-held') && !e.closest('.page.off');
      const p = document.querySelector('#page-audio'); const sec = [...p.querySelectorAll('.smx-sections > .smx-section')];
      return { card: ok(p.querySelector('.smx-own')), master: ok(p.querySelector('.page-head .switch')), first: sec[0].contains(p.querySelector('.smx-self')) && ok(p.querySelector('.smx-self .smx-mode')),
        self: usable(sec[0]), other: usable(sec[1]), sync: usable(p.querySelectorAll('.card-wrap > .smx-card')[0]), speakers: p.querySelectorAll('.smx-self .smx-outs .smx-out').length }; })()`);
    const skip = () => read(`[...document.querySelectorAll('#page-audio .feature-art .btn')].forEach((b) => b.click())`);
    await as('computer'); await push2({ audio: { ...state.audio, send: true, own: view() }, net: { ...state.net, transport: 'wifi' } });
    assert.deepStrictEqual(await parts(), { card: false, master: true, first: true, self: true, other: true, sync: true, speakers: 2 });
    await shot('wifi');

    // Over Bluetooth: off, nothing works; the page's switch on, this computer's speakers do and the rest waits for Wi-Fi.
    await push2({ net: { ...state.net, transport: 'ble' } });
    assert.deepStrictEqual(await parts(), { card: false, master: true, first: true, self: true, other: false, sync: false, speakers: 2 });
    await shot('bluetooth');
    await push2({ audio: { ...state.audio, send: false, receive: false } }); await skip(); await delay(150);
    assert.strictEqual(await read(`document.querySelector('#page-audio > .page-body').inert`), true);
    assert.strictEqual((await parts()).self, false);
    await shot('bluetooth-off');
    // Wi-Fi again, then nothing connected: each as before.
    await push2({ net: { ...state.net, transport: 'wifi' }, audio: { ...state.audio, send: true } });
    assert.deepStrictEqual(await parts(), { card: false, master: true, first: true, self: true, other: true, sync: true, speakers: 2 });
    state = base; await push2({ audio: { ...base.audio, send: false, receive: false, own: view() } });
    assert.deepStrictEqual(await seen(), { card: true, master: false, on: true, speakers: ['SAMSUNG (HD Audio)', 'Desk speakers'], system: true });

    // An app that can't: no card, and the page's switch stays.
    state = base; await push2({ audio: { ...base.audio, send: false, receive: false, own: null } });
    const none = await seen();
    assert.ok(!none.card && none.master, JSON.stringify(none));

    // Settings drawn as pictures (UI.pictures): every one has its drawing, one is picked, and a click picks another.
    const pics = await read(`(() => { const got = []; const p = UI.pictures([{ value: 'mirror', label: 'Mirror' }, { value: 'extend', label: 'Extend' }], (v) => got.push(v), 'Mode');
      p.set('mirror'); const [a, b] = p.el.children; b.click(); b.disabled = true; b.click();
      return [a.getAttribute('aria-checked'), b.getAttribute('aria-checked'), got.join(), p.el.querySelectorAll('svg').length]; })()`);
    assert.deepStrictEqual(pics, ['true', 'false', 'extend', 2]);
    await as('computer');
    for (const id of ['notifications', 'general', 'mac-pc', 'pc-mac', 'receive', 'share']) {
      if (!(await read(`UI.tabs.some((d) => d.id === '${id}')`))) continue;
      await go(id);
      await read(`[...document.querySelectorAll('#page-${id} .feature-art .btn')].forEach((b) => b.click())`); await delay(200);
      assert.deepStrictEqual(await read(`[...document.querySelectorAll('#page-${id} .px svg')].filter((x) => x.querySelectorAll('*').length < 2 && !x.closest('.pick').textContent.includes('None')).length`), 0, id);
      await shot('page-' + id);
    }
    assert.deepStrictEqual(errors, []);
    console.log(`own-speakers-window ${mode}: all passed`);
  } finally {
    win.destroy();
  }
}

const MODE = process.argv.find((a) => /^(windows|linux)(\/mesh)?$/.test(a)) || 'windows';
app.whenReady().then(() => testMode(MODE)).then(() => app.exit(0), (e) => { console.error(e, errors); app.exit(1); });
