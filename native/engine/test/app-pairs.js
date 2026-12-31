// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Three of TwinDesk without Node.js on one computer, with Multi-device on: each pair's own switches (what's off for one stays on for
// the other), the matrix all of them show, Debug from one to another, each other's logs copied, and the Local API.
//   node native/engine/test/app-pairs.js [twindesk-engine]   needs Xvfb, xclip and our helper (Linux)
'use strict';
const cp = require('child_process'), fs = require('fs'), http = require('http'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine'), app = path.join(ROOT, 'linux');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdpairs-')), screens = [];
let bad = 0;
const player = path.join(home, 'bin'); // a player that plays nothing, till it's stopped
fs.mkdirSync(player); for (const p of ['pw-play', 'paplay']) fs.writeFileSync(path.join(player, p), '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const is = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };
const start = (name, port, display) => {
  const data = path.join(home, name), down = path.join(data, 'down');
  fs.mkdirSync(down, { recursive: true });
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, files: { receivedFolder: down, dropToMac: true, acceptFromMac: true }, clipboard: { enabled: true, mode: 'instant', keepHistory: false }, notifs: { send: true, receive: true }, kvm: { mouse: true, keyboard: true, driveOther: true, beDriven: true, linked: true, resistancePx: 0, speed: 1 } }));
  fs.writeFileSync(path.join(data, 'multi.json'), JSON.stringify({ on: true }));
  screens.push(cp.spawn('Xvfb', [display, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' }));
  return () => Object.assign(new Win(exe, app, data, { TWINDESK_SHELL_QUIET: '1', PATH: player + ':' + process.env.PATH, DISPLAY: display, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere', MACSHARE_HELPER_TEST_XTEST: name === 'a' ? '1' : '0' }), { down, data, display });
};
const id = (w) => w.state.device.id, peer = (w, of) => w.state.peers.find((p) => p.id === id(of)) || {}, on = (w, ...l) => w.state.peers && l.every((x) => peer(w, x).connected);
const cell = (w, f, from, to) => ((w.state.matrix || {}).cells || {})[f]?.find((c) => c.from === id(from) && c.to === id(to)) || {};

(async () => {
  const xt = path.join(home, 'xt'); cp.spawnSync('sh', ['-c', `cc -O1 -o "${xt}" "${path.join(ROOT, 'linux-helper/dev/xt.c')}" -lX11 -lXtst`]);
  const make = [start('a', 47930, ':103'), start('b', 47940, ':104'), start('c', 47950, ':105')];
  await sleep(1500);
  const a = make[0](), b = make[1](), c = make[2]();
  const say = () => { for (const [n, w] of [['A', a], ['B', b], ['C', c]]) console.log(`---- ${n}\n` + w.log.split('\n').slice(-30).join('\n')); };
  setTimeout(() => { console.log('FAIL it took too long'); say(); process.exit(2); }, 100000).unref();
  const pair = async (from, to, port) => {
    from.call('connectAddress', '127.0.0.1:' + port);
    await until('a request', () => to.state.pairing && to.state.pairing.phase === 'request');
    await until('the code there', () => from.state.pairing && from.state.pairing.code);
    await from.call('confirmCode'); await to.call('respondPair', true);
    await until('connected', () => on(from, to) && on(to, from));
  };
  const copy = (w, text) => { const x = cp.spawn('xclip', ['-selection', 'clipboard', '-i'], { env: { ...process.env, DISPLAY: w.display }, stdio: ['pipe', 'ignore', 'ignore'] }); x.on('error', () => {}); x.stdin.on('error', () => {}); x.stdin.end(text); };
  const has = (w, text) => cp.spawnSync('xclip', ['-selection', 'clipboard', '-o'], { env: { ...process.env, DISPLAY: w.display }, encoding: 'utf8', timeout: 2000 }).stdout === text;
  const pick = async (w, of) => { await w.call('setActivePeer', id(of)); await until('selected', () => w.state.mesh.selectedId === id(of)); };
  try {
    await Promise.all([a.up(), b.up(), c.up()]);
    await pair(b, a, 47930); await pair(c, a, 47930);
    await until('joined', () => on(b, c) && on(c, b), 30000);
    await pick(a, b); await pick(b, a); await pick(c, a);
    await step('the matrix: every device in all three, all as they are', async () => {
      const all = (w) => { const m = w.state.matrix; return m && m.devices.length === 3 && m.devices.every((d) => d.said && d.name) && ['clipboard', 'files', 'cursor', 'notifs'].every((f) => m.cells[f].length === 6 && m.cells[f].every((x) => x.on && x.live)); };
      await until('there: ' + JSON.stringify(a.state.matrix).slice(0, 1500), () => all(a) && all(b) && all(c), 8000);
      is(a.state.matrix.cells.terminal.every((x) => !x.on), 'a terminal is open to someone');
    });
    await step('the clipboard off for one: it stays with the other, and all show it', async () => {
      await a.call('setConsent', id(c), 'clipboard', 'out', false);
      await until('told: ' + JSON.stringify(cell(b, 'clipboard', a, c)), () => [a, b, c].every((w) => cell(w, 'clipboard', a, c).on === false && cell(w, 'clipboard', a, b).on === true), 8000);
      is(a.state.clipboard.send === true, 'the selected one’s changed too');
      await until('C has it as its own switch', () => c.state.clipboard.receive === false);
      const text = 'only for one ' + Date.now(); copy(a, text);
      await until('on B', () => has(b, text)); await sleep(400); is(!has(c, text), 'C has it');
    });
    await step('another one selected: its own switches are on the pages', async () => {
      await pick(a, c); await until('off', () => a.state.clipboard.send === false);
      await a.call('setClipboard', { send: true }); await until('on there again', () => c.state.clipboard.receive === true && cell(b, 'clipboard', a, c).on === true, 8000);
      await a.call('setClipboard', { receive: false }); await until('off there', () => c.state.clipboard.send === false);
      await pick(a, b); await until('B’s are as they were', () => a.state.clipboard.receive === true && a.state.clipboard.send === true);
      is(b.state.clipboard.send === true, 'B’s changed');
    });
    await step('files off for one: none go there, and none from there', async () => {
      await a.call('setConsent', id(c), 'files', 'out', false); await until('told', () => c.state.files.acceptFromMac === false);
      const f = path.join(home, 'no.bin'); fs.writeFileSync(f, Buffer.alloc(2e5, 'n'));
      await a.call('sendFiles', [f], [id(b), id(c)]);
      await until('on B', () => fs.existsSync(path.join(b.down, 'no.bin'))); await sleep(500);
      is(!fs.existsSync(path.join(c.down, 'no.bin')), 'C has it');
      await a.call('setConsent', id(c), 'files', 'out', true); await until('told', () => c.state.files.acceptFromMac === true);
    });
    await step('the pointer off for one: it goes to the other only', async () => {
      const mode = (w) => w.state.kvmState.mode, mouse = (...l) => cp.spawnSync(xt, l.map(String), { env: { ...process.env, DISPLAY: a.display } });
      await until('all on the map', () => a.state.layout && Object.keys(a.state.layout.cells || {}).length === 3);
      for (const [w, dx] of [[c, 1280], [b, -1280]]) { const o = a.state.layout.map.world[id(a)]; await a.call('moveOnMap', id(w), o.x + dx, o.y, 0); await sleep(150); }
      const push = async (dx) => { mouse('move', 640, 400); await sleep(100); for (let k = 0; k < 40 && mode(a) !== 'driving'; k++) { mouse('rel', dx, 0); await sleep(40); } return mode(a) === 'driving'; };
      const back = async (dx) => { for (let k = 0; k < 80 && mode(a) !== 'home'; k++) { mouse('rel', dx, 0); await sleep(25); } await until('home', () => mode(a) === 'home', 5000); };
      is(await push(40), 'it didn’t go to C'); await back(-40); await pick(a, b);
      await a.call('setConsent', id(c), 'cursor', 'out', false); await until('told', () => c.state.kvm.beDriven === false);
      is(!(await push(40)), 'it went to C'); is(await push(-40), 'it didn’t go to B'); await back(40); await pick(a, b);
    });
    await step('a cell between two others is changed from here', async () => {
      await pick(b, a); await pick(c, a);
      await until('it can be: ' + JSON.stringify(cell(a, 'notifs', b, c)), () => cell(a, 'notifs', b, c).edit, 8000);
      await a.call('setCell', id(b), id(c), 'notifs', false);
      await until('off everywhere', () => [a, b, c].every((w) => cell(w, 'notifs', b, c).on === false && cell(w, 'notifs', a, c).on === true), 8000);
    });
    await step('Overview’s controls: the selected one rings, not the other; stopped from here', async () => {
      await pick(a, b); await until('it says', () => a.state.peerCtl && a.state.peerCtl.can);
      await a.call('deviceDo', { do: 'ring' }); await until('ringing', () => a.state.peerCtl.ringing && b.notes.some((x) => x.title === 'Ringing'));
      is(!c.notes.some((x) => x.title === 'Ringing'), 'C rings too');
      await pick(a, c); await until('C doesn’t', () => a.state.peerCtl && a.state.peerCtl.ringing === false);
      await pick(a, b); await until('B still does', () => a.state.peerCtl.ringing === true);
      await a.call('deviceDo', { do: 'ringStop' }); await until('stopped', () => a.state.peerCtl.ringing === false);
    });
    await step('Debug: only who’s let in, and a command only while any is allowed', async () => {
      const ask = (op, args) => a.call('debugAsk', id(b), op, args || {});
      let r = await ask('hello'); is(r.ok, r); is(r.data.name && r.data.allowed === false, r);
      r = await ask('status'); is(!r.ok && r.error === 'not allowed', r);
      await b.call('setDebug', { allow: [id(a)] }); await until('set', () => b.state.debug.allow.includes(id(a)));
      r = await ask('status'); is(r.ok && r.data.sessions.length === 2 && r.data.sessions.every((s) => s.connected && s.socket && s.socket.open) && r.data.kvm.mode === 'home' && Array.isArray(r.data.quiet.holds), r);
      is(r.data.sessions.some((s) => s.lane && s.lane.started), r.data.sessions);
      r = await ask('log', { file: 'TwinDesk.log', tail: 2000 }); is(r.ok && r.text && fs.existsSync(r.path), r);
      await a.call('debugShow', '/etc/passwd'); await a.call('debugShow', r.path);
      r = await ask('run', { cmd: 'echo hi' }); is(!r.ok && r.error === 'any command is off', r);
      await b.call('setDebug', { any: true }); await until('on', () => b.state.debug.anyCommandUntil > Date.now());
      r = await ask('run', { cmd: 'echo hi' }); is(r.ok && JSON.stringify(r.data).includes('hi'), r);
      await until('B says who', () => b.state.debug.debuggedBy.length === 1); is(a.state.debug.activity.length > 3, a.state.debug);
      r = await a.call('debugAsk', 'self', 'verbose', { tags: ['bus'], minutes: 15 }); is(r.ok && a.state.debug, r);
      copy(b, 'said in the log ' + Date.now());
      await until('it says more', () => /\[bus\] \S+: \S+ \(\d+ bytes\)/.test(fs.readFileSync(path.join(a.data, 'logs', 'TwinDesk.log'), 'utf8')), 15000);
      is(JSON.parse(fs.readFileSync(path.join(b.data, 'multi.json'))).mesh.debug.allow[0] === id(a), 'it isn’t kept');
    });
    await step('the others’ logs are copied here', async () => {
      const dir = path.join(a.data, 'logs', 'peers');
      await until('both', () => { try { return fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, 'TwinDesk.log'))).length === 2; } catch (_) { return false; } }, 40000);
    });
    await step('the Local API: off without its switch, then all of it, with its key only', async () => {
      const f = path.join(a.data, 'local-api.json'); is(!fs.existsSync(f) && a.state.localApi && !a.state.localApi.on, a.state.localApi);
      await a.call('setApp', { localApi: true }); await until('on', () => a.state.localApi.on); is(a.state.localApi.file === f, a.state.localApi);
      const { port, key } = JSON.parse(fs.readFileSync(f));
      const ask = (method, route, body, k = key) => new Promise((ok, no) => {
        const r = http.request({ port, host: '127.0.0.1', method, path: '/v1/' + route, headers: { authorization: 'Bearer ' + k, ...(body ? { 'content-type': 'application/json' } : {}) } }, (res) => { let s = ''; res.on('data', (d) => { s += d; }); res.on('end', () => ok({ code: res.statusCode, ...JSON.parse(s) })); });
        r.on('error', no); r.end(body && JSON.stringify(body));
      });
      is((await ask('GET', 'status', null, '0'.repeat(48))).code === 401, 'any key does');
      let r = await ask('GET', 'status'); is(r.connected && r.device, r);
      r = await ask('GET', 'pair'); is(r[id(c)].cursor.out === false && r[id(b)].cursor.out === true, r);
      r = await ask('POST', 'pair', { id: id(c), feature: 'cursor', dir: 'out', on: true }); is(r.code === 200 && r.cursor.out === true, r); await until('C heard', () => c.state.kvm.beDriven === true);
      r = await ask('POST', 'pair', { id: id(b), feature: 'clipboard', dir: 'in', on: false }); is(r.clipboard.in === false && a.state, r); await until('B heard', () => b.state.clipboard.send === false && a.state.clipboard.receive === false);
      r = await ask('GET', 'layout'); is(r.cells.length === 3, r);
      r = await ask('POST', 'layout', { cells: r.cells.map((x) => ({ id: x.id, x: x.x, y: x.y })), cursor: { [id(c)]: false } }); is(r.code === 200 && r.cursor[id(c)] === false, r);
      r = await ask('GET', 'debug/devices'); is(JSON.stringify(r).includes(id(b)), r);
      r = await ask('POST', 'debug/ask', { to: id(b), op: 'hello' }); is(r.ok && r.data.name, r);
      r = await ask('POST', 'clipboard', { text: 'from a script' }); is(r.ok, r); await until('on B', () => has(b, 'from a script'));
      await a.call('setApp', { localApi: false }); await until('off', () => !a.state.localApi.on); is(!fs.existsSync(f), 'its file stayed');
    });
    await step('they quit', async () => { const l = await Promise.all([a.quit(), b.quit(), c.quit()]); is(l.every((x) => x === 0), l); });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) say();
  for (const w of [a, b, c]) if (w.code === null) w.p.kill('SIGKILL');
  for (const s of screens) s.kill();
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(bad ? 1 : 0);
})();
