// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The real General page and the real Plugins window (docs/plugins.md), with a made-up store: no network, no helpers,
// a profile of its own. Run: windows/node_modules/electron/dist/electron.exe shared/test/plugins-window.js
// TWINDESK_MODE=windows | windows/mesh | linux | linux/mesh; TWINDESK_SHOTS=<folder>: pictures.
'use strict';
if (!process.versions.electron) {
  console.log('plugins-window: run with Electron');
  return;
}
const { app, BrowserWindow, ipcMain, protocol } = require('electron');
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '../..');
const MODE = process.env.TWINDESK_MODE || 'windows';
const LANG = process.env.TWINDESK_LANG || 'en';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-plugins-window-'));
app.setPath('userData', temp);
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const watchdog = setTimeout(() => { console.error('plugins-window: timed out'); app.exit(1); }, 55000);
const until = async (fn, what) => { for (let i = 0; i < 160; i++) { const v = await fn(); if (v) return v; await delay(50); } throw new Error('never: ' + what); };

const crc = zlib.crc32;
function zip(list) {
  const parts = [], dirs = [];
  let at = 0;
  for (const [name, text] of Object.entries(list)) {
    const n = Buffer.from(name), d = Buffer.from(text), l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt32LE(crc(d), 14); l.writeUInt32LE(d.length, 18); l.writeUInt32LE(d.length, 22); l.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt32LE(crc(d), 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(l, n, d); dirs.push(c, n); at += 30 + n.length + d.length;
  }
  const dir = Buffer.concat(dirs), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(parts.length / 3, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, e]);
}
const demo = (version, needs) => zip({
  'twindesk-plugin.json': JSON.stringify({ id: 'demo', name: 'Demo', version, description: 'A made-up plugin <b>for</b> the test.', author: 'Someone', needs, page: { title: 'Demo page', html: 'ui/index.html' }, settings: [{ key: 'loud', type: 'bool', label: 'Loud', default: false }, { key: 'pace', type: 'choice', label: 'Pace', options: [{ value: 'slow' }, { value: 'fast' }] }] }),
  'main.js': `exports.activate = (ctx) => { let n = 0; ctx.state(() => ({ n, v: '${version}' })); ctx.handle('add', () => { n += 1; ctx.refresh(); return n; }); ctx.page(() => [{ rows: [{ label: 'Count', value: n }, { label: 'More', button: { label: 'Add', op: 'add' } }] }]); };`,
  'ui/index.html': '<!doctype html><meta charset="utf-8"><title>x</title><p id="s"></p><script src="page.js"></script>',
  'ui/page.js': "TwinDesk.onState((s) => { document.getElementById('s').textContent = s.v + ':' + s.n; });",
});
const NIGHT = { id: 'night', name: 'Night', radius: 14, accents: [{ id: 'peach', name: 'Peach', light: '#b0561f', dark: '#ffccab' }], colors: ['#b5ead7', '#ffcdb2', '#cdb4f6'], light: { background: '#f6f6f4', card: '#ffffff', text: '#1d1d1f', accent: '#1f7a55' }, dark: { background: '#151517', card: '#202023', text: '#f4f4f5', accent: '#b5ead7' } };
const theme = zip({ 'twindesk-plugin.json': JSON.stringify({ id: 'nights', name: 'Nights', version: '1.0.0', description: 'A made-up theme.', author: 'Someone', contributes: { themes: [NIGHT] } }) });
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
process.env.TWINDESK_PLUGIN_STORE = 'https://store.test/';
process.env.TWINDESK_PLUGIN_KEY = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
const web = {};
let asked = 0;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const SVG = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9" fill="#f60"/></svg>').toString('base64');
const PAGE = { // what the store says of Demo: one picture is as listed, one was changed since
  icon: SVG, about: '**In short**\n\n## What you get\n\n- `One` <img src=x onerror=alert(1)>\n  and more\n- [Two](https://example.test/two) [bad](javascript:alert(1))\n\n| | |\n|---|---|\n| a | b |',
  pictures: [{ file: 'media/demo/one.png', text: 'The first', sha256: crypto.createHash('sha256').update(PNG).digest('hex') }, { file: 'media/demo/two.png', text: 'Changed', sha256: '0'.repeat(64) }, { file: '../../secret.png', text: 'Outside', sha256: '0'.repeat(64) }],
};
web['https://store.test/media/demo/one.png'] = PNG;
web['https://store.test/media/demo/two.png'] = PNG;
function publish(list) {
  const versions = list.map(([version, needs]) => { const b = demo(version, needs); web[`https://store.test/${version}`] = b; return { version, needs, notes: 'What is new', date: '2026-12-20', files: [{ os: 'any', arch: 'any', url: `https://store.test/${version}`, sha256: crypto.createHash('sha256').update(b).digest('hex'), size: b.length }] }; });
  web['https://store.test/nights'] = theme;
  const nights = { id: 'nights', name: 'Nights', description: 'A made-up theme.', author: 'Someone', license: 'GPL-3.0', theme: true, versions: [{ version: '1.0.0', needs: [], files: [{ os: 'any', arch: 'any', url: 'https://store.test/nights', sha256: crypto.createHash('sha256').update(theme).digest('hex'), size: theme.length }] }] };
  const text = JSON.stringify({ format: 1, serial: list.length, plugins: [nights, { id: 'demo', featured: true, downloads: 1234, name: 'Demo', description: 'A made-up plugin <b>for</b> the test.', author: 'Someone', license: 'GPL-3.0', ...PAGE, versions }, { id: 'later', name: 'Later', versions: [{ version: '1.0.0', twindesk: '>=99.0.0', files: versions[0].files }] }] });
  web['https://store.test/releases?per_page=100&page=1'] = Buffer.from(JSON.stringify([{ tag_name: 'demo-1.0.0', assets: [{ download_count: 9000 }] }, { tag_name: 'demo-0.9.0', assets: [{ download_count: 900 }] }, { tag_name: 'x', assets: 1 }]));
  web['https://store.test/index.json'] = Buffer.from(text);
  web['https://store.test/index.json.sig'] = Buffer.from(crypto.sign(null, Buffer.from(text), privateKey).toString('base64'));
}

async function run() {
  protocol.handle('https', (r) => { asked += 1; const b = web[r.url]; return new Response(b || '', { status: b ? 200 : 404 }); });
  publish([['1.0.0', ['peer', 'screen', 'input']]]);
  const mesh = MODE.endsWith('/mesh');
  const dir = path.join(ROOT, MODE);
  const Mods = require('../modules.js');
  const settings = require(path.join(dir, 'settings.js')).normalize({ ui: { tab: 'general' }, setup: { done: true }, camera: { on: true } });
  let atStart = [];
  let main = null;
  const s = settings;
  const state = () => ({
    ...s, device: { id: 'local', name: 'This PC' }, peer: null, link: { state: 'idle' }, paired: null, guests: [], found: [], addresses: ['192.0.2.10'], discovery: { on: true }, stream: {}, wake: { peers: {} }, input: 'home', kvmState: { helper: '' },
    clipboard: { ...s.clipboard, history: [] }, vcam: {}, pcScreen: { ...s.pcScreen, mode: 'off', monitors: [], extendPx: [1920, 1080], mac: { accept: false }, vdd: { checked: true, installed: true } }, pcApps: {}, apps: { list: [] },
    terminal: { ...s.terminal, server: {} }, files: { ...s.files, received: '', smb: {}, incoming: [], drag: {}, clip: {} }, notifs: { ...s.notifs, history: [], apps: [] }, phone: { nearby: [], assets: 0, settings: s.phone },
    setup: { missing: [], show: false }, net: { ...s.net, radio: 'on' }, hub: { ...s.hub, connected: false }, about: { app: { name: 'TwinDesk', version: '3.3.5' }, pc: {} }, updates: {}, mesh: {}, peers: [],
    modules: Mods.view(s.modules, atStart), look: require('../look.js').view(s.ui),
  });
  const push = () => { if (main && !main.isDestroyed()) main.webContents.send('state', state()); };
  const { calls } = require(path.join(dir, 'ipc.js'))({ settings, buildState: state, save() {}, push, onLanguage() {}, phone: { assetsView: () => ({ wallpaper: '', apps: [] }) }, link: { peerOs: 'win' }, peerApps: { refresh() {} }, apps: { refresh() {} }, hub: () => ({ act() {} }), phoneHub: () => ({ act() {} }), sound: {}, audio: {} });
  const errors = [];
  app.on('web-contents-created', (_e, w) => w.on('console-message', (m) => { if (m.level === 'error' || /Uncaught/.test(m.message)) errors.push(m.message); }));
  // A Mac and, in Multi-device, a phone too: only computers run plugins.
  const near = [{ id: 'mac1', name: 'MacBook <i>Air</i>', os: 'mac' }, ...(mesh ? [{ id: 'phone1', name: 'Phone', os: 'android' }] : [])];
  const bus = { connectedIds: () => near.map((d) => d.id), on() {}, onPeer() {}, send: () => true };
  const manager = require('../plugins-app.js').start({
    system: MODE.startsWith('linux') ? 'linux' : 'win', modules: () => Mods.view(settings.modules, atStart), language: () => LANG, id: () => 'local', name: () => 'This PC', updates: () => true, deps: () => ({ settings, actions: calls }), log: (m) => { if (process.env.TWINDESK_VERBOSE) console.log(m); },
    ...(mesh ? { hub: { bus, peers: () => near } } : { link: { current: { deviceId: 'mac1', name: near[0].name, os: 'mac' }, on() {}, send() {} } }),
  }, () => main);
  assert.ok(manager);
  await delay(100);
  assert.ok(![...Object.keys(require.cache)].some((f) => /plugin-(host|store|model)\.js$/.test(f)), 'nothing of plugins is loaded at start');
  assert.strictEqual(asked, 0, 'nothing asked of the store at start');

  const loadMain = async () => {
    main = new BrowserWindow({ show: false, width: 1000, height: 850, webPreferences: { preload: path.join(dir, 'preload-app.js'), sandbox: true, contextIsolation: true, offscreen: true, backgroundThrottling: false } });
    await main.loadFile(path.join(dir, 'app.html'), { query: { language: LANG, off: atStart.join(',') } });
    await until(() => main.webContents.executeJavaScript('!!UI.state'), 'the main window');
    main.webContents.send('go', 'general');
    await delay(150);
  };
  await loadMain();
  const shot = async (w, name) => { if (!process.env.TWINDESK_SHOTS) return; fs.mkdirSync(process.env.TWINDESK_SHOTS, { recursive: true }); await delay(250); fs.writeFileSync(path.join(process.env.TWINDESK_SHOTS, `${MODE.replace('/', '-')}-${LANG}-${name}.png`), (await w.webContents.capturePage()).toPNG()); };
  const inMain = (code) => main.webContents.executeJavaScript(code);
  const t = require('../i18n.js').create(LANG).t;

  // General › Plugins & Modules › Open
  assert.ok(await inMain(`(() => { const r = [...document.querySelectorAll('#page-general .row')].find((x) => x.textContent.includes(${JSON.stringify(t('Turn features off or uninstall the ones you don’t use, and add more from the plugin store. A feature that’s off isn’t loaded at all.'))})); if (!r) return false; r.scrollIntoView(); [...r.querySelectorAll('button')].pop().click(); return true; })()`), 'General has Plugins & Modules');
  await shot(main, '0-general');
  const win = await until(() => BrowserWindow.getAllWindows().find((w) => w !== main), 'the Plugins window');
  const js = (code) => win.webContents.executeJavaScript(code);
  const text = () => js("document.getElementById('list').innerText + '\\n' + document.getElementById('bar').innerText");
  await until(async () => (await js("document.readyState === 'complete' && document.querySelectorAll('[data-key]').length")) > 5, 'its list');
  const press = (key) => until(() => js(`(() => { const b = [...document.querySelectorAll('[data-key]')].find((x) => x.dataset.key === ${JSON.stringify(key)}); if (!b || b.disabled) return false; b.click(); return true; })()`), key);
  const yes = async () => { const l = await until(() => js("(() => { const d = document.querySelector('dialog[open]'); return d && d.innerText; })()"), 'a question'); await js("document.querySelector('dialog .primary').click()"); return l; };
  const has = (key) => js(`[...document.querySelectorAll('[data-key]')].some((x) => x.dataset.key === ${JSON.stringify(key)})`);

  // Browse is first, then Installed, then Updates; every feature has its icon.
  assert.deepStrictEqual(await js("[...document.querySelectorAll('#tabs [data-key]')].map((b) => [b.dataset.key, b.getAttribute('aria-selected')].join())"), ['tab:browse,true', 'tab:themes,false', 'tab:installed,false', 'tab:updates,false']);
  await press('tab:installed');
  await until(() => js("document.querySelectorAll('.app-icon.tile svg').length > 20"), 'the features’ icons');
  assert.deepStrictEqual(await js("[...document.querySelectorAll('.row')].filter((r) => r.querySelector('[data-key^=\"on:\"]') && !r.querySelector('.app-icon svg path[d*=\"M\"]')).map((r) => r.innerText)"), [], 'none without one');

  // The features that come with TwinDesk: basic ones aren't there to uninstall, the Professional page is.
  await shot(win, '1-installed');
  for (const id of ['cursor', 'keyboard', 'home', 'multi']) assert.ok(!(await has('rm:' + id)), `${id} can’t be uninstalled`);
  // …but switched off and on here, now that General has no list of its own.
  assert.strictEqual(await has('on:multi'), !mesh, 'Multi-device stays on in Multi-device');
  assert.strictEqual(await js("window.plugins.act({ do: 'feature', id: 'cursor', on: false, gone: true }).then((r) => r.ok)"), false);
  await press('on:cursor');
  await until(() => settings.modules.off.includes('cursor'), 'the cursor off');
  assert.ok(!(settings.modules.gone || []).includes('cursor'));
  assert.ok(await until(() => inMain("[...document.querySelectorAll('#page-general .mod-restart')].some((x) => !x.hidden)"), 'General says a restart is needed'));
  await press('on:cursor');
  await until(() => !settings.modules.off.includes('cursor'), 'and on');
  const pro = fs.existsSync(path.join(ROOT, 'shared/fullkvm/svc-link.js'));
  assert.strictEqual(await has('rm:fullkvm'), !pro, 'Login & UAC: uninstalled in the standard edition only');
  for (const id of ['iossign', 'clipboard']) assert.ok(await has('rm:' + id), id);

  // Uninstall one, restart, install it again.
  await press('rm:iossign'); await yes();
  await until(() => (settings.modules.gone || []).includes('iossign'), 'uninstalled');
  assert.ok(settings.modules.off.includes('iossign'));
  await until(async () => !(await has('rm:iossign')), 'gone from Installed');
  assert.ok((await text()).includes(t('Restart TwinDesk to finish.')));
  await press('rm:camera'); await yes();
  await until(() => (settings.modules.gone || []).includes('camera'), 'camera uninstalled');
  await press('tab:browse');
  await until(() => has('in:iossign'), 'in Browse');

  // A theme: in a tab of its own, not in Browse; installed without a question, used at once, nothing of it runs, and Glass again without it.
  await until(() => has('in:demo'), 'the store');
  assert.ok(!(await has('in:nights')), 'no theme in Browse');
  assert.ok((await text()).includes(t('Featured')), 'what’s featured says so');
    // Refresh: the counts as they are now, over the ones the list was made with.
  assert.ok(await until(() => js("document.getElementById('reload').getAttribute('aria-label')"), 'its Refresh button'));
  assert.ok(/9[.,]?9/.test(await text()), 'Demo’s downloads are today’s: ' + (await text()).slice(0, 300));
  await press('tab:themes');
  assert.deepStrictEqual([await until(() => has('in:nights'), 'the theme'), await has('in:demo')], [true, false]);
  await press('in:nights'); await yes();
  await press('use:nights/night');
  const look = () => inMain("(() => { const c = getComputedStyle(document.documentElement), d = matchMedia('(prefers-color-scheme: dark)').matches, r = document.documentElement.classList; return [r.contains('skin'), r.contains('glass'), c.getPropertyValue('--content') === (d ? '#151517' : '#f6f6f4'), c.getPropertyValue('--on-accent') === (d ? '#161618' : '#ffffff')].join(); })()");
  await until(async () => (await look()) === 'true,false,true,true', 'the theme used');
  assert.ok(!Object.keys(require.cache).some((f) => /plugin-host\.js$/.test(f)), 'nothing runs for a theme');
  assert.deepStrictEqual(await inMain("[...document.querySelectorAll('#page-general .pick')].map((o) => o.value).filter(Boolean)"), ['glass', 'simple', 'nights/night'], 'Style lists it');
  assert.strictEqual(settings.ui.style, 'nights/night');
  assert.ok(JSON.parse(manager.query().skins)[0].id === 'nights/night', 'there from the first frame');
  // Accent colour is the theme's: its own, then the others it has; not there with a theme that has none.
  const swatches = () => inMain("(() => { const r = document.querySelector('#page-general .swatches').closest('.row'); return r.hidden ? 'none' : [...r.querySelectorAll('.swatch')].map((b) => b.title + (b.classList.contains('on') ? '*' : '')).join(); })()");
  const accentIs = () => inMain("getComputedStyle(document.documentElement).getPropertyValue('--accent') === (matchMedia('(prefers-color-scheme: dark)').matches ? '#ffccab' : '#b0561f')");
  assert.strictEqual(await swatches(), `${t('Default')}*,Peach`);
  await inMain("document.querySelector('#page-general .swatch[title=\"Peach\"]').click()");
  await until(async () => (await swatches()) === `${t('Default')},Peach*`, 'Peach picked');
  assert.deepStrictEqual([await accentIs(), settings.ui.themeAccent, settings.ui.accent, manager.query().themeAccent], [true, 'peach', '', 'peach']);
  await shot(main, '1b-theme'); await shot(win, '1c-themes');
  const { accents } = NIGHT;
  const Look = require('../look.js');
  const bare = JSON.parse(manager.query().skins).map(({ accents: _, ...x }) => x);
  Look.setSkins(bare); push();
  await until(async () => (await swatches()) === 'none', 'a theme without accents: no such setting');
  Look.setSkins(bare.map((x) => ({ ...x, accents }))); push();
  await until(async () => (await swatches()).includes('Peach*'), 'and back');
  await inMain("document.querySelector('#nav [data-base=\"cursor\"]').click()"); await shot(main, '1d-theme-mouse'); await inMain("document.querySelector('#nav [data-base=\"general\"]').click()");
  await press('tab:installed'); await press('on:nights');
  await until(async () => (await look()).startsWith('false,true'), 'off: Glass');
  assert.ok((await swatches()).startsWith(`${t('System')}*,#`), 'Glass: the usual colours');
  await press('on:nights');
  await until(async () => (await look()).startsWith('true,false'), 'on: the theme');
  await press('rm:nights'); await yes();
  await until(async () => (await look()).startsWith('false,true'), 'uninstalled: Glass');
  settings.ui.style = 'glass';
  assert.ok(!(await text()).includes(t('Restart TwinDesk to finish.')) || settings.modules.gone.length, 'no restart for it');
  await press('tab:browse');

  // The store: install, run, its own page, a setting, an update that asks for more, uninstall.
  await until(() => has('in:demo'), 'the store’s plugin');
  await shot(win, '2-browse');
  assert.ok((await text()).includes('<b>for</b>'), 'a plugin’s text is only text');
  assert.ok(!(await has('in:later')), 'one for a newer TwinDesk can’t be installed');
  assert.ok((await text()).includes(t('Requires TwinDesk {version} or later', { version: '99.0.0' })), 'and says which it takes');
  // Its page: icon, author, the picture that is what the store signed, the README as text and elements, and back.
  assert.ok((await text()).includes(t('By {name}', { name: 'Someone' })), 'who made it');
  await press('about:demo');
  await until(() => js("[...document.querySelectorAll('.shot')].filter((b) => !b.hidden && b.querySelector('img')).length === 1 && document.querySelectorAll('.shot[hidden]').length === 1"), 'its picture, not the changed one');
  await until(() => js("!!document.querySelector('.readme h3')"), 'its README');
  assert.deepStrictEqual(await js("[document.querySelector('.hero h1').textContent, document.querySelectorAll('.shot').length, document.querySelector('.hero img').src.startsWith('data:image/svg+xml'), document.querySelectorAll('.readme img, .readme script').length, [...document.querySelectorAll('.readme a')].map((a) => a.href).join(), document.querySelectorAll('.readme td').length, document.querySelector('#find').hidden]"), ['Demo', 2, true, 0, 'https://example.test/two', 2, true]);
  assert.ok((await text()).includes('<img src=x onerror=alert(1)> and more'), 'HTML in it is only text');
  assert.ok((await text()).includes('Someone') && /2026/.test(await text()), 'author and date');
  await shot(win, '2b-page');
  await press('shot:0');
  await until(() => js("!!document.querySelector('dialog.look img').naturalWidth"), 'large');
  await js("document.querySelector('dialog.look').close()");
  await until(() => js("!document.querySelector('dialog')"), 'closed');
  await js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
  assert.strictEqual(await until(() => js("document.activeElement.dataset.key"), 'back in the list'), 'about:demo');
  // Opened for one plugin, as Flick's animations do: its page, at once.
  await inMain("UI.openPlugins('demo')");
  await until(() => js("!!document.querySelector('.hero h1')"), 'the page it was opened for');
  await js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
  await press('about:demo');
  await press('in:demo');
  assert.ok((await yes()).includes(t('Communicate with this plugin on your other computers')), 'it says what it asks for');
  await until(() => js("!!document.querySelector('.hero .badge')"), 'its page says Installed');
  await press('back');
  assert.ok(await js("!!document.querySelector('.row .badge')") && !(await has('in:demo')), 'Installed in Browse too');
  await press('tab:installed');
  await until(() => has('demo:add'), 'it runs');
  await press('demo:add');
  await until(async () => /Count\s+1/.test(await text()), 'its button works');
  await press('demo:loud');
  await until(() => { try { return JSON.parse(fs.readFileSync(path.join(temp, 'plugins.json'), 'utf8')).settings.demo.loud; } catch (_) { return false; } }, 'its setting is saved');
  // A choice, changed with the keyboard still on it: shown as chosen, and nothing left disabled.
  await js("(() => { const s = [...document.querySelectorAll('select')].find((x) => x.dataset.key === 'demo:pace'); s.focus(); s.value = 'fast'; s.dispatchEvent(new Event('change')); })()");
  await until(() => JSON.parse(fs.readFileSync(path.join(temp, 'plugins.json'), 'utf8')).settings.demo.pace === 'fast', 'the choice is saved');
  await until(() => js("(() => { const by = (k) => [...document.querySelectorAll('[data-key]')].find((x) => x.dataset.key === k); return by('demo:pace').value === 'fast' && document.activeElement === by('demo:pace') && !by('rm:demo').disabled; })()"), 'the choice shown, the rest usable');
  // Which computers may use it here: all at first; one not allowed, for an hour, and always again.
  const kept = () => (JSON.parse(fs.readFileSync(path.join(temp, 'plugins.json'), 'utf8')).access || {}).demo || {};
  const choice = (id) => js(`(() => { const s = [...document.querySelectorAll('select')].find((x) => x.dataset.key === 'demo@${id}'); return s && !s.disabled ? { value: s.value, focused: s === document.activeElement } : null; })()`);
  const choose = (id, v) => js(`(() => { const s = [...document.querySelectorAll('select')].find((x) => x.dataset.key === 'demo@${id}'); s.focus(); s.value = '${v}'; s.dispatchEvent(new Event('change')); })()`);
  assert.strictEqual((await until(() => choice('mac1'), 'the Mac in its list')).value, 'always');
  assert.strictEqual(await choice('phone1'), null, 'a phone isn’t');
  assert.ok((await text()).includes('MacBook <i>Air</i>'), 'its name is only text');
  await js("document.querySelector('[data-key=\"demo@mac1\"]').scrollIntoView({ block: 'center' })");
  await shot(win, '4-computers');
  await choose('mac1', 'no');
  await until(() => kept().mac1 && kept().mac1.how === 'no', 'not allowed');
  await until(async () => { const c = await choice('mac1'); return c && c.value === 'no' && c.focused; }, 'shown, the keyboard still on it');
  await choose('mac1', 'hour');
  await until(() => kept().mac1 && kept().mac1.until > Date.now(), 'for an hour');
  await until(async () => (await text()).includes(t('Allowed until {time}').split('{time}')[0].trim()), 'and until when');
  await choose('mac1', 'always');
  await until(() => !kept().mac1, 'always again: nothing kept');
  await until(async () => ((await choice('mac1')) || {}).value === 'always', 'shown');
  assert.strictEqual(await js("window.plugins.act({ do: 'allow', id: 'demo', device: 'someone', how: 'no' }).then((r) => r.ok)"), false, 'one that isn’t there');
  // What it has to ask for: asked each time until the person says more here.
  const said = () => (JSON.parse(fs.readFileSync(path.join(temp, 'plugins.json'), 'utf8')).grants || {}).demo || {};
  const answer = () => js("(() => { const s = document.querySelector('[data-key=\"demo!screen\"]'); return s && !s.disabled ? { value: s.value, options: s.options.length, focused: s === document.activeElement } : null; })()");
  const say = (v) => js(`(() => { const s = document.querySelector('[data-key="demo!screen"]'); s.focus(); s.value = '${v}'; s.dispatchEvent(new Event('change')); })()`);
  assert.deepStrictEqual(await until(answer, 'its screen in its rows'), { value: 'ask', options: 4, focused: false });
  assert.strictEqual(await js("document.querySelector('[data-key=\"demo!input\"]').getAttribute('aria-label')"), t('Use this computer’s mouse and keyboard, once you allow it'), 'each has its own answer');
  await say('always');
  await until(() => said().screen && said().screen.how === 'always', 'always');
  await until(async () => { const a = await answer(); return a && a.value === 'always' && a.focused; }, 'shown, the keyboard still on it');
  await shot(win, '4-screen');
  await say('ask');
  await until(() => !said().screen, 'asks again: nothing kept');
  assert.strictEqual(await js("window.plugins.act({ do: 'grant', id: 'demo', cap: 'peer', how: 'always' }).then((r) => r.ok)"), false, 'only what it has to ask for');
  await js('document.activeElement.blur()'); // as a real click elsewhere does
  await press('open:demo');
  const page = await until(() => BrowserWindow.getAllWindows().find((w) => w !== main && w !== win), 'its page');
  const inPage = (code) => page.webContents.executeJavaScript(code);
  await until(async () => (await inPage("(document.getElementById('s') || {}).textContent")) === '1.0.0:1', 'its state');
  assert.strictEqual(await inPage("TwinDesk.call('add')"), 2);
  await until(async () => (await inPage("document.getElementById('s').textContent")) === '1.0.0:2', 'its new state');
  assert.strictEqual(await inPage('typeof require + typeof process'), 'undefinedundefined');
  const outside = require('url').pathToFileURL(path.join(ROOT, 'LICENSE')).href;
  for (const u of ['https://store.test/index.json', outside]) assert.strictEqual(await inPage(`new Promise((r) => { const i = document.createElement('script'); i.onload = () => r('loaded'); i.onerror = () => r('no'); i.src = ${JSON.stringify(u)}; document.body.append(i); })`), 'no', `its page can’t reach ${u}`);
  assert.strictEqual(await inPage("window.plugins === undefined && window.macshare === undefined"), true);
  errors.length = 0; // those refusals

  publish([['1.0.0', ['peer', 'screen', 'input']], ['1.1.0', ['peer', 'screen', 'input', 'clipboard']]]);
  await js("window.plugins.act({ do: 'refresh' })");
  await press('tab:updates');
  await until(() => has('up:demo'), 'an update');
  await shot(win, '3-updates');
  await press('up:demo');
  assert.ok((await yes()).includes(t('Read and change the clipboard')), 'what the update asks for besides');
  await until(() => fs.readFileSync(path.join(temp, 'plugins', 'demo', 'main.js'), 'utf8').includes("'1.1.0'"), 'updated');
  await until(() => page.isDestroyed(), 'its old page closed');
  await press('tab:installed');
  await until(() => has('open:demo'), 'the new one runs');
  assert.ok(await js("[...document.querySelectorAll('[data-key]')].find((x) => x.dataset.key === 'demo:loud').checked"), 'its settings are kept');

  // A changed download changes nothing.
  web['https://store.test/1.1.0'] = Buffer.from('something else');
  await press('rm:demo'); await yes();
  await until(() => !fs.existsSync(path.join(temp, 'plugins', 'demo')), 'uninstalled');
  await press('tab:browse');
  await press('in:demo'); await yes();
  await until(async () => (await js("document.getElementById('bar').className")) === 'bad', 'it says why');
  assert.deepStrictEqual(fs.readdirSync(path.join(temp, 'plugins')), [], 'nothing left behind');

  // By hand: refused until allowed.
  assert.strictEqual((await js("window.plugins.act({ do: 'manual' })")).ok, false);
  await press('tab:installed');
  await press('manual'); await yes();
  await until(() => has('load'), 'allowed');

  // After a restart: the uninstalled pages aren't there; installing brings them back.
  win.close();
  main.destroy();
  atStart = settings.modules.off.slice();
  await loadMain();
  assert.deepStrictEqual(await inMain("UI.tabs.filter((d) => ['iossign', 'camera'].includes(d.id)).map((d) => d.id)"), []);
  assert.strictEqual(await inMain("document.querySelectorAll('#page-general .mod-restart').length"), 1, 'one card for all of them');
  await inMain("UI.api.setModules({ id: 'camera', on: true, wasOn: false })");
  await until(() => !settings.modules.off.includes('camera'), 'installed again');
  assert.ok(!(settings.modules.gone || []).includes('camera'));
  assert.deepStrictEqual(errors, [], 'no errors on any page');
  assert.deepStrictEqual(BrowserWindow.getAllWindows().filter((w) => w !== main), [], 'closed windows are gone');
  console.log(`plugins-window ${MODE} ${LANG}: ok`);
}
app.whenReady().then(run).then(() => 0, (e) => { console.error(e); return 1; }).then((code) => { clearTimeout(watchdog); setTimeout(() => app.exit(code), 100); });
