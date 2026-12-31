// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// obs.cpp against shared/obs.js, each with its own made-up OBS (obs-websocket 5): passwords, scenes, refusals, silence, rubbish, an
// OBS that goes; and https.cpp against fetch(), with a server of our own certificate. node obs.js <program> [seed]
'use strict';
const assert = require('assert'), cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path'), Module = require('module');
const out = path.join(__dirname, '../out');
const WS = require(process.env.WS_MODULE || path.join(out, 'node_modules/ws'));
const seed = Number(process.argv[3]) || 1, TIMEOUT = 700, IDLE = 900;
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (l) => l[Math.floor(r() * l.length)];
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Today's, with shorter times.
const file = path.join(__dirname, '../../../shared/obs.js'), today = new Module(file);
today.filename = file; today.paths = [path.join(out, 'node_modules')];
const text = fs.readFileSync(file, 'utf8').replace('IDLE_MS = 30000', `IDLE_MS = ${IDLE}`).replace('TIMEOUT_MS = 4000', `TIMEOUT_MS = ${TIMEOUT}`);
assert.ok(text.includes(`= ${IDLE};`) && text.includes(`= ${TIMEOUT};`));
today._compile(text, file);
const { Obs, authOf } = today.exports;

const child = cp.spawn(process.argv[2], [String(TIMEOUT), String(IDLE)], { stdio: ['pipe', 'pipe', 'inherit'] });
const open = new Map();
let n = 0, buf = '';
child.stdout.on('data', (d) => { buf += d; for (let k; (k = buf.indexOf('\n')) >= 0; buf = buf.slice(k + 1)) { const [id, why, v] = JSON.parse(buf.slice(0, k)); open.get(id)(why ? { why } : { v }); open.delete(id); } });
child.on('exit', (code) => { if (code) { console.error('FAIL the program ended:', code); process.exit(1); } });
const ask = (op, ...a) => new Promise((ok) => { open.set(++n, ok); child.stdin.write(JSON.stringify([op, n, ...a]) + '\n'); });
const asked = (p) => p.then((v) => ({ v }), (e) => ({ why: e.message }));

function fake(o) { // an OBS
  const server = new WS.WebSocketServer({ host: '127.0.0.1', port: 0, ...(o.plain ? { handleProtocols: () => false } : {}) }), seen = [];
  server.on('connection', (c) => {
    seen.push('hello');
    const salt = crypto.randomBytes(8).toString('base64'), challenge = crypto.randomBytes(8).toString('base64');
    c.on('error', () => {});
    c.on('close', (code) => seen.push(['bye', code]));
    if (o.mute) return;
    if (o.junk) { c.send('{'); c.send('[]'); c.send('{"op":7}'); c.send(Buffer.from([1, 2])); c.ping('x'); }
    c.send(JSON.stringify({ op: 0, d: { rpcVersion: 1, ...(o.pass ? { authentication: { salt, challenge } } : {}) } }));
    c.on('message', (raw, binary) => {
      const m = JSON.parse(String(raw));
      assert.ok(!binary);
      if (m.op === 1) {
        if (o.pass && m.d.authentication !== authOf(o.pass, salt, challenge)) { delete m.d.authentication; seen.push(m); return c.close(4009, 'Authentication failed.'); }
        delete m.d.authentication; seen.push(m);
        if (o.never) return undefined;
        return c.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }));
      }
      seen.push(m);
      const how = o.how[m.d.requestType] || o.how.other;
      if (how === 'gone') return c.close(1001);
      if (c.cut) return undefined;
      if (how === 'cut') { c.cut = true; return void setTimeout(() => c.terminate(), 60); } // a moment later: what was asked at once has all come, also from another process
      if (how === 'silent') return undefined;
      const d = { requestType: m.d.requestType, requestId: m.d.requestId, requestStatus: how.status || { result: true, code: 100 }, ...(how.data !== undefined ? { responseData: how.data } : {}) };
      return void setTimeout(() => c.send(JSON.stringify({ op: 7, d })), how.late || 0);
    });
  });
  return new Promise((ok) => server.on('listening', () => ok({ port: server.address().port, seen, close: () => { for (const c of server.clients) c.terminate(); server.close(); } })));
}
const long = 'é💻'.repeat(80);
const how = () => {
  const o = { other: { data: {} } }, bad = r();
  o.GetRecordStatus = { data: pick([{ outputActive: true, outputPaused: r() < 0.5 }, {}, { outputActive: 0 }]) };
  o.GetSceneList = { data: { currentProgramSceneName: pick(['Desk', long, 5, undefined]), scenes: pick([[{ sceneName: 'BRB' }, { sceneName: long }, null, { sceneName: 4 }], 'x', undefined, Array.from({ length: 130 }, (_, k) => ({ sceneName: `S${k}` }))]) } };
  o.GetInputList = { data: { inputs: [{ inputName: 'Mic/Aux' }, {}] } };
  o.GetVirtualCamStatus = pick([{ data: { outputActive: true } }, { status: { result: false, code: 604 } }]);
  if (bad < 0.5) o[pick(['ToggleRecord', 'GetStreamStatus', 'SetCurrentProgramScene', 'ToggleStream'])] = pick(['silent', 'gone', 'cut', { status: { result: false, code: 600, comment: 'No source was found by the name of `Nope`.' } }, { status: { result: false, code: 204 } }, { status: {} }, { late: 100 }]);
  return o;
};
// Ours numbers on, over all of them.
const clean = (seen) => { const by = {}, first = Math.min(...seen.map((x) => (x.d && Number(x.d.requestId)) || 1e9)); for (const m of seen.map((x) => (x.d && x.d.requestId ? { ...x, d: { ...x.d, requestId: x.d.requestId - first } } : x))) (by[m[0] === 'bye' ? 'bye' : m.op || 'hello'] ||= []).push(m); return by; };

(async () => {
  let steps = 0;
  const one = async (k) => { // one OBS, at once with the others but for ours, which is one program: in turns
    const o = { pass: r() < 0.4 ? 'geheim — ü' : '', how: how(), mute: r() < 0.06, never: r() < 0.06, junk: r() < 0.3, plain: r() < 0.06 };
    const pass = o.pass ? pick([o.pass, o.pass, o.pass, 'wrong', '']) : pick(['', 'x']);
    const [a, b] = await Promise.all([fake(o), fake(o)]);
    const js = new Obs({ config: () => ({ port: a.port, pass }) });
    await ask('config', b.port, pass);
    if (r() < 0.05) { a.close(); b.close(); }
    for (let x = 0; x < 5; x++) {
      const many = Array.from({ length: pick([1, 1, 2]) }, () => (r() < 0.4 ? ['state'] : ['run', pick(['record', 'pause', 'stream', 'replay', 'vcam', 'scene', 'mute', 'rm']), pick(['Desk', 'é', ''])]));
      const [want, got] = await Promise.all([Promise.all(many.map((q) => asked(js[q[0]](...q.slice(1))))), Promise.all(many.map((q) => ask(...q)))]);
      steps += many.length;
      const same = (v) => JSON.parse(JSON.stringify(v).replace(/\\ud[89ab][0-9a-f]{2}(?!\\ud[c-f])/g, ''));
      assert.deepStrictEqual(got.map(({ why, v }) => (why ? { why } : { v })), same(want), `seed ${seed}, OBS ${k} ${JSON.stringify(o).slice(0, 300)}: ${JSON.stringify(many)}`);
      if (r() < 0.1) await wait(IDLE + 150);
    }
    js.close(); await ask('close');
    const byes = (seen) => seen.filter((x) => x[0] === 'bye').length;
    await wait(30);
    for (let n = 0; n < 100 && byes(a.seen) !== byes(b.seen); n++) await wait(20); // one's goodbye may still be on its way
    assert.deepStrictEqual(clean(b.seen), clean(a.seen), `seed ${seed}, OBS ${k}: what it was asked ${JSON.stringify({ ...o, how: Object.entries(o.how).filter(([, v]) => typeof v === 'string' || v.late) })}`);
    a.close(); b.close();
  };
  const end = Date.now() + 12000;
  let k = 0;
  while (Date.now() < end && k < 150) await one(k++);

  // ---- fetch ----
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-https-'));
  cp.execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', dir + '/k.pem', '-out', dir + '/c.pem'], { stdio: 'ignore' });
  const seen = [];
  const web = require('https').createServer({ key: fs.readFileSync(dir + '/k.pem'), cert: fs.readFileSync(dir + '/c.pem') }, (q, a) => {
    seen.push([q.method, q.url, q.headers.authorization || '']);
    const p = q.url.split('?')[0];
    if (p === '/chunks') { a.write('one '); setTimeout(() => a.end('twö'), 30); return; }
    if (p === '/moved') { a.writeHead(301, { Location: '/runs?x=1' }); a.end('no'); return; }
    if (p === '/away') { a.writeHead(302, { Location: `https://localhost:${web2.address().port}/runs` }); a.end(); return; }
    if (p === '/round') { a.writeHead(302, { Location: '/round' }); a.end(); return; }
    if (p === '/plain') { a.writeHead(302, { Location: 'http://localhost/' }); a.end(); return; }
    if (p === '/none') { a.writeHead(404); a.end('{"message":"Not Found"}'); return; }
    if (p === '/empty') { a.writeHead(204); a.end(); return; }
    if (p === '/early') { a.writeEarlyHints({ link: '</a>; rel=preload' }); a.end('after'); return; }
    if (p === '/slow') return;
    if (p === '/cut') { a.writeHead(200, { 'Content-Length': 100 }); a.write('x'); setTimeout(() => a.destroy(), 20); return; }
    if (p === '/big') { a.end(Buffer.alloc((1 << 20) + 1, 97)); return; }
    a.end(JSON.stringify({ workflow_runs: [], url: q.url }));
  });
  const web2 = require('https').createServer({ key: fs.readFileSync(dir + '/k.pem'), cert: fs.readFileSync(dir + '/c.pem') }, (q, a) => { seen.push(['other', q.url, q.headers.authorization || '']); a.end('there'); });
  await Promise.all([web, web2].map((x) => new Promise((ok) => x.listen(0, ok))));
  const at = (p, host = 'localhost') => `https://${host}:${web.address().port}${p}`, H = { 'User-Agent': 'TwinDesk', Authorization: 'Bearer t' };
  assert.ok((await ask('get', at('/runs'), H, 3000)).why, 'a certificate nobody vouches for');
  await ask('roots', dir + '/c.pem');
  assert.ok((await ask('get', at('/runs', '127.0.0.1'), H, 3000)).why, 'a certificate of another name');
  assert.deepStrictEqual(seen, [], 'nothing is said to either');
  // fetch() trusts it when started with NODE_EXTRA_CA_CERTS: another node does the asking.
  const urls = ['/runs?per_page=6&branch=a%2Fb+c', '/chunks', '/moved', '/away', '/none', '/empty', '/early', '/round', '/cut'];
  const js = cp.spawn(process.execPath, ['-e', `(async () => { const o = []; for (const u of ${JSON.stringify(urls.map((u) => at(u)))}) o.push(await fetch(u, { headers: ${JSON.stringify(H)} }).then(async (r) => ({ status: r.status, body: await r.text() }), () => ({ status: 0, body: '' })).catch(() => ({ status: 0, body: '' }))); console.log(JSON.stringify(o)); })()`], { env: { ...process.env, NODE_EXTRA_CA_CERTS: dir + '/c.pem', NODE_OPTIONS: '' }, stdio: ['ignore', 'pipe', 'inherit'] });
  let said = ''; js.stdout.on('data', (d) => { said += d; });
  await new Promise((ok) => js.on('close', ok));
  const want = JSON.parse(said), theirs = seen.splice(0);
  for (let x = 0; x < urls.length; x++) { const g = await ask('get', at(urls[x]), H, 3000); assert.deepStrictEqual(g.v || { status: 0, body: '' }, want[x], urls[x]); }
  assert.deepStrictEqual(seen, theirs, 'the same requests, and no token to another server');
  const t = Date.now();
  assert.strictEqual((await ask('get', at('/slow'), H, 400)).why, 'timeout');
  assert.ok(Date.now() - t < 1500);
  for (const u of [at('/plain'), at('/big'), 'http://localhost/', 'https://a b/', 'https://localhost:1/', at('/x\r\nY: z')]) assert.ok((await ask('get', u, H, 3000)).why, u);
  child.stdin.end();
  await new Promise((ok) => child.on('close', ok));
  fs.rmSync(dir, { recursive: true });
  console.log(`obs: ${k} of them, ${steps} questions the same (seed ${seed}); https as fetch`);
  process.exit(0);
})().catch((e) => { console.error('FAIL obs', e.message.slice(0, 2500)); child.kill(); process.exit(1); });
