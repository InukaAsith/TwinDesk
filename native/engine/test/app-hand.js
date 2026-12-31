// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What comes to TwinDesk without Node.js from outside its window: the file managers' menus it writes, run as they run them; a copy that
// was started with something; links; Share by QR code; and (several) a phone's files for another computer, passed on.
//   node native/engine/test/app-hand.js [twindesk-engine] [several]   Linux; needs Xvfb and the helper built
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), http = require('http'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const args = process.argv.slice(2), several = args.includes('several'), ROOT = path.join(__dirname, '../../..');
const exe = args.find((a) => a !== 'several') || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tdhand-'))), others = [], base = 48900 + (several ? 40 : 0);
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const is = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };
const bin = path.join(home, 'bin'); fs.mkdirSync(bin); for (const p of ['nautilus', 'nemo', 'dolphin', 'thunar']) fs.writeFileSync(path.join(bin, p), '', { mode: 0o755 });
// What the menus start: it notes what it was started with. The window program hands that to the one that runs.
const ran = path.join(home, 'ran'), starter = path.join(home, "Twin'Desk"); fs.writeFileSync(starter, `#!/bin/sh\nfor a; do printf '%s\\0' "$a"; done > '${ran}'\n`, { mode: 0o755 });
const TOKEN = 'ab'.repeat(32), PHONE = 'a1'.repeat(16);
const start = (name, n) => {
  const data = path.join(home, name), into = path.join(home, name + '-in'), port = base + n * 10;
  for (const d of [data, into]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, clipboard: { enabled: false }, files: { receivedFolder: into, dropToMac: true, acceptFromMac: true }, kvm: { mouse: false, keyboard: false } }));
  if (several) fs.writeFileSync(path.join(data, 'multi.json'), JSON.stringify({ on: true }));
  if (several && !n) fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: PHONE, name: 'Ann', os: 'android', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: Date.now(), lastSeen: Date.now() }]));
  const display = ':' + (180 + (several ? 2 : 0) + n);
  others.push(cp.spawn('Xvfb', [display, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' }));
  const env = { ...process.env, TWINDESK_SHELL_QUIET: '1', TWINDESK_BIN: starter, HOME: path.join(home, name + '-home'), XDG_DATA_HOME: path.join(home, name + '-share'), XDG_CONFIG_HOME: path.join(home, name + '-config'), PATH: bin + ':' + process.env.PATH, DISPLAY: display, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' };
  return () => Object.assign(new Win(exe, path.join(ROOT, 'linux'), data, env), { into, port, env });
};
const get = (url, o = {}) => new Promise((ok, no) => { const q = http.request(url, { ...o, agent: false }, (r) => { const l = []; r.on('data', (d) => l.push(d)); r.on('end', () => ok({ status: r.statusCode, body: Buffer.concat(l), headers: r.headers })); }); q.on('error', no); q.end(o.body); });
(async () => {
  const makeA = start('a', 0), makeB = start('b', 1);
  await sleep(700);
  const a = makeA(), b = makeB();
  const say = () => { for (const [n, w] of [['A', a], ['B', b]]) console.log(`---- ${n}\n` + w.log.split('\n').slice(-30).join('\n')); };
  const clean = () => { for (const w of [a, b]) if (w.code === null) w.p.kill('SIGKILL'); for (const s of others) s.kill(); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long'); say(); clean(); process.exit(2); }, 80000).unref();
  const second = (...argv) => a.event({ e: 'second', argv, cwd: home });
  const huds = () => [...a.small.values()].flatMap((s) => s.said).filter((m) => m.a && m.a[0]).map((m) => JSON.stringify(m.a[0]));
  const said = (what) => until(() => what + ' in ' + huds().slice(-4).join('\n'), () => huds().some((h) => h.includes(what)), 8000);
  const menus = path.join(home, 'a-share/nautilus/scripts');
  try {
    await Promise.all([a.up(), b.up()]);
    const from = path.join(home, "from it's"); fs.mkdirSync(from);
    const one = path.join(from, 'Grüße 漢.txt'), two = path.join(from, 'b.bin'), dir = path.join(from, 'Folder'); fs.writeFileSync(one, 'hello'); fs.writeFileSync(two, crypto.randomBytes(300000)); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'in.txt'), 'in');
    await step('nobody paired: only Share by QR code and Share folder', () => until(() => String(fs.existsSync(menus) && fs.readdirSync(menus)), () => fs.existsSync(menus) && fs.readdirSync(menus).sort().join() === 'Share by QR code (TwinDesk),Share folder (TwinDesk)', 5000));
    await step('sent before it is connected: it waits, and says so', async () => { second('--send-files', two); if (several) return; await said('Not connected yet'); });
    await step('paired', async () => {
      b.call('connectAddress', '127.0.0.1:' + a.port);
      await until('a request', () => a.state.pairing && a.state.pairing.phase === 'request'); await until('the code', () => b.state.pairing && b.state.pairing.code);
      await b.call('confirmCode'); await a.call('respondPair', true);
      if (several) { await until('connected', () => a.state.mesh.connectedIds.length && b.state.mesh.connectedIds.length); for (const [w, o] of [[a, b], [b, a]]) for (const d of ['in', 'out']) await w.call('setConsent', o.state.device.id, 'files', d, true); }
      await until('connected', () => /Connected:/.test(a.log) && /Connected:/.test(b.log));
    });
    if (!several) await step('what waited goes', () => until('it there', () => fs.readdirSync(b.into).includes('b.bin'), 8000));
    const name = b.state.device.name, menu = path.join(menus, `Send to ${name} (TwinDesk)`);
    await step('its entry in each file manager', async () => {
      await until(() => fs.readdirSync(menus).join(), () => fs.existsSync(menu), 5000); await sleep(200);
      const has = (f, ...l) => { const t = fs.readFileSync(path.join(home, f), 'utf8'); for (const x of l) is(t.includes(x), `${f} lacks ${x}: ${t}`); };
      has('a-share/nemo/actions/twindesk-send.nemo_action', `Name=Send to ${name} (TwinDesk)`, ' --send-files' + (several ? ' --send-to=' + b.state.device.id : '') + ' %F'); has('a-share/kio/servicemenus/twindesk-send.desktop', 'twindeskSend0;twindeskSend1;'); has('a-config/Thunar/uca.xml', 'twindesk-share-folder', 'twindesk-send-files-1');
    });
    const run = (script, ...files) => { const r = cp.spawnSync(path.join(menus, script), files, { cwd: from, env: { PATH: process.env.PATH, NAUTILUS_SCRIPT_SELECTED_FILE_PATHS: '' }, encoding: 'utf8' }); is(r.status === 0, r.stderr); return fs.readFileSync(ran, 'utf8').split('\0').slice(0, -1); };
    await step('that script, run as Files runs it: the files arrive', async () => {
      const argv = run(path.basename(menu), 'Grüße 漢.txt', 'Folder'); is(argv.includes(one), argv); second(...argv);
      await until(() => fs.readdirSync(b.into).join(), () => fs.existsSync(path.join(b.into, 'Grüße 漢.txt')) && fs.existsSync(path.join(b.into, 'Folder', 'in.txt')), 8000); await said('Sending {item} to {name}');
    });
    await step('Share folder: TwinDesk asks with whom', async () => { second(...run('Share folder (TwinDesk)', 'Folder')); await until(() => JSON.stringify(a.state.folders || a.state.drive || Object.keys(a.state)).slice(0, 400), () => JSON.stringify(a.state).includes(JSON.stringify(dir)), 5000); });
    let qr, view;
    const qrView = () => { const l = qr.said.filter((m) => m.c === 'qrShare-view'); return l.length ? l[l.length - 1].a[0] : null; };
    await step('Share by QR code: its window, and the files on its page', async () => {
      second(...run('Share by QR code (TwinDesk)', 'b.bin')); second('--send-files', '--send-to=qr', one);
      qr = await until('its window', () => [...a.small.values()].find((s) => /qrshare\.html/.test(s.url)), 5000);
      view = await until('a link', () => qrView() && qrView().on && qrView(), 4000);
      const url = (view.urls || [view.url])[0], p = new URL(url); p.hostname = '127.0.0.1';
      const page = await get(p.href); is(page.status === 200 && page.body.includes('b.bin') && page.body.includes('Grüße 漢.txt'), String(page.body).slice(0, 600));
      const f = await get(new URL('f/0', p.href.replace(/\/?$/, '/')).href); is(f.body.equals(fs.readFileSync(two)), 'another file');
    });
    await step('taken from there, a file lands with the received ones; stopped, the link is over', async () => {
      const v = await a.call('qrShare', { op: 'start', files: [], text: 'hi', upload: true }); const p = new URL((v.urls || [v.url])[0]); p.hostname = '127.0.0.1';
      const page = String((await get(p.href)).body); is(page.includes('hi'), 'no text');
      const r = await get(p.href.replace(/\/?$/, '/') + 'up?n=' + encodeURIComponent('von dort.txt'), { method: 'POST', body: 'from there' });
      if (r.status !== 200) throw new Error(String(r.status));
      await until('the file', () => fs.existsSync(path.join(a.into, 'von dort.txt')), 3000);
      const s = await qr.ask('qrShare', { op: 'stop' }); is(!s.on, s); await get(p.href).then((x) => is(x.status !== 200, 'still there'), () => {});
    });
    await step('a tel: and an sms: link: that page, with it filled in', async () => {
      second('tel:+1%20555'); await until('there', () => a.said.some((m) => m.c === 'phone-link' && m.a[0].number === '+1 555'), 3000); is(a.said.some((m) => m.c === 'go' && m.a[0] === 'calls'), 'not at Calls');
      second('sms:123?body=a+b'); await until('there', () => a.said.some((m) => m.c === 'phone-link' && m.a[0].body === 'a b'), 3000);
    });
    if (several) await step('a phone’s files for the other computer: passed on, not kept here', async () => {
      const ws = await until('a connection', () => new Promise((ok) => { const s = new WebSocket('wss://127.0.0.1:' + a.port); s.onopen = () => ok(s); s.onerror = () => ok(null); })), heard = [];
      const send = (m) => ws.send(JSON.stringify(m)), told = (what, fn) => until(`${what}: ${JSON.stringify(heard.slice(-4))}`, () => heard.find(fn), 5000);
      ws.onmessage = (e) => { const m = JSON.parse(e.data); heard.push(m); if (m.t === 'ping') send({ t: 'pong', ts: m.ts }); };
      send({ t: 'hello', v: 1, id: PHONE, name: 'Ann', os: 'android', token: TOKEN }); await told('welcomed', (m) => m.t === 'welcome');
      await a.call('setConsent', PHONE, 'files', 'in', true); await sleep(200);
      const data = crypto.randomBytes(70000), id = 'f7'; send({ t: 'file.offer', id, name: 'cat.png', size: data.length, index: 0, count: 1, drop: 'send', batch: 'b7', rel: 'cat.png', bytes: data.length, to: b.state.device.id });
      const yes = await told('an answer', (m) => /^file\.(accept|refuse)/.test(m.t) && m.id === id); is(yes.t === 'file.accept', yes);
      for (let k = 0, n = 0; k < data.length; k += 65536) send({ t: 'file.chunk', id, seq: n++, data: data.subarray(k, k + 65536).toString('base64') });
      send({ t: 'file.end', id, sha256: crypto.createHash('sha256').update(data).digest('hex') });
      await until(() => 'it there: ' + fs.readdirSync(b.into), () => fs.existsSync(path.join(b.into, 'cat.png')) && fs.readFileSync(path.join(b.into, 'cat.png')).equals(data), 8000);
      is(!fs.existsSync(path.join(a.into, 'cat.png')), 'kept here'); await said('Passing {count} file to {name}'); ws.close();
    });
    await step('they quit', async () => { const c = await Promise.all([a.quit(), b.quit()]); is(c.every((q) => q === 0), c); });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) say();
  clean(); process.exit(bad ? 1 : 0);
})();
