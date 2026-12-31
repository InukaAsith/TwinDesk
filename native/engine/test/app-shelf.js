// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Shelf in TwinDesk without Node.js, its window drawn by the real window program: files dragged onto it, out of it, to another device
// over the share corner, its menu and keys, a shake, and Files › Recent on the other side. FILM=<folder> keeps what the screen showed.
//   node native/engine/test/app-shelf.js [twindesk-engine] [several]   needs Xvfb, openbox, xdotool, xwininfo, imagemagick, GTK 3's headers, the shell and the helper built
'use strict';
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const args = process.argv.slice(2), several = args.includes('several'), film = process.env.FILM || '', ROOT = path.join(__dirname, '../../..');
const exe = args.find((a) => a !== 'several') || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdshelfapp-')), others = [], base = 48800 + (several ? 40 : 0), at0 = 170 + (several ? 2 : 0);
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const is = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };
const build = (out, src, libs) => { const r = cp.spawnSync('sh', ['-c', `cc -O1 -o "${path.join(home, out)}" "${src}" ${libs}`], { encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); return path.join(home, out); };
const start = (name, n) => {
  const data = path.join(home, name), into = path.join(home, name + '-in'), display = ':' + (at0 + n), port = base + n * 10;
  for (const d of [data, into]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, clipboard: { enabled: false }, files: { receivedFolder: into, dropToMac: true, acceptFromMac: true, shelf: false }, kvm: { mouse: false, keyboard: false } }));
  if (several) fs.writeFileSync(path.join(data, 'multi.json'), JSON.stringify({ on: true }));
  others.push(cp.spawn('Xvfb', [display, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' }));
  const env = { ...process.env, TWINDESK_SHELL_QUIET: '1', DISPLAY: display, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere', MACSHARE_HELPER_TEST_XTEST: '1' };
  return async () => {
    others.push(cp.spawn('openbox', [], { env, stdio: 'ignore' }));
    await sleep(400);
    const w = Object.assign(new Win(exe, path.join(ROOT, 'linux'), data, env), { into, display, port, env });
    others.push({ kill: ((r) => () => r.then((x) => x.end()))(require('./realshell.js')(w, /nothing/, env)) });
    return w;
  };
};
(async () => {
  if (film) fs.mkdirSync(film, { recursive: true });
  const makeA = start('a', 0), makeB = start('b', 1), xt = build('xt', path.join(ROOT, 'linux-helper/dev/xt.c'), '-lX11 -lXtst'), source = build('source', path.join(__dirname, 'dragsource.c'), '$(pkg-config --cflags --libs gtk+-3.0)');
  await sleep(500);
  const [a, b] = await Promise.all([makeA(), makeB()]);
  const say = () => { for (const [n, w] of [['A', a], ['B', b]]) console.log(`---- ${n}\n` + w.log.split('\n').slice(-30).join('\n')); console.log(JSON.stringify((a.shelves || []).slice(-4)).slice(0, 2500)); };
  const clean = () => { for (const w of [a, b]) if (w.code === null) w.p.kill('SIGKILL'); for (const s of others.reverse()) s.kill(); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long'); say(); clean(); process.exit(2); }, 90000).unref();
  const xdo = (...l) => String(cp.spawnSync('xdotool', l.map(String), { env: { ...process.env, DISPLAY: a.display } }).stdout).trim(), mouse = (...l) => cp.spawnSync(xt, l.map(String), { env: { ...process.env, DISPLAY: a.display } }), button = (down) => xdo(down ? 'mousedown' : 'mouseup', '1');
  let shots = 0; const shot = (what) => { if (film) cp.spawnSync('import', ['-window', 'root', path.join(film, `${String(++shots).padStart(2, '0')}-${what}.png`)], { env: { ...process.env, DISPLAY: a.display } }); };
  // Its windows: where they really are, and what the last one shows.
  const ids = () => { const l = new Set(); for (const m of a.shelves || []) m.op === 'shelf.new' ? l.add(m.id) : m.op === 'shelf.gone' && l.delete(m.id); return [...l]; };
  const shows = (id) => { const l = (a.shelves || []).filter((m) => m.op === 'shelf.state' && m.id === id); return l.length ? l[l.length - 1].state : null; };
  const wins = () => xdo('search', '--onlyvisible', '--name', '^File Shelf$').split('\n').filter(Boolean);
  const where = (w) => { const t = String(cp.spawnSync('xwininfo', ['-id', w], { env: { ...process.env, DISPLAY: a.display } }).stdout), n = (k) => Number((new RegExp(k + ': +(-?\\d+)').exec(t) || [])[1]); return { x: n('Absolute upper-left X'), y: n('Absolute upper-left Y'), w: n('Width'), h: n('Height') }; };
  const drag = async (from, to, stay = 0) => { mouse('move', from.x, from.y); await sleep(80); button(true); await sleep(80); for (let k = 1; k <= 12; k++) { mouse('move', Math.round(from.x + (to.x - from.x) * k / 12), Math.round(from.y + (to.y - from.y) * k / 12)); await sleep(25); } for (let t = 0; t < stay; t += 50) { mouse('move', to.x + (t / 50) % 2, to.y); await sleep(50); } };
  try {
    await Promise.all([a.up(), b.up()]);
    await step('paired', async () => {
      b.call('connectAddress', '127.0.0.1:' + a.port);
      await until('a request', () => a.state.pairing && a.state.pairing.phase === 'request'); await until('the code', () => b.state.pairing && b.state.pairing.code);
      await b.call('confirmCode'); await a.call('respondPair', true);
      if (several) { await until('connected', () => a.state.mesh.connectedIds.length && b.state.mesh.connectedIds.length); for (const [w, o] of [[a, b], [b, a]]) for (const d of ['in', 'out']) await w.call('setConsent', o.state.device.id, 'files', d, true); }
      await until('connected', () => /Connected:/.test(a.log) && /Connected:/.test(b.log)); await sleep(800);
    });
    const from = path.join(home, 'from'), files = ['A picture.png', 'Grüße & 漢字.pdf'].map((n) => path.join(from, n)); fs.mkdirSync(from); for (const f of files) fs.writeFileSync(f, 'x'.repeat(123456)); fs.mkdirSync(path.join(from, 'Folder'));
    const src = cp.spawn(source, files, { env: { ...process.env, DISPLAY: a.display, GDK_BACKEND: 'x11' }, stdio: ['ignore', 'pipe', 'inherit'] }); let said = ''; src.stdout.on('data', (d) => { said += d; }); others.push(src);
    await until('the window to drag from', () => /up/.test(said));
    let w, at, id;
    await step('opened from the page: at the top right, empty', async () => {
      mouse('move', 640, 600); await a.call('showFileShelf', 'shelf'); await until('a window', () => wins().length === 1); await sleep(400);
      [w] = wins(); at = where(w); [id] = ids(); shot('empty');
      is(at.w === 280 && at.h === 360 && at.x > 960 && at.y < 60, at); is(shows(id).items.length === 0 && shows(id).devices.length === 1 && shows(id).devices[0].name === b.state.device.name, shows(id));
      await a.call('showFileShelf', 'shelf'); await sleep(300); is(wins().length === 1, 'a second one');
    });
    await step('two files dropped on it are there', async () => {
      await drag({ x: 200, y: 200 }, { x: at.x + 140, y: at.y + 150 }, 200); shot('over'); button(false);
      await until(() => 'items: ' + JSON.stringify(shows(id).items), () => shows(id).items.length === 2, 4000); await sleep(300); shot('two');
      is(shows(id).items.map((i) => i.name).sort().join() === files.map((f) => path.basename(f)).sort().join() && shows(id).items[0].size === 123456, shows(id).items);
    });
    const row = (k) => ({ x: at.x + 140, y: at.y + 10 + 34 + 21.4 + 4 + 42.2 + 53 * k + 26 | 0 });
    await step('one, then all of them, dragged out', async () => {
      said = ''; await drag(row(0), { x: 250, y: 200 }, 200); shot('out'); button(false); await until(() => 'said: ' + said, () => /that's all/.test(said), 4000);
      is(said.match(/dropped/g).length === 1 && decodeURI(said).includes(shows(id).items[0].name), said);
      said = ''; await sleep(900); await drag({ x: at.x + 140, y: at.y + 90 }, { x: 250, y: 200 }, 200); button(false); await until(() => 'said: ' + said, () => /that's all/.test(said), 4000); is(said.match(/dropped/g).length === 2, said);
    });
    await step('dragged to the share corner and onto the device: it arrives', async () => {
      await sleep(900); await drag(row(0), { x: at.x + 220, y: at.y + 340 }, 500); shot('devices');
      mouse('move', at.x + 60, at.y + 310); await sleep(120); for (let k = 0; k < 6; k++) { mouse('move', at.x + 60 + k % 2, at.y + 310); await sleep(40); } shot('on-device'); button(false);
      await until(() => 'there: ' + fs.readdirSync(b.into).join(), () => fs.readdirSync(b.into).includes(shows(id).items[0].name), 8000); await sleep(200); shot('sent'); is(shows(id).items.length === 2, 'it stays on the shelf');
    });
    await step('the same files dropped again are there once', async () => { await sleep(1000); const n = shows(id).items.length; await drag({ x: 200, y: 200 }, { x: at.x + 140, y: at.y + 150 }, 100); button(false); await sleep(500); is(shows(id).items.length === n, 'the same files are there once'); });
    await step('its menu; and Remove', async () => {
      const r = row(0); mouse('move', r.x, r.y); xdo('click', '3'); await until('a menu', () => a.shelves.some((m) => m.op === 'menu'), 3000); await sleep(400); shot('menu');
      const m = a.shelves.filter((x) => x.op === 'menu').pop(); is(m.items.map((i) => i.label || '-').join() === 'Copy,Copy to…,Move to…,-,Show in folder,Remove from the shelf', m.items);
      const gone = shows(id).items[0].name; xdo('key', 'Up'); await sleep(100); xdo('key', 'Return'); await until(() => JSON.stringify(shows(id).items), () => shows(id).items.length === 1 && shows(id).items[0].name !== gone, 3000);
    });
    await step('a deleted file goes from it when it is used, and Escape closes it', async () => {
      fs.renameSync(path.join(from, shows(id).items[0].name), path.join(from, 'elsewhere')); xdo('mousemove', at.x + 140, at.y + 10 + 34 + 21 + 4 + 26); xdo('click', '3'); await until('gone', () => !shows(id).items.length, 3000); shot('gone');
      xdo('windowfocus', w); xdo('key', 'Escape'); await until('closed', () => !wins().length, 3000); fs.renameSync(path.join(from, 'elsewhere'), files.find((f) => !fs.existsSync(f)));
    });
    await step('a file shaken opens one under the pointer, once that is on', async () => {
      const shake = async () => { mouse('move', 200, 200); await sleep(80); button(true); await sleep(80); for (let k = 0; k < 5; k++) { mouse('move', 220 + 20 * k, 220 + 40 * k); await sleep(20); } for (let t = 0; t < 7; t++) for (let k = 0; k < 6; k++) { mouse('rel', t % 2 ? -40 : 40, 0); await sleep(6); } };
      await shake(); await sleep(500); is(!wins().length, 'it opened while it is off'); mouse('move', 640, 700); button(false);
      await a.call('setFiles', { shelf: true }); await sleep(600); await shake(); await until('a window', () => wins().length === 1, 3000); await sleep(300); shot('shaken');
      const q = where(wins()[0]), p = { x: 300, y: 380 }; is(q.x <= p.x + 260 && q.x + q.w >= p.x - 40, q);
      mouse('move', q.x + 140, q.y + 160); await sleep(150); mouse('move', q.x + 141, q.y + 160); await sleep(150); button(false); const n = ids()[0]; await until('the files', () => shows(n).items.length === 2, 4000); shot('shaken-dropped');
    });
    await step('what arrived there is in its Recent', async () => { await b.call('showFileShelf', 'recent'); await until('a file', () => (b.shelves || []).some((m) => m.op === 'shelf.state' && m.state.view === 'recent' && m.state.items.length === 1), 3000); });
    await step('they quit', async () => { const c = await Promise.all([a.quit(), b.quit()]); is(c.every((q) => q === 0), c); });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) say();
  clean(); process.exit(bad ? 1 : 0);
})();
