// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web in TwinDesk without Node.js: a made-up browser gets the page, pairs with the code, writes, moves the pointer here, and hears
// this computer; the TwinDesk Web pages here name it, answer it, and turn it all off.
//   node native/engine/test/app-web.js [twindesk-engine]   Linux; needs Xvfb, xclip, xdotool and the helper built
'use strict';
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine'), PORT = 48370;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdweb-')), data = path.join(home, 'data'), into = path.join(home, 'in');
for (const d of [data, into]) fs.mkdirSync(d);
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };

(async () => {
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 48360, udpPort: 48361 }, updates: { auto: false }, setup: { done: true, skipped: [] }, files: { receivedFolder: into }, web: { on: false, port: PORT } }));
  const x = cp.spawn('Xvfb', [':96', '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  await sleep(700);
  const env = { ...process.env, DISPLAY: ':96' };
  const w = new Win(exe, path.join(ROOT, 'linux'), data, { TWINDESK_SHELL_QUIET: '1', DISPLAY: ':96', GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' });
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); x.kill(); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-2500)); clean(); process.exit(2); }, 80000).unref();
  let ws, heard = [], id;
  const web = () => w.state.web, dev = () => web().devices.find((d) => d.id === id);
  const send = (m) => ws.send(JSON.stringify(m)), told = (what, fn, ms) => until(what, () => heard.find(fn), ms).catch((e) => { throw new Error(`${e.message}: ${JSON.stringify(heard.slice(-5)).slice(0, 600)}`); });
  try {
    await w.up();
    await step('off: nothing answers; on: the page is there', async () => {
      if (web().running || web().cfg.on || web().cfg.port !== PORT) throw new Error(JSON.stringify(web().cfg));
      if (await fetch(`http://127.0.0.1:${PORT + 1}/`).catch(() => null)) throw new Error('it answers');
      await w.call('webSet', { on: true });
      await until('running', () => web().running && web().code, 15000);
      const r = await fetch(`http://127.0.0.1:${PORT + 1}/`), html = await r.text();
      if (r.status !== 200 || !/TwinDesk/.test(html)) throw new Error(`${r.status} ${html.slice(0, 200)}`);
      if (!JSON.parse(fs.readFileSync(path.join(data, 'settings.json'))).web.on) throw new Error('not kept');
    });
    await step('a browser pairs with the code', async () => {
      ws = new WebSocket(`ws://127.0.0.1:${PORT + 1}/ws`);
      ws.onmessage = (e) => heard.push(JSON.parse(e.data));
      await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('no connection')); });
      send({ t: 'pair', code: web().code, name: 'My iPhone', os: 'ios', model: 'iPhone 15' });
      const m = await told('paired', (y) => y.t === 'paired'); id = m.id;
      await until('it here', () => dev() && dev().online !== false && dev().name === 'My iPhone');
      await until('a notification', () => w.notes.some((n) => n.title === 'My iPhone is paired'));
    });
    await step('text both ways, a name, what it may do', async () => {
      send({ t: 'chat', text: 'From the browser' });
      await until('its text here', () => dev().chat.some((c) => c.text === 'From the browser'));
      await w.call('webSendText', { id, text: 'From here' });
      await told('it there', (m) => /From here/.test(JSON.stringify(m)));
      await w.call('webRename', { id, name: 'Kitchen' }); await until('renamed', () => dev().name === 'Kitchen');
      await w.call('webAllow', { id, control: false }); await until('told', () => dev().allow.control === false);
      await w.call('webAllow', { id, control: true });
    });
    await step('its Remote page moves the pointer here', async () => {
      const at = () => { const r = cp.spawnSync('xdotool', ['getmouselocation'], { encoding: 'utf8', timeout: 1500, env }); return r.error ? null : r.stdout; }, was = at();
      send({ t: 'remote.hello' }); await told('allowed', (m) => m.t === 'remote.state' && m.allowed);
      await until('moved', () => { send({ t: 'remote.mm', dx: 30, dy: 20 }); const n = at(); return n && was && n !== was; }, 8000);
      await until('seen here', () => web().remote && web().remote.using);
    });
    await step('a file for it, and one out of its Drop', async () => {
      const f = path.join(home, 'note.txt'); fs.writeFileSync(f, 'hello');
      await w.call('webSendFiles', { id, paths: [f, path.join(home, 'gone')], kind: 'drop' });
      const c = await until('it in the Drop', () => dev().chat.find((y) => /note\.txt/.test(JSON.stringify(y))));
      w.answers.dialog = [path.join(into, 'saved.txt')];
      if (await w.call('webSaveItem', { id, item: c.id }) !== true || fs.readFileSync(path.join(into, 'saved.txt'), 'utf8') !== 'hello') throw new Error('not saved');
      await w.call('webDeleteItem', { id, item: c.id }); await until('deleted', () => !dev().chat.some((y) => y.id === c.id));
    });
    await step('forgotten, then off', async () => {
      const over = new Promise((ok) => { ws.onclose = ok; });
      await w.call('webForget', id); await until('gone', () => !dev()); await Promise.race([over, sleep(5000).then(() => { throw new Error('still connected'); })]);
      await w.call('webSet', { on: false }); await until('stopped', () => !web().running);
      if (await fetch(`http://127.0.0.1:${PORT + 1}/`).catch(() => null)) throw new Error('it answers');
    });
    await step('it quits', async () => { const c = await w.quit(); if (c !== 0) throw new Error(String(c)); });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) console.log(w.log.split('\n').slice(-30).join('\n'));
  clean(); process.exit(bad ? 1 : 0);
})();
