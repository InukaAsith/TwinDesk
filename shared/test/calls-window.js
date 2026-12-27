// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Calls and Messages in the real Windows (or Linux) window, both modes: the one-time "Enable sound" prompt and
// the setup it opens, which way the calls' sound goes, voice chats, and a conversation archived, marked and
// deleted on the phone; Overview's ring, notification and alarm volumes.
// Run: <electron> shared/test/calls-window.js   (TWINDESK_PLATFORM=linux: Linux's; TWINDESK_SHOTS=<folder>: pictures)
'use strict';
if (!process.versions.electron) {
  console.log('calls-window: run with Electron to check the actual window');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const PLATFORM = process.env.TWINDESK_PLATFORM === 'linux' ? 'linux' : 'windows';
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-calls-window-')));
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
setTimeout(() => { console.error('calls-window timed out'); app.exit(1); }, 90000).unref();

async function testMode(mode) {
  const dir = path.join(ROOT, mode);
  const model = require(path.join(dir, 'settings.js'));
  const settings = model.normalize({ ui: { tab: 'calls', language: 'en' }, setup: { done: true } });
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
  const made = [];
  const win = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: {
    preload: path.join(dir, 'preload-app.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false,
  } });
  win.webContents.on('console-message', ({ message }) => { if (/Uncaught|render .*:|build .*:/.test(message)) errors.push(message); });
  const push = async () => { win.webContents.send('state', { ...state, ui: settings.ui }); await delay(120); };
  require(path.join(dir, 'ipc.js'))({
    settings, buildState: () => ({ ...state, ui: settings.ui }), save() {}, push, onLanguage() {}, sound: { setSpeakers() {}, apply() {} },
    phone: { assetsView: () => ({ wallpaper: '', apps: [] }) }, link: { peerOs: 'win' }, peerApps: { refresh() {} }, apps: { refresh() {} },
    hub: Object.assign(() => ({ act: (r) => { made.push(['hub', r]); } }), { bus: { onPeer() {}, on() {} } }), phoneHub: () => ({ act: (r) => { made.push(['hub', r]); } }),
  });
  const read = (code) => win.webContents.executeJavaScript(code);
  try {
    await win.loadFile(path.join(dir, 'app.html'), { query: { language: 'en' } });
    for (let i = 0; i < 100 && !(await read('!!UI.state')); i++) await delay(30);
    const shot = async (name) => { if (process.env.TWINDESK_SHOTS) { await delay(300); fs.writeFileSync(path.join(process.env.TWINDESK_SHOTS, `${mode.replace('/', '-')}-${name}.png`), (await win.webContents.capturePage()).toPNG()); } };
    const show = async (hub, more = {}) => { state = { ...state, ...more, hub: { ...state.hub, ...hub } }; await push(); };
    const did = async () => { await delay(60); return made.splice(0).filter((x) => !['send', 'seen'].includes(x[1].do)); }; // what the window asked the hub, but its own loading
    const click = async (text, root = 'document') => { const r = await read(`(() => { const b = [...${root}.querySelectorAll('button')].filter((x) => x.getClientRects().length && x.textContent.trim() === ${JSON.stringify(text)})[0]; if (!b) return false; b.click(); return true; })()`); await delay(60); return r; };
    const seen = (text) => read(`[...document.querySelectorAll('.card, .call-ask')].some((x) => x.getClientRects().length && x.innerText.includes(${JSON.stringify(text)}))`);
    const perm = { perm: 'ok', missing: [] };
    const link = { can: true, via: true, state: 'off', app: '', error: '', chats: null };
    const phone = { os: 'android', name: 'Pixel', deviceId: 'p' };
    await show({ calls: true, messages: true, connected: true, name: 'Pixel', canAudio: true, callAudio: true, callVia: 'auto', btSettings: true, perm: { calls: perm, messages: perm },
      audio: { state: 'needs-pair', message: 'Not paired', devices: [] }, link: { ...link, can: false, via: false } },
    { session: phone, peerSession: phone, link: { state: 'connected', os: 'android' }, peers: [{ ...phone, id: 'p', connected: true, active: true }], phone: { ...state.phone, connected: phone, ctl: { can: { volume: true } }, qs: { volume: 0.5, ringer: 'ring', autobright: true, vols: { ring: 0.4, notification: 0.3, alarm: 0.7 }, detail: {}, panel: {} } } });

    await read("localStorage.removeItem('td.calls.soundAsked')"); // kept from the other mode's run
    win.webContents.send('go', 'calls'); // there once a phone is
    await delay(200);
    await push();
    // The card on top: says how, its button opens the setup, and Not now puts it away for good.
    const asks = () => read('[...document.querySelectorAll(".call-ask")].filter((x) => x.getClientRects().length).length');
    await read('for (const x of document.querySelectorAll(".ti, .tw")) x.remove(); 0');
    await push();
    assert.strictEqual(await asks(), 1, 'the prompt');
    assert.ok(await seen('pair Pixel once'));
    await shot('prompt');
    await click('Set up sound');
    for (const x of ['Recommended', '1. On Pixel', '3. Confirm the code', 'Without Bluetooth', '1. Turn on wireless debugging']) assert.ok(await seen(x), x);
    assert.ok(await read('document.querySelectorAll(".call-pic").length') >= 7, 'its pictures');
    await shot('setup');
    await show({ audio: { state: 'failed', message: 'x', devices: [] } });
    await click('Back');
    assert.ok(await click('Not now'));
    await push();
    assert.strictEqual(await asks(), 0, 'not a second time');
    await read(`document.querySelector('.page:not([hidden]) .page-head .gear-btn').click()`);

    // Which way: the pick goes to the hub.
    await did();
    await read(`[...document.querySelectorAll('[aria-label="Call sound through"] button')].find((b) => b.getClientRects().length && b.textContent.includes('TwinDesk’s connection')).click()`);
    assert.deepStrictEqual(await did(), [['hub', { do: 'opt', callVia: 'link' }]]);
    // Voice chats.
    await show({ link: { ...link, chats: { busy: false, error: '', items: [{ pkg: 'com.discord', name: 'Discord' }] } } });
    assert.ok(!(await seen('1. Turn on wireless debugging')), 'set up: the step goes');
    assert.ok(await click('Sound here'));
    assert.deepStrictEqual(await did(), [['hub', { do: 'chat', a: 'here', pkg: 'com.discord' }]]);
    await click('Back');
    // A call: where its sound is, and why it couldn't come.
    const call = { state: 'offhook', name: 'Ann', number: '1', dir: 'in', since: Date.now(), can: [], pkg: '' };
    await show({ call });
    assert.ok(await click('Sound here'));
    assert.deepStrictEqual((await did()).filter((x) => x[1].do === 'audio'), [['hub', { do: 'audio', a: 'here' }]]);
    await show({ link: { ...link, state: 'failed', error: 'This phone keeps the sound of its calls to itself' } });
    assert.ok(await seen('This phone keeps the sound of its calls to itself. The call’s sound is on Pixel'));
    await show({ link: { ...link, state: 'on' } });
    assert.ok(await click('Sound on the phone'));
    await shot('call');
    await show({ call: null, link });

    // Messages: archive (here), read and delete (on the phone, asked twice).
    win.webContents.send('go', 'messages');
    await delay(150);
    win.webContents.send('hub', { t: 'sms.threads', items: [{ id: '7', name: 'Ann', addrs: ['1'], snippet: 'hi', at: 2, unread: true }, { id: '8', name: 'Bob', addrs: ['2'], snippet: 'yo', at: 1 }] });
    await delay(120);
    for (let i = 0; i < 40 && !(await read('document.querySelectorAll(".hub-side .hub-thread-name").length')); i++) await delay(50);
    const names = () => read('[...document.querySelectorAll(".hub-side .hub-thread-name")].filter((x) => x.getClientRects().length).map((x) => x.textContent)');
    assert.deepStrictEqual(await names(), ['Ann', 'Bob']);
    const openT = (n) => read(`[...document.querySelectorAll('.hub-side .hub-thread')].find((x) => x.getClientRects().length && x.textContent.includes('${n}')).click()`);
    await openT('Ann');
    await did();
    await shot('messages');
    const more = () => read("[...document.querySelectorAll('.hub-more')].find((x) => x.getClientRects().length).click()"); // the rest is in its menu
    await more();
    assert.ok(await click('Mark as read'));
    await more();
    assert.ok(await click('Delete on the phone'));
    assert.deepStrictEqual(await did(), [['hub', { do: 'text', a: 'read', id: '7' }]], 'one click deletes nothing');
    assert.ok(await click('Delete for good?'));
    assert.deepStrictEqual(await did(), [['hub', { do: 'text', a: 'delete', id: '7' }]]);
    win.webContents.send('hub', { t: 'sms.managed', a: 'delete', id: '7', ok: false, error: 'The phone didn’t allow it' });
    await delay(100);
    assert.ok(await seen('The phone didn’t allow it'));
    assert.deepStrictEqual(await names(), ['Ann', 'Bob'], 'still there when the phone refused');
    assert.ok(await click('Archive'));
    assert.deepStrictEqual(await names(), ['Archived (1)', 'Bob']);
    await openT('Archived');
    await openT('Ann');
    assert.ok(await click('Unarchive'));
    assert.deepStrictEqual(await names(), ['Ann', 'Bob']);
    await openT('Bob');
    win.webContents.send('hub', { t: 'sms.managed', a: 'delete', id: '8', ok: true });
    await delay(100);
    assert.deepStrictEqual(await names(), ['Ann']);
    await show({ link: { ...link, can: false } });
    await openT('Ann');
    await more();
    assert.ok(!(await click('Delete on the phone')), 'no way to the phone: not offered');

    // Overview: the phone's other volumes, under the arrow beside Media volume.
    win.webContents.send('go', 'overview');
    await delay(200);
    await push();
    await read("[...document.querySelectorAll('.dv-vol-more')].find((x) => x.getClientRects().length).click()");
    await delay(200);
    await push();
    for (const x of ['Ring volume', 'Notification volume', 'Alarm volume']) assert.ok(await seen(x), x);
    await shot('overview');
    assert.deepStrictEqual(errors, []);
    await read("localStorage.removeItem('td.calls.soundAsked')"); // for the other mode's run
    console.log(`calls-window ${mode}: ok`);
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
