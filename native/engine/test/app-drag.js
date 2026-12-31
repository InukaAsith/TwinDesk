// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files dragged over the edge between two of TwinDesk without Node.js, on two X displays with a pointer that's really there: over and
// dropped, there and back, and none where it's switched off.
//   node native/engine/test/app-drag.js [twindesk-engine]   needs Xvfb, GTK 3's headers and the helper built
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tddrag-')), others = [];
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const sum = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const build = (out, src, libs) => { const r = cp.spawnSync('sh', ['-c', `cc -O1 -o "${path.join(home, out)}" "${src}" ${libs}`], { encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); return path.join(home, out); };
const start = (name, port, display) => {
  const data = path.join(home, name), into = path.join(home, name + '-in');
  for (const d of [data, into]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, clipboard: { enabled: false }, files: { receivedFolder: into, edgeDrag: true, dropToMac: true, acceptFromMac: true },
    kvm: { mouse: true, keyboard: true, driveOther: true, beDriven: true, linked: true, pcSide: name === 'a' ? 'left' : 'right', resistancePx: 0, speed: 1 } }));
  others.push(cp.spawn('Xvfb', [display, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' }));
  return () => Object.assign(new Win(exe, path.join(ROOT, 'linux'), data, { TWINDESK_SHELL_QUIET: '1', DISPLAY: display, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere', MACSHARE_HELPER_TEST_XTEST: name === 'a' ? '1' : '0' }), { into });
};

(async () => {
  const makeA = start('a', 47880, ':93'), makeB = start('b', 47890, ':94');
  const xt = build('xt', path.join(ROOT, 'linux-helper/dev/xt.c'), '-lX11 -lXtst'), source = build('source', path.join(__dirname, 'dragsource.c'), '$(pkg-config --cflags --libs gtk+-3.0)');
  await sleep(500);
  const a = makeA(), b = makeB();
  const say = () => { for (const [n, w] of [['A', a], ['B', b]]) console.log(`---- ${n}\n` + w.log.split('\n').slice(-45).join('\n')); };
  setTimeout(() => { console.log('FAIL it took too long'); say(); process.exit(2); }, 90000).unref();
  const mouse = (...l) => cp.spawnSync(xt, l.map(String), { env: { ...process.env, DISPLAY: ':93' } });
  const button = (down) => cp.spawnSync('xdotool', [down ? 'mousedown' : 'mouseup', '1'], { env: { ...process.env, DISPLAY: ':93' } });
  try {
    await Promise.all([a.up(), b.up()]);
    b.call('connectAddress', '127.0.0.1:47880');
    await until('a request', () => a.state.pairing && a.state.pairing.phase === 'request');
    await until('the code there', () => b.state.pairing && b.state.pairing.code);
    await b.call('confirmCode'); await a.call('respondPair', true);
    await until('connected', () => a.state.peerSession && b.state.peerSession);
    const from = path.join(home, 'from'), tree = path.join(from, 'A folder');
    fs.mkdirSync(path.join(tree, 'in it'), { recursive: true });
    fs.writeFileSync(path.join(from, 'Grüße 1.bin'), crypto.randomBytes(5e6)); fs.writeFileSync(path.join(tree, 'in it', 'b.txt'), 'hello');
    const src = cp.spawn(source, [path.join(from, 'Grüße 1.bin'), tree], { env: { ...process.env, DISPLAY: ':93', GDK_BACKEND: 'x11' }, stdio: ['ignore', 'pipe', 'inherit'] });
    let said = ''; src.stdout.on('data', (d) => { said += d; }); others.push(src);
    await until('the window to drag from', () => /up/.test(said));
    const mode = (w) => w.state.kvmState.mode;
    const over = async () => {
      mouse('move', 200, 200); await sleep(100); button(true); await sleep(100);
      for (let x = 210; x < 1270; x += 60) { mouse('move', x, 300); await sleep(15); }
      for (let k = 0; k < 40 && mode(a) !== 'driving'; k++) { mouse('move', 1279, 300 + k % 2); await sleep(50); }
    };
    const back = async () => { for (let k = 0; k < 80 && mode(a) !== 'home'; k++) { mouse('rel', -40, 0); await sleep(25); } };
    await step('over the edge and dropped there', async () => {
      await over();
      await until('driving: ' + JSON.stringify(a.state.kvmState).slice(0, 600), () => mode(a) === 'driving' && mode(b) === 'driven', 5000);
      await until('a drag there', () => b.state.files.drag.state === 'dragging', 5000);
      await until('the little notice', () => [...b.small.values()].some((w) => /hud\.html/.test(w.url) && w.said.some((m) => m.c === 'hud' && /^Drop \{file\}/.test((m.a[0].text || {}).key))), 5000);
      mouse('rel', 200, 0); await sleep(200); button(false);
      const f = path.join(b.into, 'Grüße 1.bin'), g = path.join(b.into, 'A folder/in it/b.txt');
      await until('the files there: ' + JSON.stringify([b.state.files.drag, a.state.files.last]), () => fs.existsSync(f) && fs.existsSync(g) && !b.state.files.drag.state, 15000);
      if (sum(f) !== sum(path.join(from, 'Grüße 1.bin')) || fs.readFileSync(g, 'utf8') !== 'hello') throw new Error('not the same');
      await until('told here', () => a.state.files.last && a.state.files.last.ok, 5000);
      await back(); await until('home', () => mode(a) === 'home' && mode(b) === 'home', 5000);
    });
    await step('over and back with the button held: nothing goes', async () => {
      await over(); await until('a drag there', () => b.state.files.drag.state === 'dragging', 8000);
      await back(); await until('home', () => mode(a) === 'home', 5000); await until('gone there', () => !b.state.files.drag.state, 5000);
      button(false); await sleep(500);
      const l = fs.readdirSync(b.into); if (l.length !== 2) throw new Error(l.join(', '));
    });
    await step('switched off there: the files stay', async () => {
      await b.call('setFiles', { edgeDrag: false }); await sleep(500);
      await over(); await sleep(500); if (b.state.files.drag.state) throw new Error(JSON.stringify(b.state.files.drag));
      button(false); await sleep(300); await back();
      const l = fs.readdirSync(b.into); if (l.length !== 2) throw new Error(l.join(', '));
    });
    await step('they quit', async () => { const c = await Promise.all([a.quit(), b.quit()]); if (c.some((x) => x !== 0)) throw new Error(JSON.stringify(c)); });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) say();
  for (const w of [a, b]) if (w.code === null) w.p.kill('SIGKILL');
  for (const s of others) s.kill();
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(bad ? 1 : 0);
})();
