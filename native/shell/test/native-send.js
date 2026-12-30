// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js (native/engine/app.cpp) sends files to a stand-in tablet, which takes them with today's code
// (shared/fastfile.js, fx2.js) and presses pause, resume and cancel there (files.ctl). What's to go waits in outbox.json.
// WS_MODULE=<folder of ws> node native/shell/test/native-send.js <program> [its arguments]
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const WebSocket = require(process.env.WS_MODULE || 'ws');
const { FastFiles } = require('../../../shared/fastfile.js'), { Fx2 } = require('../../../shared/fx2.js');
const { Partials } = require('../../../shared/partials.js');
const WIN = process.platform === 'win32', ID = 'a'.repeat(32), TOKEN = 'ab'.repeat(32), sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, fn, ms = 25000) => { for (const end = Date.now() + ms; ; await sleep(20)) { const x = await fn(); if (x) return x; if (Date.now() > end) throw new Error('never ' + what); } };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdsend-')), data = path.join(home, 'TwinDesk 4 Native'), from = path.join(home, 'from'), into = path.join(home, 'in'), now = Date.now();
  for (const d of [data, from, into]) fs.mkdirSync(d);
  const file = (name, size) => { const f = path.join(from, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, crypto.randomBytes(size)); return f; };
  file('Photos/Grüße 👋.bin', 40 << 20), file('Photos/2024/a.txt', 1000), file('Photos/empty.txt', 0);
  const one = (id, state, cont, ...names) => ({ id, state, name: '', peer: ID, peerName: 'Tab', at: now, cont, list: names.map((n) => ({ path: path.join(from, n), rel: n, size: 0 })) });
  for (let i = 0; i < 40; i++) file(`many/${i}.bin`, 3000 + i);
  file('big.bin', 96 << 20), file('cut.bin', 96 << 20), file('old.bin', 3 << 20), file('no.bin', 5000), file('gone.bin', 80 << 20);
  const many = Array.from({ length: 40 }, (_, i) => `many/${i}.bin`);
  const outbox = path.join(data, 'outbox.json');
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: ID, name: 'Tab', os: 'android', tokenHash: sha(TOKEN), pairedAt: now, lastSeen: now }]));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 47820, udpPort: 47821 } }));
  fs.writeFileSync(outbox, JSON.stringify({ last: { id: ID, name: 'Tab' }, entries: [
    { id: 'e1', state: 'waiting', name: 'Photos', peer: ID, peerName: 'Tab', at: now, paths: [path.join(from, 'Photos')] },
    ...['big', 'cut', 'old', 'no', 'gone'].map((n) => one(`e-${n}`, 'paused', `r-${n}`, `${n}.bin`)), one('e-many', 'paused', 'r-many', ...many),
  ] }));
  // As it says it's kept.
  const kept = () => { try { return JSON.parse(fs.readFileSync(outbox, 'utf8')); } catch { return { entries: [] }; } };
  const [exe, ...args] = process.argv.slice(2);
  let p, log = '', bad = 0;
  const start = () => {
    p = cp.spawn(exe, args, { env: { ...process.env, APPDATA: home, XDG_CONFIG_HOME: home, TWINDESK_SHELL_QUIET: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { log += d; });
  };
  const fx2 = new Fx2({ idleMs: 60000 }), partials = new Partials();
  let ws, fx, session, got, files, batches, refuse = false, slow = 0, arrivedNow = 0;
  const send = (m) => ws.readyState === 1 && (ws.send(JSON.stringify(m)), true);
  const finish = (f, ok) => { // it's all there: placed and said
    files.delete(f.id);
    if (ok) { if (f.rs) f.rs.placing = true; fs.renameSync(f.tmp, f.final); if (f.rs) f.rs.done(f.final); arrivedNow++; }
    send({ t: 'file.done', id: f.id, ok });
    const b = batches.get(f.batch);
    if (b && ++b.done === b.count) send({ t: 'files.done', batch: f.batch, ok: true, where: into, files: b.done });
  };
  const deliver = (m) => {
    got.push({ ...m, data: undefined });
    if (m.t === 'file.offer') {
      if (refuse) return void send({ t: 'file.refuse', id: m.id, why: 'not_allowed' });
      const f = { id: m.id, batch: m.batch, size: m.size, final: path.join(into, m.rel), tmp: path.join(into, `${m.id}.part`), got: 0 };
      fs.mkdirSync(path.dirname(f.final), { recursive: true });
      if (!batches.has(m.batch)) batches.set(m.batch, { count: m.count, done: 0 });
      if (m.rs && m.size >= 8 << 20) { f.rs = partials.offer(ID, m.rs, m.size, { final: f.final, name: m.name, root: m.cont || m.batch }); if (f.rs) { f.tmp = f.rs.tmp; f.held = f.rs.held; } }
      files.set(m.id, f);
      send({ t: 'file.accept', id: m.id, ...(f.rs ? { rs: f.rs.accept } : {}) });
    } else if (m.t === 'file.chunk') {
      const f = files.get(m.id);
      if (!f) return;
      const b = Buffer.isBuffer(m.data) ? m.data : Buffer.from(m.data, 'base64');
      fs.appendFileSync(f.tmp, b), f.got += b.length;
    } else if (m.t === 'file.end') {
      const f = files.get(m.id);
      if (!f) return;
      if (!f.size) fs.writeFileSync(f.tmp, '');
      finish(f, f.whole || sha(fs.readFileSync(f.tmp)) === m.sha256);
    } else if (m.t === 'file.cancel') { const f = files.get(m.id); files.delete(m.id); if (f && f.rs) f.rs.keep(); }
  };
  const connect = async (fast = true) => {
    ws = await until('a connection', () => new Promise((ok) => { const w = new WebSocket('wss://127.0.0.1:47820', { rejectUnauthorized: false }); w.on('open', () => ok(w)).on('error', () => ok(null)); }), 60000);
    got = [], files = new Map(), batches = new Map(), arrivedNow = 0;
    const fp = sha(ws._socket.getPeerCertificate(true).raw);
    fx = new FastFiles({ session: () => session, deliver, send, fx2: fast ? fx2 : null });
    fx.receiver({
      target: async (id, size, rs) => { const f = files.get(id); if (!f) return null; if (slow) await sleep(slow); return rs ? f.rs.open() : f.tmp; },
      untarget() {}, bad: (id, l) => files.get(id).rs.bad(l), progress: (id, n) => { const f = files.get(id); if (f) f.got += n; },
      adopt: (id) => { const f = files.get(id); if (f) { f.whole = true; finish(f, true); } }, fail: (id, why) => got.push({ t: 'failed', id, why }),
    });
    ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'ping') return send({ t: 'pong', ts: m.ts }); if (m.t === 'welcome') session = m.fx && { host: false, token: m.fx, transport: 'ip', address: '127.0.0.1', port: 47820, fp, fx2: !!m.fx2, fx2Port: m.fx2 && m.fx2.port, plain: null }; if (!fx.incoming(m)) deliver(m); });
    send({ t: 'hello', v: 1, id: ID, name: 'Tab', os: 'android', token: TOKEN, ...(fast ? { fx: 1, fx2: 1 } : {}) });
    await until('a welcome', () => got.find((m) => m.t === 'welcome'));
  };
  const cut = async () => { ws.terminate(); await sleep(200); for (const f of files.values()) if (f.rs) f.rs.keep(); fx.reset(); };
  const ctl = (root, op) => send({ t: 'files.ctl', root, op });
  const same = (...names) => { for (const n of names) if (!fs.existsSync(path.join(into, n)) || sha(fs.readFileSync(path.join(from, n))) !== sha(fs.readFileSync(path.join(into, n)))) throw new Error(`${n} isn’t the same`); };
  const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || `${Date.now() - at} ms`}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}\n     ${JSON.stringify(got.slice(-6))}`); } };
  const gone = (id) => until(`${id} out of the queue`, () => { const k = kept(); return !k.entries.some((e) => e.id === id) && !(k.going || []).length; });
  try {
    start();
    await connect();
    await step('a folder that waited goes when the tablet connects', async () => {
      await gone('e1');
      same('Photos/Grüße 👋.bin', 'Photos/2024/a.txt', 'Photos/empty.txt');
      if (kept().entries.length !== 6) throw new Error(`${kept().entries.length} still wait`);
    });
    await step('paused in the middle there, and resumed', async () => {
      ctl('r-big', 'resume');
      const f = await until('half', () => [...files.values()].find((x) => x.got > 40 << 20));
      ctl('r-big', 'pause');
      await until('file.cancel', () => got.find((m) => m.t === 'file.cancel' && m.id === f.id && m.pause === true));
      await until('paused', () => kept().entries.some((e) => e.id === 'e-big' && e.state === 'paused'));
      got.length = 0, ctl('r-big', 'resume');
      const o = await until('its offer', () => got.find((m) => m.t === 'file.offer'));
      if (o.cont !== 'r-big') throw new Error(JSON.stringify(o));
      const held = files.get(o.id).held;
      await gone('e-big'), same('big.bin');
      if (!held) throw new Error('it began again');
      return `${held >> 20} of 96 MB were kept`;
    });
    await step('cut off in the middle: it goes on once the tablet is back', async () => {
      ctl('r-cut', 'resume');
      await until('half', () => [...files.values()].find((x) => x.got > 40 << 20));
      await cut(), await connect();
      const o = await until('its offer', () => got.find((m) => m.t === 'file.offer')), held = files.get(o.id).held;
      await gone('e-cut'), same('cut.bin');
      if (!held) throw new Error('it began again');
      return `${held >> 20} of 96 MB were kept`;
    });
    await step('cancelled there', async () => {
      ctl('r-gone', 'resume');
      const f = await until('some', () => [...files.values()].find((x) => x.got));
      ctl('r-gone', 'cancel');
      await until('file.cancel', () => got.find((m) => m.t === 'file.cancel' && m.id === f.id && m.end === true)), await gone('e-gone');
    });
    await step('refused: it waits for Retry', async () => {
      refuse = true, ctl('r-no', 'resume');
      await until('failed', () => kept().entries.some((e) => e.id === 'e-no' && e.state === 'failed' && e.error));
      refuse = false, ctl('r-no', 'resume');
      await gone('e-no'), same('no.bin');
    });
    await step('closed after some of forty: only the rest goes', async () => {
      slow = 1200, ctl('r-many', 'resume');
      await until('ten', () => arrivedNow >= 10);
      await until('it noted', () => fs.existsSync(`${outbox}.arrived`), 5000);
      const lines = fs.readFileSync(`${outbox}.arrived`, 'utf8').trim().split('\n').length;
      if (WIN) cp.spawnSync('taskkill', ['/T', '/F', '/PID', String(p.pid)]); else p.kill('SIGKILL'), cp.spawnSync('pkill', ['-KILL', '-f', home]);
      slow = 0, await cut(), await sleep(1000), start(), await connect();
      await gone('e-many'), same(...many);
      const n = got.filter((m) => m.t === 'file.offer').length;
      if (n > 40 - lines || n < 1) throw new Error(`${n} went, ${lines} were there`);
      return `${n} of 40 went again`;
    });
    await step('a tablet that knows no fast files', async () => {
      await cut(), await connect(false), ctl('r-old', 'resume');
      await gone('e-old'), same('old.bin');
      if (!got.some((m) => m.t === 'file.chunk')) throw new Error('not as chunks');
    });
    await step('nothing is left to go', async () => { if (kept().entries.length) throw new Error(JSON.stringify(kept().entries)); });
  } catch (e) { bad++; console.log('FAIL', e.stack); }
  if (bad) console.log(log.split('\n').slice(-40).join('\n'));
  if (WIN) cp.spawnSync('taskkill', ['/T', '/F', '/PID', String(p.pid)]); else p.kill('SIGTERM');
  await sleep(500);
  process.exit(bad ? 1 : 0);
})();
