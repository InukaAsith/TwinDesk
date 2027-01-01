// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the Mac engine asks its two helpers to watch and draw, and that what they say gets where it belongs: a phone on the cable, whether
// notifications can be read, a plugin's events and its crossing animation, and ReZume's look at what's in front. Again after a helper
// crashed. The helper is a stand-in (mac-files-helper.js), the other computer is made up here. One device and several.
//   node native/engine/test/app-machelper.js   on a Mac, the engine built
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), exe = path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tdmachelper-'))), app = path.join(home, 'mac'), all = [];
fs.mkdirSync(app);
for (const name of ['native', 'shared', 'assets']) fs.symlinkSync(path.join(ROOT, name), path.join(home, name));
for (const name of fs.readdirSync(path.join(ROOT, 'mac'))) fs.symlinkSync(path.join(ROOT, 'mac', name), path.join(app, name));
const helper = path.join(home, 'mac-helper/.build/release/macshare-helper');
fs.mkdirSync(path.dirname(helper), { recursive: true });
fs.copyFileSync(path.join(__dirname, 'mac-files-helper.js'), helper), fs.chmodSync(helper, 0o755);
const PLUGIN = path.join(home, 'watcher');
fs.mkdirSync(PLUGIN);
fs.writeFileSync(path.join(PLUGIN, 'twindesk-plugin.json'), JSON.stringify({ id: 'watcher', name: 'Watcher', version: '1.0.0', description: 'For a test.', author: 'TwinDesk', license: 'GPL-3.0', engines: { api: 1 }, main: 'main.js', needs: ['events'], wants: ['crossing'] }));
fs.writeFileSync(path.join(PLUGIN, 'main.js'), `exports.activate = (ctx) => {
  const got = [];
  for (const n of ['computer.windowDrag', 'app.front']) ctx.events.on(n, (x) => got.push([n, x]));
  ctx.handle('got', () => got);
  ctx.handle('anim', (a) => { ctx.crossing.set(a); return true; });
  ctx.handle('play', (o) => { ctx.crossing.preview(o); return true; });
  ctx.handle('why', () => ctx.crossing.why());
};`);
const ID = 'a'.repeat(32), TOKEN = 'cd'.repeat(32), DOT = { ms: 300, frames: [[[0, 0xff0000, 1, 0, 20, 0, 10]], [[0, 0xff0000, 0.5, 0, 30, 0, 12]]] };
const ANSWERS = { usbWatch: { present: false }, frontWatch: { ax: true }, notifWatch: { readable: true }, deckWins: { front: 7, minimized: [], windows: [{ wid: 7, pid: 1, app: 'Safari', title: 'A page', x: 0, y: 0, w: 100, h: 100 }] } };
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { await fn(); console.log(`ok   ${what}, ${Date.now() - at} ms`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const is = (x, why) => { if (!x) throw new Error(typeof why === 'string' ? why : JSON.stringify(why)); };

async function run(multi, port) {
  const in_ = multi ? 'several: ' : '', data = path.join(home, String(port));
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: ID, name: 'Desk PC', os: 'windows', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: Date.now(), lastSeen: Date.now() }]));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, ui: { setupDone: true }, clipboard: { enabled: false }, notifs: { send: true, receive: true } }));
  if (multi) fs.writeFileSync(path.join(data, 'multi.json'), '{"on":true}');
  const w = new Win(exe, app, data, { MACSHARE_PROFILE: data, TD_FILES_DIR: data, TD_ANSWERS: JSON.stringify(ANSWERS), TWINDESK_SHELL_QUIET: '1' });
  w.data = data, all.push(w);
  const cmds = () => { try { return fs.readFileSync(path.join(data, 'commands'), 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)); } catch { return []; } };
  w.cmds = cmds;
  const crossers = () => new Set(cmds().filter((m) => m.cmd === 'kvmConfig').map((m) => m.pid));
  const asked = (cmd, cross = false, from = 0) => { const c = crossers(); return cmds().slice(from).filter((m) => m.cmd === cmd && c.has(m.pid) === cross); };
  const emit = async (name, ...l) => {
    await until('the last event read', () => !fs.existsSync(path.join(data, name)));
    fs.writeFileSync(path.join(data, 'next'), JSON.stringify(l)), fs.renameSync(path.join(data, 'next'), path.join(data, name));
  };
  let p;
  const op = async (o, args) => { const r = await p.ask('plugins', { do: 'call', id: 'watcher', op: o, args }); if (!r || r.ok === false) throw new Error(`${o}: ${JSON.stringify(r)}`); return r.value === undefined ? r.result : r.value; };
  const heard = (what, name, fn) => until(`told of ${what}`, async () => (await op('got')).find((g) => g[0] === name && fn(g[1])), 6000);
  await w.up();
  await step(in_ + 'a phone on the cable is watched for', async () => { await until('asked', () => asked('usbWatch').length); is(!asked('usbWatch', true).length, 'the crossing’s was asked too'); await emit('event2', { event: 'usbAdb', present: true }); });
  await step(in_ + 'whether notifications can be read, as the helper says', async () => {
    const access = (x) => until(() => x + ': ' + JSON.stringify(w.state.notifs).slice(0, 300), () => w.state.notifs && w.state.notifs.access === x, 6000);
    await access('ok');
    await emit('event2', { event: 'notifState', state: 'noAccess' }), await access('noAccess');
    await emit('event2', { event: 'notifState', state: 'ok' }), await access('ok');
  });
  await step(in_ + 'a plugin that listens runs', async () => {
    await w.call('plugins', { do: 'open', known: ['events'], accent: '#0a84ff', icons: {} });
    p = await until('the Plugins window', () => [...w.small.values()].find((s) => s.url.includes('plugins-window.html')));
    await p.ask('plugins', { do: 'allowManual', on: true });
    w.answers.dialog = [path.join(PLUGIN, 'twindesk-plugin.json')];
    const r = await p.ask('plugins', { do: 'manual' }), its = (x) => x.view.plugins.find((q) => q.id === 'watcher');
    is(r.ok, r);
    if (!its(r).on) await p.ask('plugins', { do: 'set', id: 'watcher', on: true });
    await until('it running', async () => { const v = its(await p.ask('plugins', { do: 'get' })); if (v.error) throw new Error(v.error); return v.running; });
  });
  await step(in_ + 'it’s told of a window being dragged, and of the app in front', async () => {
    await until('both watched', () => asked('deckDragWatch').some((m) => m.on) && asked('frontWatch').some((m) => m.on && m.who === 'plugins'), 6000);
    await emit('event2', { event: 'winDrag', at: 'move', wid: 5, x: 10, y: 20 }, { event: 'front' });
    await heard('the drag', 'computer.windowDrag', (x) => x.at === 'move' && x.id === 5 && x.x === 10 && x.y === 20);
    await heard('the app', 'app.front', (x) => x.app === 'Safari' && x.title === 'A page');
  });
  await step(in_ + 'its crossing animation: both helpers have it, one plays it', async () => {
    await op('anim', { leave: DOT, arrive: DOT });
    for (const cross of [false, true]) await until(() => `told, ${cross}`, () => asked('crossAnim', cross).some((m) => m.anim && m.anim.leave.ms === 300), 6000);
    is((await op('why')) === '', 'why not');
    await op('play', {});
    const m = await until('played', () => asked('crossAnimPlay')[0], 6000);
    is(m.leaving === true && ['left', 'right', 'top', 'bottom'].includes(m.side) && Number.isFinite(m.x) && Number.isFinite(m.y), m);
    is(!asked('crossAnimPlay', true).length, 'the crossing’s played it too');
  });
  let ws, got = [];
  const send = (m) => ws.send(JSON.stringify(m)), told = (what, fn) => until(() => `${what}: ${JSON.stringify(got.slice(-6)).slice(0, 600)}`, () => got.find(fn), 8000);
  const own = (on, from = 0) => asked('frontWatch', false, from).filter((m) => m.on === on && !m.who);
  await step(in_ + 'ReZume looks when what’s in front changes', async () => {
    ws = await until('a connection', () => new Promise((ok) => { const s = new WebSocket('wss://127.0.0.1:' + port); s.onopen = () => ok(s); s.onerror = () => ok(null); }));
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 'ping') return send({ t: 'pong', ts: m.ts }); got.push(m); };
    send({ t: 'hello', v: 1, id: ID, name: 'Desk PC', os: 'windows', token: TOKEN, mesh: multi ? 1 : undefined });
    await told('welcomed', (m) => m.t === 'welcome');
    if (multi) {
      await until('it’s there', () => w.state.mesh.connectedIds.includes(ID));
      await w.call('rezumeDo', { a: 'with', id: ID }); await told('picked', (m) => m.t === 'rz.partner' && m.on);
    }
    await w.call('setReZume', { on: true });
    await told('on', (m) => m.t === 'rz.policy' && m.on);
    send({ t: 'rz.policy', on: true, web: true, docs: true, apps: true, push: true, windows: false, live: false });
    await until('watched', () => own(true).length, 8000);
    await sleep(600); // its first look at what's in front
    is(!/ReZume couldn’t start/.test(w.log), 'it stopped');
  });
  await step(in_ + 'a helper that crashed is asked again', async () => {
    const from = cmds().length;
    await emit('event2', { end: 1 });
    await until(() => 'all of it again: ' + cmds().slice(from).map((m) => m.cmd).join(' '), () => asked('usbWatch', false, from).length && own(true, from).length && asked('deckDragWatch', false, from).length &&
      asked('frontWatch', false, from).some((m) => m.who === 'plugins') && asked('crossAnim', false, from).some((m) => m.anim), 15000);
    const then = cmds().length;
    await emit('event', { end: 1 });
    await until(() => 'the crossing’s: ' + cmds().slice(then).map((m) => m.cmd).join(' '), () => asked('crossAnim', true, then).some((m) => m.anim), 15000);
  });
  await step(in_ + 'off: nothing is watched for any more', async () => {
    await w.call('setReZume', { on: false });
    await until('ReZume’s', () => own(false).length, 6000);
    await p.ask('plugins', { do: 'set', id: 'watcher', on: false });
    await until('the plugin’s', () => asked('deckDragWatch').some((m) => m.on === false) && asked('frontWatch').some((m) => m.who === 'plugins' && m.on === false), 6000);
    await until('ours again', () => [false, true].every((c) => { const l = asked('crossAnim', c); return l.length && !l[l.length - 1].anim; }), 6000);
  });
  if (ws) ws.close();
  await step(in_ + 'it quits', async () => { const c = await w.quit(); is(c === 0, String(c)); });
}
const clean = () => { for (const w of all) if (w.code === null) w.p.kill('SIGKILL'); fs.rmSync(home, { recursive: true, force: true }); };
const show = () => { for (const w of all) console.log(`---- ${path.basename(w.data)}\n${w.log.split('\n').slice(-25).join('\n')}\n${w.cmds().slice(-12).map((x) => JSON.stringify(x).slice(0, 200)).join('\n')}`); };
setTimeout(() => { console.log('FAIL it took too long'); show(); clean(); process.exit(2); }, 110000).unref();
(async () => {
  for (const [multi, port] of [[false, 48790], [true, 48830]]) try { await run(multi, port); } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) show();
  await sleep(50);
  clean();
  process.exit(bad ? 1 : 0);
})();
