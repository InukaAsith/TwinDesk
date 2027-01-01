// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Neko in TwinDesk's own window, drawn by the real window program, with a real pointer: the cat comes to it, stands still at rest, goes
// under the other windows with Only on the desktop, and no program of its own runs.
//   node native/engine/test/app-cat.js <twindesk-plugins folder> [twindesk-engine]   Linux; needs Xvfb, picom, openbox, xdotool, ImageMagick and native/shell built. SHOT=<file.png>: a picture of it
'use strict';
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js'), realShell = require('./realshell.js');
const ROOT = path.join(__dirname, '../../..'), from = process.argv[2], exe = process.argv[3] || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdcat-')), data = path.join(home, 'data'), near = 90 + (process.pid % 300), D = `:${near}`, procs = [];
fs.mkdirSync(data);
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 48790 + (process.pid % 200) * 2, udpPort: 48791 + (process.pid % 200) * 2 }, updates: { auto: false }, setup: { done: true, skipped: [] } }));
const env = { HOME: home, XDG_CACHE_HOME: home, XDG_RUNTIME_DIR: home, TWINDESK_SHELL_QUIET: '1', DISPLAY: D, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere', LIBGL_ALWAYS_SOFTWARE: '1' };
const run = (c, ...a) => cp.spawnSync(c, a, { env: { ...process.env, ...env }, maxBuffer: 64 << 20 }), start = (c, ...a) => { const p = cp.spawn(c, a, { env: { ...process.env, ...env }, stdio: 'ignore' }); procs.push(p); return p; };
let w, bad = 0;
const clean = () => { if (w && w.code === null) w.p.kill('SIGKILL'); for (const p of procs) p.kill(); fs.rmSync(home, { recursive: true, force: true }); };
const end = (e) => { console.log('FAIL', e.message, '\n' + (w ? w.log.slice(-2500) : '')); clean(); process.exit(1); };
process.on('unhandledRejection', end);
setTimeout(() => end(new Error('it took too long')), 75000).unref();
const ok = (what, yes, more) => { if (!yes) bad++; console.log(`${yes ? 'ok  ' : 'FAIL'} ${what}${more === undefined ? '' : ': ' + more}`); };
// Where the screen isn't black, as it is behind everything: {x, y, w, h, n}.
const drawn = () => { const b = run('import', '-window', 'root', '-depth', '8', 'rgb:-').stdout; let n = 0, l = 1e9, t = 1e9, r = 0, d = 0; for (let y = 0; y < 800; y++) for (let x = 0; x < 1280; x++) { const i = (y * 1280 + x) * 3; if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 0) continue; n++; l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); d = Math.max(d, y); } return { n, x: (l + r) / 2, y: (t + d) / 2, w: r - l + 1, h: d - t + 1 }; };
const point = (x, y) => run('xdotool', 'mousemove', String(x), String(y));

(async () => {
  start('Xvfb', D, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'); await sleep(700);
  start('openbox'); await sleep(500); start('picom', '--backend', 'xrender', '--config', '/dev/null'); await sleep(700);
  point(900, 400);
  w = new Win(exe, path.join(ROOT, 'linux'), data, { ...env, PATH: '/usr/bin:/bin:' + process.env.PATH });
  Object.assign(w.answers, { windows: { list: [], blind: false }, idle: 0 });
  await realShell(w, /cat\.html/, env);
  await w.up();
  await w.call('plugins', { do: 'open', known: [], accent: '#0a84ff', icons: {} });
  const p = await until('the Plugins window', () => [...w.small.values()].find((s) => s.url.includes('plugins-window.html')));
  await p.ask('plugins', { do: 'allowManual', on: true });
  w.answers.dialog = [path.join(from, 'plugins/neko/twindesk-plugin.json')];
  const r = await p.ask('plugins', { do: 'manual', id: 'neko' }); if (!r.ok) throw new Error(r.why || JSON.stringify(r));
  await p.ask('plugins', { do: 'set', id: 'neko', on: true });
  await until('its window', () => /window is running/.test(w.log), 15000);
  await sleep(5500);
  let a = drawn(); if (process.env.SHOT) run('import', '-window', 'root', process.env.SHOT);
  ok('the cat sits by the pointer', a.n > 100 && a.w < 60 && a.h < 60 && Math.hypot(a.x - 900, a.y - 400) < 110, JSON.stringify(a));
  point(300, 600); await sleep(1700);
  const mid = drawn(); ok('it is on its way', mid.n > 100 && mid.x < a.x - 30 && mid.x > 340, JSON.stringify(mid));
  await sleep(6500); a = drawn();
  ok('it came along', a.n > 100 && Math.hypot(a.x - 300, a.y - 600) < 110, JSON.stringify(a));
  const procsOf = cp.execSync('ps -eo pid,ppid,args').toString(); ok('no program of its own', !/neko-linux\.py/.test(procsOf));
  // At rest: the processor time of TwinDesk and its plugin.
  const kids = (id) => procsOf.split('\n').map((s) => s.trim().split(/\s+/)).filter((s) => s[1] === String(id)).flatMap((s) => [s[0], ...kids(s[0])]), all = [String(w.p.pid), ...kids(w.p.pid)];
  const used = () => all.reduce((n, id) => { try { const f = fs.readFileSync(`/proc/${id}/stat`, 'utf8').split(') ')[1].split(' '); return n + +f[11] + +f[12]; } catch (_) { return n; } }, 0);
  const u = used(); await sleep(5000); const share = (used() - u) / 5; ok('at rest it costs little', share < 3, share.toFixed(1) + '% of one processor');
  // Only on the desktop: under an ordinary window.
  const x = start('xterm', '-geometry', '80x20+100+450', '-bg', 'black', '-fg', 'black', '-cr', 'black'); await sleep(900);
  const here = () => { const b = run('import', '-window', 'root', '-crop', `60x60+${Math.round(a.x - 30)}+${Math.round(a.y - 30)}`, '-depth', '8', 'rgb:-').stdout; let n = 0; for (let i = 0; i < b.length; i += 3) n += b[i] > 0; return n; };
  ok('over the windows', here() > 100);
  const v = await p.ask('plugins', { do: 'setting', id: 'neko', key: 'behind', value: true }); if (!v || v.ok === false) throw new Error(JSON.stringify(v));
  await sleep(2500); ok('under them with Only on the desktop', here() === 0, here());
  x.kill(); await sleep(700); ok('and there when they go', here() > 100);
  if (process.env.SHOW) console.log(w.log.slice(-4000));
  const c = await w.quit(); ok('it ends well', c === 0, c);
  clean(); process.exit(bad ? 1 : 0);
})();
