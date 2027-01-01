// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// localapi.cpp against shared/localapi.js, mesh-control-api.js and layout-api.js: the same requests to both servers, over HTTP,
// good ones and others; what they answer and what they ask of the app. node localapi.js <program> [seed] [how many]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { LocalApi } = require('../../../shared/localapi.js');
const { createMeshControlApi } = require('../../../shared/mesh-control-api.js');
const { getLayoutResponse, postLayout } = require('../../../shared/layout-api.js');
const Sync = require('../../../linux/mesh/layout-sync.js');

const seed = Number(process.argv[3]) || 1, many = Number(process.argv[4]) || 400;
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const clone = (v) => JSON.parse(JSON.stringify(v));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-lapi-'));
const file = path.join(dir, 'a é.txt');
fs.writeFileSync(file, 'a');
const known = ['pc', 'mac', 'tab', '7'];
const audio = { send: true, volume: 0.5, other: 1 };
const layout = { rev: 3, by: 'mac', cells: { pc: { x: 0, y: 0 }, mac: { x: 1, y: 0 }, tab: { x: 1, y: 1 }, 7: { x: -1, y: 0 } } };

function today(mesh) {
  let did = [];
  const consent = {}, a = clone(audio);
  const get = (id, f, d) => !!consent[`${id} ${f} ${d}`], set = (id, f, d, on) => { consent[`${id} ${f} ${d}`] = on; did.push(['set', id, f, d, on]); };
  const features = { clipboard: { out: 1, in: 1 }, notifs: { out: 1, in: 1 }, audio: { out: 1, in: 1 }, terminal: { in: 1 }, other: { out: 1 } };
  const control = createMeshControlApi({ hub: { selectedId: 'mac' }, consent: () => ({ get, set }), syncAction: (f, d, on) => set('mac', f, d, on), features, settings: () => ({ audio: a }), setAudio: (p) => { did.push(['audio', p]); Object.assign(a, p); }, reapplyAudio: () => did.push(['reapply']), kvm: () => ({ mode: 'driving', partner: 'mac' }), knownIds: () => known, selfId: 'pc' });
  const actions = { control, status: () => ({ connected: true, device: 'Studio' }), send: async (p) => { did.push(['send', p]); return p.length > 1 ? null : 'queued'; }, clipboard: (t) => did.push(['clip', t]), taskAlerts: {} };
  for (const w of ['start', 'finish', 'cancel']) actions.taskAlerts[w] = (b) => { did.push(['task', w, b]); return { code: 200, body: { ok: true } }; };
  if (mesh) {
    const sync = new Sync({ bus: { on() {}, onPeer() {} }, mesh: { peers: () => [], peerList: () => [] }, selfId: 'pc', storage: { get: () => clone(layout), set() {} }, knownIds: () => known });
    sync._peers = () => [];
    actions.layout = { get: () => getLayoutResponse(sync, { get }), post: (b) => postLayout(b, { layoutSync: sync, consent: { get }, syncCursor: (id, on) => did.push(['cursor', id, on]), knownIds: known, selfId: 'pc' }) };
    const heard = (what, b) => { did.push(['debug', what, b]); return { ok: true }; };
    actions.debug = { devices: () => heard('devices', null), ask: (to, op) => heard('ask', { to, op }), update: (to, p) => heard('update', { to, path: p }), job: () => { heard('job', null); throw new Error('no such job'); } };
  }
  fs.mkdirSync(path.join(dir, 'js'), { recursive: true });
  const api = new LocalApi({ dir: path.join(dir, 'js'), actions });
  return { api, did: () => { const d = did; did = []; return d; } };
}

const call = (port, q) => new Promise((resolve) => {
  const req = http.request({ host: '127.0.0.1', port, method: q.method, path: q.path, headers: q.headers, agent: false }, (res) => {
    let t = '';
    res.on('data', (c) => { t += c; }), res.on('end', () => resolve({ code: res.statusCode, type: res.headers['content-type'], cache: res.headers['cache-control'], body: t && JSON.parse(t) })), res.on('error', () => resolve({ code: res.statusCode }));
  });
  req.on('error', () => resolve({ code: 0 }));
  req.end(q.body);
});

const BODIES = {
  '/v1/pair': [{ id: 'mac', feature: 'audio', dir: 'out', on: true }, { id: 'tab', feature: 'clipboard', out: true, in: false }, { id: '7', feature: 'terminal', in: true }, { id: 'tab', feature: 'other', out: true }],
  '/v1/audio': [{ send: false, volume: 0.25 }, { micSend: true, peers: { tab: { out: true }, mac: { in: true, out: false } } }, { peers: { 7: { in: true } } }, {}, { volume: 2 }],
  '/v1/layout': [{ cells: [{ id: 'pc', x: 0, y: 0 }, { id: 'mac', x: 0, y: 1 }, { id: 'tab', x: 0, y: -1 }], cursor: { mac: true, no: true } }, { cells: [{ id: 'mac', x: 1, y: 0 }, { id: 'pc', x: 0, y: 0 }] }, { cells: [] }, { cells: [{ id: 'pc', x: 0, y: 0 }, { id: 'mac', x: 5, y: 5 }] }],
  '/v1/send': [{ paths: [file] }, { paths: [file, 'a.txt', file] }, { paths: ['/not/there'] }, { paths: 'x' }],
  '/v1/clipboard': [{ text: 'é 💻' }, { text: '' }, { text: 'x'.repeat(200001) }, { text: 5 }, {}],
  '/v1/debug/ask': [{ to: 'mac', op: 'log' }, { to: 'mac' }], '/v1/debug/update': [{ to: 'mac', path: file }, { to: 'mac', path: 'a' }], '/v1/debug/job': [{ job: 'x' }], '/v1/debug/else': [{}],
  '/v1/task-alert/start': [{ title: 't' }], '/v1/task-alert/finish': [{ id: 'x' }], '/v1/task-alert/cancel': [{}], '/v1/task-alert/x': [{}], '/v1/none': [{}],
};
function request(port, key) {
  const get = r() < 0.35;
  const p = get ? pick(['/v1/status', '/v1/layout', '/v1/pair', '/v1/audio', '/v1/kvm', '/v1/debug/devices', '/v1/none', '/v1/pair?x=1']) : pick(Object.keys(BODIES));
  const body = get ? undefined : clone(pick(BODIES[p]));
  if (body && r() < 0.3) { const k = pick([...Object.keys(body), 'x']); body[k] = pick([null, true, 'x', 3, [], {}, { mac: null }, { mac: { out: 1 } }, [{ id: 'mac', x: 1.5, y: 0 }], [null]]); }
  const headers = { host: `127.0.0.1:${port}`, authorization: `Bearer ${key}` };
  if (!get) headers['content-type'] = pick(['application/json', 'application/json', 'application/json', 'application/json; charset=utf-8', 'Application/JSON', 'application/jsonx', 'text/plain']);
  if (r() < 0.12) Object.assign(headers, pick([{ origin: 'https://a.test' }, { 'sec-fetch-site': 'none' }, { 'sec-fetch-mode': 'cors' }, { referer: 'x' }, { host: 'evil.test' }, { host: `LOCALHOST:${port}` }, { host: '127.0.0.1' }, { authorization: 'Bearer ' + '0'.repeat(48) }, { authorization: '' }, { authorization: key }, { authorization: `bearer ${key.toUpperCase()}` }, { authorization: `Bearer ${key}0` }]));
  const text = body === undefined ? undefined : r() < 0.08 ? pick(['', '{', '[]', 'null', '5', '"x"', '{"a":1}x']) : JSON.stringify(body);
  return { method: get ? 'GET' : pick(['POST', 'POST', 'POST', 'POST', 'POST', 'POST', 'PUT', 'DELETE']), path: p, headers, body: text };
}
// What the C++ hands on whole, today's takes apart.
const same = (d) => d.map((x) => (x[0] === 'debug' ? ['debug', x[1], x[1] === 'ask' ? { to: x[2].to, op: x[2].op } : x[1] === 'update' ? { to: x[2].to, path: x[2].path } : null] : x));

(async () => {
  let n = 0;
  for (const mesh of [true, false]) {
    const js = today(mesh);
    await js.api.start();
    const keyFile = path.join(dir, `local-${mesh}.json`);
    const c = cp.spawn(process.argv[2], [keyFile], { stdio: ['pipe', 'pipe', 'inherit'] });
    const answers = readline.createInterface({ input: c.stdout })[Symbol.asyncIterator]();
    const ask = async (q) => { c.stdin.write(JSON.stringify(q) + '\n'); const x = await answers.next(); if (x.done) throw new Error('it ended'); return JSON.parse(x.value); };
    const { port } = await ask({ op: 'new', mesh, known, audio, layout });
    const info = JSON.parse(fs.readFileSync(keyFile, 'utf8')), theirs = JSON.parse(fs.readFileSync(js.api.file, 'utf8'));
    assert.deepStrictEqual([info.port, info.url, /^[0-9a-f]{48}$/.test(info.key), fs.readFileSync(keyFile, 'utf8').split('\n').length], [port, `http://127.0.0.1:${port}/v1/`, true, 6]);
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(keyFile).mode & 0o777, 0o600);
    for (let k = 0; k < many; k++, n++) {
      const was = s, a = request(port, info.key), after = s;
      s = was;
      const b = request(js.api.port, theirs.key);
      assert.strictEqual(s, after);
      // Refused before its long body was read: on Windows the answer may be lost with the connection. Nothing was done: asked again.
      const heard = async (p, q) => { for (let i = 0; ; i++) { const v = await call(p, q); if (v.code || i === 9 || !(q.body && q.body.length > 4000)) return v; } };
      const [x, y] = await Promise.all([heard(port, a), heard(js.api.port, b)]);
      if (y.code === 0 && x.code >= 400 && b.body && b.body.length > 4000) { await ask({ op: 'did' }), js.did(); continue; } // today's never got its refusal out
      const told = `seed ${seed}, ${mesh ? 'several' : 'one'}, ${k}: ${JSON.stringify(b).slice(0, 600)}`;
      assert.deepStrictEqual(x, y, told), assert.deepStrictEqual(same(await ask({ op: 'did' })), JSON.parse(JSON.stringify(js.did())), told);
    }
    const big = { method: 'POST', path: '/v1/clipboard', headers: { authorization: `Bearer ${info.key}`, 'content-type': 'application/json' }, body: 'x'.repeat(300000) };
    assert.ok([413, 0].includes((await call(port, big)).code));
    assert.deepStrictEqual(await ask({ op: 'did' }), []);
    // Only this computer: none of its other addresses.
    for (const l of Object.values(os.networkInterfaces())) for (const i of l) if (i.family === 'IPv4' && !i.internal) assert.strictEqual(await new Promise((d) => { const t = net.connect(port, i.address, () => { t.destroy(); d('open'); }); t.on('error', () => d('closed')); setTimeout(() => { t.destroy(); d('closed'); }, 2000).unref(); }), 'closed');
    assert.deepStrictEqual(await ask({ op: 'stop' }), { on: false });
    assert.deepStrictEqual([fs.existsSync(keyFile), (await call(port, { method: 'GET', path: '/v1/status', headers: {} })).code], [false, 0]);
    const again = await ask({ op: 'start' });
    assert.ok(again.on && JSON.parse(fs.readFileSync(keyFile, 'utf8')).key !== info.key, 'a new key each time');
    const ended = new Promise((d) => c.on('exit', d));
    c.stdin.end();
    assert.strictEqual(await ended, 0);
    js.api.stop();
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`Local API, seed ${seed}: ${n} requests answered the same`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
