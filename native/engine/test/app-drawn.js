// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A window a plugin draws itself ({draw: true}, native/shell/drawing.h), by the real window program with a real pointer: shapes, text,
// pictures, pictures that turn by themselves, what the pointer does and files dropped on it; and no web view runs for it.
//   node native/engine/test/app-drawn.js [twindesk-engine]   Linux; needs Xvfb, picom, openbox, xdotool, ImageMagick and native/shell built. SHOT=<file.png>: a picture of it
'use strict';
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js'), realShell = require('./realshell.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tddrawn-')), data = path.join(home, 'data'), plugin = path.join(home, 'paint'), D = `:${490 + (process.pid % 300)}`, procs = [];
fs.mkdirSync(data); fs.mkdirSync(plugin);
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 49190 + (process.pid % 200) * 2, udpPort: 49191 + (process.pid % 200) * 2 }, updates: { auto: false }, setup: { done: true, skipped: [] } }));
fs.writeFileSync(path.join(plugin, 'twindesk-plugin.json'), JSON.stringify({ id: 'paint', name: 'Paint', version: '1.0.0', description: 'For a test.', author: 'TwinDesk', license: 'GPL-3.0', engines: { api: 1 }, main: 'main.js', wants: ['window', 'files'] }));
const RED = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP8zwACTGCSAQANHQEDgslx/wAAAABJRU5ErkJggg==';
fs.writeFileSync(path.join(plugin, 'main.js'), `exports.activate = (ctx) => {
  ctx.log('draws ' + (ctx.window.draws && ctx.window.lens));
  const win = ctx.window.open({ draw: true, at: { x: 100, y: 100 }, width: 400, height: 200, over: true, focusable: false, focus: false });
  win.image('red', '${RED}');
  win.draw([
    { box: [0, 0, 400, 200], round: [0, 0, 40, 40], fill: '#102040' },
    { box: [20, 20, 40, 40], fill: '#00ff00', seen: 0.5 },
    { circle: [100, 40, 20], fill: { line: [80, 0, 120, 0], stops: [[0, '#ff0000'], [1, '#0000ff']] } },
    { circle: [160, 40, 20], fill: { round: [160, 40, 20], stops: [[0, '#ffffff'], [1, '#000000']] } },
    { at: [1, 0, 0, 1, 200, 20], clip: { box: [0, 0, 20, 40] }, in: [{ path: 'M0 0h40v40h-40z', fill: '#ffff00' }] },
    { path: 'M260 20a20 20 0 1 1 0 40q-10-10 0-20t0-20', stroke: '#ff00ff', width: 4 },
    { image: 'red', box: [300, 20, 40, 40], round: 20 },
    { text: 'A long line of text that is far too wide for its box', box: [20, 90, 120, 20], size: 14, weight: 600, fill: '#ffffff' },
    { reel: [[{ box: [200, 90, 40, 40], fill: '#ffffff' }], [{ box: [260, 90, 40, 40], fill: '#ffffff' }]], ms: 400, name: 'r' },
    { lens: 'red', box: [340, 90, 40, 40], of: [300, 50, 120, 120], tint: '#0000ff80', light: 0, melt: ['top', 0.2, 0.6] }, { lens: 'none', box: [0, 0, 400, 200], of: [0, 0, 1, 1] }, { lens: 'red', box: [0, 0, 400, 200] },
    { nonsense: true }, null, { path: 'hello', fill: '#fff' }, { box: 'no', fill: 3 },
  ]);
  try { win.image('bad', '/etc/passwd'); ctx.log('bad: taken'); } catch (e) { ctx.log('bad: ' + e.message); }
  win.on('pointer', (e) => ctx.log('pointer ' + JSON.stringify(e)));
  win.on('drop', (l) => ctx.log('drop ' + JSON.stringify(l)));
  win.on('shown', () => ctx.log('shown'));
  win.measure([{ text: 'Hello', size: 20 }, { text: 'Hello', size: 40 }, { text: 'Hello Hello', size: 20 }, { text: '' }, { text: '1111', size: 20, even: true }, { text: '8888', size: 20, even: true }]).then((l) => ctx.log('wide ' + JSON.stringify(l)));
};`);
const env = { HOME: home, XDG_CACHE_HOME: home, XDG_RUNTIME_DIR: home, TWINDESK_SHELL_QUIET: '1', DISPLAY: D, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere', LIBGL_ALWAYS_SOFTWARE: '1' };
const run = (c, ...a) => cp.spawnSync(c, a, { env: { ...process.env, ...env }, maxBuffer: 64 << 20 }), start = (c, ...a) => { const p = cp.spawn(c, a, { env: { ...process.env, ...env }, stdio: 'ignore' }); procs.push(p); return p; };
let w, bad = 0;
const clean = () => { if (w && w.code === null) w.p.kill('SIGKILL'); for (const p of procs) p.kill(); fs.rmSync(home, { recursive: true, force: true }); };
const end = (e) => { console.log('FAIL', e.message, '\n' + (w ? w.log.slice(-2500) : '')); clean(); process.exit(1); };
process.on('unhandledRejection', end);
setTimeout(() => end(new Error('it took too long')), 60000).unref();
const ok = (what, yes, more) => { if (!yes) bad++; console.log(`${yes ? 'ok  ' : 'FAIL'} ${what}${more === undefined ? '' : ': ' + more}`); };
const shot = () => { const b = run('import', '-window', 'root', '-depth', '8', 'rgb:-').stdout; return (x, y) => [...b.subarray(((100 + y) * 800 + 100 + x) * 3, ((100 + y) * 800 + 100 + x) * 3 + 3)]; };
const like = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 14);
const X = (...a) => run('xdotool', ...a.map(String));

(async () => {
  start('Xvfb', D, '-screen', '0', '800x600x24', '-nolisten', 'tcp'); await sleep(700);
  start('openbox'); await sleep(400); start('picom', '--backend', 'xrender', '--config', '/dev/null'); await sleep(600);
  X('mousemove', 700, 500);
  w = new Win(exe, path.join(ROOT, 'linux'), data, { ...env, PATH: '/usr/bin:/bin:' + process.env.PATH });
  Object.assign(w.answers, { windows: { list: [], blind: false }, idle: 0 });
  await realShell(w, /no page/, env);
  await w.up();
  await w.call('plugins', { do: 'open', known: [], accent: '#0a84ff', icons: {} });
  const p = await until('the Plugins window', () => [...w.small.values()].find((s) => s.url.includes('plugins-window.html')));
  await p.ask('plugins', { do: 'allowManual', on: true });
  w.answers.dialog = [path.join(plugin, 'twindesk-plugin.json')];
  const r = await p.ask('plugins', { do: 'manual', id: 'paint' }); if (!r.ok) throw new Error(r.why || JSON.stringify(r));
  await p.ask('plugins', { do: 'set', id: 'paint', on: true });
  const said = (re) => (w.log.match(new RegExp(re, 'g')) || []).length, heard = (what, re) => until(what, () => said(re), 5000).then(() => ok(what, true), () => ok(what, false));
  await heard('it is known', 'draws true'); await heard('it shows', '\\bshown'); await heard('only a picture itself is taken', 'bad: image: a name');
  await heard('how wide a text is', 'wide \\['); { const l = JSON.parse(w.log.match(/wide (\[[^\]]*\])/)[1]); ok('twice as large is twice as wide, and digits are all as wide', l.length === 6 && l[0] > 30 && l[0] < 80 && Math.abs(l[1] - 2 * l[0]) < 3 && l[2] > 2 * l[0] && l[3] === 0 && l[4] === l[5], l.join()); }
  await sleep(600);
  let at = shot(); if (process.env.SHOT) run('import', '-window', 'root', '-crop', '420x220+90+90', process.env.SHOT);
  const is = (what, x, y, c) => ok(what, like(at(x, y), c), at(x, y).join());
  is('a box', 380, 100, [16, 32, 64]); is('round corners, and see-through outside them', 1, 198, [0, 0, 0]); is('half seen', 40, 40, [8, 143, 32]);
  is('colours along a line, its left', 84, 40, [230, 0, 25]); is('its right', 116, 40, [25, 0, 230]); is('colours outwards', 160, 40, [250, 250, 250]);
  is('moved and clipped', 210, 40, [255, 255, 0]); is('what is cut off', 230, 40, [16, 32, 64]); is('a line of arcs and curves', 280, 40, [255, 0, 255]);
  is('a picture', 320, 40, [255, 0, 0]); is('with round corners', 302, 22, [16, 32, 64]);
  is('through glass, with its tint', 360, 124, [127, 0, 128]); is('out of black', 360, 92, [0, 0, 0]);
  let n = 0, beyond = 0; for (let y = 90; y < 110; y++) for (let x = 20; x < 200; x++) if (at(x, y)[0] > 150) x < 141 ? n++ : beyond++; ok('text, cut where it ends', n > 100 && !beyond, `${n} and ${beyond} dots`);
  const turns = new Set(); for (let i = 0; i < 8; i++) { at = shot(); turns.add(at(220, 110)[0] > 200 ? 'a' : at(280, 110)[0] > 200 ? 'b' : '?'); await sleep(170); } ok('pictures that turn by themselves', [...turns].sort().join('') === 'ab', [...turns].join());
  X('mousemove', 150, 150); await heard('the pointer comes', 'pointer {"type":"enter","x":50,"y":50}');
  X('mousemove', 160, 170); await heard('it moves', 'pointer {"type":"move","x":60,"y":70}');
  X('click', 1); await heard('a press', 'pointer {"type":"down","x":60,"y":70,"button":0}'); await heard('let go', 'pointer {"type":"up","x":60,"y":70,"button":0}');
  X('click', 3); await heard('the other button', '"type":"down","x":60,"y":70,"button":2'); X('click', 5); await heard('the wheel', '"type":"wheel","x":60,"y":70,"dx":0,"dy":[1-9]');
  // Files: taken from a window at 500, 400 (dragsource.c moves itself to 100, 100: it's put elsewhere), let go over ours.
  const from = path.join(home, 'source'), file = path.join(home, 'a file.txt'); fs.writeFileSync(file, 'x');
  cp.execSync(`gcc -o "${from}" -x c - $(pkg-config --cflags --libs gtk+-3.0)`, { input: fs.readFileSync(path.join(__dirname, 'dragsource.c'), 'utf8').replace('GTK_WINDOW(w), 100, 100)', 'GTK_WINDOW(w), 100, 350)') });
  start(from, file); await sleep(900);
  X('mousemove', 200, 420); X('mousedown', 1); for (let i = 1; i <= 8; i++) { X('mousemove', 200 + i * 5, 420 - i * 25); await sleep(40); }
  await heard('files over it', 'pointer {"type":"files"'); X('mouseup', 1); await heard('dropped', `drop \\["${file}"\\]`); await heard('and no longer over it', 'pointer {"type":"nofiles"}');
  X('mousemove', 700, 500); await heard('the pointer leaves', 'pointer {"type":"leave"}');
  ok('no web view runs', !/WebKitWebProcess|twindesk-shell-pages/.test(cp.execSync('ps -eo args').toString().split('\n').filter((x) => x.includes(home)).join()) && !fs.readdirSync('/proc').some((d) => { try { return /^\d+$/.test(d) && fs.readFileSync(`/proc/${d}/environ`, 'latin1').includes('HOME=' + home) && /WebKit|shell-pages/.test(fs.readFileSync(`/proc/${d}/cmdline`, 'latin1')); } catch (_) { return false; } }));
  if (process.env.SHOW) console.log(w.log.slice(-4000));
  await p.ask('plugins', { do: 'set', id: 'paint', on: false }); await sleep(600); at = shot(); ok('off, it is gone', like(at(380, 100), [0, 0, 0]));
  const c = await w.quit(); ok('it ends well', c === 0, c);
  clean(); process.exit(bad ? 1 : 0);
})();
