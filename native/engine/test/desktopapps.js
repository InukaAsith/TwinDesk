// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// desktopapps.cpp against linux/desktopapps.js: made-up app menus, Exec lines, icon themes and starts; and deckhost.cpp's counts and
// tools against Node's. node desktopapps.js <program> [seed]
'use strict';
const assert = require('assert'), cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), Module = require('module');
const seed = Number(process.argv[3]) || 1;
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-apps-')), home = path.join(root, 'home');
fs.mkdirSync(home); process.env.HOME = home;
let drawn = '';
const load = Module._load;
Module._load = function (id, ...a) { return id === 'electron' ? { BrowserWindow: class { isDestroyed() { return false; } async loadURL() {} }, nativeImage: { createFromPath: (p) => { drawn = p; return { isEmpty: () => true }; } } } : load.call(this, id, ...a); };
const real = fs.readFileSync;
fs.readFileSync = (p, ...a) => { if (String(p).endsWith('.svg')) { drawn = p; throw new Error('not here'); } return real(p, ...a); };
const today = require('../../../linux/desktopapps.js');

const child = cp.spawn(process.argv[2], { stdio: ['pipe', 'pipe', 'inherit'] });
let buf = '';
const wake = [];
child.stdout.on('data', (d) => { buf += d; for (let k; (k = buf.indexOf('\n')) >= 0; buf = buf.slice(k + 1)) wake.shift()(JSON.parse(buf.slice(0, k))); });
child.on('exit', (code) => { if (code !== 0) { console.error('FAIL the program ended:', code); process.exit(1); } });
const ask = (...q) => new Promise((ok) => { wake.push(ok); child.stdin.write(JSON.stringify(q) + '\n'); });
const env = async (k, v) => { if (v === null) delete process.env[k]; else process.env[k] = v; await ask('env', k, v); };

const IDS = ['a.desktop', 'org.x.B.desktop', 'z.desktop', 'readme.txt'], NAMES = ['Files', 'files', 'Édit', 'a b\\sc', 'Zoo\\\\x', '', '中', '1st'];
const EXEC = ['app %U', '"/opt/a b/run" --x="1 2" %f', 'env A=b -u X prog %i %c %k', '"q\\\\\\"d\\\\$" 100%% a%%b', 'flatpak run --x org.App.Name', "x 'y z' \\t\"\"", '', '%u', 'a\\nb', '"open'];
const entry = () => ['# hi', '[Desktop Entry]', `Type=${pick(['Application', 'Application', 'Application', 'Application', 'Link'])}`, ` Name = ${pick(NAMES)} `, ...(r() < 0.3 ? [`Name[de]=${pick(NAMES)}`] : []), ...(r() < 0.2 ? [`Name[de_AT]=${pick(NAMES)}`] : []), `Exec=${pick(EXEC)}`, `Icon=${pick(['ic', 'ghost', '/abs.png', ''])}`,
  ...(r() < 0.1 ? ['NoDisplay=true'] : []), ...(r() < 0.05 ? ['Hidden=true'] : []), ...(r() < 0.05 ? ['Terminal=true'] : []), ...(r() < 0.2 ? [`OnlyShowIn=${pick(['GNOME;', 'KDE;XFCE', ''])}`] : []), ...(r() < 0.2 ? [`NotShowIn=${pick(['GNOME', 'KDE;'])}`] : []),
  ...(r() < 0.3 ? [`TryExec=${pick(['there', 'gone', '/bin/sh', '/no/such', 'text'])}`] : []), ...(r() < 0.2 ? ['StartupWMClass=Klass'] : []), '=x', 'junk', '[Desktop Action new]', 'Name=Other', 'Exec=other'].join(pick(['\n', '\n', '\r\n']));
const shut = (f) => { try { return f(); } catch (e) { return e.message; } };

(async () => {
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'there'), '#!/bin/sh\n', { mode: 0o755 }); fs.writeFileSync(path.join(bin, 'text'), 'x', { mode: 0o644 });
  await env('HOME', home); await env('PATH', `${bin}:/usr/bin:/bin`);
  let apps = 0, icons = 0;
  for (let k = 0; k < 120; k++) {
    const dirs = [1, 2, 3].map((n) => path.join(root, `${k}-${n}`));
    for (const d of dirs) for (let n = int(0, 5); n--;) { const at = path.join(d, 'applications', pick(['', '', 'sub', 'sub/deep'])); fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, pick(IDS)), entry()); }
    for (const d of [...dirs, path.join(home, '.icons')]) for (let n = int(0, 4); n--;) { const at = path.join(d, d === dirs[0] || d === dirs[1] || d === dirs[2] ? 'icons' : '', pick(['Adwaita', 'hicolor', 'Zed']), pick(['256x256', '48x48', 'scalable', '16x16']), pick(['apps', 'applications', 'mimetypes'])); fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, pick(['ic', 'jc']) + pick(['.png', '.svg', '.xpm'])), 'x'); }
    if (r() < 0.3) fs.rmSync(path.join(home, '.icons'), { recursive: true, force: true });
    await env('XDG_DATA_HOME', pick([dirs[0], null, ''])); await env('XDG_DATA_DIRS', `${dirs[1]}:${dirs[2]}:${dirs[1]}`);
    await env('XDG_CURRENT_DESKTOP', pick(['GNOME', 'ubuntu:GNOME', 'KDE', '', null]));
    const want = today.list(), got = await ask('list');
    assert.deepStrictEqual(got.map((a) => ({ ...a })), JSON.parse(JSON.stringify(want)), `seed ${seed}: menu ${k}`);
    for (const a of want) {
      assert.deepStrictEqual(await ask('argv', a.exec, a), today.argv(a.exec, a), a.exec);
      drawn = ''; await today.icon(a, 64);
      assert.strictEqual(await ask('file', a.icon), drawn, `seed ${seed}: menu ${k}, the icon ${a.icon}`);
      apps++; if (drawn) icons++;
    }
  }
  assert.ok(apps > 100 && icons > 10, `${apps} ${icons}`);
  // Started: with its arguments, in the home folder, in a session of its own.
  const told = path.join(root, 'told');
  fs.writeFileSync(path.join(bin, 'tell'), `#!/bin/sh\nfor a; do echo "[$a]"; done > ${told}.tmp\npwd >> ${told}.tmp\nls /proc/$$/fd | wc -l >> ${told}.tmp\n[ "$(ps -o sid= -p $$ | tr -d ' ')" = $$ ] && echo own >> ${told}.tmp\nmv ${told}.tmp ${told}\n`, { mode: 0o755 });
  const start = async (f) => { fs.rmSync(told, { force: true }); const v = await f(); for (let n = 0; n < 200 && !fs.existsSync(told); n++) await new Promise((ok) => setTimeout(ok, 20)); return [v.exe, v.pid > 0, real(told, 'utf8')]; };
  for (const exec of ['tell "a b" %U %c 100%%', 'env X=1 tell x']) { const e = { name: 'N é', exec, icon: '' }; const [got, want] = [await start(() => ask('launch', e)), await start(() => today.launch(e))];
    const open = (v) => { let n; v[2] = v[2].replace(/\n(\d+)\nown\n$/, (x, d) => { n = +d; return '\nown\n'; }); return n; }; // what it was left open: never more than with Node, which passes on what it got itself
    const [ours, theirs] = [open(got), open(want)];
    assert.ok(ours <= theirs, `${ours} files left open, Node ${theirs}`);
    assert.deepStrictEqual(got, want, exec); }
  assert.strictEqual(await ask('launch', { exec: ' %U ' }), shut(() => today.launch({ exec: ' %U ' })));
  // Drawn: a PNG made smaller, an SVG (where librsvg is).
  fs.mkdirSync(path.join(root, 'pics'));
  const svg = path.join(root, 'pics', 'x.svg');
  fs.writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="20" height="20" fill="#ff0000"/><rect x="20" width="20" height="20" fill="#0000ff" fill-opacity="0.5"/></svg>');
  const pic = await ask('icon', { icon: svg }, 64), rsvg = cp.spawnSync('sh', ['-c', 'PATH=$PATH:/sbin:/usr/sbin ldconfig -p | grep -q librsvg-2.so.2']).status === 0;
  if (rsvg || pic) {
    assert.deepStrictEqual(pic.slice(0, 2), [64, 64]);
    const px = Buffer.from(pic[2], 'base64'), at = (x, y) => [...px.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4)];
    assert.deepStrictEqual(at(10, 60), [0, 0, 255, 255], 'BGRA: red on the left, over all its height');
    assert.deepStrictEqual(at(50, 2).slice(0, 3), [255, 0, 0]); assert.ok(Math.abs(at(50, 2)[3] - 128) < 2);
    const again = path.join(root, 'pics', 'big.png'); // what we wrote is a picture for us
    fs.writeFileSync(svg, 'rubbish');
    assert.strictEqual(await ask('icon', { icon: svg }, 64), null);
    fs.writeFileSync(again, 'no picture');
    assert.strictEqual(await ask('icon', { icon: again }, 64), null);
  }
  // This computer, as Node counts it.
  const sum = () => os.cpus().reduce((a, { times: t }) => [a[0] + t.idle, a[1] + t.user + t.nice + t.sys + t.idle + t.irq], [0, 0]);
  const was = sum(), h = await ask('host', 'tell', told), now = sum();
  if (now[1] > 0) { assert.ok(Math.abs(h[0] / h[1] - now[0] / now[1]) < 0.02, `${h} ${was} ${now}`); }
  assert.ok(Math.abs(h[3] - (1 - os.freemem() / os.totalmem())) < 0.1 && Math.abs(h[2] - os.loadavg()[0] / os.cpus().length) < 0.3, `${h}`);
  assert.deepStrictEqual(h.slice(4, 6), [true, 2]);
  assert.deepStrictEqual((await ask('host', 'no-such', bin)).slice(4, 6), [false, 1]);
  const run = (c, ms) => new Promise((ok) => cp.execFile(c[0], c.slice(1), { timeout: ms }, (e, out) => ok([e ? e.message : '', e ? '' : out])));
  for (const c of [['sh', '-c', 'echo "é $1"', 'x', 'a b'], ['sh', '-c', 'echo no >&2; exit 3'], ['no-such-tool', '-x'], ['sh', '-c', 'exec sleep 5']]) assert.deepStrictEqual(await ask('run', c, 400), await run(c, 400), c.join(' '));
  child.stdin.end();
  await new Promise((ok) => child.on('close', ok));
  fs.rmSync(root, { recursive: true });
  console.log(`desktopapps: ${apps} apps, ${icons} icons the same (seed ${seed}); started, drawn${rsvg ? '' : ' (no librsvg)'}, counted`);
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message.slice(0, 2500)); child.kill(); process.exit(1); });
