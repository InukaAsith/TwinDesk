// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Each kind of device gets its own pages (shared/ui/ui-kinds.js): the real Windows (or Linux) window,
// both modes, with another computer, an Android phone, an iPhone and an iPad in session. Checks the
// sidebar's pages for each, that Overview and Mirroring open the kind's own version (also when the
// device changes with the page open), what each Overview shows, which way Camera starts, and that
// no page throws.
// Run: <electron> shared/test/kinds-window.js   (TWINDESK_PLATFORM=linux for Linux's pages)
'use strict';
if (!process.versions.electron) {
  console.log('kinds-window: run with Electron to check the actual pages');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const PLATFORM = process.env.TWINDESK_PLATFORM === 'linux' ? 'linux' : 'windows';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-kinds-window-'));
app.setPath('userData', temp);
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];
const watchdog = setTimeout(() => { console.error('kinds-window timed out'); app.exit(1); }, 90000);

// What each kind must and must not have in the sidebar (ids of the PC's and Linux's pages).
const EXPECT = {
  computer: {
    has: ['overview', 'mac-pc', 'pc-mac', 'cursor', 'keyboard', 'clipboard', 'files', 'audio', 'fullkvm'],
    not: ['android-overview', 'ios-overview', 'calls', 'messages', 'media', 'pfiles', 'remote', 'mirror', 'papps', 'ios-papps', 'ios-mirror', 'mount'],
  },
  android: {
    has: ['android-overview', 'calls', 'messages', 'media', 'pfiles', 'remote', 'mirror', 'papps', 'cursor', 'keyboard', 'clipboard', 'files'],
    not: ['overview', 'ios-overview', 'ios-mirror', 'ios-papps', 'ios-calls', 'ios-messages', 'mac-pc', 'apps', 'terminal', 'fullkvm'],
  },
  tv: { // TwinDesk TV (android-tv/): the screen, the sound, files, cursor and keyboard only
    has: ['tv-overview', 'files', 'audio', 'cursor', 'keyboard'],
    not: ['fullkvm', 'overview', 'android-overview', 'ios-overview', 'calls', 'messages', 'media', 'pfiles', 'remote', 'mirror', 'papps', 'clipboard', 'notifications', 'mount', 'camera', 'deck', 'drop', 'rezume', 'receive', 'apps', 'terminal'],
  },
  ios: {
    has: ['ios-overview', 'ios-mirror', 'ios-papps', 'ios-calls', 'ios-messages', 'media', 'pfiles', 'remote', 'clipboard', 'files', 'pc-mac'],
    not: ['overview', 'android-overview', 'mirror', 'papps', 'calls', 'messages', 'cursor', 'keyboard', 'mount', 'mac-pc', 'apps', 'terminal', 'fullkvm'],
  },
};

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

    for (const kind of ['computer', 'android', 'tv', 'ios']) {
      await as(kind);
      const v = await visible();
      const nav = await navShown();
      const loaded = await read('UI.tabs.map((d) => d.id)'); // Multi-device has fewer pages (no Remote, Camera, ReZume)
      for (const id of EXPECT[kind].has.filter((x) => loaded.includes(x))) assert.ok(v.includes(id) && nav.includes(id), `${mode} ${kind}: ${id} in the sidebar (${nav.join(' ')})`);
      for (const id of EXPECT[kind].not) assert.ok(!v.includes(id) && !nav.includes(id), `${mode} ${kind}: no ${id} (${nav.join(' ')})`);
      await go('overview'); // the tray's and the popups' name: the kind's own
      const ov = kind === 'computer' ? 'overview' : `${kind}-overview`;
      assert.deepStrictEqual(await open(), [ov], `${mode} ${kind}: Overview is ${ov}`);
      for (const id of v) { await go(id); assert.deepStrictEqual(await open(), [id], `${mode} ${kind}: ${id} opens`); }
    }

    // What each Overview shows.
    await as('computer'); await go('overview');
    assert.deepStrictEqual(await shownBtns('overview'), ['Ring', 'Lock', 'Sleep', 'Disconnect'], `${mode}: a computer's actions`);
    assert.ok((await text('overview')).includes('Controls'), `${mode}: a computer's controls`);
    assert.ok((await text('overview')).includes('Windows PC'));
    await as('tv'); await go('overview');
    assert.deepStrictEqual(await shownBtns('tv-overview'), ['Share screen', 'Send files', 'Disconnect'], `${mode}: a TV's actions`);
    assert.ok((await text('tv-overview')).includes('Living room TV') && (await text('tv-overview')).includes('1920 × 1080'), `${mode}: a TV's Overview`);
    assert.ok(await read(`document.querySelector('#page-tv-overview .device.tv') !== null`), `${mode}: a TV's picture`);
    await as('android'); await go('overview');
    assert.deepStrictEqual(await shownBtns('android-overview'), ['Show screen', 'Ring', 'Lock', 'Disconnect'], `${mode}: an Android phone's actions`);
    const a = await text('android-overview');
    assert.ok(a.includes('Android 15') && a.includes('Quick actions') && a.includes('ADB: ready'), `${mode}: Android's own Overview`);
    assert.ok(a.includes('code 123456') && a.includes('copied') && a.includes('Drop files here'), `${mode}: notifications, clipboard and Send files`);
    await as('ios'); await go('overview');
    assert.deepStrictEqual(await shownBtns('ios-overview'), ['Show screen', 'Ring', 'Disconnect'], `${mode}: an iPhone's actions`);
    const i = await text('ios-overview');
    assert.ok(i.includes('Apple iPhone 15, iOS 18.1'), `${mode}: iOS version`);
    assert.ok(!/Quick actions|ADB|Android|Wi-Fi Direct|hotspot/.test(i), `${mode}: nothing Android on an iPhone's Overview`);
    assert.ok(i.includes('code 123456') && i.includes('copied') && i.includes('Drop files here'), `${mode}: notifications, clipboard and Send files`);
    assert.strictEqual(await read('document.querySelector("#page-ios-overview .dv-actions .primary").disabled'), false, `${mode}: Show screen without ADB`);
    await as('ipad'); await go('overview');
    assert.ok((await text('ios-overview')).includes('iPad Air, iPadOS 18.1'), `${mode}: iPadOS`);

    // Login & UAC isn't in the sidebar with a phone; Phone unlock's button (UI.peek) opens it until another page is.
    await as('android'); await go('biounlock');
    await read("UI.peek('fullkvm'); UI.go('fullkvm')"); await delay(80); push(); await delay(80);
    assert.deepStrictEqual(await open(), ['fullkvm'], `${mode}: Login & UAC opens from Phone unlock`);
    await go('calls'); push(); await delay(80);
    assert.ok(!(await navShown()).includes('fullkvm'), `${mode}: and is gone after`);

    // The backups are in the pages' settings: contacts in Calls, texts and calls in Messages.
    state = session('android');
    state.hub = { ...base.hub, connected: true, supported: true, calls: true, messages: true, name: 'Pixel', perm: { calls: { ok: true, missing: [] }, messages: { ok: true, missing: [] } }, contacts: { loaded: true, auto: false, last: null, folder: 'TwinDesk' } };
    push(); await delay(120);
    const seen = (id, label) => read(`[...document.querySelectorAll('#page-${id} .row .label')].some((l) => l.textContent === '${label}' && l.getClientRects().length > 0)`);
    for (const [id, label] of [['calls', 'Back up contacts'], ['messages', 'Back up texts and calls']]) {
      await go(id); await delay(120);
      assert.strictEqual(await seen(id, label), false, `${mode}: ${label} isn't on the page itself`);
      await read(`document.querySelector('#page-${id} .page-head .gear-btn').click()`); await delay(80);
      assert.strictEqual(await seen(id, label), true, `${mode}: ${label} is in its settings`);
    }
    state = session('android'); push(); await delay(120);

    // Clear All on Notifications and Clipboard reaches the app (#543).
    await as('computer');
    for (const id of ['notifications', 'clipboard']) {
      await go(id);
      assert.strictEqual(await read(`(() => { const b = document.querySelector('#page-${id} .feed-clear'); b.click(); return b.title; })()`), 'Clear All');
      await delay(80);
    }
    assert.deepStrictEqual(cleared, ['notifs', 'clip'], `${mode}: Clear All`);

    // The page that's open follows the device: Android's Mirroring, then an iPad: the iPad's.
    await as('android'); await go('mirror');
    assert.deepStrictEqual(await open(), ['mirror']);
    await as('ipad');
    assert.deepStrictEqual(await open(), ['ios-mirror'], `${mode}: Mirroring follows the device`);
    const m = await text('ios-mirror');
    assert.ok(m.includes('Start Broadcast') && m.includes('AirPlay') && !/ADB|Full \(ADB\)|wireless debugging/.test(m), `${mode}: the iPad's Mirroring`);
    await as('android');
    assert.deepStrictEqual(await open(), ['mirror'], `${mode}: and back`);
    await go('cursor'); await as('ios');
    assert.deepStrictEqual(await open(), ['ios-overview'], `${mode}: a page the iPhone has no version of: its Overview`);

    // This computer's apps on the phone (shared/ui/ui-apps-share.js): above an Android phone's apps, an iPad's
    // own page; not on Remote. Its options come with the switch; an app switched off is saved as hidden.
    const inPage = (id, code) => read(`((page) => { const row = (l) => [...page.querySelectorAll('.row')].find((r) => r.querySelector('.label').textContent === l); const shown = (l) => { const r = row(l); return !!r && r.getClientRects().length > 0; }; return ${code}; })(document.getElementById('page-${id}'))`);
    const sharing = (kind, on) => { state = session(kind); state.pcApps = { ...settings.pcApps, ...({}), allow: on, hidden: settings.pcApps.hidden, open: 2, sent: 2 }; push(); return delay(120); };
    for (const [kind, id] of [['ipad', 'ios-papps'], ['android', 'papps']]) {
      const title = kind === 'ipad' ? 'My iPad' : 'Pixel';
      await sharing(kind, false); await go('papps');
      assert.deepStrictEqual(await open(), [id], `${mode} ${kind}: its Apps page`);
      const label = (await inPage(id, `[...page.querySelectorAll('.row .label')].map((l) => l.textContent).find((l) => l.includes('apps on'))`)) || '';
      assert.ok(/^Open This (PC|Mac)’s apps on /.test(label) && !label.includes('{'), `${mode} ${kind}: the switch (${label})`);
      assert.strictEqual(await inPage(id, `shown('Apps it can open') || shown('Open there now')`), false, `${mode} ${kind}: off, only the switch`);
      await sharing(kind, true);
      if (kind === 'android') {
        assert.strictEqual(await inPage(id, `shown('Apps it can open')`), false, `${mode}: its own apps come first`);
        await inPage(id, `[...page.querySelectorAll('button')].find((b) => b.textContent === 'Options').click()`); await delay(60);
      }
      assert.ok(await inPage(id, `shown('Apps it can open') && shown('Picture quality') && row('Open there now').textContent.includes('2 open on ${title}')`), `${mode} ${kind}: its options (${await inPage(id, 'page.innerText')})`);
      settings.pcApps.hidden = []; await sharing(kind, true);
      await inPage(id, `row('Apps it can open').querySelector('button').click()`); await delay(120);
      assert.deepStrictEqual(await inPage(id, `[...page.querySelectorAll('.papps-list .row .label')].map((l) => l.textContent).filter((l) => /^(Notes|Secrets)$/.test(l))`), ['Notes', 'Secrets'], `${mode} ${kind}: this computer's apps`);
      if (process.env.SHOTS) { await read(`[...document.body.children].filter((e) => e.getClientRects().length && getComputedStyle(e).position === 'fixed' && e.querySelector('button') && /Skip|Not now/.test(e.textContent)).forEach((e) => e.remove())`); await delay(500); fs.writeFileSync(path.join(process.env.SHOTS, `${mode.replace('/', '-')}-${kind}-share.png`), (await win.webContents.capturePage()).toPNG()); }
      await inPage(id, `row('Secrets').querySelector('input, button, [role=switch]').click()`); await delay(120);
      assert.deepStrictEqual(settings.pcApps.hidden, ['secrets'], `${mode} ${kind}: hidden`);
      await sharing(kind, true);
      assert.match(await inPage(id, `row('Apps it can open').textContent`), /1 hidden, on every device/);
      await inPage(id, `row('Secrets').querySelector('input, button, [role=switch]').click()`); await delay(120);
      assert.deepStrictEqual(settings.pcApps.hidden, [], `${mode} ${kind}: and back`);
    }
    if ((await read('UI.tabs.map((d) => d.id)')).includes('remote')) assert.ok(!(await text('remote')).includes('apps on'), `${mode}: not on Remote any more`);

    // Other phones nearby: folded into a line under the device in use; Multi-device shows them all, and folds those that are away.
    state = session('ipad');
    state.phone.nearby = [...state.phone.nearby, { id: 'n1', name: 'Near One', os: 'android' }, { id: 'n2', name: 'Near Two', os: 'android' }];
    push(); await delay(120);
    const near = await read(`(() => { const on = (e) => !!e && e.getClientRects().length > 0; return { tiles: [...document.querySelectorAll('#phones .phone-tile')].filter(on).map((b) => b.querySelector('.phone-name').textContent), line: on(document.getElementById('focus-more')) }; })()`);
    assert.deepStrictEqual([near.tiles, near.line], mode.endsWith('mesh') ? [['My iPad', 'Near One', 'Near Two'], false] : [['My iPad'], true], `${mode}: the others in a line; Multi-device's as tiles`);

    // A phone nearby whose screen also comes through a USB cable of the mesh: a click connects it, a right-click opens that screen.
    if (mode.endsWith('mesh')) {
      const did = [];
      for (const c of ['connectPhone', 'iosScreen']) { ipcMain.removeHandler(c); ipcMain.handle(c, (_e, id) => { did.push(`${c} ${id}`); }); }
      const press = (type) => read(`(() => { const b = document.querySelector('#phones .phone-tile[data-id="ip"]'); return !b.dispatchEvent(new MouseEvent('${type}', { bubbles: true, cancelable: true })); })()`);
      state = { ...base, phone: { ...base.phone, nearby: [{ id: 'ip', name: 'iPhone', os: 'ios' }] } };
      push(); await delay(120);
      await press('contextmenu'); await delay(50);
      assert.deepStrictEqual(did, [], `${mode}: no cable: a right-click does nothing`);
      state = { ...state, iosScreens: [{ id: 'ip', name: 'iPhone', os: 'ios' }] };
      push(); await delay(120);
      await press('contextmenu'); await delay(50);
      assert.deepStrictEqual(did.splice(0), ['iosScreen ip'], `${mode}: the cable plugged in: a right-click opens its screen`);
      await press('click'); await delay(50);
      assert.deepStrictEqual(did, ['connectPhone ip'], `${mode}: and a click connects`);
    }

    // Camera: an iPhone shares its own (camshare.js, as a computer does); an Android phone's goes
    // through wireless debugging. The PC and Linux used to send an iPhone's through ADB.
    if ((await read('UI.tabs.map((d) => d.id)')).includes('camera')) {
      const spy = `(() => { window.__cam = []; UI.api = { ...UI.api, camera: (m) => { __cam.push(['camera', m.do]); return Promise.resolve(); }, phoneCamera: (on) => { __cam.push(['phoneCamera', on]); return Promise.resolve(); } }; return 1; })()`;
      const startBtn = `[...document.querySelectorAll('#page-camera button')].find((b) => b.textContent === 'Start')`;
      for (const kind of ['ios', 'ipad']) {
        state = session(kind);
        state.camera = { on: true, connected: true, peerShares: true, sources: [{ id: 'ph', name: 'My iPhone', os: 'ios' }] }; // sources: Multi-device's (shared/cam-multi.js)
        state.phone.bridge = { state: 'off', windows: [] }; // no wireless debugging: it isn't needed
        push(); await delay(120); await go('camera');
        const c = await text('camera');
        assert.ok(!/wireless debugging/i.test(c), `${mode} ${kind}: its camera needs no wireless debugging (${c.slice(0, 200)})`);
        assert.strictEqual(await read(`${startBtn}.disabled`), false, `${mode} ${kind}: Start can be pressed`);
        await read(spy);
        await read(`${startBtn}.click()`);
        assert.deepStrictEqual(await read('__cam'), [['camera', 'view']], `${mode} ${kind}: Start asks for its camera as a computer's, not through ADB`);
      }
      state = session('android');
      state.camera = { on: true, connected: false };
      state.phone.bridge = { state: 'off', windows: [] };
      push(); await delay(120); await go('camera');
      assert.ok(/wireless debugging/i.test(await text('camera')), `${mode}: an Android phone's camera still needs wireless debugging`);
      state.phone.bridge = { state: 'ready', windows: [] };
      push(); await delay(120);
      await read(spy);
      await read(`${startBtn}.click()`);
      assert.deepStrictEqual(await read('__cam'), [['phoneCamera', true]], `${mode}: an Android phone's camera starts through ADB`);
    }
    if (mode.endsWith('mesh')) { // the iPad's tile is a phone's, not a computer's
      await as('ipad');
      assert.strictEqual(await read('document.querySelector("#phones .phone-tile.computer") === null'), true, `${mode}: the iPad's tile is a phone's`);
    }
    assert.deepStrictEqual(errors, [], 'no page throws');
    console.log(`kinds-window ${mode}: computer, Android, TV, iPhone and iPad pages passed`);
  } finally {
    win.destroy();
    ipcMain.removeAllListeners();
    for (const channel of [...((ipcMain._invokeHandlers && ipcMain._invokeHandlers.keys()) || [])]) ipcMain.removeHandler(channel); // every handler, the shared modules' too
  }
}

app.whenReady().then(async () => {
  try {
    await testMode(PLATFORM);
    await testMode(PLATFORM + '/mesh');
    clearTimeout(watchdog);
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
