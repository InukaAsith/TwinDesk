// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Two of TwinDesk without Node.js on two networks (namespaces) that can't reach each other, with a radio between them that's made up
// (app-radio.js): found and paired over Bluetooth, copied text and a file go through it, a screen waits for Wi-Fi; then a cable
// joins the two networks: the session moves to it, and back when it's pulled.
//   sudo node native/engine/test/app-near.js [twindesk-engine]   Linux; needs Xvfb, iproute2 and the helper built
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdnear-')), others = [], made = [];
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const sh = (...c) => { const r = cp.spawnSync(c[0], c.slice(1), { encoding: 'utf8' }); if (r.status) throw new Error(`${c.join(' ')}: ${r.stderr || r.error}`); };
const ns = (n) => `tdn${process.pid}${n}`;

// The app beside a helper that's ours: its folder is links, its helper app-radio.js.
const app = path.join(home, 'linux'); fs.mkdirSync(app);
for (const f of fs.readdirSync(path.join(ROOT, 'linux'))) fs.symlinkSync(path.join(ROOT, 'linux', f), path.join(app, f));
for (const d of ['native', 'shared']) fs.symlinkSync(path.join(ROOT, d), path.join(home, d));
fs.mkdirSync(path.join(home, 'linux-helper/bin'), { recursive: true }); fs.mkdirSync(path.join(home, 'bin'));
fs.copyFileSync(path.join(__dirname, 'app-radio.js'), path.join(home, 'linux-helper/bin/macshare-linuxhelper')); fs.chmodSync(path.join(home, 'linux-helper/bin/macshare-linuxhelper'), 0o755);
fs.writeFileSync(path.join(home, 'bin/nmcli'), '#!/bin/sh\nexit 8\n', { mode: 0o755 }); // no Wi-Fi here

const AIR = path.join(home, 'air'), ends = [];
net.createServer((s) => { ends.push(s); s.on('error', () => {}); s.on('data', (d) => { for (const o of ends) if (o !== s) o.write(d); }); s.on('close', () => ends.splice(ends.indexOf(s), 1)); }).listen(AIR);

const start = (name, display) => {
  const data = path.join(home, name), into = path.join(home, `${name}-in`), run = path.join(home, `run-${name}`);
  for (const d of [data, into]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 47860, udpPort: 47861 }, updates: { auto: false }, clipboard: { enabled: true, mode: 'instant' }, files: { receivedFolder: into, dropToMac: true, acceptFromMac: true }, net: { blePc: true, ble: true } }));
  sh('ip', 'netns', 'add', ns(name)); made.push(ns(name)); sh('ip', '-n', ns(name), 'link', 'set', 'lo', 'up');
  fs.writeFileSync(run, `#!/bin/sh\nexec ip netns exec ${ns(name)} "${exe}" "$@"\n`, { mode: 0o755 });
  others.push(cp.spawn('Xvfb', [display, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' }));
  return () => Object.assign(new Win(run, app, data, { PATH: `${path.join(home, 'bin')}:${process.env.PATH}`, TD_REAL: path.join(ROOT, 'linux-helper/bin/macshare-linuxhelper'), TD_AIR: AIR, TD_SELF: name === 'a' ? 'AA0000000001' : 'BB0000000002',
    TWINDESK_SHELL_QUIET: '1', DISPLAY: display, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' }), { into });
};

(async () => {
  const makeA = start('a', ':95'), makeB = start('b', ':96');
  await sleep(800);
  const a = makeA(), b = makeB();
  const say = () => { for (const [n, w] of [['A', a], ['B', b]]) console.log(`---- ${n}\n` + w.log.split('\n').slice(-45).join('\n')); };
  const clean = () => { for (const w of [a, b]) if (w.code === null) w.p.kill('SIGKILL'); for (const o of others) o.kill(); for (const n of made) cp.spawnSync('ip', ['netns', 'del', n]); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long'); say(); clean(); process.exit(2); }, Number(process.env.MOST) || 100000).unref();
  const via = () => [a.state.net.transport, b.state.net.transport].join(), both = async (t) => until(`through ${t}: ${JSON.stringify([a.state.net, b.state.link])}`, () => via() === `${t},${t}`, 30000);
  try {
    await Promise.all([a.up(), b.up()]);
    await step('found and paired over Bluetooth', async () => {
      const d = await until('found', () => b.state.found.find((x) => x.address === 'ble:AA0000000001'));
      if (a.state.net.radio !== 'on') throw new Error(JSON.stringify(a.state.net));
      b.call('pair', d.id);
      await until('a request: ' + JSON.stringify(b.state.pairing), () => a.state.pairing && a.state.pairing.phase === 'request');
      await until('the code there', () => b.state.pairing && b.state.pairing.code === a.state.pairing.code);
      await b.call('confirmCode'); await a.call('respondPair', true);
      await both('ble');
    });
    const file = path.join(home, 'Grüße.bin'); fs.writeFileSync(file, crypto.randomBytes(150000));
    const clip = (to, text) => { cp.spawnSync('xclip', ['-selection', 'clipboard'], { input: text, stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, DISPLAY: to } }); };
    const read = (at) => cp.spawnSync('xclip', ['-selection', 'clipboard', '-o'], { encoding: 'utf8', timeout: 2000, env: { ...process.env, DISPLAY: at } }).stdout;
    await step('copied text goes through it', async () => { clip(':95', 'over the air'); await until('there', () => read(':96') === 'over the air'); });
    await step('a file, once it’s clear that no Wi-Fi comes', async () => {
      await a.call('sendFiles', [file]);
      const to = path.join(b.into, 'Grüße.bin');
      await until('there: ' + JSON.stringify([a.state.net, a.state.files.outbox]), () => fs.existsSync(to) && fs.statSync(to).size === 150000, 30000);
      if (!fs.readFileSync(to).equals(fs.readFileSync(file))) throw new Error('not the same');
    });
    await step('a screen waits for Wi-Fi, says so, and isn’t shared without', async () => {
      const told = () => [...a.small.values()].flatMap((w) => (/hud\.html/.test(w.url) ? w.said.filter((m) => m.c === 'hud').map((m) => m.a[0].text.key || m.a[0].text) : []));
      a.call('setPcScreenMode', 'mirror');
      const why = await until('told', () => told().find((k) => /Wi-Fi/.test(k)), 10000);
      await until('off again: ' + JSON.stringify([a.state.net, a.state.pcScreen]), () => a.state.pcScreen.mode === 'off', 30000);
      if (b.state.stream.state === 'on') throw new Error('it was shown');
      return `"${told().pop() || why}"`;
    });
    await step('a network between them: the session moves there', async () => {
      sh('ip', 'link', 'add', 'tdv0', 'netns', ns('a'), 'type', 'veth', 'peer', 'name', 'tdv1', 'netns', ns('b'));
      for (const [n, l, ip] of [['a', 'tdv0', '192.168.77.1/24'], ['b', 'tdv1', '192.168.77.2/24']]) { sh('ip', '-n', ns(n), 'addr', 'add', ip, 'brd', '+', 'dev', l); sh('ip', '-n', ns(n), 'link', 'set', l, 'up'); }
      await both('ip');
    });
    await step('it’s gone: back to Bluetooth', async () => { sh('ip', '-n', ns('a'), 'link', 'del', 'tdv0'); await both('ble'); clip(':95', 'still here'); await until('text there', () => read(':96') === 'still here'); });
    await step('Bluetooth with computers off: seen no more', async () => { await b.call('disconnect'); await until('gone', () => !a.state.peerSession && !b.state.peerSession); await a.call('setNet', { blePc: false, ble: false }); await until('off', () => a.state.net.radio === 'idle'); });
    await step('they quit', async () => { const c = await Promise.all([a.quit(), b.quit()]); if (c.some((x) => x !== 0)) throw new Error(JSON.stringify(c)); });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) say();
  clean();
  process.exit(bad ? 1 : 0);
})();
