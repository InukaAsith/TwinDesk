// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js (native/engine/app.cpp) as the one that connects: it goes to a computer it's paired with, here a
// stand-in with today's file code (shared/fastfile.js, fx2.js), comes back when the line breaks, stays away when it was let
// go of, and says nothing to one with another certificate.
// WS_MODULE=<folder of ws> node native/shell/test/native-guest.js <program> [its arguments]. Needs openssl, for a certificate.
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), https = require('https'), os = require('os'), path = require('path');
const WebSocket = require(process.env.WS_MODULE || 'ws');
const { FastFiles } = require('../../../shared/fastfile.js'), { Fx2 } = require('../../../shared/fx2.js');
const WIN = process.platform === 'win32', ID = 'b'.repeat(32), TOKEN = 'cd'.repeat(32), PORT = 47833, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, fn, ms = 20000) => { for (const end = Date.now() + ms; ; await sleep(20)) { const x = await fn(); if (x) return x; if (Date.now() > end) throw new Error('never ' + what); } };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdguest-')), data = path.join(home, 'TwinDesk 4 Native'), into = path.join(home, 'in'), from = path.join(home, 'from');
  for (const d of [data, into, from]) fs.mkdirSync(d);
  const tls = (n) => {
    const key = path.join(home, `${n}.key`), cert = path.join(home, `${n}.crt`), r = cp.spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '30', '-subj', '/CN=TwinDesk', '-keyout', key, '-out', cert], { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
    if (r.status) throw new Error('openssl: ' + (r.error || r.stderr));
    return { key: fs.readFileSync(key, 'utf8'), cert: fs.readFileSync(cert, 'utf8') };
  };
  const mine = tls('mine'), other = tls('other');
  fs.writeFileSync(path.join(data, 'pairing.json'), JSON.stringify({ macId: ID, macName: 'Desk', os: 'linux', address: '127.0.0.1', port: PORT, fp: sha(new crypto.X509Certificate(mine.cert).raw), token: TOKEN }));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 47820, udpPort: 47821 }, files: { receivedFolder: into, acceptFromMac: true } }));
  let heard = [], ws = null, hellos = 0, fx = null, session = null;
  const send = (m) => !!ws && ws.readyState === 1 && (ws.send(JSON.stringify(m)), true);
  const fx2 = new Fx2({ idleMs: 60000 });
  fx2.listen(mine), fx2.need('host', true);
  await until('the files engine', () => fx2.port);
  const serve = async (id) => {
    const s = https.createServer(id), w = new WebSocket.Server({ server: s });
    fx = new FastFiles({ session: () => session, deliver() {}, send, fx2 });
    fx.onFallback = (f) => heard.push({ t: 'fell back', ...f });
    s.on('request', (q, r) => fx.request(q, r) || (r.writeHead(404), r.end()));
    w.on('connection', (c) => {
      ws = c;
      c.on('message', (d) => {
        const m = JSON.parse(d);
        if (m.t === 'ping') return void c.send(JSON.stringify({ t: 'pong', ts: m.ts }));
        if (m.t === 'hello') {
          hellos++;
          const token = crypto.randomBytes(16).toString('hex');
          session = { host: true, token, transport: 'ip', address: '127.0.0.1', fx2: true };
          fx.reset();
          c.send(JSON.stringify({ t: 'welcome', v: 1, macId: ID, macName: 'Desk', os: 'linux', fx: token, fx2: { port: fx2.port }, tds: 1 }));
        }
        if (!fx.incoming(m)) heard.push(m);
      });
    });
    await new Promise((ok, no) => s.on('error', no).listen(PORT, ok));
    return () => new Promise((ok) => { for (const c of w.clients) c.terminate(); w.close(); s.closeAllConnections(); s.close(ok); });
  };
  let close = await serve(mine);
  const [exe, ...args] = process.argv.slice(2);
  const p = cp.spawn(exe, args, { env: { ...process.env, APPDATA: home, XDG_CONFIG_HOME: home, TWINDESK_SHELL_QUIET: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '', bad = 0;
  for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { log += d; });
  const step = async (what, fn) => { const t = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || `${Date.now() - t} ms`}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
  try {
    await step('it connects to the computer it’s paired with', async () => {
      const h = await until('a hello', () => heard.find((m) => m.t === 'hello'), 60000);
      if (h.token !== TOKEN || h.os !== (WIN ? 'win' : 'linux') || h.fx !== 1 || h.fx2 !== 1 || h.tds !== 1 || !h.il) throw new Error(JSON.stringify(h));
      await until('connected', () => /Connected: Desk, it has TdStream/.test(log));
    });
    await step('its clipboard’s policy, for a session it opened', async () => { await until('said', () => heard.find((m) => m.t === 'clip.policy')); });
    await step('a file comes in ranges', async () => {
      const f = path.join(from, 'big.bin'), size = 40 << 20;
      fs.writeFileSync(f, crypto.randomBytes(size));
      send({ t: 'file.offer', id: 'g1', name: 'big.bin', size, index: 1, count: 1, drop: 'send', batch: 'b1', rel: 'big.bin', bytes: size });
      await until('taken', () => heard.find((m) => m.t === 'file.accept' && m.id === 'g1'));
      const at = Date.now(), sum = await fx.send('g1', f, size, () => {});
      send({ t: 'file.end', id: 'g1', sha256: sum, ...fx.endFields('g1') });
      const d = await until('there', () => heard.find((m) => m.t === 'file.done' && m.id === 'g1'));
      if (!d.ok || sha(fs.readFileSync(path.join(into, 'big.bin'))) !== sha(fs.readFileSync(f))) throw new Error(JSON.stringify(d));
      const back = heard.find((m) => m.t === 'fell back');
      if (back) throw new Error(JSON.stringify(back));
      return `${Math.round(size / 1000 / (Date.now() - at))} MB/s`;
    });
    await step('the line broke: it’s back', async () => { const n = hellos; ws.terminate(); await until('back', () => hellos > n); await until('connected', () => (log.match(/Connected: Desk/g) || []).length === 2); });
    await step('another certificate there gets no word', async () => {
      const n = hellos;
      await close(), close = await serve(other);
      await until('seen', () => /Disconnected: Desk/.test(log));
      await sleep(6000);
      if (hellos > n) throw new Error('it said hello');
    });
    await step('the right one again: it stays away until it’s asked', async () => { const n = hellos; await close(), close = await serve(mine); await sleep(3000); if (hellos > n) throw new Error('it came'); });
  } catch (e) { bad++; console.log('FAIL', e.stack); }
  if (bad) console.log(log.split('\n').slice(-40).join('\n'));
  if (WIN) cp.spawnSync('taskkill', ['/T', '/F', '/PID', String(p.pid)]); else p.kill('SIGTERM');
  await sleep(500);
  process.exit(bad ? 1 : 0);
})();
