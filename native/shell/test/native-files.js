// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js (native/engine/app.cpp) takes files from a stand-in tablet, which sends them with today's code
// (shared/fastfile.js, fx2.js): in ranges, as one stream, and through the session. Each is read back and compared.
// WS_MODULE=<folder of ws> node native/shell/test/native-files.js <program> [its arguments]
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const WebSocket = require(process.env.WS_MODULE || 'ws');
const { FastFiles } = require('../../../shared/fastfile.js'), { Fx2 } = require('../../../shared/fx2.js');
const WIN = process.platform === 'win32', ID = 'a'.repeat(32), TOKEN = 'ab'.repeat(32), sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, fn, ms = 20000) => { for (const end = Date.now() + ms; ; await sleep(20)) { const x = await fn(); if (x) return x; if (Date.now() > end) throw new Error('never ' + what); } };
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdfiles-')), data = path.join(home, 'TwinDesk 4 Native'), into = path.join(home, 'in'), from = path.join(home, 'from'), now = Date.now();
  for (const d of [data, into, from]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: ID, name: 'Tab', os: 'android', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: now, lastSeen: now }]));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 47820, udpPort: 47821 }, files: { receivedFolder: into, acceptFromMac: true } }));
  const [exe, ...args] = process.argv.slice(2);
  const p = cp.spawn(exe, args, { env: { ...process.env, APPDATA: home, XDG_CONFIG_HOME: home, TWINDESK_SHELL_QUIET: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '', bad = 0;
  for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { log += d; });
  const fx2 = new Fx2({ idleMs: 60000 });
  let ws, fx, session, answers;
  const send = (m) => ws.readyState === 1 && (ws.send(JSON.stringify(m)), true);
  const connect = async () => {
    ws = await until('a connection', () => new Promise((ok) => { const w = new WebSocket('wss://127.0.0.1:47820', { rejectUnauthorized: false }); w.on('open', () => ok(w)).on('error', () => ok(null)); }), 60000);
    answers = [];
    const fp = crypto.createHash('sha256').update(ws._socket.getPeerCertificate(true).raw).digest('hex');
    ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'ping') send({ t: 'pong', ts: m.ts }); else if (!fx || !fx.incoming(m)) answers.push(m); });
    send({ t: 'hello', v: 1, id: ID, name: 'Tab', os: 'android', token: TOKEN, fx: 1, fx2: 1 });
    const w = await until('a welcome', () => answers.find((m) => m.t === 'welcome'));
    if (!w.fx || !w.fx2) throw new Error('no fast files in its welcome');
    session = { host: false, token: w.fx, transport: 'ip', address: '127.0.0.1', port: 47820, fp, fx2: true, fx2Port: w.fx2.port, plain: null };
    fx = new FastFiles({ session: () => session, deliver() {}, send, fx2 });
    fx.onFallback = (f) => { throw new Error(`fell back from ${f.from}: ${f.why}`); };
  };
  const answer = (id, ...t) => until(`an answer (${t})`, () => { const i = answers.findIndex((m) => t.includes(m.t) && m.id === id); return i >= 0 && answers.splice(i, 1)[0]; }, 30000);
  const file = (name, size) => { const f = path.join(from, name); fs.writeFileSync(f, crypto.randomBytes(size)); return f; };
  let n = 0;
  const one = async (f, batch, rel, index, count, way, more = {}) => {
    const id = `f${++n}`, size = fs.statSync(f).size;
    send({ t: 'file.offer', id, name: path.basename(f), size, index, count, drop: 'send', batch, rel, bytes: size, ...more });
    const a = await answer(id, 'file.accept', 'file.refuse');
    if (a.t !== 'file.accept') return a;
    let sum, end = {};
    if (way === 'session') {
      const b = fs.readFileSync(f);
      for (let at = 0, seq = 0; at < size; at += 65536) send({ t: 'file.chunk', id, seq: seq++, data: b.subarray(at, at + 65536).toString('base64') });
      sum = sha(f);
    } else { sum = await fx.send(id, f, size, () => {}); end = fx.endFields(id); }
    send({ t: 'file.end', id, sha256: sum, ...end });
    return answer(id, 'file.done');
  };
  const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || `${Date.now() - at} ms`}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
  const same = (a, b) => { if (!fs.existsSync(b)) throw new Error(`${b} isn’t there: ${fs.readdirSync(into)}`); if (sha(a) !== sha(b)) throw new Error(`${b} isn’t the same`); };
  const well = (d) => { if (d.t !== 'file.done' || !d.ok) throw new Error(JSON.stringify(d)); };
  try {
    await connect();
    const big = file('Grüße 👋.bin', 60e6 | 0), mid = file('mid.bin', 5e6 | 0), little = file('a.txt', 1000), none = file('empty.txt', 0);
    await step('60 MB in ranges', async () => {
      const at = Date.now();
      well(await one(big, 'b1', 'Grüße 👋.bin', 1, 1, 'fx2'));
      const ms = Date.now() - at;
      same(big, path.join(into, 'Grüße 👋.bin'));
      if (fx.describe().last && fx.describe().last.way !== 'fx2') throw new Error(JSON.stringify(fx.describe()));
      return `${Math.round(60000 / ms)} MB/s`;
    });
    await step('5 MB as one stream', async () => { session.fx2 = false; well(await one(mid, 'b2', 'mid.bin', 1, 1, 'fx')); session.fx2 = true; same(mid, path.join(into, 'mid.bin')); });
    await step('5 MB through the session', async () => { well(await one(mid, 'b3', 'mid.bin', 1, 1, 'session')); same(mid, path.join(into, 'mid 2.bin')); });
    await step('a folder, with an empty file', async () => {
      const l = await Promise.all([one(little, 'b4', 'Photos/2024/a.txt', 1, 2, 'fx'), one(none, 'b4', 'Photos/empty.txt', 2, 2, 'session')]);
      l.forEach(well);
      same(little, path.join(into, 'Photos/2024/a.txt')), same(none, path.join(into, 'Photos/empty.txt'));
      const d = await until('files.done', () => answers.find((m) => m.t === 'files.done' && m.batch === 'b4'));
      if (!d.ok || d.files !== 2) throw new Error(JSON.stringify(d));
    });
    await step('nothing outside the folder', async () => {
      const a = await one(little, 'b5', '../out.txt', 1, 1, 'fx');
      if (a.t !== 'file.refuse' || fs.existsSync(path.join(home, 'out.txt'))) throw new Error(JSON.stringify(a));
    });
    await step('one that was changed on the way isn’t kept', async () => {
      const id = 'x1';
      send({ t: 'file.offer', id, name: 'x.txt', size: 1000, index: 1, count: 1, drop: 'send', batch: 'b6', rel: 'x.txt', bytes: 1000 });
      await answer(id, 'file.accept');
      send({ t: 'file.chunk', id, seq: 0, data: Buffer.alloc(1000).toString('base64') });
      send({ t: 'file.end', id, sha256: sha(little) });
      if ((await answer(id, 'file.done')).ok || fs.existsSync(path.join(into, 'x.txt'))) throw new Error('it is');
    });
    await step('cut off in the middle, and gone on with', async () => {
      const size = 96 << 20, huge = file('huge.bin', size), rs = { id: 'f'.repeat(32), m: 1700000000000 }, offer = { drop: 'send', batch: 'b7', rel: 'huge.bin', bytes: size, q: 1, rs };
      const go = async (id) => { send({ t: 'file.offer', id, name: 'huge.bin', size: size, index: 1, count: 1, ...offer }); const a = await answer(id, 'file.accept', 'file.refuse'); if (!a.rs) throw new Error(JSON.stringify(a)); return a.rs.have; };
      const { unpack } = require('../../../shared/partials.js');
      const have = unpack(await go('h1'), size);
      let went = 0; // only whole pieces are kept: up to 16 MB are in unfinished ones, and more in the sockets' buffers
      const key = `${rs.id}:${rs.m}`;
      const sending = fx.send('h1', huge, size, (k) => { went += k; if (went > 64 << 20) ws.terminate(); }, { key, have }).catch(() => {});
      await until('cut', () => ws.readyState === 3), fx.reset(), await sending;
      await sleep(300), await connect();
      offer.cont = 'b7', offer.batch = 'b8';
      const left = unpack(await go('h2'), size);
      if (!left.length) throw new Error('it began again');
      const sum = await fx.send('h2', huge, size, () => {}, { key, have: left });
      send({ t: 'file.end', id: 'h2', sha256: sum, ...fx.endFields('h2') });
      well(await answer('h2', 'file.done')), same(huge, path.join(into, 'huge.bin'));
      return `${left.length} pieces were kept`;
    });
    await step('nothing half is left', async () => {
      const all = fs.readdirSync(into, { recursive: true }).map((f) => f.replace(/\\/g, '/')).sort();
      const want = ['Grüße 👋.bin', 'Photos', 'Photos/2024', 'Photos/2024/a.txt', 'Photos/empty.txt', 'huge.bin', 'mid 2.bin', 'mid.bin'].sort();
      if (JSON.stringify(all) !== JSON.stringify(want)) throw new Error(all.join(', '));
    });
  } catch (e) { bad++; console.log('FAIL', e.stack); }
  if (bad) console.log(log.split('\n').slice(-40).join('\n'));
  if (process.env.WAIT) await sleep(Number(process.env.WAIT));
  if (WIN) cp.spawnSync('taskkill', ['/T', '/F', '/PID', String(p.pid)]); else p.kill('SIGTERM');
  await sleep(500);
  process.exit(bad ? 1 : 0);
})();
