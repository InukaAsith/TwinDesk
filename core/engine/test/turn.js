// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// turn.cpp against shared/turn.js: the same clients say the same things, right ones, wrong ones and rubbish, cut up anyhow;
// the answers, what's relayed and who's thrown out have to be the same. node turn.js <program> [scripts] [seed]
// node turn.js <program> speed: how long a picture's packets take through each.
'use strict';
const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const dgram = require('dgram');
const net = require('net');
const os = require('os');
const path = require('path');
const { Turn, TurnThread } = require(path.join(__dirname, '../../../shared/turn.js'));
const [program, arg, arg2] = process.argv.slice(2);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const COOKIE = 0x2112a442;
const nic = (Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal) || {}).address;

const attr = (t, v) => { const h = Buffer.alloc(4); h.writeUInt16BE(t, 0); h.writeUInt16BE(v.length, 2); return Buffer.concat([h, v, Buffer.alloc((4 - v.length % 4) % 4)]); };
const addr = (ip, port) => { const b = Buffer.alloc(8); b[1] = 1; b.writeUInt16BE(port ^ 0x2112, 2); b.writeUInt32BE((ip.split('.').reduce((a, x) => a * 256 + Number(x), 0) ^ COOKIE) >>> 0, 4); return b; };
const unaddr = (b) => { const n = (b.readUInt32BE(4) ^ COOKIE) >>> 0; return [[n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255].join('.'), b.readUInt16BE(2) ^ 0x2112]; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
function stun(type, attrs, key, id) {
  let body = Buffer.concat(attrs);
  const h = Buffer.alloc(20);
  h.writeUInt16BE(type, 0); h.writeUInt32BE(COOKIE, 4); (id || crypto.randomBytes(12)).copy(h, 8);
  if (key) { h.writeUInt16BE(body.length + 24, 2); body = Buffer.concat([body, attr(8, crypto.createHmac('sha1', key).update(Buffer.concat([h, body])).digest())]); }
  h.writeUInt16BE(body.length, 2);
  return Buffer.concat([h, body]);
}
const keyOf = (p) => crypto.createHash('md5').update(`td:twindesk:${p}`).digest();

class Client {
  constructor(port, key, at) {
    Object.assign(this, { key, said: [], buf: Buffer.alloc(0), closed: false, left: Buffer.alloc(0), wakes: [] });
    this.sock = net.connect({ port, host: at, allowHalfOpen: false });
    this.sock.setNoDelay(true);
    this.sock.on('data', (d) => { this.buf = Buffer.concat([this.buf, d]); this.read(); });
    this.sock.on('error', () => {});
    this.gone = new Promise((ok) => this.sock.on('close', () => { this.closed = true; ok(); this.wake(); }));
  }
  // Says it, and whether the server has all of it as whole messages: with a broken length before it, it's still waiting for the rest.
  write(b) {
    this.sock.write(b);
    let l = this.left = Buffer.concat([this.left, b]);
    while (l.length >= 4) { const n = l.readUInt16BE(2), total = l[0] >> 6 === 1 ? (4 + n + 3) & ~3 : 20 + n; if (l[0] >> 6 > 1) return true; if (l.length < total) break; l = l.subarray(total); }
    this.left = l;
    return !l.length;
  }
  wake() { for (const w of this.wakes.splice(0)) w(); }
  read() {
    for (;;) {
      const b = this.buf;
      if (b.length < 4) break;
      const chan = b[0] >> 6 === 1, len = b.readUInt16BE(2), total = chan ? (4 + len + 3) & ~3 : 20 + len;
      if (b.length < total) break;
      this.buf = b.subarray(total);
      const f = b.subarray(0, total);
      if (chan) { this.said.push(['channel', f.readUInt16BE(0), f.subarray(4, 4 + len).toString('hex')]); if (this.onData) this.onData(f.subarray(4, 4 + len)); continue; }
      const m = ['stun', f.readUInt16BE(0).toString(16)], ind = f.readUInt16BE(0) === 0x17;
      if (!ind) m.push(f.toString('hex', 8, 20));
      assert.strictEqual(f.readUInt32BE(4), COOKIE);
      for (let o = 20; o + 4 <= total;) {
        const t = f.readUInt16BE(o), l = f.readUInt16BE(o + 2), v = f.subarray(o + 4, o + 4 + l);
        if (t === 0x16) { this.relay = unaddr(v)[1]; m.push(['relayed', unaddr(v)[0]]); }
        else if (t === 0x20) { assert.strictEqual(unaddr(v)[1], this.sock.localPort); m.push(['mapped', unaddr(v)[0]]); }
        else if (t === 0x12) m.push(['peer', unaddr(v)[0]]);
        else if (t === 0x15) m.push(['nonce', l]);
        else if (t === 8) { const x = Buffer.from(f.subarray(0, o)); x.writeUInt16BE(o + 4, 2); assert(crypto.createHmac('sha1', this.key).update(x).digest().equals(v), 'signed'); m.push('signed'); }
        else m.push([t.toString(16), v.toString('hex')]);
        o += 4 + ((l + 3) & ~3);
      }
      this.said.push(m);
    }
    this.wake();
  }
  async until(fn, ms = 5000) { for (const end = Date.now() + ms; !fn() && !this.closed && Date.now() < end;) await Promise.race([new Promise((ok) => this.wakes.push(ok)), sleep(50)]); }
}

// mulberry32, so both servers hear the same
const dice = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

async function script(srv, seed) {
  const r = dice(seed), int = (n) => Math.floor(r() * n), pick = (l) => l[int(l.length)], bytes = (n) => Buffer.from(Array.from({ length: n }, () => int(256)));
  const key = keyOf(srv.password), c = [new Client(srv.port, key, srv.at), new Client(srv.port, key, srv.at)], end = dgram.createSocket('udp4');
  const heard = [], user = attr(6, Buffer.from('td')), udp = attr(0x19, Buffer.from([17, 0, 0, 0]));
  end.on('message', (d) => heard.push(d.toString('hex')));
  await new Promise((ok) => end.bind(0, srv.at, ok));
  let sync = 0;
  // The answer to a question asked last says all before it was read.
  const settle = async (x) => { if (x.closed) return; const id = Buffer.alloc(12); id.writeUInt32BE(0xfeedface); id.writeUInt32BE(++sync, 8); if (!x.write(stun(1, [], null, id))) return sleep(20); await x.until(() => x.said.some((m) => m[2] === id.toString('hex'))); };
  const good = r() < 0.6;
  if (good) for (const x of c) { x.write(stun(3, [udp, user], key, bytes(12))); await x.until(() => x.relay); }
  for (let n = 0; n < 14; n++) {
    const x = pick(c), other = c[1 - c.indexOf(x)];
    if (x.closed) continue;
    // Broken, or after something broken: a message may be read from its middle, so every byte is the same for both servers
    // (their ports and passwords aren't).
    const broken = r() < 0.12, same = broken || x.left.length > 0;
    const port = same ? 9 : pick([end.address().port, other.relay || 9, other.relay || 9, 0]) || (r() < 0.2 ? 0 : 9), to = r() < 0.85 ? addr(srv.at, port) : r() < 0.5 ? addr(pick(['192.0.2.7', '10.9.8.7', '127.0.0.1', '0.0.0.0']), port || 5) : bytes(int(12));
    const k = same ? keyOf('nobody') : r() < 0.92 ? key : r() < 0.5 ? null : bytes(16), chan = r() < 0.9 ? 0x4000 + int(4) : int(65536), id = bytes(12), data = bytes(pick([0, 1, 5, 1200, 40]));
    let m = pick([
      () => stun(1, [], null, id),
      () => stun(3, [r() < 0.8 ? udp : attr(0x19, Buffer.from([6, 0, 0, 0])), user], k, id),
      () => stun(4, r() < 0.5 ? [user] : [user, attr(0xd, r() < 0.8 ? u32(pick([1, 60, 600, 5000, 0xffffffff])) : bytes(3))], k, id),
      () => stun(8, [attr(0x12, to), user], k, id),
      () => stun(9, [attr(0xc, Buffer.concat([u16(chan), Buffer.alloc(2)])), attr(0x12, to), user], k, id),
      () => stun(9, [attr(0xc, Buffer.concat([u16(chan), Buffer.alloc(2)])), attr(0x12, to), user], k, id),
      () => stun(0x16, [attr(0x12, to), attr(0x13, data)], null, id),
      () => Buffer.concat([u16(chan), u16(data.length), data, Buffer.alloc((4 - data.length % 4) % 4)]),
      () => Buffer.concat([u16(chan), u16(data.length), data, Buffer.alloc((4 - data.length % 4) % 4)]),
      () => stun(int(0x4000), [user, attr(int(0x40), bytes(int(20)))], k, id),
      () => (r() < 0.3 ? stun(4, [user, attr(0xd, u32(0))], same ? k : key, id) : stun(8, [attr(0x12, to), user, user], k, id)),
    ])();
    const m0 = m;
    if (broken) { m = Buffer.from(m); for (let q = 0; q < 1 + int(3); q++) if (m.length > 4) m[4 + int(m.length - 4)] ^= 1 + int(255); }
    if (r() < 0.03) { m = Buffer.from(m); m[0] = 0x80 | int(128); }
    if (r() < 0.3 && m.length) { const at = int(m.length); x.write(m.subarray(0, at)); await sleep(1); if (!x.sock.destroyed) x.write(m.subarray(at)); } else x.write(m);
    // Node makes a relay's socket a moment later, and loses what comes for it before that: its answer first.
    if (m.length >= 20 && m.readUInt16BE(0) === 3 && m.equals(m0) && !x.left.length) await x.until(() => x.said.some((y) => y[2] === id.toString('hex')));
    await settle(x); await settle(other); await sleep(3); await settle(other);
  }
  const last = Buffer.from('to the relay'), hex = last.toString('hex');
  for (const x of c) if (x.relay && !x.closed) { await new Promise((ok) => end.send(last, x.relay, srv.at, ok)); await x.until(() => JSON.stringify(x.said).includes(hex)); }
  for (const x of c) await settle(x);
  // Our own questions aside. Node makes a relay's socket a moment later: that one answer may come after the next question's.
  const late = (all) => { const l = all.filter((m) => !/^feedface/.test(m[2])); return [...l.filter((m) => m[1] !== '103'), ...l.filter((m) => m[1] === '103')]; };
  const out = { said: c.map((x) => late(x.said)), closed: c.map((x) => x.closed), heard };
  for (const x of c) x.sock.destroy();
  end.close();
  return out;
}

async function servers(at, shared) {
  const js = shared ? new Turn({ port: 0, host: at, shared: true }) : new Turn({ port: 0, host: at });
  await js.start();
  const p = cp.spawn(program, shared ? [at, 'shared'] : [at], { stdio: ['pipe', 'pipe', 'inherit'] });
  const [port, password] = String(await new Promise((ok) => p.stdout.once('data', ok))).trim().split(' ');
  return { js: { port: js.server.address().port, password: js.password, at }, cpp: { port: Number(port), password, at }, async end() { js.stop(); const c = new Promise((ok) => p.once('exit', ok)); p.stdin.end(); assert.strictEqual(await c, 0, 'ended'); } };
}

async function speed() {
  const awake = setInterval(() => {}, 1000);
  const js = new TurnThread({ port: 47999 }); await js.start();
  const s = await servers('127.0.0.1');
  for (const [name, srv] of [['today', { port: 47999, password: js.password, at: '127.0.0.1' }], ['C++', s.cpp], ['today', { port: 47999, password: js.password, at: '127.0.0.1' }], ['C++', s.cpp]]) {
    const key = keyOf(srv.password), c = [new Client(srv.port, key, srv.at), new Client(srv.port, key, srv.at)], user = attr(6, Buffer.from('td'));
    for (const x of c) { x.sock.write(stun(3, [attr(0x19, Buffer.from([17, 0, 0, 0])), user], key)); await x.until(() => x.relay); }
    for (const [x, o] of [[c[0], c[1]], [c[1], c[0]]]) { x.sock.write(stun(9, [attr(0xc, Buffer.from([0x40, 0, 0, 0])), attr(0x12, addr(srv.at, o.relay)), user], key)); await x.until(() => x.said.length > 1); }
    const late = []; let sent = 0;
    c[1].onData = (d) => { if (d.readUInt32BE(8) === 1) late.push(Number(process.hrtime.bigint() - d.readBigInt64BE(0)) / 1e6); };
    const t0 = Date.now();
    for (let f = 0; f < 300; f++) { // 60 pictures a second of 40 packets: 23 Mbit/s
      const l = [];
      for (let k = 0; k < 40; k++) { const b = Buffer.alloc(1204, 1); b.writeUInt16BE(0x4000, 0); b.writeUInt16BE(1200, 2); b.writeBigInt64BE(process.hrtime.bigint(), 4); b.writeUInt32BE(k === 39 ? 1 : 0, 12); l.push(b); sent++; }
      c[0].sock.write(Buffer.concat(l)); c[1].said.length = Math.min(c[1].said.length, 5);
      await sleep(Math.max(0, t0 + (f + 1) * 16.67 - Date.now()));
    }
    await sleep(100); late.sort((a, b) => a - b);
    console.log(`${name}: ${late.length} of 300 pictures' last packets; half within ${late[late.length >> 1].toFixed(2)} ms, 99% within ${late[Math.floor(late.length * 0.99)].toFixed(2)} ms`);
    for (const x of c) x.sock.destroy();
  }
  js.stop(); await s.end(); clearInterval(awake);
}

(async () => {
  if (arg === 'speed') return speed();
  const n = Number(arg) || 150, seed = Number(arg2) || Math.floor(Date.now() / 1000) % 1000000;
  const kinds = [await servers('127.0.0.1'), ...(nic ? [await servers(nic, true)] : [])];
  let next = 0, said = 0, thrown = 0, passed = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < n) {
      const k = next++, s = kinds[k % kinds.length];
      const [a, b] = await Promise.all([script(s.js, seed + k), script(s.cpp, seed + k)]);
      try { assert.deepStrictEqual(b, a); } catch (e) { console.log(`FAIL turn: seed ${seed + k}${k % kinds.length ? ', shared' : ''}\n${e.message.slice(0, 2500)}`); process.exit(1); }
      said += a.said.flat().length; thrown += a.closed.filter(Boolean).length; passed += a.heard.length + a.said.flat().filter((m) => m[0] === 'channel' || m[1] === '17').length;
    }
  }));
  assert(thrown && passed);
  for (const s of kinds) await s.end();
  console.log(`turn: ${n} scripts from seed ${seed}, ${said} answers the same, ${passed} packets passed on, ${thrown} thrown out${nic ? '' : ' (no network here: not shared)'}`);
  process.exit(0);
})().catch((e) => { console.log('FAIL turn:', e.stack); process.exit(1); });
