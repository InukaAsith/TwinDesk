// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Three of TwinDesk without Node.js on one computer, with Multi-device on: one pairs with each of the others, those two are
// introduced to each other; each is selected in turn, and what's copied, sent, shown, played and laid out goes where it should
// while the others stay connected. Then one goes and comes back, and one is forgotten.
//   node native/engine/test/app-several.js [twindesk-engine]   needs Xvfb, xclip or our helper, native/screen built (Linux)
'use strict';
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine'), app = path.join(ROOT, 'linux');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdseveral-')), screens = [];
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const is = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };
const start = (name, port, display) => {
  const data = path.join(home, name), down = path.join(data, 'down');
  fs.mkdirSync(down, { recursive: true });
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, files: { receivedFolder: down, dropToMac: true, acceptFromMac: true }, clipboard: { enabled: true, mode: 'instant', keepHistory: false }, kvm: { mouse: true, keyboard: true, driveOther: true, beDriven: true, linked: true, resistancePx: 0, speed: 1 }, pcScreen: { codec: 'h264' } }));
  if (name !== 'a') fs.writeFileSync(path.join(data, 'multi.json'), JSON.stringify({ on: true }));
  screens.push(cp.spawn('Xvfb', [display, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' }));
  if (name === 'c') fs.writeFileSync(path.join(home, 'its.AppImage'), 'old');
  const make = () => Object.assign(new Win(exe, app, data, { TWINDESK_SHELL_QUIET: '1', ...(name === 'c' ? { APPIMAGE: path.join(home, 'its.AppImage') } : {}), DISPLAY: display, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere', MACSHARE_HELPER_TEST_XTEST: name === 'a' ? '1' : '0' }), { down, data, display });
  return make;
};
const id = (w) => w.state.device.id, peer = (w, of) => w.state.peers.find((p) => p.id === id(of)) || {}, on = (w, ...l) => w.state.peers && l.every((x) => peer(w, x).connected);

(async () => {
  const xt = path.join(home, 'xt'); cp.spawnSync('sh', ['-c', `cc -O1 -o "${xt}" "${path.join(ROOT, 'linux-helper/dev/xt.c')}" -lX11 -lXtst`]);
  const make = [start('a', 47960, ':99'), start('b', 47970, ':100'), start('c', 47980, ':101')];
  await sleep(1500);
  let a = make[0](), b = make[1](), c = make[2]();
  const say = () => { for (const [n, w] of [['A', a], ['B', b], ['C', c]]) console.log(`---- ${n}\n` + w.log.split('\n').slice(-40).join('\n')); };
  setTimeout(() => { console.log('FAIL it took too long'); say(); process.exit(2); }, 110000).unref();
  const pair = async (from, to, port) => {
    from.call('connectAddress', '127.0.0.1:' + port);
    const ask = await until('a request', () => to.state.pairing && to.state.pairing.phase === 'request' && to.state.pairing);
    const code = await until('the code there', () => from.state.pairing && from.state.pairing.code);
    is(ask.code && code === ask.code, [ask, code]);
    await from.call('confirmCode'); await to.call('respondPair', true);
    await until('connected', () => on(from, to) && on(to, from));
  };
  try {
    await Promise.all([a.up(), b.up(), c.up()]);
    await step('switched on in one of them: it starts again, with the other pages', async () => {
      is(a.state.mesh === undefined || !a.state.mesh, 'it was on');
      a.call('setMulti', true).catch(() => {});
      await until('ended', () => a.code !== null); a = make[0](); await a.up();
      is(a.state.mesh && a.state.mesh.autoJoin === true, a.state.mesh);
    });
    await step('one pairs with each of the others', async () => { await pair(b, a, 47960); await pair(c, a, 47960); is(on(a, b, c), a.state.peers); });
    await step('those two are introduced to each other', async () => { await until('joined: ' + JSON.stringify([b.state.peers, c.state.peers]).slice(0, 1500), () => on(b, c) && on(c, b), 30000); });
    for (const [n, other, no] of [['B', b, c], ['C', c, b]]) await step(`${n} selected: the pages are about it`, async () => {
      await a.call('setActivePeer', id(other));
      await until('selected', () => a.state.mesh.selectedId === id(other) && a.state.peerSession && a.state.peerSession.id === id(other));
      is(on(a, b, c), a.state.peers);
      is(!no || a.state.mesh.connectedIds.length === 2, a.state.mesh);
    });
    await step('what one copies is there on both others', async () => {
      const text = 'for all of them ' + Date.now();
      const x = cp.spawn('xclip', ['-selection', 'clipboard', '-i'], { env: { ...process.env, DISPLAY: b.display }, stdio: ['pipe', 'ignore', 'ignore'] });
      x.on('error', () => {}); x.stdin.on('error', () => {}); x.stdin.end(text);
      const has = (w) => cp.spawnSync('xclip', ['-selection', 'clipboard', '-o'], { env: { ...process.env, DISPLAY: w.display }, encoding: 'utf8', timeout: 2000 }).stdout === text;
      await until('on A', () => has(a)); await until('on C', () => has(c));
    });
    await step('files: to one, to the other, to both; each says from whom', async () => {
      const f = (n, size) => { const p = path.join(home, n); fs.writeFileSync(p, Buffer.alloc(size, n)); return p; };
      const got = (w, n, size) => until(n + ' there: ' + JSON.stringify(a.state.files).slice(0, 600), () => { try { return fs.statSync(path.join(w.down, n)).size === size; } catch (_) { return false; } });
      await a.call('sendFiles', [f('one.bin', 3e6)], [id(b)]); await got(b, 'one.bin', 3e6);
      await a.call('sendFiles', [f('two.bin', 20e6)], [id(c)]); await got(c, 'two.bin', 20e6);
      await a.call('sendFiles', [f('three.bin', 5e6)], [id(b), id(c)]); await Promise.all([got(b, 'three.bin', 5e6), got(c, 'three.bin', 5e6)]);
      await Promise.all([b.call('sendFiles', [f('four.bin', 8e6)], [id(a)]), c.call('sendFiles', [f('five.bin', 8e6)], [id(a)])]);
      await Promise.all([got(a, 'four.bin', 8e6), got(a, 'five.bin', 8e6)]);
      is(!fs.existsSync(path.join(c.down, 'one.bin')) && !fs.existsSync(path.join(b.down, 'two.bin')), 'it went to the wrong one');
    });
    for (const [n, other, no] of [['B', b, c], ['C', c, b]]) await step(`${n}’s screen here, not the other’s`, async () => {
      await a.call('setActivePeer', id(other)); await other.call('setActivePeer', id(a));
      screens.push(cp.spawn('ffplay', ['-loglevel', 'quiet', '-an', '-f', 'lavfi', 'testsrc=size=320x240:rate=30'], { stdio: 'ignore', env: { ...process.env, SDL_VIDEODRIVER: 'x11', DISPLAY: other.display } }).on('error', () => {}));
      await other.call('setPcScreenMode', 'mirror');
      await until('a picture: ' + JSON.stringify([other.state.pcScreen, a.state.stream]).slice(0, 700), () => a.state.stream.state === 'on' && a.state.stream.width > 0, 25000);
      is(on(a, b, c), a.state.peers);
      await other.call('setPcScreenMode', 'off');
      await until('gone', () => a.state.stream.state === 'off');
      is(no.state.pcScreen.mode !== 'mirror', no.state.pcScreen);
    });
    await step('the map: one is moved, and the others have it so', async () => {
      await until('all on it', () => a.state.layout && Object.keys(a.state.layout.cells || {}).length === 3);
      const at = await a.call('moveOnMap', id(b), -5000, 0, 0);
      is(at && Number.isFinite(at.x), at);
      const x = (w) => JSON.stringify(w.state.layout.map.world[id(b)]);
      await sleep(300); await until('the same there: ' + JSON.stringify([x(a), x(b), x(c), a.state.layout.rev]), () => x(a) && x(a) === x(b) && x(a) === x(c));
      is(JSON.parse(fs.readFileSync(path.join(a.data, 'multi.json'))).layout, 'it isn’t kept');
    });
    await step('a newer layout written into multi.json by another program is taken', async () => {
      const f = path.join(a.data, 'multi.json'), m = JSON.parse(fs.readFileSync(f)), rev = a.state.layout.rev;
      fs.writeFileSync(f, JSON.stringify({ ...m, layout: { ...m.layout, rev: rev + 5 } }));
      await until('taken', () => a.state.layout.rev === rev + 5 && b.state.layout.rev === rev + 5, 5000);
    });
    await step('the pointer: over one side to one of them, over the other to the other', async () => {
      const mode = (w) => w.state.kvmState.mode, mouse = (...l) => cp.spawnSync(xt, l.map(String), { env: { ...process.env, DISPLAY: a.display } });
      const at = () => a.state.layout.map.world[id(a)], put = async (w, dx) => { const o = at(); is(await a.call('moveOnMap', id(w), o.x + dx, o.y, 0), 'not moved'); await sleep(150); };
      await put(c, 1280); await put(b, -1280);
      const edges = () => a.state.kvmState.edges;
      await until('one on each side', () => edges().left === id(b) && edges().right === id(c), 5000).catch((e) => { throw new Error(e.message + JSON.stringify([edges(), a.state.layout.map.world, ['a', id(a), 'b', id(b)]])); });
      for (const [to, not, away] of [[b, c, 40], [c, b, -40]]) {
        mouse('move', 640, 400); await sleep(100);
        for (let k = 0; k < 60 && mode(a) !== 'driving'; k++) { mouse('rel', -away, 0); await sleep(50); }
        await until('there: ' + JSON.stringify(a.state.kvmState).slice(0, 900), () => mode(a) === 'driving' && mode(to) === 'driven', 5000);
        is(mode(not) === 'home', 'the other one too'); is(a.state.mesh.selectedId === id(to), 'it isn’t the selected one');
        for (let k = 0; k < 80 && mode(a) !== 'home'; k++) { mouse('rel', away, 0); await sleep(25); }
        await until('home', () => mode(a) === 'home' && mode(to) === 'home', 5000);
      }
    });
    await step('a jump shortcut from here takes the pointer there; one another app has is said so', async () => {
      const mode = (w) => w.state.kvmState.mode, held = [], on = a._on.bind(a);
      a._on = (m) => { if (m.op === 'key') return held.push(m.a), a.event({ r: m.i, v: m.a !== 'Control+Alt+9' }); on(m); };
      await a.call('setKvm', { jumps: { [id(b)]: 'Control+Alt+8', [id(c)]: 'Control+Alt+9' } });
      await until('one refused: ' + JSON.stringify([held, a.state.kvmState.jumpErrors]), () => held.length === 2 && JSON.stringify(a.state.kvmState.jumpErrors) === JSON.stringify({ [id(c)]: 'Another app uses this shortcut' }));
      a.event({ e: 'key', a: 'Control+Alt+8' });
      await until('there', () => mode(a) === 'driving' && mode(b) === 'driven', 5000);
      a.event({ e: 'key', a: 'Control+Alt+9' }); await sleep(200);
      is(mode(c) === 'home', 'a shortcut we don’t have worked');
      await a.call('setKvm', { jumps: { self: 'Control+Alt+8' } }); await sleep(200);
      a.event({ e: 'key', a: 'Control+Alt+8' });
      await until('home', () => mode(a) === 'home' && mode(b) === 'home', 5000);
      a._on = on;
    });
    await step('one goes, the other stays; and it’s back by itself', async () => {
      await a.call('setActivePeer', id(b));
      is(await c.quit() === 0, 'it ended badly');
      await until('gone', () => !on(a, c) && !on(b, c)); is(on(a, b) && on(b, a), a.state.peers);
      const f = path.join(home, 'later.bin'); fs.writeFileSync(f, Buffer.alloc(1e6, 'later'));
      await a.call('sendFiles', [f], [id(c)]); await until('kept for it: ' + JSON.stringify(a.state.files.outbox), () => a.state.files.outbox.length === 1);
      c = make[2](); await c.up();
      await until('back: ' + JSON.stringify([c.state.peers]).slice(0, 900), () => on(a, b, c) && on(b, a, c) && on(c, a, b), 40000);
      await until('its file there: ' + JSON.stringify(a.state.files.outbox), () => fs.existsSync(path.join(c.down, 'later.bin')) && !a.state.files.outbox.length);
      is(!fs.existsSync(path.join(b.down, 'later.bin')), 'it went to the wrong one');
    });
    await step('one is forgotten: gone here and there, the other stays', async () => {
      await a.call('setMesh', { autoJoin: false }); await b.call('setMesh', { autoJoin: false }); await c.call('setMesh', { autoJoin: false });
      await a.call('forgetPeer', id(c));
      await until('gone', () => !peer(a, c).paired && !on(a, c) && !on(c, a)); is(on(a, b), a.state.peers);
    });
    await step('switched off again: the one device, as before', async () => {
      a.call('setMulti', false).catch(() => {});
      await until('ended', () => a.code !== null); a = make[0](); await a.up();
      is(!a.state.mesh, a.state.mesh);
    });
    await step('an update sent to it through Debug is put in, and is what starts once it has gone', async () => {
      const its = path.join(home, 'its.AppImage'), dir = path.join(c.data, 'mesh-update'); let bye; const was = c._on.bind(c);
      c._on = (m) => { if (m.op === 'bye') bye = m; was(m); };
      fs.mkdirSync(dir, { recursive: true }); for (const n of ['TwinDesk-9-FullKVM.AppImage', 'TwinDesk-9.deb']) fs.writeFileSync(path.join(dir, n), 'new');
      const no = await c.call('debugAsk', 'self', 'update', { name: 'TwinDesk-9.deb' }); is(/isn’t what a appimage install takes/.test(no.error), no);
      const r = await c.call('debugAsk', 'self', 'update', { name: 'TwinDesk-9-FullKVM.AppImage' }); is(r.data && r.data.installing === 'appimage', r);
      await until('gone', () => c.code !== null, 10000); is(fs.readFileSync(its, 'utf8') === 'new' && bye && bye.again && bye.again.exe === its, bye);
    });
    await step('they quit', async () => { const l = await Promise.all([a.quit(), b.quit(), c.quit()]); is(l.every((x) => x === 0), l); });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) say();
  for (const w of [a, b, c]) if (w.code === null) w.p.kill('SIGKILL');
  for (const s of screens) s.kill();
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(bad ? 1 : 0);
})();
