// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js and this computer's apps on another one (AppPcApps): the list, an app opened from there, its window's picture offered, typed
// into, resized and closed; a window taken over the edge with the move key, used there, and back. The other computer is made up, the windows are real.
//   node native/engine/test/app-apps.js [twindesk-engine] [several]   needs Xvfb, openbox, xterm, xdotool and the helper built
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const args = process.argv.slice(2), several = args.includes('several'), ROOT = path.join(__dirname, '../../..');
const exe = args.find((a) => a !== 'several') || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdapps-')), data = path.join(home, 'data'), share = path.join(home, 'share'), typed = path.join(home, 'typed');
const DISPLAY = several ? ':126' : ':125', PORT = several ? 48370 : 48360, ID = 'c9'.repeat(16), TOKEN = 'c9'.repeat(32), APP = 'tdtest.desktop', others = [];
for (const d of [data, path.join(share, 'applications')]) fs.mkdirSync(d, { recursive: true });
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const is = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };
const env = { ...process.env, DISPLAY }, xdo = (...a) => String(cp.spawnSync('xdotool', a.map(String), { env }).stdout).trim();
const push = (dx, dy) => cp.spawnSync(path.join(home, 'xt'), ['rel', String(dx), String(dy)], { env }); // as a mouse moves
const place = (wid) => Object.fromEntries(xdo('getwindowgeometry', '--shell', wid).split('\n').map((l) => l.split('=')).map(([k, v]) => [k, Number(v)]));

(async () => {
  fs.writeFileSync(path.join(share, 'applications', APP), `[Desktop Entry]\nType=Application\nName=Test Notes\nExec=xterm -class TdTest -geometry 60x12+200+150 -e ${path.join(home, 'notes')}\nStartupWMClass=TdTest\nIcon=${path.join(ROOT, 'linux/assets/icon.png')}\n`);
  fs.writeFileSync(path.join(home, 'notes'), `#!/bin/sh\nread x; echo "$x" > ${typed}; exec sleep 100\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: ID, name: 'Desk', os: 'win', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: Date.now(), lastSeen: Date.now() }]));
  if (several) fs.writeFileSync(path.join(data, 'multi.json'), '{"on":true}');
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: PORT, udpPort: PORT + 1 }, updates: { auto: false }, clipboard: { enabled: false }, kvm: { mouse: true, keyboard: true, pcSide: 'left', edges: { right: ID } } }));
  others.push(cp.spawn('Xvfb', [DISPLAY, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' }));
  if (cp.spawnSync('cc', ['-O1', '-o', path.join(home, 'xt'), path.join(ROOT, 'linux-helper/dev/xt.c'), '-lX11', '-lXtst'], { stdio: 'inherit' }).status) throw new Error('xt can’t be built');
  await sleep(700);
  others.push(cp.spawn('openbox', [], { env, stdio: 'ignore' }));
  const w = new Win(exe, path.join(ROOT, 'linux'), data, { TWINDESK_SHELL_QUIET: '1', MACSHARE_HELPER_TEST_XTEST: '1', DISPLAY, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/none', HOME: home, XDG_DATA_HOME: share, XDG_DATA_DIRS: path.join(home, 'none') });
  const real = w._on.bind(w);
  w._on = (m) => { if (m.op === 'cursor') { const [x, y] = xdo('getmouselocation', '--shell').split('\n').map((l) => Number(l.split('=')[1])); w.answers.cursor = { x, y }; } real(m); };
  let ws, heard = [];
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); cp.spawnSync('pkill', ['-f', typed]); for (const o of others.reverse()) o.kill(); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-3500)); clean(); process.exit(2); }, 60000).unref();
  const send = (m) => ws.send(JSON.stringify(m)), told = (what, fn, ms) => until(`${what}: ${JSON.stringify(heard.slice(-6)).slice(0, 900)}`, () => heard.find(fn), ms);
  const last = (t) => heard.filter((m) => m.t === t).pop(), pc = () => w.state.pcApps, windows = () => (last('papp.windows') || { windows: [] }).windows;
  const allow = (on) => (several ? w.call('setConsent', ID, 'apps', 'out', on) : w.call('setPcApps', { allow: on }));
  try {
    await w.up();
    await step('before anyone is here', async () => { const v = pc(); is(v && v.wayland === false && v.moved === 0 && v.open === 0 && v.kdeMoves === false, v); });
    await step('this computer’s own list, with the icon', async () => {
      if (several) return is(Array.isArray(await w.call('ownApps')), 'no list');
      const l = await w.call('ownApps'); is(l.length === 1 && l[0].id === APP && l[0].name === 'Test Notes' && /^data:image\/png;base64,/.test(l[0].icon), l);
    });
    ws = await until('a connection', () => new Promise((ok) => { const s = new WebSocket(`wss://127.0.0.1:${PORT}`); s.onopen = () => ok(s); s.onerror = () => ok(null); }));
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.t === 'ping') return send({ t: 'pong', ts: m.ts });
      heard.push(m);
      if (m.t === 'kvm.take') send({ t: 'kvm.accept', route: m.route, crossingModifierV1: true });
    };
    const there = [{ id: '1', x: 0, y: 0, w: 1920, h: 1080, scale: 1, primary: true }];
    heard = []; send({ t: 'hello', v: 1, id: ID, name: 'Desk', os: 'win', token: TOKEN, displays: there });
    await told('welcomed', (m) => m.t === 'welcome');
    send({ t: 'papp.policy', accept: true });
    await step('it isn’t allowed: no list, and nothing opens', async () => {
      await allow(false); await until('off', () => !pc().allow && pc().macAccepts);
      send({ t: 'papps.list' }); is((await told('the list', (m) => m.t === 'papps.result')).apps.length === 0, last('papps.result'));
      send({ t: 'papp.launch', id: APP }); is(!(await told('an answer', (m) => m.t === 'papp.launched')).ok && !xdo('search', '--class', 'TdTest'), 'it opened');
    });
    let wid = 0;
    await step('allowed: the list, an app opened from there, and its window’s picture offered', async () => {
      heard = []; await allow(true); await until('on', () => pc().allow);
      send({ t: 'papps.list' }); const l = (await told('the list', (m) => m.t === 'papps.result' && m.apps.length)).apps; is(l[0].id === APP && l[0].icon, l);
      send({ t: 'papp.launch', id: APP }); is((await told('an answer', (m) => m.t === 'papp.launched')).ok, last('papp.launched'));
      const x = await until('its window: ' + w.log.slice(-600), () => windows().find((q) => q.id === APP)); wid = x.wid; is(x.w > 100 && x.maxW === 1280, x);
      const o = await told('its picture', (m) => m.t === 'rtc2.offer'); is(o.kind === 'window' && o.wid === wid && /^v=0/.test(o.sdp || (o.description || {}).sdp || ''), o);
      await until('told here', () => pc().open === 1 && pc().streaming === 1);
    });
    await step('typed into from there', async () => {
      send({ t: 'in.mm', wid, x: 0.5, y: 0.5 }); send({ t: 'in.md', wid, b: 0, x: 0.5, y: 0.5, m: 0, n: 1 }); send({ t: 'in.mu', wid, b: 0, x: 0.5, y: 0.5, m: 0, n: 1 });
      await sleep(300);
      for (const code of ['KeyT', 'KeyE', 'KeyA', 'Enter']) { send({ t: 'in.kd', wid, code, m: 0 }); send({ t: 'in.ku', wid, code, m: 0 }); }
      await until('it', () => fs.existsSync(typed) && fs.readFileSync(typed, 'utf8') === 'tea\n', 8000);
    });
    await step('resized from there', async () => { send({ t: 'papp.size', wid, w: 700, h: 400 }); await until('its size', () => { const p = place(wid); return Math.abs(p.WIDTH - 700) < 20 && Math.abs(p.HEIGHT - 400) < 40; }, 6000); });
    await step('closed from there: it’s closed', async () => {
      send({ t: 'papp.close', wid }); await until('gone', () => !xdo('search', '--class', 'TdTest'), 8000);
      await until('told', () => windows().length === 0 && pc().open === 0 && pc().streaming === 0); await told('its picture ended', (m) => m.t === 'rtc2.stop');
    });
    // Move windows: grabbed with the move key, over the edge the other computer is at.
    const side = () => (several && [...w.log.matchAll(/watching sides: (left|right|top|bottom)=/g)].map((m) => m[1]).pop()) || 'right'; // the settings say so, and with several the map, by the devices' ids
    let own = 0;
    const grab = async () => {
      const p = place(own), out = { left: [0, 400], right: [1279, 400], top: [640, 0], bottom: [640, 799] }[side()] || [1279, 400];
      xdo('mousemove', p.X + 60, p.Y + 60); xdo('keydown', 'Shift_L'); await sleep(80); xdo('mousedown', 1); await sleep(80);
      const n = 12, a = [p.X + 60, p.Y + 60];
      for (let k = 1; k <= n; k++) { xdo('mousemove', Math.round(a[0] + (out[0] - a[0]) * k / n), Math.round(a[1] + (out[1] - a[1]) * k / n)); await sleep(15); }
      const dx = side() === 'left' ? -20 : side() === 'right' ? 20 : 0, dy = side() === 'top' ? -20 : side() === 'bottom' ? 5 : 0;
      for (let k = 0; k < 40 && w.state.kvmState.mode === 'home'; k++) { push(dx, dy); await sleep(20); }
      xdo('mouseup', 1); xdo('keyup', 'Shift_L');
    };
    await step('a window moved over the edge: its picture there, itself out of the way', async () => {
      await allow(false); await w.call('setPcApps', { moveWindows: true, moveKey: 'ShiftLeft' });
      others.push(cp.spawn('xterm', ['-class', 'TdMine', '-geometry', '60x12+300+200', '-e', 'sleep 100'], { env, stdio: 'ignore' }));
      own = Number(await until('a window', () => xdo('search', '--class', 'TdMine').split('\n').pop())); await sleep(600);
      heard = []; await grab();
      const x = await until(`it there (${JSON.stringify(w.state.kvm).slice(0, 700)}) ${w.log.slice(-500)}`, () => windows().find((q) => q.moved), 8000);
      is(x.wid === own, [x, own]); await told('its picture', (m) => m.t === 'rtc2.offer' && m.wid === own); await until('here', () => pc().moved === 1);
      await until('out of the way: ' + JSON.stringify(place(own)), () => place(own).X > 1200, 5000);
    });
    await step('closed there: it comes back to where it was, still open', async () => {
      send({ t: 'papp.close', wid: own });
      await until('back', () => { const p = place(own); return pc().moved === 0 && Math.abs(p.X - 300) < 30 && Math.abs(p.Y - 200) < 50; }, 8000);
    });
    await step('moved again, and dragged home: under the pointer', async () => {
      send({ t: 'kvm.home', route: (last('kvm.take') || {}).route, side: 'right', offset: 0.5 }); await until('home: ' + JSON.stringify(w.state.kvmState.mode), () => w.state.kvmState.mode === 'home', 8000);
      heard = []; await grab(); await until('there', () => pc().moved === 1, 8000); await until('out of the way', () => place(own).X > 1200, 5000);
      send({ t: 'kvm.home', route: last('kvm.take').route, side: side(), offset: 0.5 }); await until('home', () => w.state.kvmState.mode === 'home', 8000);
      xdo('mousemove', 640, 300); send({ t: 'papp.return', wid: own });
      await until('back: ' + JSON.stringify(place(own)), () => { const p = place(own); return pc().moved === 0 && Math.abs(p.X + p.WIDTH / 2 - 640) < 40 && Math.abs(p.Y - 288) < 40; }, 8000);
    });
    await step('quitting brings a moved window back', async () => {
      heard = []; await grab(); await until('there', () => pc().moved === 1, 8000); await until('out of the way', () => place(own).X > 1200, 5000);
      is(await w.quit() === 0, 'it ended with ' + w.code); await until('back: ' + JSON.stringify(place(own)), () => place(own).X < 1000, 3000);
    });
  } catch (e) { bad++; console.log('FAIL ' + e.message + '\n' + w.log.slice(-2500)); }
  if (bad) console.log(w.log.slice(-2500));
  clean();
  process.exit(bad ? 1 : 0);
})();
