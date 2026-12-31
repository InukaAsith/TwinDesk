// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins in TwinDesk without Node.js: the Plugins window, one loaded by hand that runs in a program of its
// own, what it draws in the window, what it asks of the app, TwinDesk's questions, and that all of it goes when it's switched off.
//   node native/engine/test/app-plugins.js [twindesk-engine]   Linux; needs Xvfb, xclip and the helper built
'use strict';
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdplug-')), data = path.join(home, 'data');
fs.mkdirSync(data);
const FULL = path.join(home, 'full'); // it uses what plugins get here so far
fs.mkdirSync(FULL);
fs.writeFileSync(path.join(FULL, 'twindesk-plugin.json'), JSON.stringify({ id: 'full', name: 'Full', version: '1.0.0', description: 'For a test.', author: 'TwinDesk', license: 'GPL-3.0', engines: { api: 1 }, main: 'main.js',
  needs: ['actions', 'events', 'confirm', 'clipboard'], wants: ['peer', 'notify'], contributes: { pages: [{ id: 'main', title: 'Full', desc: 'A page', icon: 'deck', color: '#5e5ce6' }] } }));
fs.writeFileSync(path.join(FULL, 'main.js'), `exports.activate = (ctx) => {
  const got = []; let level = 40;
  ctx.ui.page('main', () => [{ title: 'Controls', rows: [{ label: 'Slider', slider: { op: 'level', value: level, min: 0, max: 100, step: 5 } }] }]);
  ctx.handle('level', ({ value }) => { level = value; got.push(['level', value]); ctx.ui.refresh(); });
  ctx.handle('got', () => got);
  ctx.handle('cap', ({ path, args }) => { let at = ctx, fn = ctx; for (const p of path.split('.')) { at = fn; fn = fn[p]; } return fn.apply(at, args || []); });
};`);
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const runs = () => /twindesk-engine plugin$/m.test(cp.execSync('ps -eo args', { encoding: 'utf8' }));
const is = (what, x) => { if (!x) throw new Error(what); };

(async () => {
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 48380, udpPort: 48381 }, updates: { auto: false }, setup: { done: true, skipped: [] } }));
  const x = cp.spawn('Xvfb', [':95', '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  await sleep(700);
  const env = { TWINDESK_SHELL_QUIET: '1', DISPLAY: ':95', GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' };
  let w = new Win(exe, path.join(ROOT, 'linux'), data, env);
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); x.kill(); fs.rmSync(home, { recursive: true, force: true }); };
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
    await step('switched off: its program ends', async () => {
      await w.call('plugins', { do: 'set', id: 'full', on: false });
      await until('gone', () => !runs());
    });
    await step('it quits', async () => { const c = await w.quit(); if (c !== 0) throw new Error(String(c)); });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) console.log(w.log.split('\n').slice(-30).join('\n'));
  clean(); process.exit(bad ? 1 : 0);
})();
