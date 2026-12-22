// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Keyboard › Key presets in Multi-device, end to end: the real Windows window with Multi-device on and
// its real kvm.js, driven over real loopback sockets by two other computers (a Mac and a Linux one).
// The helper only records, so nothing is typed on this computer.
// Run: <electron> shared/test/key-presets-window.js   (TWINDESK_SHOTS=<folder> also saves pictures)
'use strict';
if (!process.versions.electron) {
  console.log('key-presets-window: run with Electron to check the actual page');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const DIR = path.join(ROOT, 'windows', 'mesh');
const at = (name) => require(path.join(DIR, name));
const P = require('../protocol.js');
const T = P.T;
const { close, waitFor, pair, memoryStorage } = at('test/lib/mesh.js');
const { loadTestCert } = at('test/lib/testcert.js');
const SHOTS = process.env.TWINDESK_SHOTS;
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-key-presets-')));
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const watchdog = setTimeout(() => { console.error('key-presets-window timed out'); app.exit(1); }, 60000);

async function hubNode(name) {
  const cert = loadTestCert();
  const id = crypto.randomUUID();
  const server = new (at('server.js').Server)({ pfx: cert.pfx, passphrase: cert.passphrase, port: 0 });
  await new Promise((resolve) => server.once('listening', resolve));
  const storage = memoryStorage();
  const pairing = new (at('hostpair.js').Pairing)(server, { id, name, fp: cert.fp }, { storage });
  const links = new (at('links.js').LinkManager)({ device: { id, name }, storage, hostPairing: pairing });
  links.bindServer(server);
  const mesh = new (require('../mesh.js').Mesh)({ selfId: id });
  return { name, id, fp: cert.fp, port: server.port, server, pairing, links, mesh, hub: new (at('hub.js').Hub)({ device: { id, name }, links, server, pairing, mesh }) };
}

async function run() {
  const [pc, mac, tux] = await Promise.all(['Desk PC', 'MacBook Pro', 'Workstation'].map(hubNode));
  await pair(pc, mac);
  await pair(pc, tux);
  await waitFor(() => [mac, tux].every((n) => n.hub.sessions.get(pc.id)?.connected && pc.hub.sessions.get(n.id)?.connected), 'both linked');
  const OS = { [mac.id]: 'mac', [tux.id]: 'linux' }; // the test nodes all say Windows

  const settings = at('settings.js').normalize({ kvm: { mouse: true, keyboard: true }, ui: { tab: 'keyboard', language: 'en', theme: 'light' }, setup: { done: true } });
  const helper = Object.assign(new EventEmitter(), { running: true, error: '', injected: [], stop() {}, request: async () => ({}), send(name, args) { if (name === 'inject') this.injected.push(args.ev); } });
  let push = () => {};
  const layoutSync = new (at('layout-sync.js'))({ bus: pc.hub.bus, mesh: pc.mesh, selfId: pc.id, storage: { get: () => settings.layout, set: (l) => { settings.layout = l; } }, knownIds: () => pc.hub.peers().map((p) => p.id), onChange() {} });
  const kvm = new (at('kvm.js'))({ hub: pc.hub, layoutSync, helper, settings, clip: { sendIfChanged: () => true }, fileDrop: { prepareDrag: () => null, beginDrag() {}, cancelRelease() {} }, fileRecv: { onRelease() {} }, dragRecv: null, save() {}, onChange: () => push() });
  kvm._peerOs = (id) => OS[id];

  let selected = mac.id;
  const buildState = () => {
    const peers = [mac, tux].map((n) => ({ id: n.id, name: n.name, os: OS[n.id], connected: true, state: 'connected', selected: n.id === selected, rtt: 2 }));
    const peer = peers.find((p) => p.selected);
    return {
      ...settings, device: { id: pc.id, name: pc.name }, peer, peers, session: { ...peer, role: 'guest' }, link: { state: 'connected', macName: peer.name, rtt: 2 },
      paired: null, guests: [], found: [], addresses: ['192.0.2.10'], discovery: { on: true }, stream: {}, wake: { peers: {} }, input: kvm.mode, kvmState: { ...kvm.view(), helper: '' },
      clipboard: { ...settings.clipboard, history: [] }, camera: { on: false }, vcam: {}, pcApps: {}, apps: { list: [] },
      pcScreen: { ...settings.pcScreen, mode: 'off', monitors: [], extendPx: [1920, 1080], mac: { accept: false }, vdd: { checked: true, installed: true } },
      terminal: { ...settings.terminal, server: {} }, files: { ...settings.files, received: '', smb: {}, incoming: [], drag: {}, clip: {} }, notifs: { ...settings.notifs, history: [], apps: [] },
      phone: { nearby: [], assets: 0, settings: settings.phone }, setup: { missing: [], show: false }, net: { ...settings.net, radio: 'on' }, web: { cfg: { ...settings.web }, devices: [] },
      hub: { ...settings.hub, connected: false }, about: { app: { name: 'TwinDesk', version: '3.3.5' }, pc: {} }, updates: {}, mesh: { selectedId: selected },
    };
  };
  const win = new BrowserWindow({ show: false, width: 1120, height: 900, webPreferences: { preload: path.join(DIR, 'preload-app.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
  win.webContents.isFocused = () => true; // offscreen: the recorder listens only while the window has the focus
  const errors = [];
  win.webContents.on('console-message', ({ message }) => { if (/Uncaught|render .*:|build .*:/.test(message)) errors.push(message); });
  push = () => { if (!win.isDestroyed()) win.webContents.send('state', buildState()); };
  at('ipc.js')({
    settings, buildState, save() {}, push: () => push(), onLanguage() {}, kvm, layoutSync, phone: { assetsView: () => ({ wallpaper: '', apps: [] }) }, link: { peerOs: 'mac' }, sound: { setSpeakers() {} }, peerApps: { refresh() {} }, apps: { refresh() {} },
    hub: Object.assign(() => ({ act() {} }), { bus: { onPeer() {}, on() {} } }), phoneHub: () => ({ act() {} }),
  });
  await win.loadFile(path.join(DIR, 'app.html'), { query: { language: 'en' } });
  const read = (code) => win.webContents.executeJavaScript(code);
  await waitFor(() => read('!!(window.UI && UI.state && document.querySelector(".kp-host"))'), 'the Keyboard page');
  win.webContents.send('go', 'keyboard');
  const HOST = 'document.querySelector(".kp-host")';
  const text = () => read(`${HOST}.innerText`);
  const click = async (sel) => { await read(`(() => { const b = ${HOST}.querySelector(${JSON.stringify(sel)}); if (!b) throw new Error('no ' + ${JSON.stringify(sel)}); b.focus(); b.click(); })()`); await delay(120); };
  const set = async (sel, value) => { await read(`(() => { const e = ${HOST}.querySelector(${JSON.stringify(sel)}); e.focus(); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`); await delay(120); };
  const shot = async (name) => {
    if (!SHOTS) return;
    await read(`${HOST}.scrollIntoView({ block: 'start' })`);
    await delay(600);
    win.webContents.invalidate(); // offscreen: a fresh frame, not the last one painted
    await new Promise((resolve) => win.webContents.once('paint', resolve));
    fs.writeFileSync(path.join(SHOTS, name + '.png'), (await win.webContents.capturePage()).toPNG());
  };

  // Another computer drives this one and types.
  let route = 0;
  let driver = null;
  const drive = async (n) => {
    if (driver) { driver.hub.bus.send(pc.id, { t: T.KVM_RELEASE, route }); await waitFor(() => kvm.mode === 'home', 'home again'); }
    driver = n;
    n.hub.bus.send(pc.id, { t: T.KVM_TAKE, route: ++route, side: 'left', offset: 0.5, mouse: true, keyboard: true });
    await waitFor(() => kvm.mode === 'driven' && kvm.partner === n.id, `${n.name} drives`);
  };
  const type = async (...codes) => {
    helper.injected.length = 0;
    for (const code of codes) driver.hub.bus.send(pc.id, { t: T.K_KEY_DOWN, code });
    for (const code of codes.slice().reverse()) driver.hub.bus.send(pc.id, { t: T.K_KEY_UP, code });
    await delay(200);
    return helper.injected.filter((e) => e.t === T.K_KEY_DOWN).map((e) => e.code);
  };
  const log = (who, keys, out) => console.log(`${who} ${keys} -> ${out.join(' + ') || '(nothing)'}`);

  try {
    assert.ok(!(await read(`${HOST}.hidden`)), 'shown in Multi-device');
    await shot('1-keyboard-page');

    // A preset made from the page: F8 captures a region, recorded from the Mac's own keyboard
    await click('[data-act=create]');
    await set('#td-name', 'Writing');
    await click('[data-act=store]');
    await click('[data-pane=actions]');
    await click('[data-act=add]');
    await drive(mac);
    await click('[data-act=record]');
    assert.deepStrictEqual(await type('F8'), [], 'recorded, not typed here');
    await read(`${HOST}.querySelector('[data-item=shot]')?.scrollIntoView({ block: 'nearest' })`);
    await click('[data-act=action][data-item=shot]');
    await shot('2-add-mapping');
    await click('[data-act=save-rule]');
    await click('[data-act=add]');
    await click('[data-act=record]');
    await type('ControlLeft', 'ShiftLeft', 'KeyV');
    await click('[data-act=action][data-item=paste]');
    await click('[data-act=save-rule]');
    const saved = settings.keys.presets.profiles.find((p) => p.name === 'Writing');
    assert.ok(saved, 'saved');
    for (const rule of [['F8', 'shot'], ['Control+Shift+V', 'paste']]) assert.ok(saved.rules.some((r) => String(r) === String(rule)), 'rule ' + rule + ' in ' + JSON.stringify(saved.rules));

    if (settings.keys.presets.active !== saved.id) {
      const before = await type('F8');
      assert.deepStrictEqual(before, ['F8'], 'only looked at: F8 is F8');
      log('MacBook Pro', 'F8, preset not in use', before);
      await click('[data-act=apply]');
    }
    assert.strictEqual(settings.keys.presets.active, saved.id, 'in use');
    assert.match(await text(), /every computer that types here.*MacBook Pro/s);
    await shot('3-preset');

    // Try keys: pressed on the Mac, shown here and typed nowhere
    await click('[data-act=test]');
    assert.deepStrictEqual(await type('ControlLeft', 'ShiftLeft', 'KeyV'), []);
    assert.match(await read(`${HOST}.querySelector('.td-test-output').innerText`), /Paste/);
    await shot('4-try-keys');
    await click('[data-act=back]');

    // For real, from both computers
    for (const n of [mac, tux]) {
      await drive(n);
      const f8 = await type('F8');
      log(n.name, 'F8', f8);
      assert.deepStrictEqual([...f8].sort(), ['KeyS', 'MetaLeft', 'ShiftLeft'], n.name + ': Windows’ region capture');
      const meta = await type('MetaLeft', 'KeyC');
      log(n.name, 'MetaLeft + C', meta);
      assert.deepStrictEqual(meta, [n === mac ? 'ControlLeft' : 'MetaLeft', 'KeyC'], n.name + ': its own Ctrl/Command swap');
    }

    // The other computer selected: the page names its keys
    selected = tux.id;
    push();
    await delay(200);
    assert.match(await text(), /named as on Workstation/);
    await click('[data-pane=mods]');
    await shot('5-linux-selected');
    assert.deepStrictEqual(errors, [], 'no page throws');
    console.log('key-presets-window: passed');
  } finally {
    kvm.home?.();
    win.destroy();
    close(pc, mac, tux);
  }
}

app.whenReady().then(run).then(() => { clearTimeout(watchdog); app.exit(0); }, (e) => { console.error(e); app.exit(1); });
