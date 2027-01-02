// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins in TwinDesk without Node.js: the Plugins window, one loaded by hand that runs in a program of its
// own, what it draws in the window, what it asks of the app, TwinDesk's questions, and that all of it goes when it's switched off.
//   node native/engine/test/app-plugins.js [twindesk-engine]   Linux; needs Xvfb, picom, xclip and the helper built
'use strict';
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdplug-')), data = path.join(home, 'data');
fs.mkdirSync(data);
const FULL = path.join(home, 'full'); // it uses what plugins get here so far
fs.mkdirSync(FULL);
fs.writeFileSync(path.join(FULL, 'twindesk-plugin.json'), JSON.stringify({ id: 'full', name: 'Full', version: '1.0.0', description: 'For a test.', author: 'TwinDesk', license: 'GPL-3.0', engines: { api: 1 }, main: 'main.js',
  needs: ['actions', 'events', 'confirm', 'clipboard'], wants: ['peer', 'notify', 'window', 'shortcuts', 'screen', 'input', 'crossing', 'flick', 'control', 'devices'], page: { html: 'own.html', title: 'Own', width: 420, height: 300 }, contributes: { pages: [{ id: 'main', title: 'Full', desc: 'A page', icon: 'deck', color: '#5e5ce6' }, { id: 'web', title: 'Web', desc: 'Its own', icon: 'deck', color: '#5e5ce6', html: 'own.html' }] } }));
for (const n of ['own', 'strip', 'scene']) fs.writeFileSync(path.join(FULL, n + '.html'), `<p>${n}`);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SONG = Buffer.from(Array.from({ length: 600000 }, (_, k) => (k * 7) & 255));
fs.writeFileSync(path.join(FULL, 'main.js'), `exports.activate = (ctx) => {
  const got = []; let level = 40;
  ctx.ui.page('main', () => [{ title: 'Controls', rows: [{ label: 'Slider', slider: { op: 'level', value: level, min: 0, max: 100, step: 5 } }] }]);
  ctx.handle('level', ({ value }) => { level = value; got.push(['level', value]); ctx.ui.refresh(); });
  ctx.handle('got', () => got);
  ctx.handle('bytes', ({ data }) => ({ was: [data instanceof Uint8Array, data.length, data[256]], data: new Uint8Array(data).map((b) => b ^ 255), none: undefined }));
  ctx.stream((what) => what === 'song' ? { size: 600000, type: 'audio/ogg', read: async (at, n) => Buffer.from(Array.from({ length: n }, (_, k) => ((at + k) * 7) & 255)) } : null);
  let win = null;
  ctx.handle('open', (o) => { win = ctx.window.open(o); for (const n of ['message', 'closed', 'blur', 'shown', 'hidden', 'drop']) win.on(n, (x) => got.push([n, x])); });
  ctx.handle('win', ({ what, args }) => win[what](...(args || [])));
  ctx.handle('keys', ({ a }) => ctx.shortcuts.set('go', a, () => got.push(['key'])));
  ctx.handle('command', () => ctx.shortcuts.command('now', () => got.push(['command'])));
  ctx.handle('shot', async (o) => { const p = await ctx.screen.capture(o); return { ...p, data: p.data.length }; });
  ctx.handle('look', () => ctx.look());
  ctx.handle('electron', async ({ png }) => { // what TwinDesk 3's plugins ask Electron for
    const el = require('electron'), i = el.nativeImage.createFromBuffer(Buffer.from(png, 'base64')), small = i.resize({ width: 2, height: 2 }), none = () => {};
    el.nativeTheme.on('updated', none); el.nativeTheme.off('updated', none); el.screen.on('display-added', none); el.screen.off('display-added', none); el.app.on('browser-window-created', none); el.app.off('browser-window-created', none);
    el.clipboard.writeImage(i);
    return { size: i.getSize(), small: small.getSize(), url: small.toDataURL().slice(0, 22), bytes: small.toBitmap().length, dark: el.nativeTheme.shouldUseDarkColors, windows: el.BrowserWindow.getAllWindows().length, icon: (await el.app.getFileIcon('/x')).isEmpty(), at: el.screen.getCursorScreenPoint(), base: typeof el.BaseWindow, menu: typeof el.ShareMenu, main: typeof el.ipcMain };
  });
  ctx.handle('cap', ({ path, args }) => { let at = ctx, fn = ctx; for (const p of path.split('.')) { at = fn; fn = fn[p]; } return fn.apply(at, args || []); });
};`);
const HID = (m) => m.op === 'win.show' && m.on === false;
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const runs = () => /twindesk-engine plugin$/m.test(cp.execSync('ps -eo args', { encoding: 'utf8' }));
const is = (what, x) => { if (!x) throw new Error(what); };

(async () => {
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 48380, udpPort: 48381 }, updates: { auto: false }, setup: { done: true, skipped: [] } }));
  const x = cp.spawn('Xvfb', [':95', '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  const picom = cp.spawn('picom', ['--backend', 'xrender', '--config', '/dev/null'], { env: { ...process.env, DISPLAY: ':95' }, stdio: 'ignore' }); picom.on('error', () => {}); // see-through windows
  await sleep(900);
  const env = { TWINDESK_SHELL_QUIET: '1', DISPLAY: ':95', GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' };
  let w = new Win(exe, path.join(ROOT, 'linux'), data, env);
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); picom.kill(); x.kill(); fs.rmSync(home, { recursive: true, force: true }); };
  process.on('unhandledRejection', (e) => { console.log('FAIL', e.message, w.log.slice(-1500)); clean(); process.exit(1); });
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-2500)); clean(); process.exit(2); }, 80000).unref();
  const page = (name) => [...w.small.values()].find((s) => s.url.includes(name)), its = (r) => r.view.plugins.find((p) => p.id === 'full');
  const op = async (o, args) => { const r = await w.call('plugins', { do: 'call', id: 'full', op: o, args }); if (!r || r.ok === false) throw new Error(`${o}: ${JSON.stringify(r)}`); return r.value === undefined ? r.result : r.value; };
  let p;
  try {
    await w.up();
    await step('its window opens', async () => {
      await w.call('plugins', { do: 'open', known: ['clipboard'], accent: '#0a84ff', icons: {} });
      p = await until('the window', () => page('plugins-window.html'));
      await until('it shown', () => p.did.some((m) => m.op === 'win.show'));
      const r = await p.ask('plugins', { do: 'get' }); is(JSON.stringify(r).slice(0, 300), r.ok && r.view.system === 'linux' && r.view.features.length && !r.view.plugins.length);
    });
    await step('loaded by hand, once developer mode is on; it runs', async () => {
      await p.ask('plugins', { do: 'allowManual', on: true });
      w.answers.dialog = [path.join(FULL, 'twindesk-plugin.json')];
      const r = await p.ask('plugins', { do: 'manual' }); is(JSON.stringify(r).slice(0, 300), r.ok);
      if (!its(r).on) await p.ask('plugins', { do: 'set', id: 'full', on: true });
      await until('it running', async () => { const v = its(await p.ask('plugins', { do: 'get' })); if (v.error) throw new Error(v.error); return v.running; });
      is('no program of its own', runs());
    });
    await step('after a restart its page and cards are in the window', async () => {
      const code = await w.quit(); is(`it did not quit: ${code}`, code === 0); is('its program stayed', !runs());
      w = new Win(exe, path.join(ROOT, 'linux'), data, env); await w.up();
      await until('it running', async () => (await w.call('plugins', { do: 'surface', id: 'full', kind: 'page', what: 'main' }) || {}).running);
      await until('its page', async () => /Controls/.test(JSON.stringify(await w.call('plugins', { do: 'surface', id: 'full', kind: 'page', what: 'main' }))), 5000);
      await op('level', { value: 70 }); await sleep(100);
      is('not told', JSON.stringify(await op('got')).includes('["level",70]'));
    });
    await step('bytes from its page and back, as they are', async () => {
      const b = Buffer.from(Array.from({ length: 300000 }, (_, k) => (k * 7) & 255)), r = await op('bytes', { data: { $b: b.toString('base64') } });
      is('in: ' + JSON.stringify(r.was), r.was[0] === true && r.was[1] === b.length && r.was[2] === b[256]);
      is('back: ' + JSON.stringify(r).slice(0, 200), r.data && Buffer.from(r.data.$b, 'base64').equals(b.map((x) => x ^ 255)));
    });
    if (process.platform === 'linux') await step('the twindesk command can tell that it runs', async () => {
      const pid = Number(fs.readlinkSync(path.join(data, 'SingletonLock')).split('-').pop()); process.kill(pid, 0); is('another program', pid === w.p.pid);
    });
    await step('it writes the clipboard, and reads it', async () => {
      await op('cap', { path: 'clipboard.write', args: ['From a plugin'] });
      const out = () => cp.spawnSync('xclip', ['-o', '-selection', 'clipboard'], { encoding: 'utf8', timeout: 1500, env: { ...process.env, DISPLAY: ':95' } }).stdout;
      await until('there', () => out() === 'From a plugin');
      is('not read', (await op('cap', { path: 'clipboard.read' })) === 'From a plugin');
    });
    await step('a notification', async () => { await op('cap', { path: 'notify', args: ['Hello', 'you'] }); await until('it', () => w.notes.some((n) => n.title === 'Hello')); });
    await step('it asks the person: a yes counts after a moment, a no at once', async () => {
      const yes = op('cap', { path: 'confirm', args: [{ title: 'Sure?', allow: 'Yes' }] }), q = await until('the question', () => page('plugin-confirm.html'));
      const a = await q.ask('plugin-confirm'); is(JSON.stringify(a), a.title === 'Sure?' && a.name && a.ms === 60000);
      q.say('plugin-confirm', 'once'); await sleep(150); is('a yes at once counted', !q.gone);
      await sleep(600); q.say('plugin-confirm', 'once'); const got = await yes; is('answered ' + JSON.stringify(got), got === 'once' || got === true || (got && got.ok));
      const no = op('cap', { path: 'confirm', args: [{ title: 'And this?' }] }), n = await until('the next', () => page('plugin-confirm.html')); n.say('plugin-confirm', 'deny');
      const g2 = await no; is('answered ' + JSON.stringify(g2), g2 === 'deny' || g2 === false);
    });
    const heard = async (what, name, x) => until(`told of ${what}`, async () => (await op('got')).find((g) => g[0] === name && (x === undefined || JSON.stringify(g[1]) === JSON.stringify(x))), 5000);
    await step('a window of its own: where it is, what it says and hears, hidden while TwinDesk asks', async () => {
      await op('open', { html: 'strip.html', at: 'left', width: 20, height: 300, transparent: true, focusable: false, focus: false });
      const s = await until('the window', () => page('/strip.html')), b = s.m.bounds || s.m;
      is('elsewhere ' + JSON.stringify(s.m), b.x === 0 && b.y === 250 && b.width === 20 && b.height === 300); is('not shut in ' + JSON.stringify(s.m), /^plugin-/.test(s.m.partition || '') && s.m.root);
      await until('it shown', () => s.did.some((m) => m.op === 'win.show'));
      s.say('plugin-page', { msg: { hello: 1 } }); await heard('its message', 'message', { hello: 1 });
      await op('win', { what: 'send', args: [{ back: 2 }] }); await until('the page told', () => s.said.some((x) => JSON.stringify(x).includes('"back":2')));
      is('its call', JSON.stringify(await s.ask('plugin-page', { op: 'level', args: { value: 15 } })).includes('"ok":true'));
      const n = s.did.length, no = op('cap', { path: 'confirm', args: [{ title: 'Covered?' }] }), q = await until('the question', () => page('plugin-confirm.html'));
      await until('it hidden', () => s.did.slice(n).some((m) => HID(m))); q.say('plugin-confirm', 'deny'); await no;
      await until('it back', () => s.did.slice(n).filter((m) => m.op === 'win.show').length);
      await op('win', { what: 'place', args: [{ at: 'top', width: 200, height: 40 }] });
      await until('it moved', () => s.did.some((m) => m.op === 'win.set' && JSON.stringify(m).includes('"x":540')) );
      await op('win', { what: 'close' }); await until('it closed', () => s.gone); await heard('the end', 'closed');
      // On the desktop, under every window; and what only Windows has: its own material behind it, and the taskbar's place.
      await op('open', { html: 'strip.html', at: { x: 40, y: 50 }, width: 60, height: 60, desktop: true }); const low = await until('the one on the desktop', () => [...w.small.values()].find((x) => x.url.includes('/strip.html') && x !== s && !x.gone));
      await until('it low', () => low.did.some((m) => m.op === 'win.set' && m.k === 'desktop' && m.v === true)); is('on top too', !low.m.top && !low.did.some((m) => m.k === 'top'));
      const has = await op('win', { what: 'material', args: ['mica', { x: 1, y: 2, width: 30, height: 40 }] }), bar = await op('win', { what: 'taskbar', args: [true] });
      if (process.platform !== 'win32') is('a material here ' + JSON.stringify([has, bar]), has === false && bar === false);
      else { is('no taskbar', bar === true); await until('it told', () => low.did.some((m) => m.k === 'taskbar' && m.v === true)); if (has) await until('its material', () => low.did.some((m) => m.k === 'material' && m.v.kind === 'mica' && m.v.at.height === 40)); }
      await op('win', { what: 'close' }); await until('it closed', () => low.gone);
    });
    await step('its page beside the cards; Open goes to its place', async () => {
      const n = await w.call('plugins', { do: 'view', id: 'full', what: 'web', rect: { x: 200, y: 50, width: 700, height: 500 } }); is(JSON.stringify(n), !n || n.ok !== false);
      const s = await until('it', () => page('/own.html')); is('not in the window ' + JSON.stringify(s.m), s.m.within === w.id);
      await w.call('plugins', { do: 'view', id: 'full', what: 'web', rect: null }); await until('it hidden', () => s.did.some((m) => HID(m)));
      await w.call('plugins', { do: 'open', known: [], accent: '#0a84ff', icons: {} }); const own = await until('the Plugins window', () => page('plugins-window.html'));
      await own.ask('plugins', { do: 'page', id: 'full' });
      await until('its place in the sidebar', () => JSON.stringify(w.said).includes('p-full-main')); // as it has pages there
    });
    await step('what it streams plays and jumps, for its pages alone', async () => {
      const s = page('/own.html'), at = String(s.m.stream || ''); is('no address ' + JSON.stringify(s.m), /^http:\/\/127\.0\.0\.1:\d+\//.test(at));
      const get = (u, headers = {}) => fetch(u, { headers });
      const all = await get(at + 'song'); is(`whole: ${all.status} ${all.headers.get('content-type')}`, all.status === 200 && all.headers.get('content-type') === 'audio/ogg' && Buffer.from(await all.arrayBuffer()).equals(SONG));
      const part = await get(at + 'song', { Range: 'bytes=300000-300099' }); is(`a part: ${part.status}`, part.status === 206 && Buffer.from(await part.arrayBuffer()).equals(SONG.subarray(300000, 300100)));
      is('there is none', (await get(at + 'none')).status === 404);
      const u = new URL(at); is('without the secret', (await get(u.origin + '/full/song')).status >= 400);
    });
    await step('a shortcut that works everywhere, and its command', async () => {
      w.answers.key = true;
      const r = await op('keys', { a: 'Ctrl+Alt+J' }); is(JSON.stringify(r), r.ok);
      const a = 'Control+Alt+J'; w.event({ e: 'key', a }); await heard('the key', 'key');
      const line = await op('command'); is(String(line), line.includes('--plugin=full/now'));
      w.event({ e: 'second', argv: ['twindesk', '--plugin=full/now'] }); await heard('the command', 'command');
    });
    await step('a picture of the screen, once the person allows it', async () => {
      w.answers.shots = [{ w: 1280, h: 800 }]; w.answers.windows = { list: [], blind: false };
      const p2 = op('shot', { format: 'png' }), q = await until('the question', () => page('plugin-confirm.html')); await sleep(700); q.say('plugin-confirm', 'always');
      const s = await p2; is(JSON.stringify(s), s.data > 20 && s.mime === 'image/png' && s.display === 1);
    });
    await step('the crossing and Flick in its look', async () => {
      const dot = { ms: 300, frames: [[[0, 0xff0000, 1, 0, 20, 0, 10]], [[0, 0xff0000, 0.5, 0, 30, 0, 12]]] };
      await op('cap', { path: 'crossing.set', args: [{ leave: dot, arrive: dot }] }); is('can it', (await op('cap', { path: 'crossing.why' })) === '');
      await op('cap', { path: 'flick.set', args: [{ html: 'scene.html', data: { a: 1 }, light: '#ff3b2f' }] });
      await op('cap', { path: 'flick.preview', args: [{}] });
      const s = await until('its page over the screen', () => page('/scene.html'), 5000); is('another size ' + JSON.stringify(s.m), (s.m.bounds || s.m).width === 1280);
      await until('told', () => s.said.some((x) => JSON.stringify(x).includes('"a":1')));
    });
    await step('how TwinDesk looks, and what TwinDesk 3’s plugins ask Electron for', async () => {
      w.answers['win.eval'] = JSON.stringify({ vars: { '--text': '#111' }, dark: false });
      const l = await op('look'); is(JSON.stringify(l), l.vars['--text'] === '#111' && l.dark === false);
      w.answers['win.eval'] = null; is('not null', (await op('look')) === null);
      w.answers.image = { w: 8, h: 4 }; w.answers.icon = ''; w.answers.cursor = { x: 7, y: 9 };
      const shot = (m) => (m.out === 'size' ? { w: 8, h: 4 } : m.out === 'raw' ? Buffer.alloc(16).toString('base64') : PNG), was = w._on.bind(w);
      w._on = (m) => { if (m.op === 'image') w.answers.image = shot(m); was(m); };
      const e = await op('electron', { png: PNG }); w._on = was;
      is(JSON.stringify(e), e.size.width === 8 && e.size.height === 4 && e.small.width === 2 && e.url === 'data:image/png;base64,' && e.bytes === 16 && e.dark === false && e.windows === 0 && e.at.x === 7);
      is('more than it may have ' + JSON.stringify(e), e.base === 'undefined' && e.menu === 'undefined' && e.main === 'undefined');
    });
    await step('switched off: its program ends', async () => {
      await w.call('plugins', { do: 'set', id: 'full', on: false });
      await until('gone', () => !runs());
    });
    await step('it quits', async () => { const c = await w.quit(); if (c !== 0) throw new Error(String(c)); });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) console.log(w.log.split('\n').slice(-30).join('\n'));
  clean(); process.exit(bad ? 1 : 0);
})();
