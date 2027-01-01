// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// tether.cpp and tetherrelay.cpp against shared/{tether,tetherrelay}.js: every packet byte for byte, with a network that opens, refuses,
// fills, ends and breaks as it likes, and phones that send what they shouldn't; the switch, the cable, adb and the handshake. Then once for real.
// node tether.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process');
const crypto = require('crypto');
const net = require('net');
const path = require('path');
const { EventEmitter } = require('events');
const real = { connect: net.connect, createServer: net.createServer, createSocket: require('dgram').createSocket };
const F = require('./fakenet.js');
const { N, clock } = F;
const [bin, count = '120', seed = '1'] = process.argv.slice(2);
const { r, int, pick, chance } = F.random(seed);
const ROOT = path.join(__dirname, '../../..');
F.fakeClock();
F.fakeNet();
let secrets = 0, randoms = 0, said = [], env = {};
const bytes = crypto.randomBytes;
crypto.randomBytes = (n) => Buffer.from(String(++secrets).padStart(n * 2, '0'), 'hex');
Math.random = () => (Math.imul(++randoms, 2654435761) >>> 0) / 4294967296;
require('dns').getServers = () => ['127.0.0.53', '[::1]:53', '9.9.9.9'];
const R = require(path.join(ROOT, 'shared/tetherrelay.js'));
const { Tether, mac } = require(path.join(ROOT, 'shared/tether.js'));
N.say = (...l) => said.push(l);
const plain = (x) => JSON.parse(JSON.stringify(x));
const say = (...l) => said.push(plain(l));

// ---- the phone's packets ----
const PHONE = '10.215.173.1';
const HOSTS = ['93.184.216.34', '10.0.0.7', '1.2.3.4'];
const ip = (a) => Buffer.from(a.split('.').map(Number));
function packet(proto, from, to, body, o = {}) {
  const head = o.head || 20, p = Buffer.alloc(head + body.length);
  p[0] = (o.version || 4) << 4 | head / 4; p.writeUInt16BE(o.total === undefined ? p.length : o.total, 2); p.writeUInt16BE(o.frag || 0x4000, 6);
  p[8] = 64; p[9] = proto; ip(from).copy(p, 12); ip(to).copy(p, 16); body.copy(p, head);
  return p;
}
const FIN = 1, SYN = 2, RST = 4, PSH = 8, ACK = 16;
function tcp(c, flags, data = Buffer.alloc(0), o = {}) {
  const opts = o.opts || Buffer.alloc(0), b = Buffer.alloc(20 + opts.length + data.length);
  b.writeUInt16BE(c.sport, 0); b.writeUInt16BE(c.dport, 2); b.writeUInt32BE((o.seq === undefined ? c.seq : o.seq) >>> 0, 4); b.writeUInt32BE((o.ack === undefined ? c.ack : o.ack) >>> 0, 8);
  b[12] = (o.off || (20 + opts.length) / 4) << 4; b[13] = flags; b.writeUInt16BE(o.win === undefined ? c.win : o.win, 14);
  opts.copy(b, 20); data.copy(b, 20 + opts.length);
  return packet(6, PHONE, c.dst, b, o.ip);
}
const SYNOPTS = () => pick([Buffer.from([2, 4, 5, 0xb4]), Buffer.from([1, 1, 1, 1, 2, 4, 0x3f, 0xd8]), Buffer.from([4, 2, 2, 4, 0, 10, 0, 0]), Buffer.from([3, 0, 0, 0]), Buffer.from([1, 1, 1, 2]), Buffer.alloc(0), Buffer.from([2, 4, 0xff, 0xff])]);
const data = (n) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = (i * 7 + n) & 255; return b; };

let js = null, cpp = null, kind = '', adbAsked = new Map(), adbs = 0, trail = [];
function make() {
  if (kind === 'relay') {
    const relay = new R.Relay((p) => say('out', p.toString('hex')), { dnsServer: '9.9.9.9', dnsPort: 5353 });
    const packets = new R.Packets((p) => relay.feed(p));
    return { relay, packets, view: () => [relay.stats.up, relay.stats.down, relay.flows] };
  }
  const server = new EventEmitter();
  server.sendToClient = (m) => say('say', m);
  const hub = { server, get phone() { return env.peer ? env.phone || (env.phone = { deviceId: env.peer.id, name: env.peer.name }) : null; }, settings: { get tether() { return env.on; }, set tether(v) { env.on = v; say('set', v); } }, save() {} };
  const adb = { run: (a, o) => new Promise((ok) => { say('adb', a.join(' '), o.timeout); adbAsked.set(++adbs, ok); }) };
  const t = new Tether(hub, { adb, cableSerial: () => env.cable || null, log: (s) => say('log', s) });
  return { t, hub, server, view: () => plain(t.view) };
}
async function step(s, newEnv) {
  if (s[0] === 'message' && !env.peer) s = ['nothing'];
  trail.push(newEnv ? [s, newEnv] : s);
  said = [];
  if (newEnv) { env = { ...newEnv }; }
  const [w, a, b, c] = s;
  if (w === 'new') { if (js) { js.t ? js.t.close() : js.relay.close(); await F.settle(); } F.reset(); clock.timers = []; clock.now = b; secrets = randoms = adbs = 0; adbAsked.clear(); kind = a; said = []; js = make(); }
  else if (w === 'packet') js.relay.feed(Buffer.from(a, 'hex'));
  else if (w === 'stream') { if (!js.broken && !js.packets.push(Buffer.from(a, 'hex'))) { js.broken = true; say('broken'); } }
  else if (w === 'pass') await F.pass(a);
  else if (w === 'end') { js.t ? js.t.close() : js.relay.close(); }
  else if (w === 'started' || w === 'stopped') js.t[w]();
  else if (w === 'message') { const p = js.hub.phone; if (p) js.server.emit(`t:${a.t}`, a, p); }
  else if (w === 'act') js.t.act(a, b);
  else if (w === 'adb') { const fn = adbAsked.get(a); adbAsked.delete(a); if (fn) fn({ code: b, err: c, out: '' }); }
  else if (w !== 'nothing') F.step(s);
  await F.settle(); await F.settle();
  const want = { said: plain(said), view: w === 'end' ? undefined : js.view() };
  if (w === 'end') js = null;
  const got = await cpp.ask({ step: s, env: newEnv ? { peer: newEnv.peer, on: newEnv.on, cable: newEnv.cable } : undefined });
  // What a socket's destroyed for and what's said of it can swap places within one step; each one's own order can't.
  if (w === 'end') got.said = got.said.filter((x) => x[0] !== 'destroy' || want.said.some((y) => y.join() === x.join())); // a line that hadn't said who it is: Node's ends by its own timer
  const key = (l) => [l.filter((x) => x[0] !== 'destroy' && x[0] !== 'unlisten'), l.filter((x) => x[0] === 'destroy' || x[0] === 'unlisten').map((x) => x.join()).sort()];
  const A = JSON.stringify([key(want.said), want.view]), B = JSON.stringify([key(got.said), got.view]);
  if (A !== B) {
    let k = 0;
    while (A[k] === B[k]) k++;
    console.log(`FAIL tether, seed ${seed}, ${kind}, step ${trail.length}: ${JSON.stringify(trail.slice(-6)).slice(0, 1500)}\n js: …${A.slice(Math.max(0, k - 200), k + 500)}\nc++: …${B.slice(Math.max(0, k - 200), k + 500)}`);
    process.exit(1);
  }
  return want;
}

async function relayScene() {
  await step(['new', 'relay', int(1, 1e6)]);
  const conns = [];
  let stream = false;
  const send = async (p) => {
    const w = stream ? await step(['stream', p.toString('hex')]) : await step(['packet', p.toString('hex')]);
    look(w);
  };
  const look = (w) => { // what the phone's side knows of each connection from what came
    for (const [k, id, h, port] of w.said) if (k === 'tcp') { const c = conns.find((x) => !x.id && x.dst === h && x.dport === port); if (c) c.id = id; }
    for (const [k, hex] of w.said) {
      if (k !== 'out') continue;
      const p = Buffer.from(hex, 'hex');
      if (p[9] !== 6) continue;
      const c = conns.find((x) => x.sport === p.readUInt16BE(22) && x.dport === p.readUInt16BE(20) && ip(x.dst).equals(p.subarray(12, 16)));
      if (!c) continue;
      const f = p[33], n = p.length - 20 - (p[32] >> 4) * 4;
      if (f & RST) c.gone = true;
      c.got = (p.readUInt32BE(24) + n + (f & SYN ? 1 : 0) + (f & FIN ? 1 : 0)) >>> 0;
    }
  };
  for (let i = int(20, 110); i--;) {
    const c = conns.length && chance(0.85) ? pick(conns) : null, k = int(0, 99);
    if (!c || k < 8) {
      const n = { sport: chance(0.85) ? int(1024, 1040) : 7, dport: pick([80, 443, 22]), dst: pick(HOSTS), seq: pick([int(0, 1e9), 0xffffffff, 0xfffffff0]), ack: 0, win: pick([65535, 65535, 1000, 0, 5000]), id: 0 };
      const old = conns.findIndex((x) => x.sport === n.sport && x.dport === n.dport && x.dst === n.dst);
      if (old >= 0) conns.splice(old, 1);
      conns.push(n);
      await send(tcp(n, SYN, undefined, { opts: SYNOPTS() }));
      n.seq = (n.seq + 1) >>> 0;
    } else if (k < 40 && c.id) { // the network
      const w = pick(['open', 'open', 'data', 'data', 'data', 'data', 'over', 'close', 'waiting', 'drain']);
      if (w === 'close' && chance(0.5)) continue;
      look(await step(w === 'data' ? [w, c.id, data(pick([1, 5, 100, 1500, 9000, 65536])).toString('hex')] : w === 'waiting' ? [w, c.id, pick([0, 1000, 458752, 460000, 500000, 524288, 900000])] : w === 'close' ? [w, c.id, pick(['', 'ECONNRESET'])] : [w, c.id]));
    } else if (k < 52) await send(tcp(c, ACK, undefined, { ack: c.got === undefined ? c.ack : (c.ack = c.got), win: chance(0.2) ? (c.win = pick([0, 100, 65535])) : c.win }));
    else if (k < 68) {
      const d = data(pick([1, 40, 1400, 16000])), o = chance(0.15) ? { seq: c.seq - pick([1, 100]) } : chance(0.05) ? { seq: c.seq + 7 } : {};
      const f = ACK | PSH | (chance(0.1) ? FIN : 0);
      if (c.got !== undefined) c.ack = c.got;
      await send(tcp(c, f, d, o));
      if (o.seq === undefined) c.seq = (c.seq + d.length + (f & FIN ? 1 : 0)) >>> 0;
    } else if (k < 72) { if (c.got !== undefined) c.ack = c.got; await send(tcp(c, FIN | ACK)); c.seq = (c.seq + 1) >>> 0; }
    else if (k < 74) await send(tcp(c, pick([RST, RST | ACK])));
    else if (k < 77) await send(tcp(c, pick([SYN, SYN | ACK, FIN, 0, PSH]), data(int(0, 3))));
    else if (k < 85) {
      const q = data(int(0, 600)), b = Buffer.alloc(8 + q.length), dns = chance(0.3);
      b.writeUInt16BE(int(5000, 5004), 0); b.writeUInt16BE(dns ? 53 : pick([53, 123]), 2); b.writeUInt16BE(pick([b.length, b.length, b.length, 0, 8, 9999]), 4); q.copy(b, 8);
      await send(packet(17, PHONE, dns ? '10.215.173.2' : pick(HOSTS), b));
    } else if (k < 90) { const ids = [...N.grams.keys()]; if (ids.length) await step(['gram', pick(ids), data(int(0, 1501)).toString('hex')]); }
    else if (k < 95) look(await step(['pass', pick([1, 999, 5000, 10000, 20000, 61000, 61000, 1860000])]));
    else if (!stream) { // what isn't right
      const o = pick([{ off: 4 }, { off: 15 }, { ip: { frag: 0x2000 } }, { ip: { frag: 5 } }, { ip: { total: 30 } }, { ip: { total: 60000 } }, { ip: { total: 10 } }, { ip: { head: 24 } }, { ip: { head: 60 } }, { ip: { version: 6 } }]);
      let p = tcp(c, ACK, data(int(0, 9)), o);
      if (chance(0.2)) p = p.subarray(0, int(0, p.length)); // shorter than it says
      if (chance(0.1)) p[9] = 1;
      await send(p);
    } else if (chance(0.3)) { // the stream in pieces, or broken
      const p = Buffer.concat([tcp(c, ACK), tcp(c, ACK)]), at = int(1, p.length - 1);
      look(await step(['stream', p.subarray(0, at).toString('hex')]));
      look(await step(['stream', p.subarray(at).toString('hex')]));
      if (chance(0.1)) { await step(['stream', pick(['60', '4500000a', '4500ffff']).padEnd(48, '0')]); break; }
    }
    if (!stream && chance(0.02)) stream = true;
  }
  await step(['end']);
}

async function many() { // more than it takes: the oldest UDP goes, then new ones are refused
  await step(['new', 'relay', 5]);
  const u = (n) => { const b = Buffer.alloc(9); b.writeUInt16BE(1000 + n, 0); b.writeUInt16BE(9, 2); b.writeUInt16BE(9, 4); return packet(17, PHONE, '1.1.1.1', b).toString('hex'); };
  for (let i = 0; i < 3; i++) await step(['packet', u(i)]);
  await step(['pass', 5]);
  await step(['packet', u(0)]);
  for (let i = 0; i < 2050; i++) await step(['packet', tcp({ sport: 3000 + i, dport: 80, dst: '1.2.3.4', seq: 1, ack: 0, win: 100 }, SYN).toString('hex')]);
  await step(['packet', u(7)]);
  await step(['end']);
}

async function tetherScene() {
  const peer = { id: 'p1', name: 'Pixel' };
  let e = { peer, on: chance(0.7), cable: chance(0.7) ? 'S1' : '' };
  await step(['new', 'tether', int(1, 1e6) + 1e6], e);
  if (chance(0.95)) await step(['started']);
  let token = '';
  const lines = [];
  const look = (w) => {
    for (const x of w.said) {
      if (x[0] === 'say' && x[1].on) token = x[1].token;
      if (x[0] === 'write') { const l = lines.find((y) => y.id === x[1]); if (l) l.last = Buffer.from(x[2], 'hex').toString('latin1'); }
    }
  };
  for (let i = int(15, 70); i--;) {
    if (js.t.busy && !js.t.server) break; // stopped while adb worked: today's then offers a port that nothing's behind, ours starts again
    const k = int(0, 99);
    if (k < 22) look(await step(['message', { t: 'tether.state', can: chance(0.92) ? true : pick([false, 1, undefined]), state: pick(['off', 'off', 'ask', 'starting', 'on', 'on', 'error', 'what', 5]), why: pick([undefined, 'no permission', 'é'.repeat(300), 7]) }]));
    else if (k < 25) look(await step(['message', { t: 'tether.set', on: pick([false, true, 0, 'yes']) }]));
    else if (k < 32) look(await step(['act', pick(['set', 'set', 'set', 'what']), { on: pick([true, true, false, 1, '']) }]));
    else if (k < 38) { e = { peer: env.peer, on: env.on, cable: pick(['S1', 'S1', 'S2', '']) }; await step(['nothing'], e); }
    else if (k < 40) { await step(['stopped']); await step(['nothing'], { peer: chance(0.5) ? peer : null, on: env.on, cable: env.cable }); }
    else if (k < 43) { if (!env.peer) await step(['nothing'], { peer, on: env.on, cable: env.cable }); await step(['started']); }
    else if (k < 58) { const id = [...adbAsked.keys()][0]; if (id) look(await step(chance(0.8) ? ['adb', id, 0, ''] : ['adb', id, 1, pick(['', 'error: in use\nmore'])])); }
    else if (k < 64) look(await step(['pass', pick([100, 3000, 3000, 5000, 10000])]));
    else if (k < 72) { if (N.server) { await step(['accept']); lines.push({ id: N.next, step: 0 }); } }
    else if (lines.length) {
      const l = pick(lines);
      if (k < 90) {
        let t;
        if (l.step === 2) t = tcp({ sport: 2000, dport: 80, dst: '1.2.3.4', seq: 5, ack: 0, win: 100 }, SYN);
        else if (l.step === 0) { l.nonce = String(int(0, 9)).repeat(pick([32, 32, 32, 64, 31, 65])); t = pick([`TDT1 ${l.nonce}\n`, `TDT1 ${l.nonce}\n`, `TDT1 ${l.nonce}\r\n`, `TDT1 ${l.nonce}`, `TDT2 ${l.nonce}\n`, 'x'.repeat(511), 'x'.repeat(513), '\n']); if (t.startsWith('TDT1') && t.endsWith('\n')) l.step = 1; } else {
          const p = mac(token || 'x', `p${(l.last || '').trim().split(' ')[1]}`);
          t = pick([`${p}\n`, `${p}\n`, ` ${p}\n`, `${p}\n${tcp({ sport: 2000, dport: 80, dst: '1.2.3.4', seq: 5, ack: 0, win: 100 }, SYN).toString('latin1')}`, `${'0'.repeat(64)}\n`, `${p.slice(1)}\n`, 'half']);
          if (t.includes(p)) l.step = 2;
        }
        if (l.step === 2 && chance(0.1)) t = Buffer.from('60'.repeat(30), 'hex');
        look(await step(['data', l.id, Buffer.from(t, 'latin1').toString('hex')]));
      } else if (k < 95) look(await step(['over', l.id]));
      else look(await step(['close', l.id, pick(['', 'ECONNRESET'])]));
    }
  }
  if (chance(0.3)) N.refuse = '';
  await step(['end']);
}

// ---- for real: the program's own thread, sockets and adb's port, a small TCP of the phone's here ----
async function forReal() {
  crypto.randomBytes = bytes;
  const site = real.createServer.call(net, (c) => { let n = 0; c.on('data', (d) => { n += d.length; if (n >= 300000) c.end(data(500000)); }); c.on('error', () => {}); });
  await new Promise((ok) => site.listen(0, '127.0.0.1', ok));
  const child = cp.spawn(bin, ['1500'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '', s = null, done = null;
  const over = new Promise((ok) => child.on('close', ok));
  const web = { sport: 4000, dport: site.address().port, dst: '127.0.0.1', seq: 100, ack: 0, win: 65535 }, off = { ...web, sport: 4001, dport: 1 };
  const got = [];
  let refused = false, sent = 0, acked = 0, fin = false;
  const more = () => { while (sent < 300000 && sent - acked < 60000) { const b = data(10000); s.write(tcp({ ...web, seq: 101 + sent }, ACK | PSH, b)); sent += b.length; } };
  const packets = new R.Packets((p) => {
    const port = p.readUInt16BE(22), f = p[33], seq = p.readUInt32BE(24), body = p.subarray(20 + (p[32] >> 4) * 4);
    if (port === 4001) { refused = (f & RST) !== 0; return; }
    acked = Math.max(acked, p.readUInt32BE(28) - 101);
    if (f & SYN) { web.ack = seq + 1; s.write(tcp({ ...web, seq: 101 }, ACK)); more(); return; }
    if (body.length) { got.push(Buffer.from(body)); web.ack = (web.ack + body.length) >>> 0; }
    if (f & FIN) { web.ack = (web.ack + 1) >>> 0; fin = true; }
    if (body.length || f & FIN) s.write(tcp({ ...web, seq: 101 + sent }, ACK | (f & FIN ? FIN : 0)));
    more();
  });
  child.stdout.on('data', (d) => {
    out += d;
    const l = out.split('\n').find((x) => x.startsWith('{"port"'));
    if (!l || s) return;
    const { port, token } = JSON.parse(l);
    s = real.connect.call(net, Number(port), '127.0.0.1');
    s.on('error', () => {});
    let buf = Buffer.alloc(0), step = 0;
    s.on('connect', () => s.write(`TDT1 ${'a'.repeat(32)}\n`));
    s.on('data', (b) => {
      if (step === 1) return packets.push(b);
      buf = Buffer.concat([buf, b]);
      const at = buf.indexOf('\n');
      if (at < 0) return;
      const [m, ours] = buf.subarray(0, at).toString().split(' ');
      if (m !== mac(token, `r${'a'.repeat(32)}`)) { console.log('FAIL tether: the wrong proof'); process.exit(1); }
      step = 1;
      s.write(`${mac(token, `p${ours}`)}\n`);
      s.write(tcp(web, SYN, undefined, { opts: Buffer.from([2, 4, 0x3f, 0xd8]) }));
      s.write(tcp(off, SYN));
    });
  });
  await over;
  site.close();
  const body = Buffer.concat(got), v = JSON.parse(out.trim().split('\n').filter((x) => x.startsWith('{"can"')).pop() || '{}');
  if (!body.equals(data(500000)) || !refused || !fin || v.state !== 'on' || !(v.up > 300000) || !(v.down > 500000)) {
    console.log(`FAIL tether, for real: ${body.length} of 500000, sent ${sent}, acked ${acked}, refused ${refused}, fin ${fin}\n${out.slice(0, 1500)}`);
    process.exit(1);
  }
}

(async () => {
  cpp = F.program(bin, 'tether', seed);
  const n = Number(count);
  for (let i = 0; i < n; i++) { trail = []; await (i % 2 ? tetherScene() : relayScene()); }
  trail = [];
  await many();
  cpp.end();
  await forReal();
  console.log(`tether: ${n} scenes the same, and once for real`);
  process.exit(0);
})();
