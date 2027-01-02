// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's files between two computers, ours at one end and today's (shared/plugin-peer-files.js) at the other, each way; and its page on
// phones, ours against today's (shared/plugin-phone.js) on the same messages.   node plugpeers.js <program> [files | phones]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { PluginHost } = require('../../../shared/plugin-host.js');

const plain = (v) => JSON.parse(JSON.stringify(v));
const wait = (ms) => new Promise((d) => setTimeout(d, ms));
const until = async (fn, what, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await fn()) return; await wait(5); } throw new Error(`timed out: ${what}`); };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-plugpeers-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
setTimeout(() => { console.error('no end in 90 s'); process.exit(1); }, 90000).unref();
function plugin(id, more, main, files = {}) {
  for (const on of ['a', 'b']) {
    const d = path.join(tmp, on, 'plugins', id);
    fs.mkdirSync(d, { recursive: true });
    for (const [f, x] of Object.entries({ 'twindesk-plugin.json': JSON.stringify({ id, name: id, version: '1.0.0', ...more }), 'main.js': main, ...files })) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), x); }
  }
}

// Each is one computer: its devices, what it's sent (out), and what comes (message).
class Today {
  constructor(out) {
    this.up = [], this.types = new Map(), this.fns = { welcome: [], closed: [] };
    const access = {};
    this.host = new PluginHost({ system: 'linux', version: '3.5.2', dir: path.join(tmp, 'b/plugins'), dataDir: path.join(tmp, 'b/data'), log: () => {}, store: { settings: () => ({}), saveSettings() {}, secret: () => '', saveSecret() {}, access: (id) => access[id] || {}, saveAccess: (id, x) => { access[id] = x; } } });
    this.host.attach({ hub: { peers: () => this.up, sessions: { get: (id) => ({ transport: (this.up.find((d) => d.id === id) || {}).ble ? 'ble' : 'lan' }) }, bus: { connectedIds: () => this.up.map((d) => d.id), on: (t, fn) => this.types.set(t, fn), onPeer: (e, fn) => this.fns[e].push(fn),
      send: (to, m) => { if (!this.up.some((d) => d.id === to)) return false; out(to, plain(m)); return true; } } } });
  }
  async open() {}
  async run(p) { return this.host.run(p).ok; }
  async stop(p) { this.host.stop(p); }
  call(p, f, args) { return this.host.callFrom(p, f, args); }
  async allow(p, dev, how) { return this.host.allow(p, dev, how); }
  message(m, from) { const fn = this.types.get(m.t); if (fn) fn(m, from); }
  async devices(l) { const was = this.up; this.up = l; for (const d of was) if (!l.some((x) => x.id === d.id)) for (const f of this.fns.closed) f(d.id); for (const d of l) if (!was.some((x) => x.id === d.id)) for (const f of this.fns.welcome) f(d.id); }
  async file(p, dev, name) { const f = this.host.phones.file(p, dev, name); return f && { ...f, path: path.relative(path.join(tmp, 'b'), f.path) }; }
}
class Ours {
  constructor(out) {
    this.n = 0, this.waits = new Map();
    this.c = cp.spawn(process.argv[2], [], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.c.on('exit', (code) => { if (!this.done) { console.error('ours ended', code); process.exit(1); } });
    readline.createInterface({ input: this.c.stdout }).on('line', (l) => {
      const m = JSON.parse(l);
      if (m.out) out(...m.out); else if (m.app) this.put({ op: 'answer', k: m.k, ok: true, v: null }); else if (m.n) { const f = this.waits.get(m.n); this.waits.delete(m.n); f(m.v); }
    });
  }
  put(m) { this.c.stdin.write(JSON.stringify(m) + '\n'); }
  do(q) { return new Promise((d) => { this.waits.set(++this.n, d); this.put({ n: this.n, on: 'a', ...q }); }); }
  open() { return this.do({ op: 'open', dir: tmp, app: 'linux', live: true }); }
  async run(p) { const e = await this.do({ op: 'run', p }); return e ? console.error(e) : true; }
  stop(p) { return this.do({ op: 'stop', p }); }
  call(p, f, args) { return this.do({ op: 'call', p, f, args }); }
  allow(p, dev, how) { return this.do({ op: 'allow', p, dev, how }); }
  message(m, from) { this.put({ n: 0, on: 'a', op: 'raw', m, from }); this.waits.set(0, () => {}); }
  devices(v) { return this.do({ op: 'devices', v }); }
  async file(p, dev, name) { const f = await this.do({ op: 'phoneFile', p, dev, name }); return f && { ...f, path: path.relative(path.join(tmp, 'a'), f.path) }; }
}

async function files() {
  plugin('carrier', { needs: ['peer'] }, `'use strict';
const fs = require('fs'), crypto = require('crypto'), sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
exports.activate = (ctx) => {
  const got = [], steps = [];
  let stop = null;
  ctx.peer.onFile('save', { max: 20e6, onProgress: (p) => steps.push(p.got) }, async (f, from) => { got.push({ name: f.name, size: f.size, data: f.data, from, sha: sha(fs.readFileSync(f.path)) }); if (f.data && f.data.keep) fs.renameSync(f.path, require('path').join(ctx.dataDir(), 'kept')); return { n: f.size }; });
  ctx.peer.onFile('ask', { accept: async (i, from) => i.name === 'yes' && from.length === 1 && i.size === 3 }, () => 'taken');
  ctx.peer.onFile('bad', { accept: () => { throw new Error('busy'); } }, () => 0);
  ctx.peer.onFile('throws', () => { throw new Error('disk on fire'); });
  ctx.handle('send', async ({ to, op = 'save', file, bytes, fill, name, data, abort }) => {
    const c = new AbortController(), sent = [];
    stop = () => c.abort();
    if (abort) c.abort();
    const r = await ctx.peer.sendFile(to, op, bytes !== undefined ? Buffer.alloc(bytes, fill || 1) : file, { name, data, signal: c.signal, onProgress: (p) => sent.push(p.sent) });
    return { r, last: sent.pop() };
  });
  ctx.handle('cancel', () => stop());
  ctx.handle('got', () => ({ got: got.splice(0), last: steps.splice(0).pop() }));
  ctx.handle('left', () => { const d = require('path').join(ctx.dataDir(), '.incoming'); return fs.existsSync(d) ? fs.readdirSync(d).length : 0; });
  ctx.handle('peers', () => ctx.peer.devices());
};`);
  const wire = { on: null, bytes: 0 };
  let last = Promise.resolve(), ours = null, today = null, met = false;
  const carry = (from, to) => (dest, m) => { last = last.then(() => (wire.on ? wire.on(m, from) : m)).then((x) => { if (x && met && dest === to) { wire.bytes = Math.max(wire.bytes, JSON.stringify(x).length); (to === 'a' ? ours : today).message(x, from); } }); };
  ours = new Ours(carry('a', 'b')), today = new Today(carry('b', 'a'));
  const meet = async (on, more = {}) => { met = on; await Promise.all([ours.devices(on ? [{ id: 'b', name: 'B', os: 'linux', ...more }] : []), today.devices(on ? [{ id: 'a', name: 'A', os: 'linux', ...more }] : [])]); };
  await ours.open();
  assert.ok(await ours.run('carrier') && await today.run('carrier'));
  await meet(true);
  const big = crypto.randomBytes(5 * 1024 * 1024 + 123), src = path.join(tmp, 'photo.bin');
  fs.writeFileSync(src, big);
  let n = 0;
  for (const [x, y, me, to] of [[ours, today, 'a', 'b'], [today, ours, 'b', 'a']]) {
    const way = `${me} to ${to}`, val = async (r) => { r = await r; assert.ok(r.ok, `${way}: ${r.error}`); n++; return r.value; };
    const send = (o) => x.call('carrier', 'send', { to, ...o });
    const clean = (what) => until(async () => !(await y.call('carrier', 'left')).value, `nothing left after ${what}, ${way}`);
    const no = async (r, why, what) => { r = await r; assert.ok(!r.ok && why.test(r.error), `${way}, ${what}: ${JSON.stringify(r)}`); await clean(what); n++; };
    await until(async () => (await x.call('carrier', 'peers')).value[0].files, 'hello');
    assert.deepStrictEqual(await val(send({ file: src, data: { keep: 1 } })), { r: { n: big.length }, last: big.length });
    assert.deepStrictEqual(await val(y.call('carrier', 'got')), { got: [{ name: 'photo.bin', size: big.length, data: { keep: 1 }, from: me, sha: sha(big) }], last: big.length });
    assert.strictEqual(sha(fs.readFileSync(path.join(tmp, to, 'data/carrier/kept'))), sha(big));
    for (const bytes of [0, 1, 64 * 1024, 384 * 1024, 384 * 1024 + 1]) { await val(send({ bytes, name: 'x.bin' })); assert.strictEqual((await val(y.call('carrier', 'got'))).got[0].sha, sha(Buffer.alloc(bytes, 1))); }
    await Promise.all([1, 2, 3, 4, 5, 6].map((k) => val(send({ bytes: 200000, fill: k, name: `${k}` }))));
    assert.deepStrictEqual((await val(y.call('carrier', 'got'))).got.map((g) => g.name), ['1', '2', '3', '4', '5', '6']);
    await clean('several');
    await no(send({ op: 'nothing', bytes: 5 }), /no nothing there/, 'an unknown op');
    await no(send({ bytes: 20e6 + 1 }), /too large/, 'more than it takes');
    await no(send({ file: path.join(tmp, 'none') }), /ENOENT/, 'no such file');
    await no(send({ file: tmp }), /not a file|EISDIR/, 'a folder');
    await no(send({ file: 5 }), /path or a Buffer/, 'neither');
    await no(send({ bytes: 5, data: 'x'.repeat(300 * 1024) }), /too large/, 'too much data');
    assert.match((await x.call('carrier', 'send', { to: 'c', bytes: 5 })).error, /not on there/);
    assert.strictEqual((await val(send({ op: 'ask', bytes: 3, name: 'yes' }))).r, 'taken');
    await no(send({ op: 'ask', bytes: 3, name: 'no' }), /refused/, 'refused by accept');
    await no(send({ op: 'bad', bytes: 5 }), /busy/, 'accept that throws');
    await no(send({ op: 'throws', bytes: 5 }), /disk on fire/, 'a handler that throws');
    await no(send({ bytes: 5, abort: true }), /cancelled/, 'cancelled before');
    // Halfway: at the 10th piece the rest waits until it's done.
    const halfway = async (does) => { let k = 0; wire.on = async (m) => { if (m.f === 'b' && ++k === 10) { wire.on = null; await does(); } return m; }; return send({ file: src }); };
    await no(halfway(() => x.call('carrier', 'cancel')), /cancelled/, 'cancelled');
    await no(halfway(() => y.allow('carrier', me, 'no')), /not allowed/, 'not allowed there any more');
    await no(send({ file: src }), /not allowed/, 'still not allowed');
    await y.allow('carrier', me, 'always');
    await no(halfway(() => x.allow('carrier', to, 'no')), /not allowed/, 'not allowed here any more');
    await x.allow('carrier', to, 'always');
    await no(halfway(() => meet(false)), /not connected/, 'the connection lost');
    await meet(true);
    await until(async () => (await x.call('carrier', 'peers')).value[0].files, 'back');
    await no(((wire.on = (m) => { if (m.f === 'b' && m.k === 7) { wire.on = null; return { ...m, b: Buffer.alloc(64 * 1024).toString('base64') }; } return m; }), send({ file: src })), /arrive whole/, 'changed bytes');
    await no(((wire.on = (m) => { if (m.f === 'b' && m.k === 7) { wire.on = null; return null; } return m; }), send({ file: src })), /out of order/, 'a lost piece');
    await no(halfway(async () => { await y.stop('carrier'); }).then(async (r) => { await y.run('carrier'); return r; }), /plugin stopped|not on there/, 'off there');
    await until(async () => (await x.call('carrier', 'peers')).value[0].files, 'on again');
    await val(send({ file: src })); await y.call('carrier', 'got');
    // Over Bluetooth alone.
    await meet(false); await meet(true, { ble: true });
    await until(async () => (await x.call('carrier', 'peers')).value[0].files, 'over Bluetooth');
    const b = await send({ bytes: 1000 }), t = { ok: b.ok, error: b.error };
    if (me === 'a') files.ble = t; else assert.deepStrictEqual(t, files.ble, 'over Bluetooth, the same each way');
    await meet(false); await meet(true);
  }
  await until(async () => (await ours.call('carrier', 'peers')).value[0].files, 'its own hello');
  ours.message({ t: 'plugin.hi', v: 1, pl: { carrier: '1.0.0' } }, 'b'); // an older one: takes no files
  assert.strictEqual((await ours.call('carrier', 'peers')).value[0].files, false);
  assert.match((await ours.call('carrier', 'send', { to: 'b', bytes: 5 })).error, /./);
  assert.ok(wire.bytes < 400 * 1024, `small messages: ${wire.bytes}`);
  ours.done = true, ours.c.stdin.end();
  console.log(`plugins' files between ours and today's: ${n} ok`);
}

async function phones() {
  const page = { 'ui/index.html': '<head></head>hi', 'ui/sub/big.js': 'x'.repeat(200000) };
  plugin('plain', {}, 'exports.activate = (c) => { if (c.phonePage) throw new Error("no"); };');
  plugin('board', { phone: { title: 'Board', html: 'ui/index.html', uses: ['notify'] }, contributes: { pages: [{ id: 'main', title: 'B', icon: { line: 'M1 1h3' }, color: '#112233' }] } }, `let n = 0;
exports.activate = (c) => {
  c.handle('secret', () => 'no');
  c.phonePage.handle('add', (a, dev) => { n += a.n; c.phonePage.refresh(); return { n, dev }; });
  c.phonePage.handle('bad', () => { throw new Error('Not today.'); });
  c.phonePage.handle('huge', () => 'x'.repeat(300000));
  c.phonePage.state(() => ({ n }));
  c.handle('ask', (a) => c.phonePage.ask(a)); c.handle('notify', (a) => c.phonePage.notify(a)); c.handle('who', () => [c.phonePage.devices(), c.phonePage.open()]);
};`, page);
  plugin('ufo', { phone: { scene: true, html: 'ui/index.html' } }, `let look = { data: { style: 'ufo' }, light: '#2bff77' };
exports.activate = (c) => { c.phonePage.state(() => look); c.handle('off', () => { look = null; c.phonePage.refresh(); }); };`, page);
  plugin('rocket', { needs: ['flick'] }, 'exports.activate = (c) => { c.handle("draw", ({ s }) => c.flick && c.flick.set(s)); };', { 'scene.html': '<script src="run.js"></script>', 'run.js': '1', 'README.md': 'x', 'test/a.webp': 'w', 'media/a.webp': 'w' });
  const sent = { a: [], b: [] }, ours = new Ours((to, m) => sent.a.push([to, m])), today = new Today((to, m) => sent.b.push([to, m]));
  const PH = { id: 'ph', name: 'Pixel', os: 'android' }, PC = { id: 'pc', name: 'PC', os: 'win' }, TV = { id: 'tv', name: 'TV', os: 'tv' };
  today.host.services = { v2: (cap, h) => (cap === 'flick' ? { set: (s) => h.drawn(s) } : null), stopped() {} };
  let steps = 0;
  const asks = { a: new Map(), b: new Map() }; // their numbers of a question, by its place
  const both = (fn) => Promise.all([fn(ours, 'a'), fn(today, 'b')]);
  const even = (l, who) => l.filter(([, m]) => m.t === 'plugin.ph').map(([to, m]) => { const x = plain(m); if (x.i !== undefined) { const k = asks[who]; if (!k.has(x.i)) k.set(x.i, k.size + 1); x.i = k.get(x.i); } return JSON.stringify([to, x]); });
  const same = async (what, ms = 25) => {
    await wait(ms);
    for (const p of ['board', 'ufo', 'rocket']) await ours.call(p, 'none');
    await until(() => sent.a.filter(([, m]) => m.t === 'plugin.ph').length >= sent.b.filter(([, m]) => m.t === 'plugin.ph').length, what, 15000).catch(() => {}); // a full machine reads the file late
    await wait(5);
    const [a, b] = [even(sent.a.splice(0), 'a'), even(sent.b.splice(0), 'b')];
    assert.deepStrictEqual(a.map((x) => JSON.parse(x)), b.map((x) => JSON.parse(x)), what);
    steps++;
    return a.map((x) => JSON.parse(x));
  };
  const say = (m, from = 'ph') => both(async (x) => x.message({ t: 'plugin.ph', ...m }, from));
  const go = async (what, fn) => { const [x, y] = await both(fn); assert.deepStrictEqual(x, y, what); return same(what); };
  await both((x) => x.open());
  await both((x) => x.devices([PH, PC, TV]));
  await go('plain', (x) => x.run('plain'));
  await say({ k: 'call', p: 'plain', op: 'x', q: 1 }); await same('a plugin without a page');
  await go('board', (x) => x.run('board'));
  const ask = async (m, from) => { await say({ q: 7, ...m }, from); return same(JSON.stringify(m)); };
  for (const at of [0, 153600, -5, 'x', 1e9]) await ask({ k: 'get', p: 'board', f: 'ui/sub/big.js', at });
  for (const f of ['main.js', '../plain/main.js', 'ui/../main.js', 'twindesk-plugin.json', 'ui/index.html']) await ask({ k: 'get', p: 'board', f });
  for (const [op, a] of [['add', { n: 2 }], ['secret'], ['bad'], ['huge'], ['add', [1]], ['constructor']]) await ask({ k: 'call', p: 'board', op, a });
  await ask({ k: 'call', p: 'board', op: 'add', a: { n: 1 } }, 'pc'); await ask({ k: 'call', p: 'nobody', op: 'add' }); await ask({ k: 'odd', p: 'board' });
  await say({ k: 'open', p: 'board' }); await same('open'); await go('who', (x) => x.call('board', 'who'));
  for (let i = 0; i < 5; i++) await say({ k: 'call', p: 'board', op: 'add', a: { n: 1 }, q: i });
  await same('five at once', 130);
  await say({ k: 'close', p: 'board' }); await ask({ k: 'call', p: 'board', op: 'add', a: { n: 1 } }); await same('closed', 90);
  const waits = async (a, then) => { const r = [ours, today].map((x) => x.call('board', 'ask', a)); await same(`asks ${JSON.stringify(a)}`); await then(); const [x, y] = await Promise.all(r); assert.deepStrictEqual(x, y); await same('answered'); return x; };
  const settle = (ok, p = 'board', from = 'ph') => both(async (x, who) => x.message({ t: 'plugin.ph', k: 'asked', p, i: [...asks[who].keys()].pop(), ok }, from));
  assert.strictEqual((await waits({ title: 'Send it?', text: 'To Ada', allow: 'Send' }, async () => { await settle(true, 'plain'); await settle(true, 'board', 'pc'); await settle(true); })).value, true);
  assert.strictEqual((await waits({ title: 'Again?' }, () => settle('yes'))).value, false);
  await waits({ title: 'Anyone?', timeout: 1 }, async () => {});
  await both((x) => x.devices([PC, TV])); await same('gone');
  await waits({ title: 'Away?' }, async () => { await both((x) => x.devices([PH, PC, TV])); await same('back'); await settle(true); });
  for (let i = 0; i < 25; i++) await both((x) => x.call('board', 'notify', { title: 'x' }));
  assert.strictEqual((await same('no flood')).length, 17 + 3); // 20 a minute
  await go('ufo', (x) => x.run('ufo')); await go('its scene off', (x) => x.call('ufo', 'off').then((r) => r.ok)); await go('ufo off', (x) => x.stop('ufo').then(() => 1));
  await go('rocket', (x) => x.run('rocket'));
  for (const s of [{ html: 'scene.html', data: { style: 'rocket' }, light: '#ff9f0a' }, { html: 'scene.html', data: { style: 'comet' } }, null, { html: 'scene.html', data: {} }]) await go('drawn', (x) => x.call('rocket', 'draw', { s }).then((r) => r.ok));
  await ask({ k: 'get', p: 'rocket', f: 'run.js', at: 0 }); await ask({ k: 'get', p: 'rocket', f: 'main.js', at: 0 });
  await go('rocket off', (x) => x.stop('rocket').then(() => 1));
  await both((x) => x.devices([PC])); await both((x) => x.devices([PC, { ...PH, ble: true }])); await same('over Bluetooth'); await ask({ k: 'get', p: 'board', f: 'ui/index.html' }); await say({ k: 'open', p: 'board' }); await same('open over Bluetooth');
  await both((x) => x.devices([PC])); await both((x) => x.devices([PH, PC])); await same('over Wi-Fi');
  await go('no', (x) => x.allow('board', 'ph', 'no')); await ask({ k: 'call', p: 'board', op: 'add', a: {} }); await go('yes', (x) => x.allow('board', 'ph', 'always'));
  for (const [dev, f] of [['ph', 'ui/index.html'], ['ph', 'ui/sub/big.js'], ['ph', 'main.js'], ['pc', 'ui/index.html'], ['none', 'ui/index.html']]) await go(`file ${dev} ${f}`, (x) => x.file('board', dev, f));
  await go('off', (x) => x.stop('board').then(() => 1)); await ask({ k: 'call', p: 'board', op: 'add' });
  ours.done = true, ours.c.stdin.end();
  console.log(`plugins' pages on phones: ${steps} steps the same`);
}

(async () => { for (const [n, fn] of Object.entries({ files, phones })) if (!process.argv[3] || process.argv[3] === n) await fn(); setTimeout(() => process.exit(), 30); })().catch((e) => { console.error(e); process.exit(1); });
