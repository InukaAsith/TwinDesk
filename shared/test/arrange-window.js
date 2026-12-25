// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Arrange the sidebar in the real Windows (or Linux) window: the right-click menu, groups, a page of
// the person's own, a page turned off, and an arrangement of its own per kind of device, live.
// Run: <electron> shared/test/arrange-window.js [windows|linux|windows/mesh|linux/mesh]   (SHOTS=<dir>: pictures)
'use strict';
if (!process.versions.electron) {
  console.log('arrange-window: run with Electron to check the actual sidebar');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const mode = process.argv.find((a) => /^(windows|linux)(\/mesh)?$/.test(a)) || 'windows';
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-arrange-window-')));
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.error('arrange-window timed out'); app.exit(1); }, 55000);
const errors = [];

async function run() {
  const dir = path.join(ROOT, mode);
  const model = require(path.join(dir, 'settings.js'));
  const Mods = require('../modules.js');
  const settings = model.normalize({ ui: { tab: 'connection', language: 'en' }, setup: { done: true } });
  let on = true; // something connected
  let peer = { id: 'pc2', name: 'Other PC', os: 'win' };
  let caps = null; // a phone connected: its caps
  let webDevs = [];
  const state = () => ({
    ...settings, device: { id: 'local', name: 'This PC' }, peer: on ? peer : null, peers: on ? [{ ...peer, connected: true, selected: true, state: 'connected' }] : [],
    link: on ? { state: 'connected', macName: peer.name, rtt: 3 } : { state: 'idle' }, session: on ? { ...peer, role: 'guest' } : null, peerSession: on ? { ...peer, role: 'guest' } : null, paired: null, guests: [], found: [], addresses: ['192.0.2.10'],
    discovery: { on: true }, stream: {}, wake: { peers: {} }, input: 'home', kvmState: { helper: '' },
    clipboard: { ...settings.clipboard, enabled: true, history: [] }, camera: { on: false }, vcam: {},
    pcScreen: { ...settings.pcScreen, mode: 'off', monitors: [], extendPx: [1920, 1080], mac: { accept: false }, vdd: { checked: true, installed: true } }, pcApps: {}, apps: { list: [] },
    terminal: { ...settings.terminal, server: {} }, files: { ...settings.files, received: '/tmp', smb: {}, incoming: [], drag: {}, clip: {} },
    notifs: { ...settings.notifs, history: [], apps: [] }, phone: { nearby: [], assets: 0, settings: settings.phone, ...(on && caps ? { connected: { id: peer.id, name: peer.name, os: peer.os }, info: { caps } } : {}) },
    setup: { missing: [], show: false }, net: { ...settings.net, radio: 'on' }, web: { running: webDevs.length > 0, cfg: { ...settings.web }, devices: webDevs },
    hub: { ...settings.hub, connected: false }, about: { app: { name: 'TwinDesk', version: '4.0.0' }, pc: {} }, updates: {}, mesh: { selectedId: on ? peer.id : '' },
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
  });
  const opened = []; // what asked for the Plugins window (shared/plugins-app.js, not started here)
  ipcMain.removeHandler('plugins');
  ipcMain.handle('plugins', (_e, a) => { opened.push(a); return null; });
  const js = (code) => win.webContents.executeJavaScript(code);
  const shot = async (name) => {
    if (!process.env.SHOTS) return;
    await delay(250);
    fs.writeFileSync(path.join(process.env.SHOTS, `${mode.replace('/', '-')}-${name}.png`), (await win.webContents.capturePage()).toPNG());
  };
  const ready = async () => { for (let i = 0; i < 150 && !(await js('!!window.UI && !!UI.state').catch(() => false)); i++) await delay(30); await delay(150); };
  const click = (sel, text) => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => !x.hidden && (${text === undefined} || x.textContent.trim() === ${JSON.stringify(text || '')})); if (!b) throw new Error('no ' + ${JSON.stringify(sel + ' ' + (text || ''))}); b.click(); })()`);
  const saved = () => js(`(JSON.parse(localStorage.getItem('twindesk.navKinds') || '{}'))`);
  const row = (id) => `.arrange-item[data-id="${id}"]`;
  const drag = (from, to, part) => js(`(() => { const a = document.querySelector(${JSON.stringify(from)}), b = document.querySelector(${JSON.stringify(to)}); const r = b.getBoundingClientRect(); const dt = new DataTransfer();
    const ev = (type, el) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 40, clientY: r.top + r.height * ${part} }));
    ev('dragstart', a); ev('dragover', b); ev('drop', b); ev('dragend', a); })()`);

  await win.loadFile(path.join(dir, 'app.html'), { query: { language: 'en' } });
  await ready();
  if (mode.endsWith('/mesh')) { // ---- the last pages: the end of the list, at the window's bottom while it is short
    const foot = () => js(`(() => { const box = document.getElementById('side-scroll'), nav = document.getElementById('nav');
      const last = [...nav.children].filter((li) => li.offsetHeight > 0).pop(); box.scrollTop = 0;
      const gap = () => Math.round(box.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom);
      const at = gap(); box.scrollTop = box.scrollHeight; return { last: last.querySelector('.nav-item').dataset.base, at, end: gap(), scrolls: box.scrollHeight > box.clientHeight }; })()`);
    win.setSize(1100, 500);
    await delay(200);
    const long = await foot();
    await shot('0-long');
    assert.ok(long.last === 'about' && long.scrolls && long.at < 0 && long.end >= 0 && long.end < 20, 'a long list: they scroll with it ' + JSON.stringify(long));
    win.setSize(1100, 1400);
    await delay(200);
    const short = await foot();
    await shot('0-short');
    assert.ok(!short.scrolls && short.at >= 0 && short.at < 20, 'a short list: at the bottom ' + JSON.stringify(short));
    win.setSize(1100, 850);
    await delay(200);
  }
  // ---- the right-click menu
  await js(`document.querySelector('#nav .nav-item').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 200 }))`);
  assert.deepStrictEqual(await js(`[...document.querySelectorAll('.arrange-menu button')].map((b) => b.textContent)`), ['Arrange sidebar', 'Plugins & Modules']);
  await shot('1-menu');
  await click('.arrange-menu button', 'Plugins & Modules');
  await delay(150);
  assert.strictEqual(opened.length, 1, 'the Plugins window');
  assert.ok(opened[0].do === 'open' && opened[0].known.includes('keyboard') && opened[0].known.includes('clipboard'), 'told every module');
  assert.strictEqual(opened[0].known.includes('multi'), !mode.endsWith('/mesh') && await js(`UI.tabs.some((d) => d.id === 'multi')`), 'in Multi-device its own page stays on');

  // A slow click on a page is a click: it opens the page, not Arrange.
  const spot = JSON.parse(await js(`(() => { const r = document.querySelector('#nav .nav-item[data-base="keyboard"]').getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }); })()`));
  win.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...spot });
  await delay(900);
  win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...spot });
  await delay(250);
  assert.deepStrictEqual(await js(`[!!document.querySelector('.arrange-top'), document.querySelector('#nav .nav-item[data-base="keyboard"]').classList.contains('active')]`), [false, true], 'held a little: the page');

  // ---- a group with two pages dragged in, a page of one's own, one turned off
  await js('UI.arrangeOpen()');
  await click('.arrange-top button', 'Plugins & Modules');
  await delay(100);
  assert.strictEqual(opened.length, 2, 'from Arrange too');
  // Switched off there while Arrange is open: under Turned off, and out of the sidebar; and back.
  const offNow = (id) => js(`[document.querySelector('${row(id)}').hidden, document.querySelector('#nav .nav-item[data-base="${id}"]').parentElement.classList.contains('mod-off')]`);
  settings.modules = Mods.set(settings.modules, 'terminal', false, false);
  push(); await delay(150);
  assert.deepStrictEqual(await offNow('terminal'), [true, true]);
  settings.modules = Mods.set(settings.modules, 'terminal', true);
  push(); await delay(150);
  assert.deepStrictEqual(await offNow('terminal'), [false, false]);

  // ---- one page dropped on another asks; Esc leaves them as they were
  const order = () => js(`[...document.querySelectorAll('.arrange-list > li')].map((li) => li.dataset.id)`);
  const before = await order();
  await drag(row('files'), row('clipboard'), 0.5);
  assert.deepStrictEqual(await js(`[...document.querySelectorAll('.arrange-menu button')].map((b) => b.textContent)`), ['Make a group', 'Make a page']);
  await shot('2-join');
  await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  assert.deepStrictEqual(await order(), before);
  assert.ok(await js(`!document.querySelector('.arrange-menu') && !!document.querySelector('.arrange-pop')`), 'only the menu closes');
  for (const [what, k] of [['Make a group', 'Group'], ['Make a page', 'Page']]) {
    await drag(row('files'), row('clipboard'), 0.5);
    await click('.arrange-menu button', what);
    const box = await js(`(() => { const li = document.querySelector('.arrange-box'); return [li.querySelector('.arrange-kind').textContent, [...li.querySelectorAll('.arrange-kids > li')].map((x) => x.dataset.id), document.activeElement === li.querySelector('.arrange-name')]; })()`);
    assert.deepStrictEqual(box, [k, ['clipboard', 'files'], true], 'both in it, its name to type');
    assert.strictEqual((await order()).length, before.length - 1);
    await click('.arrange-actions button', 'Reset');
    assert.deepStrictEqual(await order(), before);
  }
  await drag(row('files'), row('clipboard'), 0.1);
  assert.ok(!(await js(`!!document.querySelector('.arrange-menu')`)), 'on its edge: only moved');
  assert.strictEqual((await order()).indexOf('files') + 1, (await order()).indexOf('clipboard'));
  await click('.arrange-actions button', 'Reset');
  assert.strictEqual(await js(`document.querySelectorAll('.arrange-up, .arrange-down').length`), 0, 'no arrows');
  const add = async (what, name) => {
    await click('.arrange-actions button', 'Add');
    await click('.arrange-menu button', what);
    return js(`(() => { const li = [...document.querySelectorAll('.arrange-box')].pop(); const i = li.querySelector('.arrange-name'); i.value = ${JSON.stringify(name)}; i.dispatchEvent(new Event('input')); return li.dataset.id; })()`);
  };
  const group = await add('Group', 'Group 1');
  await drag(row('keyboard'), `${row(group)} .arrange-head`, 0.8);
  await drag(row('cursor'), row('keyboard'), 0.1);
  const page = await add('Page', 'More tools');
  await drag(row('files'), `${row(page)} .arrange-head`, 0.8);
  await js(`document.querySelector('${row('audio')} .arrange-btn').click()`);
  await click('.arrange-menu button', 'Move to More tools');
  await drag(row(group), row('clipboard'), 0.1);
  await js(`document.querySelector('${row('connection')}').querySelector('.arrange-btn').click()`);
  assert.ok(!(await js(`[...document.querySelectorAll('.arrange-menu button')].map((b) => b.textContent)`)).includes('Turn off'), 'Connection stays on');
  await js(`document.querySelector('${row('notifications')} .arrange-btn').click()`);
  await click('.arrange-menu button', 'Turn off');
  // Uninstall: only in a TwinDesk with plugins (shared/plugins-app.js), not for the basic ones.
  const plugins = await js('!!UI.api.plugins');
  const menuOf = async (id) => { await js(`document.querySelector('${row(id)} .arrange-btn').click()`); return js(`[...document.querySelectorAll('.arrange-menu button')].map((b) => b.textContent)`); };
  assert.ok(!(await menuOf('keyboard')).includes('Uninstall'), 'a basic one');
  assert.strictEqual((await menuOf('clipboard')).includes('Uninstall'), plugins);
  if (plugins) {
    await menuOf('camera');
    await click('.arrange-menu button', 'Uninstall');
    assert.ok(await js(`document.querySelector('${row('camera')}').hidden && ![...document.querySelectorAll('.arrange-off')].some((x) => x.textContent.includes('Camera'))`), 'in no list');
  }
  assert.ok(await js(`document.querySelector('.arrange-list').lastElementChild.matches('.arrange-off') && !document.querySelector('.arrange-restart').hidden`), 'turned off: last, with the restart said');
  await js(`document.querySelector('.arrange-list').scrollTop = 200`);
  await shot('2-arrange');
  await js(`document.querySelector('.arrange-list').scrollTop = 9999`);
  await shot('3-off');

  // ---- the sidebar while an Android device is connected
  assert.deepStrictEqual(await js(`[...document.querySelectorAll('.arrange-kinds button')].map((b) => b.textContent)`), ['Android', 'iPhone', 'Mac/PC', 'Android TV', 'Web', 'Nothing connected']);
  assert.strictEqual(await js(`document.querySelector('.arrange-kinds .on').textContent`), 'Mac/PC', 'the kind connected first');
  await click('.arrange-kinds button', 'Android');
  assert.ok(await js(`!!document.querySelector('${row('calls')}') && !document.querySelector('${row(group)}')`), 'its pages, without the other kind’s groups');
  const far = await add('Group', 'Phone things');
  await drag(row('calls'), `${row(far)} .arrange-head`, 0.8);
  await drag(row(far), row('overview'), 0.1);
  await shot('4-android');
  await click('.arrange-kinds button', 'Android TV');
  assert.ok(await js(`!document.querySelector('${row('calls')}') && !!document.querySelector('${row('files')}')`), 'only what a TV has');
  await click('.arrange-kinds button', 'Web');
  assert.ok(await js(`!!document.querySelector('${row('wd-overview')}') && !document.querySelector('${row('calls')}')`));
  await drag(row('wd-files'), row('wd-overview'), 0.1);
  await shot('5-web');
  await click('.arrange-kinds button', 'Mac/PC');
  assert.ok(await js(`!!document.querySelector('${row(group)}') && !document.querySelector('${row(far)}')`), 'each kind keeps its own draft');

  const loaded = new Promise((r) => win.webContents.once('did-finish-load', r));
  await click('.arrange-actions button', 'Done');
  await loaded;
  await ready();
  const all = await saved();
  const s = all.computer;
  const at = s.findIndex((x) => x.id === group);
  assert.deepStrictEqual(s[at], { k: 'group', id: group, name: 'Group 1', icon: 'folder', view: 'grid', items: ['cursor', 'keyboard'] });
  assert.strictEqual(s.slice(at).find((x) => typeof x === 'string' && !x.startsWith('|')), 'clipboard', 'the group goes where it was dropped');
  assert.deepStrictEqual(s.find((x) => x.id === page).items.sort(), ['audio', 'files']);
  assert.deepStrictEqual(settings.modules.off, plugins ? ['notifications', 'camera'] : ['notifications']);
  assert.deepStrictEqual(settings.modules.gone, plugins ? ['camera'] : undefined);
  assert.strictEqual(all.android[0].id, far);
  assert.deepStrictEqual(Object.keys(all).sort(), ['android', 'computer', 'web'], 'only what was changed');

  // ---- the sidebar with them
  const vis = (sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && e.offsetHeight > 0; })()`);
  const nav = (id) => `#nav .nav-item[data-base="${id}"]`;
  assert.ok(await vis(`.nav-group .nav-item[data-base="keyboard"]`), 'in its group');
  assert.ok(!(await vis(nav('files'))) && (!plugins || !(await vis(nav('camera')))) && !(await vis(nav('notifications'))), 'on the page, and off: not in the sidebar');
  await click(nav(page));
  await delay(150);
  assert.deepStrictEqual(await js(`[...document.querySelectorAll('.own-item')].map((b) => b.textContent).sort()`), await js(`['audio', 'files'].map((id) => document.querySelector('#nav .nav-item[data-base="' + id + '"] .label').textContent).sort()`));
  await shot('6-page');
  await click('.own-view button', 'List');
  assert.strictEqual((await saved()).computer.find((x) => x.id === page).view, 'list');
  await shot('7-list');
  // Cards under it, as on Home: Customize, Add card, a settings card there and back on its page after.
  await click(`#page-${page} .hm-edit`);
  await click(`#page-${page} .hg-bar .btn`, await js(`[...document.querySelectorAll('#page-${page} .hg-bar .btn')].find((b) => b.textContent.startsWith('Add card')).textContent`));
  await delay(200);
  const chip = await js(`document.querySelector('.hm-chip span + span').textContent`);
  await click('.hm-chip');
  await click('.hm-sheet-foot .btn', 'Done');
  await click(`#page-${page} .hg-bar .btn.primary`, 'Done');
  await delay(150);
  const there = `document.querySelector('#page-${page} .hg-card .card-wrap > .card-title > span')`;
  assert.strictEqual(await js(`${there}.textContent.trim()`), chip, 'the card is on the page');
  assert.ok(await js(`${there}.offsetHeight > 0 && !document.querySelector('#page-${page} .hm-foot').hidden`));
  const src = await js(`JSON.parse(localStorage.getItem('td.deck.${page}')).find((c) => !c.hidden).id.split(':')[1]`);
  await shot('7-cards');
  await js(`UI.go('general')`);
  await delay(100);
  assert.ok(await js(`!${there} && [...UI.pageEl('${src}').querySelectorAll('.card-title > span')].some((t) => t.textContent.trim() === ${JSON.stringify(chip)})`), 'back on its own page');
  await click(nav(page));
  await delay(150);
  assert.strictEqual(await js(`${there}.textContent.trim()`), chip, 'and on the page again');
  await click('.own-item');
  await delay(100);
  assert.ok(await js(`document.querySelector('${nav(page)}').classList.contains('within') && [...document.querySelectorAll('#page-files, #page-audio')].some((p) => !p.hidden)`), 'its page open, the own page lit');
  await click('.nav-group-head');
  assert.ok(!(await vis(nav('keyboard'))), 'closed');
  // Nothing in the group for the device in session: the group goes too.
  await js(`document.querySelectorAll('.nav-kids > li').forEach((li) => { li.hidden = true; })`);
  assert.ok(!(await vis('.nav-group')), 'an empty group isn’t shown');
  push();
  await delay(100);

  // ---- another kind of device connects: its arrangement, without a reload; and back
  const top = () => js(`[...document.querySelectorAll('#nav > li')].filter((li) => li.offsetHeight > 0 && !li.matches('.gap, .sep')).map((li) => li.querySelector('.label').textContent)`);
  const to = async (p, c) => { peer = p; caps = c; push(); await delay(250); };
  await js('window.same = 1');
  const pc = await top();
  assert.ok(pc.includes('Group 1') && pc.includes('More tools'), pc.join());
  await to({ id: 'ph1', name: 'Pixel', os: 'android' }, ['calls']);
  const droid = await top();
  assert.strictEqual(droid[0], 'Phone things', droid.join());
  assert.ok(!droid.includes('Group 1') && !droid.includes('More tools'), droid.join());
  assert.ok(await vis(nav('files')) && await vis(nav('keyboard')), 'its pages in their own places');
  await shot('8-with-android');
  await to({ id: 'tv1', name: 'TV', os: 'android' }, ['tv']);
  const tv = await top();
  assert.ok(!tv.includes('Phone things') && !tv.includes('Group 1') && tv.includes('Connection'), 'a TV: the default order ' + tv.join());
  await shot('9-with-tv');
  await to({ id: 'ip1', name: 'iPhone', os: 'ios' }, []);
  assert.ok(!(await top()).some((x) => /Phone things|Group 1|More tools/.test(x)));
  webDevs = [{ id: 'w1', name: 'Tablet', os: 'android', online: true, allow: {}, lastSeen: 1 }];
  push();
  await delay(200);
  await js(`UI.openWebDev('w1')`);
  await delay(200);
  assert.strictEqual(await js(`[...document.querySelectorAll('#nav .nav-item')].find((b) => b.offsetHeight > 0).dataset.base`), 'wd-files', 'a web device picked: its own');
  await shot('10-with-web');
  webDevs = [];
  await to({ id: 'pc2', name: 'Other PC', os: 'win' }, null);
  assert.deepStrictEqual(await top(), pc, 'and back');
  assert.strictEqual(await js('window.same'), 1, 'no reload');
  // No gap first, last or twice.
  assert.ok(!(await js(`[...document.querySelectorAll('#nav > li')].filter((li) => li.offsetHeight > 0).some((li, i, a) => li.matches('.gap') && (!i || a[i - 1].matches('.gap') || !a[i + 1] || a[i + 1].matches('.sep')))`)));

  // ---- nothing connected: its own; a device that's away keeps its kind's
  const link = async (v) => { on = v; push(); await delay(250); };
  await link(false);
  const away = await top();
  assert.ok(away.includes('Group 1'), 'away: the device’s ' + away.join());
  await js('UI.arrangeOpen()');
  assert.strictEqual(await js(`document.querySelector('.arrange-kinds .on').textContent`), 'Mac/PC', 'away: its kind');
  await click('.arrange-actions button', 'Cancel');
  await js('UI.focus.letGo()');
  await delay(150);
  await js('UI.arrangeOpen()');
  assert.strictEqual(await js(`document.querySelector('.arrange-kinds .on').textContent`), 'Nothing connected');
  assert.ok(await js(`[...document.querySelectorAll('.arrange-kinds button')].every((b) => b.scrollWidth <= b.clientWidth)`), 'every kind’s name fits');
  assert.ok(await js(`!!document.querySelector('${row('home')}') && !document.querySelector('${row('overview')}') && !document.querySelector('${row('clipboard')}')`), 'only the short sidebar’s pages');
  const mineAlone = await add('Group', 'On my own');
  await drag(row('files'), `${row(mineAlone)} .arrange-head`, 0.8);
  await drag(row(mineAlone), row('home'), 0.1);
  await shot('12-none');
  const none = new Promise((r) => win.webContents.once('did-finish-load', r));
  await click('.arrange-actions button', 'Done');
  await none;
  await ready();
  push();
  await delay(250);
  assert.strictEqual((await top())[0], 'On my own', (await top()).join());
  await shot('13-with-none');
  await link(true);
  assert.deepStrictEqual(await top(), pc, 'the device’s own again');
  assert.deepStrictEqual((await saved()).computer.map((x) => x.id || x), all.computer.map((x) => x.id || x), 'untouched');
  await link(false);
  assert.deepStrictEqual(await top(), away, 'away: still the device’s');
  await js('UI.focus.letGo()');
  await delay(150);
  assert.strictEqual((await top())[0], 'On my own', 'let go: nothing connected’s');
  assert.strictEqual(await js(`document.querySelector('.hm-me-ip').textContent`), '192.0.2.10', 'Home says this computer’s address');
  await js(`UI.go('home')`);
  await shot('14-home');
  await link(true);

  // ---- the Keyboard page: one card for the two directions, none in another
  if (await js(`!!document.querySelector('${nav('keyboard')}')`)) {
    settings.kvm.keyboard = true;
    push();
    await js(`UI.go('keyboard')`);
    await delay(250);
    assert.strictEqual(await js(`document.querySelectorAll('#page-keyboard .card .dir-card, #page-keyboard .card .card').length`), 0);
    assert.strictEqual(await js(`document.querySelectorAll('#page-keyboard .dir-one > .dir-sec').length`), 2);
    await shot('11-keyboard');
  }

  // ---- arranged again: as it was left; reset: the default
  await js('UI.arrangeOpen()');
  assert.deepStrictEqual(await js(`[...document.querySelectorAll('${row(group)} .arrange-kids > li')].map((x) => x.dataset.id)`), ['cursor', 'keyboard']);
  assert.ok(await js(`!!document.querySelector('.arrange-off')`));
  await click('.arrange-actions button', 'Reset');
  const again = new Promise((r) => win.webContents.once('did-finish-load', r));
  await click('.arrange-actions button', 'Done');
  await again;
  await ready();
  const after = await saved();
  assert.deepStrictEqual(after.computer, []);
  assert.strictEqual(after.android[0].id, far, 'the other kinds as they were');
  assert.ok(await vis(nav('files')));
  assert.deepStrictEqual(errors, []);
}
app.whenReady().then(run).then(() => { console.log(`arrange-window ${mode}: all passed`); app.exit(0); }, (e) => { console.error(mode, e, errors); app.exit(1); });
