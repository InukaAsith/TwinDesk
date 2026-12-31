// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ host against today's: the same clients do the same things with both, and what each side heard has to be the
// same. The clients are raw sockets, and the real link.js of older releases (from their git tags).
// WS_MODULE=<folder of ws> node engine/test/server.js <program> [only this]
'use strict';

const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const tls = require('tls');
const Module = require('module');
const ROOT = path.join(__dirname, '../../..');
const [program, only] = process.argv.slice(2);
const WS = path.resolve(process.env.WS_MODULE || path.join(__dirname, '../out/node_modules/ws'));
process.env.WS_MODULE = WS;
const load = Module._load;
Module._load = function (n, ...r) { return n === 'electron' ? { app: { getPath: () => base } } : load.call(this, n === 'ws' ? WS : n, ...r); };
const WebSocket = require('ws');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tdserver-'));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const log = console.log;
console.log = () => {};

const ident = path.join(base, 'identity');
fs.mkdirSync(ident);
cp.execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '30', '-subj', '/CN=MacShare', '-keyout', `${ident}/key.pem`, '-out', `${ident}/cert.pem`], { stdio: 'ignore' });
cp.execFileSync('openssl', ['pkcs12', '-export', '-inkey', `${ident}/key.pem`, '-in', `${ident}/cert.pem`, '-out', `${ident}/id.pfx`, '-passout', 'pass:x']);
const FP = new crypto.X509Certificate(fs.readFileSync(`${ident}/cert.pem`)).fingerprint256.replace(/:/g, '').toLowerCase();
fs.writeFileSync(`${ident}/fp`, FP);

// Random things, times and ports out of what was said.
const plain = (m) => JSON.parse(JSON.stringify(m, (k, v) => (typeof v === 'string' && /^[0-9a-f]{32,}$/.test(v) ? '<hex>' : k === 'ts' ? 0 : k === 'lanPort' && v ? '<port>' : k === 'code' && /^\d{6}$/.test(v) ? '<code>' : v)));

class Host {
  static js = 'host.js';
  constructor(kind, name, sys) {
    const dir = path.join(base, `${name.replace(/\W/g, '_')}-${kind}`);
    fs.cpSync(ident, dir, { recursive: true });
    this.dir = dir; this.log = []; this.wakes = []; this.err = ''; this.gone = null;
    const args = kind === 'js' ? [process.execPath, [path.join(__dirname, Host.js), dir, sys, '0']] : [program, [dir, sys, '0']];
    this.p = cp.spawn(...args, { stdio: 'pipe' });
    this.p.stdin.on('error', () => {});
    this.p.stderr.on('data', (d) => { this.err += d; });
    this.exit = new Promise((ok) => this.p.on('exit', (c, s) => { this.gone = s || c; ok(this.gone); }));
    require('readline').createInterface({ input: this.p.stdout }).on('line', (l) => { this.log.push(JSON.parse(l)); for (const w of this.wakes.splice(0)) w(); });
  }
  op(op, more) { this.p.stdin.write(`${JSON.stringify({ op, ...more })}\n`); }
  // The next event of a kind that hasn't been waited for yet.
  async on(kind, ms = 9000) {
    this.at = this.at || {};
    for (const end = Date.now() + ms; Date.now() < end && this.gone === null;) {
      const l = this.log.filter((x) => x[0] === kind), k = this.at[kind] || 0;
      if (l.length > k) { this.at[kind] = k + 1; return l[k]; }
      await Promise.race([new Promise((ok) => this.wakes.push(ok)), sleep(200)]);
    }
    throw new Error(`no "${kind}" (${this.gone === null ? 'still running' : `ended: ${this.gone}`}); heard ${JSON.stringify(this.log.slice(-6))} ${this.err.slice(-1500)}`);
  }
  async end() { this.p.stdin.end(); const c = await Promise.race([this.exit, sleep(5000)]); if (this.gone === null) this.p.kill('SIGKILL'); assert.strictEqual(c, 0, `the host ended with ${c}: ${this.err.slice(-3000)}`); }
}

// A client that says exactly what it's told.
class Raw {
  constructor(host, opt = {}) {
    this.ws = new WebSocket(`wss://${opt.at || '127.0.0.1'}:${host.port}`, { rejectUnauthorized: false, autoPong: true, ...opt });
    this.log = []; this.wakes = []; this.pong = opt.pong !== false;
    this.opened = new Promise((ok) => this.ws.on('open', ok));
    this.closed = new Promise((ok) => this.ws.on('close', (c, r) => { this.log.push(['closed', c, String(r)]); this.shut = true; ok(c); this.wake(); }));
    this.ws.on('error', () => {});
    this.ws.on('message', (d) => {
      const m = JSON.parse(d);
      if (m.t === 'ping') { this.pings = (this.pings || 0) + 1; if (this.pong) this.send({ t: 'pong', ts: m.ts }); return; }
      if (m.t === 'idle') { this.idle = m.on; return; }
      this.log.push(m); this.wake();
    });
  }
  wake() { for (const w of this.wakes.splice(0)) w(); }
  send(m) { this.ws.send(typeof m === 'string' || Buffer.isBuffer(m) ? m : JSON.stringify(m)); }
  async got(t, ms = 9000) {
    for (const end = Date.now() + ms; Date.now() < end;) { const m = this.log.find((x) => x.t === t && !x.seen); if (m) { Object.defineProperty(m, 'seen', { value: true }); return m; } await Promise.race([new Promise((ok) => this.wakes.push(ok)), sleep(200)]); }
    throw new Error(`no "${t}"; heard ${JSON.stringify(this.log)}`);
  }
}
const CLIENT = { v: 1, id: 'me', name: 'Me', os: 'linux' };
async function pair(host, who = {}) {
  const c = new Raw(host), nw = crypto.randomBytes(16).toString('hex');
  await c.opened;
  c.send({ t: 'pair.start', ...CLIENT, ...who, commit: sha(Buffer.from(nw, 'hex')) });
  const nm = (await c.got('pair.nonce')).nonce;
  c.send({ t: 'pair.reveal', nonce: nw });
  const code = String(crypto.createHash('sha256').update('macshare-sas-v1').update(Buffer.from(FP + nw + nm, 'hex')).digest().readUInt32BE(0) % 1000000).padStart(6, '0');
  assert.strictEqual((await host.on('request'))[1].code, code, 'the codes');
  c.send({ t: 'pair.confirm' });
  host.op('respond', { allow: true });
  c.token = (await c.got('pair.ok')).token;
  return c;
}
async function hello(host, c, more = {}) { c.send({ t: 'hello', ...CLIENT, token: c.token, ...more }); const w = await c.got('welcome'); await host.on('client'); return w; }
async function again(host, token, more, opt) { const c = new Raw(host, opt); await c.opened; c.token = token; c.welcome = await hello(host, c, more); return c; }

// ---- link.js of a release ----

const TAGS = ['v2.0.0', 'v2.5.3', 'v3.0.0', 'v3.4.2', 'v3.6.5', ''].filter((t) => !t || cp.spawnSync('git', ['-C', ROOT, 'cat-file', '-e', `${t}^{commit}`]).status === 0);
function links() { // [name, folder]
  const out = [];
  for (const t of TAGS) for (const sys of ['linux', 'windows']) {
    const at = t ? path.join(base, 'old', t) : ROOT;
    if (t && !fs.existsSync(at)) {
      fs.mkdirSync(at, { recursive: true });
      const dirs = ['shared', 'linux', 'windows'].filter((d) => cp.spawnSync('git', ['-C', ROOT, 'cat-file', '-e', `${t}:${d}/`]).status === 0 || d !== 'linux');
      const tar = cp.spawnSync('git', ['-C', ROOT, 'archive', t, ...dirs.filter((d) => cp.execFileSync('git', ['-C', ROOT, 'ls-tree', t, d]).length)], { maxBuffer: 1 << 30 });
      cp.execFileSync('tar', ['x'], { cwd: at, input: tar.stdout });
    }
    if (fs.existsSync(path.join(at, sys, 'link.js'))) out.push([`${sys} ${t || 'now'}`, path.join(at, sys)]);
  }
  return out;
}
const until = async (what, fn, ms = 9000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = fn(); if (v) return v; await sleep(20); } throw new Error(`never: ${what}`); };

const TESTS = {
  async 'pairing, a session, messages both ways, goodbye'(host, say) {
    const c = await pair(host);
    say(await hello(host, c));
    c.send({ t: 'ping', ts: 5 }); say(await c.got('pong'));
    c.send({ t: 'ping' }); say(await c.got('pong'));
    c.send({ t: 'x', s: 'Ünï 💻 "\\\n', n: [1, 1.5, -2e-7, 1e21, null, true, {}], o: { b: 1, a: { z: [] } } }); say(await host.on('message'));
    host.op('send', { m: { t: 'y', big: 'é'.repeat(70000), k: 0 } }); say((await c.got('y')).big.length);
    c.send({ t: 'z', big: 'x'.repeat(5000000) }); say((await host.on('message'))[1].big.length);
    c.send({ t: 'bye' }); await c.closed; say(await host.on('closed'));
    const d = await again(host, c.token); d.ws.close(1000, 'done'); await d.closed; say(await host.on('closed'));
    const e = await again(host, c.token); e.ws.terminate(); say(await host.on('closed'));
    host.op('status'); say(await host.on('status'));
    return [c, d, e];
  },
  async 'what isn’t allowed'(host, say) {
    const l = [];
    for (const m of ['{', '[]', '1', 'null', '"x"', '{}', '{"t":1}', '{"t":"x"}', '{"t":"ping"}', '{"t":"pair.confirm"}', '{"t":"pair.cancel"}', '{"t":"hello"}', '{"t":"hello","v":1}', '{"t":"hello","v":1,"id":"me","token":"no"}', '{"t":"hello","resume":""}', '{"t":"hello","resume":"x"}', '{"t":"hello","rc":1}', '{"t":"pair.start"}', '{"t":"pair.start","v":1,"id":"","commit":""}', '{"t":"bye"}', '', '{"t":"hello",}', '{"t":"x"} x', ' {"t":"x"} ', '{"t":"\\u0068ello"}', '{"t":"a","t":"b"}', '\ufeff{"t":"x"}', '{"t":"x","n":01}', '{"t":"x","n":-}', '{"t":"\\x"}', '{"t":"a\tb"}', '{"t":"\\ud83d"}', Buffer.from('{"t":"x"}')]) {
      const c = new Raw(host); await c.opened;
      if (Buffer.isBuffer(m)) c.ws.send(m, { binary: true }); else c.send(m);
      await c.closed; l.push(c); await host.on('closed');
    }
    say(null);
    return l;
  },
  async 'someone takes over; a phone and its half minute'(host, say) {
    const a = await pair(host), b = await pair(host, { id: 'two', name: 'Two', os: 'win' }), p = await pair(host, { id: 'ph', name: 'Phone', os: 'android' });
    say(await hello(host, a));
    b.send({ t: 'hello', ...CLIENT, id: 'two', os: 'win', name: 'Two', token: b.token }); await b.closed;
    const b2 = await again(host, b.token, { id: 'two', os: 'win', name: 'Two', takeover: true }); await a.closed;
    say(await hello(host, p, { id: 'ph', os: 'android', name: 'Phone', fx: 1 })); await b2.closed;
    const a2 = new Raw(host); await a2.opened; a2.send({ t: 'hello', ...CLIENT, token: a.token }); await a2.closed;
    p.ws.terminate(); say((await host.on('closed'))[0]); await sleep(100); host.op('status'); say((await host.on('status')).slice(2));
    const a3 = new Raw(host); await a3.opened; a3.send({ t: 'hello', ...CLIENT, token: a.token }); await a3.closed;
    const p2 = await again(host, p.token, { id: 'ph', os: 'android', name: 'Phone', rc: 1, resume: '0' });
    p2.send({ t: 'bye' }); await p2.closed; say(await host.on('noreclaim'));
    const p3 = new Raw(host); await p3.opened; p3.send({ t: 'hello', ...CLIENT, id: 'ph', os: 'android', token: p.token, rc: 1, resume: '0' }); await p3.closed;
    const p4 = await again(host, p.token, { id: 'ph', os: 'android', name: 'Phone' });
    host.op('release'); await p4.closed; say(await host.on('noreclaim'));
    const a4 = await again(host, a.token); host.op('forget', { id: 'me' }); await a4.closed; say(await host.on('forget'));
    const a5 = new Raw(host); await a5.opened; a5.send({ t: 'hello', ...CLIENT, token: a.token }); await a5.closed;
    return [a, b, b2, a2, p, a3, p2, p3, p4, a4, a5];
  },
  async 'the session moves to another socket and back'(host, say) {
    const c = await pair(host), w = await hello(host, c, { fx: 1 });
    const n = new Raw(host); await n.opened; n.send({ t: 'hello', ...CLIENT, resume: w.resume }); say(await n.got('welcome')); say(await host.on('transport'));
    host.op('send', { m: { t: 'after' } }); say(await n.got('after'));
    n.send({ t: 'from new' }); say(await host.on('message')); c.send({ t: 'from old' }); say(await host.on('message'));
    n.ws.terminate(); say(await host.on('transport')); host.op('send', { m: { t: 'back' } }); say(await c.got('back'));
    const o = new Raw(host); await o.opened; o.send({ t: 'hello', ...CLIENT, resume: w.resume }); await o.got('welcome'); await host.on('transport');
    const q = new Raw(host); await q.opened; q.send({ t: 'hello', ...CLIENT, resume: w.resume }); await q.got('welcome'); await o.closed; say(await host.on('transport'));
    const x = new Raw(host); await x.opened; x.send({ t: 'hello', ...CLIENT, id: 'other', resume: w.resume }); await x.closed;
    host.op('release'); await Promise.all([c.closed, q.closed]);
    return [c, n, o, q, x];
  },
  async 'Bluetooth’s socket'(host, say) {
    const c = await pair(host);
    const free = await new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
    host.op('ble', { port: free }); await sleep(60);
    const b = await again(host, c.token, { il: { v: 1 } }, { localPort: free });
    const n = new Raw(host); await n.opened; n.send({ t: 'hello', ...CLIENT, resume: b.welcome.resume }); await n.got('welcome'); say(await host.on('transport'));
    n.ws.terminate(); say(await host.on('transport'));
    return [c, b, n];
  },
  async 'the welcome waits for fast files'(host, say) {
    host.op('fx', { on: true });
    const c = await pair(host); say(await hello(host, c, { fx: 1, fx2: 1 }));
    const d = new Raw(host); await d.opened; d.send({ t: 'hello', ...CLIENT, token: c.token, fx: 1, fx2: 1 }); d.send({ t: 'bye' }); await d.closed;
    const p = await pair(host, { id: 'ph', os: 'ios' });
    const e = new Raw(host); await e.opened; e.send({ t: 'hello', ...CLIENT, id: 'ph', os: 'ios', token: p.token, fx: 1, fx2: 1 }); await sleep(25); host.op('releasePending', { id: '' }); await e.closed;
    host.op('status'); say((await host.on('status')).slice(2));
    return [c, d, e];
  },
  async 'files on the same port'(host, say) {
    const c = await pair(host); await hello(host, c);
    const s = tls.connect({ port: host.port, host: '127.0.0.1', rejectUnauthorized: false });
    let b = ''; s.on('data', (d) => { b += d; }); s.on('error', () => {});
    const ask = async (t) => { b = ''; s.write(t); await until('an answer', () => b.includes('\r\n\r\n')); return b.slice(0, 12); };
    say(await ask('GET /there HTTP/1.1\r\nHost: x\r\n\r\n')); say(await ask('GET /not HTTP/1.1\r\nHost: x\r\n\r\n'));
    say(await ask('PUT /there HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\n\r\nhello')); say(await ask('GET /there HTTP/1.1\r\nHost: x\r\n\r\n'));
    s.destroy(); c.send({ t: 'clip.text', text: 'still here' }); say(await host.on('message'));
    return [c];
  },
  async 'asleep'(host, say, sys) {
    const c = await pair(host); await hello(host, c); host.op('sleep', { on: true }); say(await host.on('slept')); await c.closed;
    const d = new Raw(host); await d.opened; d.send({ t: 'hello', ...CLIENT, token: c.token }); await d.closed;
    host.op('sleep', { on: false }); host.op('status'); await host.on('status'); const e = await again(host, c.token);
    // Asleep while a welcome still waits for the files engine.
    host.op('fx', { on: true }); const f = new Raw(host); await f.opened; f.send({ t: 'hello', ...CLIENT, token: c.token, fx: 1, fx2: 1 }); await sleep(200); host.op('sleep', { on: true }); say(await host.on('slept')); if (sys === 'mac') await f.closed; await sleep(150);
    host.op('sleep', { on: false }); host.op('status'); say(await host.on('status'));
    return [c, d, e, f];
  },
  async 'silence ends it, answers and bytes keep it'(host, say) {
    const c = await pair(host); await hello(host, c); c.ws.terminate(); await host.on('closed'); await host.on('closed').catch(() => {});
    const quiet = await again(host, c.token, {}, { pong: false });
    const t = Date.now(); await quiet.closed; const s = (Date.now() - t) / 1000; assert(s > 7 && s < 11, `silent for ${s} s`); say(await host.on('closed'));
    const live = await again(host, c.token); await sleep(9500); assert(!live.shut && live.pings > 6 && live.pings < 13, `${live.pings} pings`);
    return [quiet, live];
  },
  async 'both ends idle: quiet'(host) {
    const c = await pair(host); await hello(host, c); c.send({ t: 'idle', on: true });
    await until('idle', () => c.idle === true, 18000); await sleep(1500); const n = c.pings; await sleep(3000); assert.strictEqual(c.pings, n, 'pings while quiet');
    host.op('hold', { key: 'kvm', on: true }); await until('busy', () => c.idle === false, 500); await until('pings', () => c.pings > n, 2500);
    return [c];
  },
  async 'seventeen strangers from one address'(host, say) {
    const l = []; for (let k = 0; k < 18; k++) { const c = new Raw(host, { localAddress: '127.0.0.2' }); await c.opened; await sleep(15); l.push(c); }
    await until('two gone', () => l.filter((c) => c.shut).length === 2); say(l.map((c) => !!c.shut)); host.op('status'); say(await host.on('status'));
    for (const c of l) c.ws.terminate();
    return l.slice(0, 2);
  },
  async 'bad frames'(host, say) {
    const mask = (op, body, fin = true, more = {}) => { const b = Buffer.from(body), k = Buffer.from([1, 2, 3, 4]), n = more.size ?? b.length, h = n < 126 ? [n] : n < 65536 ? [126, n >> 8, n & 255] : [127, ...Buffer.from(BigInt(n).toString(16).padStart(16, '0'), 'hex')]; h[0] |= more.bare ? 0 : 128; return Buffer.concat([Buffer.from([(fin ? 128 : 0) | (more.rsv || 0) | op, ...h]), more.bare ? Buffer.alloc(0) : k, more.bare ? b : b.map((x, j) => x ^ k[j & 3])]); };
    const X = '{"t":"x"}', cases = {
      whole: [mask(1, X)], pieces: [mask(1, '{"t"', false), mask(0, ':"x', false), mask(9, 'hi'), mask(0, '"}')], 'one byte at a time': [...mask(1, X)].map((x) => Buffer.from([x])),
      unmasked: [mask(1, X, true, { bare: true })], rsv1: [mask(1, X, true, { rsv: 0x40 })], rsv2: [mask(1, X, true, { rsv: 0x20 })], 'op 3': [mask(3, X)], 'op 11': [mask(11, X)], 'more of nothing': [mask(0, X)], 'two at once': [mask(1, 'a', false), mask(1, 'b')],
      'a ping in pieces': [mask(9, 'x', false)], 'a long ping': [mask(9, 'x'.repeat(126))], ping: [mask(9, 'abc'), mask(8, '')], pong: [mask(10, 'abc'), mask(8, '')], 'too big': [mask(1, 'x', true, { size: 17 * 1024 * 1024 })], 'far too big': [mask(1, 'x', true, { size: 2 ** 52 })],
      'too big in pieces': [mask(1, 'x'.repeat(1000), false), mask(0, 'x', true, { size: 16 * 1024 * 1024 - 10 })], 'not text': [mask(1, Buffer.from([0x22, 0xff, 0x22]))], 'half a letter': [mask(1, Buffer.from([0xe2, 0x82]))], surrogate: [mask(1, Buffer.from([0xed, 0xa0, 0x80]))],
      close: [mask(8, '')], 'close 1000': [mask(8, Buffer.from([3, 232, 104, 105]))], 'close 4000': [mask(8, Buffer.from([15, 160]))], 'close 1005': [mask(8, Buffer.from([3, 237]))], 'close 999': [mask(8, Buffer.from([3, 231]))], 'half a code': [mask(8, Buffer.from([3]))], 'close, not text': [mask(8, Buffer.from([3, 232, 255]))], 'after close': [mask(8, ''), mask(1, X)], empty: [mask(1, '')],
    };
    for (const [n, l] of Object.entries(cases)) say([n, await bytes(host, l)]);
    return [];
  },
  async 'bad requests'(host, say) {
    const H = 'Host: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n', K = 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n', V = 'Sec-WebSocket-Version: 13\r\n';
    for (const r of [`GET / HTTP/1.1\r\n${H}${K}${V}\r\n`, `GET /any?x=1 HTTP/1.1\r\n${H}${K}Sec-WebSocket-Version: 8\r\n\r\n`, `POST / HTTP/1.1\r\n${H}${K}${V}\r\n`, `GET / HTTP/1.1\r\n${H}${V}\r\n`, `GET / HTTP/1.1\r\n${H}Sec-WebSocket-Key: short\r\n${V}\r\n`, `GET / HTTP/1.1\r\n${H}${K}\r\n`, `GET / HTTP/1.1\r\n${H}${K}Sec-WebSocket-Version: 12\r\n\r\n`, `GET / HTTP/1.1\r\nHost: x\r\nUpgrade: other\r\nConnection: Upgrade\r\n${K}${V}\r\n`, 'nonsense\r\n\r\n', `GET / HTTP/1.1\r\n${H}bad header\r\n\r\n`, `GET / HTTP/1.1\r\nX: ${'x'.repeat(20000)}\r\n\r\n`]) {
      const got = String(await request(host, r)); say([r.slice(0, 160), got.split('\r\n')[0].replace(/ [^\d]*$/, ''), (/sec-websocket-accept: (.*)/i.exec(got) || [])[1] || '', (/\r\n\r\n([A-Z].*)$/.exec(got) || [])[1] || '']);
    }
    return [];
  },
};
function dial(host) { return new Promise((ok, no) => { const s = tls.connect({ port: host.port, host: '127.0.0.1', rejectUnauthorized: false }, () => ok(s)); s.on('error', no); }); }
async function request(host, text) {
  const s = await dial(host); let b = Buffer.alloc(0); s.removeAllListeners('error'); s.on('error', () => {}).on('data', (d) => { b = Buffer.concat([b, d]); }); s.write(text);
  for (let k = 0; k < 40 && !b.includes('\r\n\r\n'); k++) await sleep(20);
  await sleep(20); s.destroy(); return b;
}
async function bytes(host, list) {
  const s = await dial(host); let b = Buffer.alloc(0), over = false; s.removeAllListeners('error'); s.on('error', () => {}).on('data', (d) => { b = Buffer.concat([b, d]); }).on('close', () => { over = true; }).on('end', () => { over = true; });
  s.write('GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n');
  for (let k = 0; k < 100 && !b.includes('\r\n\r\n'); k++) await sleep(10);
  b = b.subarray(b.indexOf('\r\n\r\n') + 4);
  for (const x of list) { if (!over) s.write(x); if (list.length > 6) await sleep(2); }
  for (let k = 0; k < 12 && !over; k++) await sleep(25);
  s.destroy(); return [b.toString('latin1'), over];
}
for (const [name, dir] of links()) TESTS[`link.js: ${name}`] = async (host, say) => {
  let saved = null;
  const Link = require(path.join(dir, 'link.js'));
  const link = new Link({ device: { id: 'old', name: 'Old one' }, store: { load: () => saved, save: (p) => { saved = p; }, clear: () => { saved = null; } }, resolveAddress: () => null });
  const heard = []; link.on('y', (m) => heard.push(m));
  link.startPairing({ address: '127.0.0.1', port: host.port, macName: 'Host' });
  await until('the code', () => link.pairState && link.pairState.code);
  assert.strictEqual((await host.on('request'))[1].code, link.pairState.code, 'the codes');
  link.confirmCode(); await sleep(50); host.op('respond', { allow: true });
  await until('connected', () => link.authed); say(await host.on('client')); assert.strictEqual(saved.fp, FP); say([saved.macId, saved.macName, saved.os]);
  link.send({ t: 'x', a: 1 }); say(await host.on('message')); host.op('send', { m: { t: 'y', b: 'ü' } }); await until('a message', () => heard.length); say(heard);
  await until('a time', () => typeof link.status.rtt === 'number', 4000);
  link.ws.terminate(); say(await host.on('closed')); say(await host.on('client')); // comes back by itself
  await until('connected again', () => link.authed); host.op('forget', { id: 'old' }); await until('forgotten', () => !link.authed); say([link.status.state, link.status.message]);
  if (link.disconnect) link.disconnect(); else link.forget(); for (const t of Object.values(link.timers)) { clearTimeout(t); clearInterval(t); }
  return [];
};

async function both(name, sys, tests = TESTS) {
  const out = await Promise.all(['js', 'cpp'].map(async (kind) => {
    const host = new Host(kind, `${name}-${sys}`, sys), said = [];
    try {
      host.port = (await host.on('listening'))[1];
      const clients = await tests[name](host, (m) => said.push(plain(m)), sys);
      await sleep(80);
      const l = clients.map((c) => plain(c.log));
      for (const c of clients) c.ws.terminate();
      return { said, clients: l };
    } catch (e) { e.message = `${kind}: ${e.message}`; throw e; } finally { await host.end(); }
  }));
  assert.deepStrictEqual(out[1], out[0]); // actual: C++, expected: JavaScript
}

// Rubbish of every kind to the C++ one; then it has to work as ever.
async function rubbish() {
  const host = new Host('cpp', 'rubbish', 'linux');
  host.port = (await host.on('listening'))[1];
  const rnd = (n) => crypto.randomBytes(crypto.randomInt(1, n)), end = Date.now() + 8000;
  let n = 0;
  await Promise.all(Array.from({ length: 12 }, async (_, k) => {
    while (Date.now() < end) {
      n++;
      if (k < 3) { const s = net.connect(host.port, '127.0.0.1'); s.on('error', () => {}); s.write(k ? rnd(400) : Buffer.concat([Buffer.from([22, 3, 1]), rnd(300)])); await sleep(8); s.destroy(); continue; }
      const s = await dial(host).catch(() => null); if (!s) continue; s.removeAllListeners('error'); s.on('error', () => {});
      if (k < 6) s.write(Buffer.concat([Buffer.from('GET / HTTP/1.1\r\n'), rnd(200), Buffer.from('\r\n\r\n')]));
      else {
        s.write('GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n');
        const good = Buffer.from([0x81, 0x80 | 30, 0, 0, 0, 0, ...Buffer.from('{"t":"pair.start","v":1,"id":1}')]);
        for (let j = 0; j < 4; j++) { const f = Buffer.from(good); for (let q = 0; q < k - 5; q++) f[crypto.randomInt(f.length)] = crypto.randomInt(256); if (!s.destroyed) s.write(f); }
      }
      await sleep(crypto.randomInt(15)); s.destroy();
    }
  }));
  const c = await pair(host); await hello(host, c); c.ws.terminate();
  await host.end();
  return n;
}

// These hold on by the clock (asleep before the welcome's wait is over): a machine busy with other tests can miss it. Three times
// different is a difference.
async function timed(n, fn) {
  for (let k = 1; ; k++) try { return await fn(); } catch (e) { if (n !== 'asleep' || k === 3) throw e; log(`     ${n}: again, ${String(e.message).split('\n')[0]}`); }
}

async function all(list, tests = TESTS) {
  let bad = 0;
  const one = async (n, fn) => { const t = Date.now(); try { const x = await fn(); log(`ok   ${n}${x ? ` (${x} tries)` : ''}  ${Date.now() - t} ms`); } catch (e) { bad++; log(`FAIL ${n}\n${String(e.message).slice(0, 3500)}`); } };
  const jobs = [...list.map(([n, sys]) => () => one(`${n} [${sys}]`, () => timed(n, () => both(n, sys, tests)))), ...(only && only !== 'rubbish' ? [] : [() => one('rubbish', rubbish)])];
  await Promise.all(Array.from({ length: 6 }, async () => { while (jobs.length) await jobs.shift()(); }));
  fs.rmSync(base, { recursive: true, force: true });
  log(bad ? `${bad} failed` : 'all the same');
  process.exit(bad ? 1 : 0);
}
module.exports = { plain, Host, Raw, CLIENT, pair, hello, again, until, sleep, all, only, TESTS };

if (require.main === module) all(Object.keys(TESTS).filter((n) => !only || n.includes(only)).flatMap((n) => (n.startsWith('link.js') ? ['linux'] : n === 'asleep' ? ['linux', 'mac'] : ['linux', 'win', 'mac']).map((sys) => [n, sys])));
