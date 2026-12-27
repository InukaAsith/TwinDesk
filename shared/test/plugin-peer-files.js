// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files between the same plugin on two computers (shared/plugin-peer-files.js, ctx.peer.sendFile / onFile):
// two plugin hosts on a fake mesh, with real files. Run with: node shared/test/plugin-peer-files.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const M = require('../plugin-model.js');
const { PluginHost } = require('../plugin-host.js');
const { cleanName } = require('../plugin-peer-files.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-peer-files-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what) => { for (let i = 0; i < 400; i++) { if (fn()) return; await wait(5); } throw new Error(`timed out: ${what}`); };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// ---- a fake mesh; wire.on(m, from, to) may change a message, drop it (null) or hold it (a promise) ----
const nodes = new Map();
const wire = { on: null, log: [] };
function node(id) {
  const n = { id, on: new Map(), peer: new Map(), up: new Set() };
  nodes.set(id, n);
  const add = (map, k, fn) => { if (!map.has(k)) map.set(k, []); map.get(k).push(fn); };
  n.hub = {
    sessions: new Map(),
    bus: {
      on: (t, fn) => add(n.on, t, fn),
      onPeer: (e, fn) => add(n.peer, e, fn),
      connectedIds: () => [...n.up],
      send: (to, m) => {
        if (!n.up.has(to)) return false;
        const json = JSON.stringify(m);
        wire.log.push({ from: id, to, m: JSON.parse(json), bytes: json.length });
        n.last = (n.last || Promise.resolve()).then(() => (wire.on ? wire.on(JSON.parse(json), id, to) : JSON.parse(json))).then((x) => {
          if (x && n.up.has(to)) for (const fn of nodes.get(to).on.get(x.t) || []) fn(x, id);
        });
        return true;
      },
    },
    peers: () => [...n.up].map((x) => ({ id: x, name: x.toUpperCase(), os: 'linux', connected: true })),
  };
  return n;
}
const fire = (a, e, b) => { for (const fn of a.peer.get(e) || []) fn(b.id); };
const connect = (a, b) => { a.up.add(b.id); b.up.add(a.id); fire(a, 'welcome', b); fire(b, 'welcome', a); };
const cut = (a, b) => { a.up.delete(b.id); b.up.delete(a.id); fire(a, 'closed', b); fire(b, 'closed', a); };

function host(name) {
  const dir = path.join(tmp, name);
  const at = path.join(dir, 'plugins', 'carrier');
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, 'twindesk-plugin.json'), JSON.stringify({ id: 'carrier', name: 'Carrier', version: '1.0.0', needs: ['peer'] }));
  fs.writeFileSync(path.join(at, 'main.js'), `exports.activate = (ctx) => { global.ctx_${name} = ctx; };`);
  const kept = {};
  const h = new PluginHost({ system: 'linux', version: '3.5.2', dir: path.join(dir, 'plugins'), dataDir: path.join(dir, 'data'), log: () => {},
    store: { settings: () => ({}), saveSettings() {}, secret: () => '', saveSecret() {}, access: (id) => kept[id] || {}, saveAccess: (id, x) => { kept[id] = x; } } });
  assert.ok(h.run('carrier').ok);
  assert.strictEqual(h.moving, null, 'nothing of it before a plugin uses it');
  h.files = h._files();
  h.files.h.stallMs = 400;
  return h;
}

(async () => {
  assert.deepStrictEqual(['a.txt', '../../etc/passwd', 'C:\\x\\b.png', '', '..', 'con', 'NUL.txt', 'a\nb?.txt', 'x. '].map(cleanName),
    ['a.txt', 'passwd', 'b.png', '_file', '_file', '_con', '_NUL.txt', 'ab_.txt', 'x']);
  const long = cleanName(`${'ż'.repeat(5000)}.jpeg`);
  assert.ok(Buffer.byteLength(long) <= 200 && long.endsWith('ż.jpeg'), 'a long name keeps its ending');

  const A = host('a'), B = host('b');
  const a = node('a'), b = node('b');
  A.attach({ hub: a.hub }); B.attach({ hub: b.hub });
  connect(a, b);
  const pa = global.ctx_a.peer, pb = global.ctx_b.peer;
  await until(() => pa.devices()[0].files, 'hello');
  const incoming = path.join(tmp, 'b', 'data', 'carrier', '.incoming');
  const left = () => (fs.existsSync(incoming) ? fs.readdirSync(incoming).length : 0);
  const clean = async (what) => { await until(() => !left() && !A.files.out.size && !B.files.in.size && !A.files.turns.size, `nothing left after ${what}`); };
  const no = async (p, why, what) => { await assert.rejects(p, why, what); await clean(what); };

  // ---- a file, whole, with its data, progress on both sides and the handler's answer ----
  const big = crypto.randomBytes(5 * 1024 * 1024 + 123);
  const src = path.join(tmp, 'photo.bin');
  fs.writeFileSync(src, big);
  const got = [];
  const steps = { a: [], b: [] };
  pb.onFile('save', { max: 20e6, onProgress: (p) => steps.b.push(p.got) }, async (f, from) => {
    got.push({ ...f, from, sha: sha(fs.readFileSync(f.path)) });
    if (f.data && f.data.keep) fs.renameSync(f.path, path.join(global.ctx_b.dataDir(), 'kept'));
    return { n: f.size };
  });
  wire.log = [];
  assert.deepStrictEqual(await pa.sendFile('b', 'save', src, { data: { keep: 1 }, onProgress: (p) => steps.a.push(p.sent) }), { n: big.length });
  assert.deepStrictEqual([got[0].name, got[0].from, got[0].sha, got[0].data], ['photo.bin', 'a', sha(big), { keep: 1 }]);
  assert.strictEqual(sha(fs.readFileSync(path.join(global.ctx_b.dataDir(), 'kept'))), sha(big), 'the handler may keep it');
  assert.strictEqual(steps.a.at(-1), big.length); assert.strictEqual(steps.b.at(-1), big.length);
  assert.ok(Math.max(...wire.log.map((x) => x.bytes)) < 100 * 1024, 'small messages');
  let sent = 0, most = 0;
  for (const { m } of wire.log) { if (m.f === 'b') sent += Buffer.from(m.b, 'base64').length; if (m.f === 'ack') most = Math.max(most, sent - m.n); }
  assert.ok(most <= 384 * 1024, `never much on its way: ${most}`);
  await clean('a good one');

  // ---- bytes from memory, an empty file, exactly one piece, several at once in their order ----
  for (const n of [0, 1, 64 * 1024, 384 * 1024, 384 * 1024 + 1]) {
    const x = crypto.randomBytes(n);
    await pa.sendFile('b', 'save', x, { name: 'x.bin' });
    assert.strictEqual(got.at(-1).sha, sha(x), `${n} bytes`);
  }
  got.length = 0;
  await Promise.all([1, 2, 3, 4, 5, 6].map((n) => pa.sendFile('b', 'save', Buffer.alloc(200000, n), { name: `${n}` })));
  assert.deepStrictEqual(got.map((x) => x.name), ['1', '2', '3', '4', '5', '6']);
  await clean('several'); // the handler didn't move them: gone

  // ---- both ways at once ----
  pa.onFile('save', (f) => sha(fs.readFileSync(f.path)));
  const [r1, r2] = await Promise.all([pa.sendFile('b', 'save', big), pb.sendFile('a', 'save', big.subarray(7))]);
  assert.ok(r1.n === big.length && r2 === sha(big.subarray(7)));

  // ---- refused ----
  await no(pa.sendFile('b', 'nothing', big), /no nothing there/, 'an unknown op');
  await no(pa.sendFile('b', 'save', Buffer.alloc(20e6 + 1)), /too large/, 'more than it takes');
  await no(pa.sendFile('b', 'save', path.join(tmp, 'none')), /ENOENT/, 'no such file');
  await no(pa.sendFile('b', 'save', tmp), /not a file|EISDIR/, 'a folder');
  await no(pa.sendFile('b', 'save', 5), /path or a Buffer/, 'neither');
  await no(pa.sendFile('b', 'save', big, { data: 'x'.repeat(300 * 1024) }), /too large/, 'too much data');
  await no(pa.sendFile('c', 'save', big), /not on there/, 'a computer that isn’t there');
  pb.onFile('ask', { accept: async (i, from) => { await wait(5); return i.name === 'yes' && from === 'a' && i.size === 3; } }, () => 'taken');
  assert.strictEqual(await pa.sendFile('b', 'ask', Buffer.from('abc'), { name: 'yes' }), 'taken');
  await no(pa.sendFile('b', 'ask', Buffer.from('abc'), { name: 'no' }), /refused/, 'refused by accept');
  pb.onFile('bad', { accept: () => { throw new Error('busy'); } }, () => 0);
  await no(pa.sendFile('b', 'bad', big), /busy/, 'accept that throws');
  pb.onFile('throws', () => { throw new Error('disk on fire'); });
  await no(pa.sendFile('b', 'throws', big), /disk on fire/, 'a handler that throws');
  B.files.h.spare = 1e18;
  await no(pa.sendFile('b', 'save', big), /not enough space/, 'a full disk');
  B.files.h.spare = 0;
  assert.throws(() => pb.onFile('x y', () => 0)); assert.throws(() => pb.onFile('x'));

  // ---- halfway: hold(what) stops at the 10th piece, does it, and lets the rest go on ----
  const halfway = async (does, o) => {
    let n = 0;
    wire.on = async (m) => { if (m.f === 'b' && ++n === 10) { assert.ok(left() === 1, 'a file on its way'); does(); } return m; };
    try { return await pa.sendFile('b', 'save', src, o); } finally { wire.on = null; }
  };
  const c = new AbortController();
  await no(halfway(() => c.abort(), { signal: c.signal }), /cancelled/, 'cancelled');
  await no(pa.sendFile('b', 'save', big, { signal: c.signal }), /cancelled/, 'cancelled before');
  await no(halfway(() => B.allow('carrier', 'a', 'no')), /not allowed/, 'not allowed there any more');
  await no(pa.sendFile('b', 'save', big), /not allowed/, 'still not allowed');
  B.allow('carrier', 'a', 'always');
  await no(halfway(() => A.allow('carrier', 'b', 'no')), /not allowed/, 'not allowed here any more');
  A.allow('carrier', 'b', 'always');
  await no(halfway(() => cut(a, b)), /not connected/, 'the connection lost');
  connect(a, b);
  await until(() => pa.devices()[0].files, 'back');
  await pa.sendFile('b', 'save', big);

  // ---- a bad line: changed bytes, a lost piece, one twice, a silent other side ----
  const bad = async (fn, why, what) => { wire.on = fn; try { await no(pa.sendFile('b', 'save', src), why, what); } finally { wire.on = null; } };
  await bad((m) => { if (m.f === 'b' && m.k === 7) m.b = Buffer.alloc(64 * 1024).toString('base64'); return m; }, /arrive whole/, 'changed bytes');
  await bad((m) => (m.f === 'b' && m.k === 7 ? null : m), /out of order/, 'a lost piece');
  await bad((m) => (m.f === 'ack' ? null : m), /no answer/, 'no acks');
  await bad((m) => (m.f === 'b' && m.k > 5 ? null : m), /no answer/, 'a silent sender');
  // A sender that doesn't wait, one with more than it said, another computer or plugin with its id.
  const raw = (m, from = 'a') => { for (const fn of b.on.get(M.T.MSG)) fn({ t: M.T.MSG, p: 'carrier', i: 'z', ...m }, from); };
  const said = () => wire.log.filter((x) => x.from === 'b' && x.m.i === 'z').map((x) => x.m.e || x.m.f);
  const offer = async (s) => { wire.log = []; raw({ f: 'offer', o: 'save', n: 'z', s }); await until(() => said().length, 'its answer'); };
  const piece = Buffer.alloc(64 * 1024).toString('base64');
  await offer(10e6);
  for (let k = 0; k < 20; k++) raw({ f: 'b', k, b: piece });
  assert.ok(said().includes('too fast')); await clean('too fast');
  await offer(10); raw({ f: 'b', k: 0, b: piece }); assert.ok(said().includes('pieces out of order')); await clean('more than it said');
  await offer(10); raw({ f: 'halt' }, 'c'); raw({ f: 'halt', p: 'other' }); assert.strictEqual(B.files.in.size, 1, 'only its own sender stops it'); raw({ f: 'halt' }); await clean('halt');
  for (const s of [-1, 1.5, '5', null]) { await offer(s); assert.deepStrictEqual(said(), ['bad offer']); }

  // ---- the plugin turned off: here, there; what a crash left is gone at the next start ----
  await no(halfway(() => B.stop('carrier')), /plugin stopped|not on there/, 'off there');
  fs.mkdirSync(incoming, { recursive: true }); fs.writeFileSync(path.join(incoming, 'old'), 'x');
  B.run('carrier');
  global.ctx_b.peer.onFile('save', { max: 20e6 }, async (f) => { await wait(60); return fs.existsSync(f.path); });
  assert.strictEqual(left(), 0);
  pb.onFile('save', () => 'the old one'); await assert.rejects(pb.sendFile('a', 'save', big), /plugin stopped/, 'its earlier self gets nothing');
  await until(() => pa.devices()[0].files, 'on again');
  assert.strictEqual(await pa.sendFile('b', 'save', big), true);
  // The connection lost while the handler has the file: it keeps it until it's done.
  let still;
  global.ctx_b.peer.onFile('slow', async (f) => { cut(a, b); await wait(40); still = fs.existsSync(f.path); });
  await no(pa.sendFile('b', 'slow', big), /not connected/, 'lost while handled');
  assert.strictEqual(still, true);
  connect(a, b);
  await until(() => pa.devices()[0].files, 'back again');
  await no(halfway(() => A.stop('carrier')), /plugin stopped/, 'off here');
  await assert.rejects(pa.sendFile('b', 'save', big), /plugin stopped/, 'nothing after it stopped');
  A.run('carrier');

  // ---- an older TwinDesk (its hello says nothing of files), and Bluetooth ----
  const pc = global.ctx_a.peer;
  await until(() => pc.devices()[0].files, 'on here again');
  a.hub.sessions.set('b', { transport: 'ble' });
  await no(pc.sendFile('b', 'save', big), /bluetooth/, 'too big for Bluetooth');
  assert.strictEqual(await pc.sendFile('b', 'save', Buffer.alloc(1000)), true);
  A._hi({ pl: { carrier: '1.0.0' } }, 'b');
  assert.deepStrictEqual([pc.devices()[0].has, pc.devices()[0].files], [true, false]);
  await no(pc.sendFile('b', 'save', big), /not on there/, 'an older one');

  // ---- one-to-one: a session instead of the mesh ----
  const { EventEmitter } = require('events');
  const L = [new EventEmitter(), new EventEmitter()];
  L.forEach((l, i) => { l.current = { deviceId: `s${i ? 0 : 1}`, name: 'other', os: 'linux' }; l.bufferedAmount = 0; l.send = (m) => { const j = JSON.stringify(m); setImmediate(() => L[1 - i].emit(JSON.parse(j).t, JSON.parse(j))); return true; }; });
  const S0 = host('s0'), S1 = host('s1');
  S0.attach({ link: L[0] }); S1.attach({ link: L[1] });
  L.forEach((l) => l.emit('welcome'));
  await until(() => global.ctx_s0.peer.devices()[0].files, 'the session');
  global.ctx_s1.peer.onFile('save', (f) => sha(fs.readFileSync(f.path)));
  assert.strictEqual(await global.ctx_s0.peer.sendFile('s1', 'save', src), sha(big));
  S0.stopAll(); S1.stopAll();

  A.stopAll(); B.stopAll();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-peer-files: ok');
})().catch((e) => { console.error(e); process.exit(1); });
