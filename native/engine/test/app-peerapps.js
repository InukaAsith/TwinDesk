// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Two of TwinDesk without Node.js, each on a screen of its own: the other computer's apps here (AppPeerApps). Its list; one opened from here, its
// window as Share screen's viewer shows it, through TdStream; typed and clicked into, resized from both sides, a menu over it, the line broken and up
// again, closed; and the same through WebRTC. A window moved over the edge is here under the pointer, and back.
//   node native/engine/test/app-peerapps.js [twindesk-engine] [several]   needs Xvfb, openbox, xterm, xdotool, wmctrl, ffmpeg, native/screen and the helper built
'use strict';
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const args = process.argv.slice(2), several = args.includes('several'), ROOT = path.join(__dirname, '../../..');
const exe = args.find((a) => a !== 'several') || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdpeer-')), share = path.join(home, 'share'), typed = path.join(home, 'typed'), others = [], base = several ? 48420 : 48400, at0 = several ? 137 : 135;
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const is = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };
const xdo = (w, ...a) => String(cp.spawnSync('xdotool', a.map(String), { env: { ...process.env, DISPLAY: w.display } }).stdout).trim();
const place = (w, wid) => Object.fromEntries(xdo(w, 'getwindowgeometry', '--shell', wid).split('\n').map((l) => l.split('=')).map(([k, v]) => [k, Number(v)]));
const shut = (w, wid) => cp.spawnSync('wmctrl', ['-i', '-c', String(wid)], { env: { ...process.env, DISPLAY: w.display } }); // its X
const find = (w, name) => Number(xdo(w, 'search', '--onlyvisible', '--name', name).split('\n').pop());
// The colour of a place on a screen.
const colour = (w, x, y) => [...(cp.spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'x11grab', '-draw_mouse', '0', '-video_size', '4x4', '-i', `${w.display}+${Math.max(0, x)},${Math.max(0, y)}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).stdout || [])].slice(0, 3);
const near = (a, b) => a.length === 3 && a.every((v, k) => Math.abs(v - b[k]) < 40);
const start = (name, n) => {
  const data = path.join(home, name), display = ':' + (at0 + n), port = base + n * 10;
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, clipboard: { enabled: false }, macApps: { on: true }, pcApps: { allow: name === 'b', moveWindows: true, moveKey: 'ShiftLeft' }, kvm: { mouse: true, keyboard: true, pcSide: name === 'b' ? 'left' : 'right' } }));
  if (several) fs.writeFileSync(path.join(data, 'multi.json'), JSON.stringify({ on: true }));
  others.push(cp.spawn('Xvfb', [display, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' }));
  return { data, display, port };
};
const run = (o) => {
  others.push(cp.spawn('openbox', [], { env: { ...process.env, DISPLAY: o.display }, stdio: 'ignore' }));
  const w = Object.assign(new Win(exe, path.join(ROOT, 'linux'), o.data, { TWINDESK_SHELL_QUIET: '1', MACSHARE_HELPER_TEST_XTEST: '1', DISPLAY: o.display, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent', XDG_DATA_HOME: share, XDG_DATA_DIRS: '/nonexistent' }), o);
  const real = w._on.bind(w);
  w._on = (m) => { if (m.op === 'cursor') { const [x, y] = xdo(w, 'getmouselocation', '--shell').split('\n').map((l) => Number(l.split('=')[1])); w.answers.cursor = { x, y }; } real(m); };
  return w;
};

(async () => {
  fs.mkdirSync(path.join(share, 'applications'), { recursive: true });
  fs.writeFileSync(path.join(share, 'applications', 'tdtest.desktop'), `[Desktop Entry]\nType=Application\nName=Test Notes\nExec=xterm -class TdTest -bg #2040c0 -fg #ffffff -geometry 60x12+200+150 -e ${path.join(home, 'notes')}\nStartupWMClass=TdTest\nIcon=${path.join(ROOT, 'linux/assets/icon.png')}\n`);
  fs.writeFileSync(path.join(home, 'notes'), `#!/bin/sh\nread x; echo "$x" >> ${typed}; exec sleep 100\n`, { mode: 0o755 });
  const sa = start('a', 0), sb = start('b', 1);
  await sleep(900);
  const a = run(sa), b = run(sb);
  const clean = () => { for (const w of [a, b]) if (w.code === null) w.p.kill('SIGKILL'); cp.spawnSync('pkill', ['-f', path.join(home, 'notes')]); for (const o of others.reverse()) o.kill(); if (!process.env.KEEP) fs.rmSync(home, { recursive: true, force: true }); };
  const say = () => { for (const [n, w] of [['A, here', a], ['B, with the apps', b]]) console.log(`---- ${n}\n` + w.log.split('\n').slice(-30).join('\n')); };
  setTimeout(() => { console.log('FAIL it took too long'); say(); clean(); process.exit(2); }, 95000).unref();
  const id = (w) => w.state.device.id, apps = () => a.state.apps, TITLE = 'Test Notes|notes';
  const views = () => String(cp.spawnSync('pgrep', ['-P', String(a.p.pid), '-f', 'tdscreen view']).stdout).trim().split('\n').filter(Boolean).map(Number);
  const theirs = () => Number(xdo(b, 'search', '--onlyvisible', '--class', 'TdTest').split('\n').pop());
  try {
    await Promise.all([a.up(), b.up()]);
    await step('paired', async () => {
      a.call('connectAddress', '127.0.0.1:' + b.port);
      await until('a request', () => b.state.pairing && b.state.pairing.phase === 'request'); await until('the code', () => a.state.pairing && a.state.pairing.code);
      await a.call('confirmCode'); await b.call('respondPair', true);
      if (several) { await until('connected', () => a.state.mesh.connectedIds.length && b.state.mesh.connectedIds.length); await b.call('setConsent', id(a), 'apps', 'out', true); await a.call('setConsent', id(b), 'apps', 'in', true); }
      await until('connected: ' + JSON.stringify(a.state.link || {}).slice(0, 300), () => /Connected:/.test(a.log) && /Connected:/.test(b.log));
    });
    const opened = async (way, got = () => {}) => {
      await a.call('launchApp', 'tdtest.desktop');
      const wid = await until('its window here: ' + JSON.stringify(apps()), () => find(a, TITLE), 10000); got(wid);
      const p = () => { const q = place(a, wid); return [q.X + Math.round(q.WIDTH * 0.7), q.Y + Math.round(q.HEIGHT * 0.7)]; };
      await until('its picture: ' + colour(a, ...p()), () => near(colour(a, ...p()), [32, 64, 192]), 10000);
      await until('that way', () => way.test(b.log)); is(apps().open === 1, apps());
      return wid;
    };
    let wid = 0;
    await step('its list is here, with icons', async () => { await a.call('listApps'); await until(JSON.stringify(apps()).slice(0, 300), () => apps().list.length === 1 && apps().list[0].name === 'Test Notes' && /^data:image/.test(apps().list[0].icon)); });
    await step('one opened from here: its window, and in it its picture through TdStream', async () => { await opened(/TdStream \d+ live: a window/, (x) => { wid = x; }); });
    await step('as large as over there, in the middle', async () => {
      const h = place(a, wid), t = place(b, theirs()); is(Math.abs(h.WIDTH - t.WIDTH) <= 2 && Math.abs(h.HEIGHT - t.HEIGHT) <= 2, [h, t]); is(Math.abs(h.X + h.WIDTH / 2 - 640) < 30, h);
    });
    await step('clicked and typed into', async () => {
      const p = place(a, wid); xdo(a, 'mousemove', p.X + 100, p.Y + 50); await sleep(100); xdo(a, 'click', 1); await sleep(400);
      for (const k of ['t', 'e', 'a', 'Return']) xdo(a, 'key', k);
      await until('it: ' + a.log.slice(-300), () => fs.existsSync(typed) && fs.readFileSync(typed, 'utf8') === 'tea\n', 8000);
    });
    await step('resized here: over there too', async () => {
      xdo(a, 'windowsize', wid, 720, 420); await until('its size', () => { const t = place(b, theirs()); return Math.abs(t.WIDTH - 720) < 20 && Math.abs(t.HEIGHT - 420) < 20; }, 6000);
    });
    await step('resized there: here too', async () => {
      await sleep(1700); xdo(b, 'windowsize', theirs(), 500, 300); await until('its size: ' + JSON.stringify([place(a, wid), place(b, theirs())]), () => { const h = place(a, wid), t = place(b, theirs()); return Math.abs(h.WIDTH - t.WIDTH) <= 3 && Math.abs(h.HEIGHT - t.HEIGHT) <= 3 && t.WIDTH < 520; }, 6000);
      const p = place(a, wid); await until('its picture', () => near(colour(a, p.X + 300, p.Y + 200), [32, 64, 192]), 6000);
    });
    await step('the line broken: another try through TdStream', async () => {
      const [v] = views(); is(v, 'no viewer'); const n = (b.log.match(/live: a window/g) || []).length;
      process.kill(v, 'SIGSTOP'); try { await until('noticed there', () => /a window, failed/.test(b.log), 12000); } finally { process.kill(v, 'SIGCONT'); }
      await until('live again', () => (b.log.match(/live: a window/g) || []).length > n, 10000);
      const p = place(a, wid); await until('its picture', () => near(colour(a, p.X + 300, p.Y + 200), [32, 64, 192]), 6000);
    });
    await step('closed here: it’s closed there, and gone here', async () => {
      shut(a, wid); // the X as the window manager says it
      await until('gone', () => !theirs() && !find(a, TITLE) && apps().open === 0 && !views().length, 8000);
    });
    await step('through WebRTC, when that’s chosen', async () => {
      await b.call('setPcScreen', { webrtc: true }); const was = (b.log.match(/live: a window/g) || []).length;
      await opened(/./, (x) => { wid = x; }); is((b.log.match(/live: a window/g) || []).length === was, 'it was TdStream');
      const t = theirs(); shut(b, t); await until('gone here', () => !find(a, TITLE) && !views().length, 8000);
    });
    for (const [n, w] of [['A', a], ['B', b]]) await step(n + ' ends', async () => is(await w.quit() === 0, w.code));
  } catch (e) { bad++; console.log('FAIL ' + e.message); }
  if (bad) say();
  clean();
  process.exit(bad ? 1 : 0);
})();
