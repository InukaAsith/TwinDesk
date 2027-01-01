// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ input lane against shared/inputlane.js: a made-up device sends the same packets and messages to both, some
// lost, twice or in the wrong order, and what they move, press and send has to be the same.
// node engine/test/lane.js <program> [seed]
'use strict';

const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const dgram = require('dgram');
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('../../../shared/inputlane.js');
const [program, seed0 = String(Date.now() % 1e6)] = process.argv.slice(2);
const log = console.log;
console.log = (...a) => { if (!/^\[lane\]/.test(String(a[0]))) log(...a); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, fn, ms = 8000) => {
  for (const end = Date.now() + ms; !fn();) { if (Date.now() > end) throw new Error(`never ${what}`); await sleep(2); }
};
const random = (n) => () => ((n = (n * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);

class Cpp {
  constructor(env) {
    this.log = []; this.err = '';
    this.p = cp.spawn(program, [], { env: { ...process.env, ...env } });
    this.p.stdin.on('error', () => {});
    this.p.stderr.on('data', (d) => { this.err += d; });
    this.exit = new Promise((ok) => this.p.on('exit', (c, s) => { this.gone = s || c; ok(this.gone); }));
    require('readline').createInterface({ input: this.p.stdout }).on('line', (l) => this.log.push(JSON.parse(l)));
  }
  op(op, more) { this.p.stdin.write(`${JSON.stringify({ op, ...more })}\n`); }
  async end() { this.p.stdin.end(); const c = await Promise.race([this.exit, sleep(8000)]); this.p.kill('SIGKILL'); assert.strictEqual(c, 0, `it ended with ${c}: ${this.err.slice(-3000)}`); }
}

// Today's, behind the same words (lane.cpp).
class Js {
  constructor() {
    this.log = []; this.lanes = {}; this.partner = ''; this.route = 0; this.speed = 1; this.queue = Promise.resolve();
    const say = (...x) => this.log.push(JSON.parse(JSON.stringify(x)));
    this.say = say;
    this.pool = new L.LanePool();
    this.wss = (m) => say('wss', m);
    this.mesh = new L.LaneMesh({
      lane: (id) => (this.lanes[id] && this.lanes[id].started && !this.ble ? this.lanes[id] : null),
      il: (id) => this.lanes[id] || null,
      partner: () => this.partner, route: () => this.route,
      move: (dx, dy, id) => say('move', id, dx * this.speed, dy * this.speed),
      deliver: (m, id) => say('deliver', id, m),
    });
  }
  ears(id) { for (const t of ['up', 'down']) this.lanes[id].on(t, () => this.say(t, id)); this.lanes[id].on('pad', (n, b) => this.say('pad', id, n, ...b)); }
  op(op, more) { this.queue = this.queue.then(() => this.run(op, more || {})); }
  async run(op, m) {
    const { mesh, say } = this, l = this.lanes[m.id];
    if (op === 'new') { this.lanes[m.id] = new L.InputLane(); await this.lanes[m.id].bind(); this.ears(m.id); }
    else if (op === 'hello') say('hello', l.helloField());
    else if (op === 'offer') {
      await until('a lane ready', () => L.laneOff() || (this.pool.spare && this.pool.spare.port));
      const ctx = {}, f = this.pool.offer(ctx, m.il, m.ip);
      if (f) { this.lanes[m.id] = ctx.ilLane; this.ears(m.id); mesh.attach(m.id); }
      say('offer', f);
    } else if (op === 'accept') { say('accept', l.accept(m.il, m.ip)); mesh.attach(m.id); }
    else if (op === 'stop') l.stop();
    else if (op === 'close') { l.close(); delete this.lanes[m.id]; }
    else if (op === 'tcp') L.setLaneProtocol(m.on ? 'tcp' : 'udp');
    else if (op === 'ble') this.ble = m.on;
    else if (op === 'take') { this.partner = m.id; this.route = m.route; this.speed = m.speed || 1; mesh.take(m.id, m.route); }
    else if (op === 'home') { this.route = 0; this.partner = ''; }
    else if (op === 'wire') say('wired', mesh.wire(m.m, m.id));
    else if (op === 'drive') { this.partner = m.id; mesh.drive.reset(m.route); }
    else if (op === 'idle') { mesh.drive.idle(); this.partner = ''; }
    else if (op === 'move') { if (!mesh.drive.move(m.dx, m.dy, this.wss)) say('plain'); }
    else if (op === 'event') mesh.drive.event(m.m, this.wss);
    else if (op === 'pad') say('padSent', l.sendPad(m.n, Buffer.from(m.b)));
    else if (op === 'active') mesh.active(m.on);
    else if (op === 'sync') say('sync', m.n, mesh.rtt() !== null, mesh.drive.quiet);
  }
  async end() { await this.queue; for (const l of Object.values(this.lanes)) l.close(); this.pool.close(); }
}

// The other device's end of the lane, packet by packet.
class Peer {
  async open() {
    this.sock = dgram.createSocket('udp4'); this.moves = []; this.events = new Map(); this.pongs = 0; this.pings = 0; this.seq = 0; this.waits = []; this.types = []; this.pads = [];
    await new Promise((ok) => this.sock.bind(0, '127.0.0.1', ok));
    this.port = this.sock.address().port;
    this.sock.on('message', (p) => {
      const m = this.keys && L.open(this.keys.rx, p);
      if (!m) return;
      if (m.type === L.TYPE.PING) { this.pings++; if (!this.mute) this.send(L.TYPE.PONG, Buffer.from(m.body)); }
      if (m.type === L.TYPE.PONG) { this.pongs = Number(m.body.readBigUInt64LE()); }
      if (m.type === L.TYPE.MOVE) this.moves.push({ ...L.decodeMove(m.body) });
      if (m.type === L.TYPE.PAD) this.pads.push([...m.body]);
      if (m.type === L.TYPE.EVENTS) for (const e of L.decodeEvents(m.body)) { if (this.events.has(e.es)) assert.deepStrictEqual(this.events.get(e.es), e); this.events.set(e.es, e); }
    });
    return this;
  }
  start(key, role, port) { this.keys = L.deriveKeys(key, role); this.to = port; this.seq = 0; this.moves = []; this.events.clear(); }
  pack(type, body) { return L.seal(this.keys.tx, type, ++this.seq, body); }
  put(pkt) { this.sock.send(pkt, this.to, '127.0.0.1'); }
  send(type, body) { this.put(this.pack(type, body)); }
  async through() { // everything sent before this has arrived
    const n = this.asked = (this.asked || 0) + 1, b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(n));
    this.send(L.TYPE.PING, b);
    await until('a pong', () => this.pongs >= n);
  }
}

class Side {
  constructor(kind, env) { this.name = kind; this.d = kind === 'js' ? new Js() : new Cpp(env); this.peers = {}; this.n = 0; }
  op(op, more) { this.d.op(op, more); }
  async ask(op, more) { const at = this.d.log.length; this.op(op, more); let x; await until(`an answer to ${op}: ${this.d.err || ''}`, () => (x = this.d.log.slice(at).find((l) => l[0] === (op === 'wire' ? 'wired' : op)))); return x[1]; }
  async sync(id) { if (id) await this.peers[id].through(); const n = ++this.n; this.op('sync', { n }); let x; await until(`in step: ${this.d.err || ''}`, () => (x = this.d.log.find((l) => l[0] === 'sync' && l[1] === n))); return x; }
  async up(id, host) { // a session: we host it, or are the guest
    const p = this.peers[id] = this.peers[id] || await new Peer().open(), was = this.d.log.length;
    if (host) {
      const f = await this.ask('offer', { id, il: { v: 1, port: p.port }, ip: '127.0.0.1' });
      assert.ok(f.v === 1 && /^[0-9a-f]{64}$/.test(f.key));
      p.start(f.key, 'guest', f.port);
    } else {
      this.op('new', { id });
      await this.again(id);
    }
    await until('up', () => this.d.log.slice(was).some((l) => l[0] === 'up' && l[1] === id));
    return p;
  }
  async again(id) {
    const f = await this.ask('hello', { id }), p = this.peers[id], key = crypto.randomBytes(32).toString('hex');
    p.start(key, 'host', f.port);
    assert.strictEqual(await this.ask('accept', { id, il: { v: 1, port: String(p.port), key }, ip: '::ffff:127.0.0.1' }), true);
  }
  // What it did, with where each device had moved the pointer at each click and key, and in the end. Not each move:
  // tdfast has a thread of its own, so some that come close together go as one, as in the helpers.
  said() {
    const out = [], at = {};
    for (const [t, ...x] of this.d.log) {
      if (t === 'move') { const p = at[x[0]] = at[x[0]] || [0, 0]; p[0] += x[1]; p[1] += x[2]; }
      else if (t === 'deliver') out.push([t, ...x, [...(at[x[0]] || [0, 0])]]);
      else if (!['sync', 'offer', 'hello', 'up'].includes(t)) out.push([t, ...x]);
    }
    return [...out, at];
  }
  async end() { await this.d.end(); for (const p of Object.values(this.peers)) p.sock.close(); }
}

// Different on purpose: the C++ one's keys and scrolls say which key or click they wait for (`ka`, lane.h EventOrder), which an
// older version doesn't read. Looked at here, then taken out: all the rest has to be the same.
const HELD = /^(Shift|Control|Alt|Meta|OS|Fn|CapsLock|$)/;
function lanesOfTheirOwn(name, said) {
  let last = 0, route = null;
  const look = (m) => {
    if (!m || typeof m !== 'object') return;
    if (Array.isArray(m)) return m.forEach(look);
    if (/^k\.(md|mu|wh|kd|ku|ge|mod)$/.test(m.t) && Number.isInteger(m.es) && Number.isInteger(m.route)) {
      if (m.route !== route || m.es <= last) last = 0, route = m.route;
      const key = m.t === 'k.kd' || m.t === 'k.ku', free = m.t === 'k.wh' || (key && !HELD.test(m.code || ''));
      if (m.ka !== (free && last ? last : undefined)) throw new Error(`${name}: ${JSON.stringify(m)} waits for ${m.ka}, not ${last}`);
      if (key || m.t === 'k.md' || m.t === 'k.mu') last = m.es;
      delete m.ka;
    }
    Object.values(m).forEach(look);
  };
  said[0].filter((x) => x[0] === 'wss').forEach(look);
  const drop = (m) => { if (m && typeof m === 'object') { if ('ka' in m) delete m.ka; Object.values(m).forEach(drop); } };
  drop(said);
}

// Both do the same thing at the same time.
async function both(name, scene, env) {
  const said = await Promise.all(['js', 'cpp'].map(async (k) => {
    const s = new Side(k, env);
    try { const more = await scene(s); await s.sync(); const said = s.said(); await s.end(); return [said, more]; } catch (e) { s.d.p && s.d.p.kill('SIGKILL'); e.message = `${name}, ${k}: ${e.message}\n${s.d.err || ''}`; throw e; }
  }));
  lanesOfTheirOwn(name, said[1]);
  const [js, cpp] = said.map(([l, more]) => [...l, more]), at = js.findIndex((x, k) => !require('util').isDeepStrictEqual(x, cpp[k]));
  if (at >= 0 || js.length !== cpp.length) throw new Error(`${name}: not the same\n  js  ${JSON.stringify(js.slice(at < 0 ? -3 : Math.max(0, at - 4), at + 4))}\n  c++ ${JSON.stringify(cpp.slice(at < 0 ? -3 : Math.max(0, at - 4), at + 4))}`);
  return said[0];
}

const TYPES = ['k.md', 'k.mu', 'k.wh', 'k.kd', 'k.ku', 'k.ge', 'k.mod'];

// We're driven: a device that crosses, moves, clicks and types over a line that loses, repeats and reorders.
function script(seed) {
  const r = random(seed), pick = (l) => l[Math.floor(r() * l.length)], steps = [];
  let route = 0, es = 0, t;
  const evs = [];
  for (let c = 0; c < 3; c++) {
    route += 1 + Math.floor(r() * 3);
    t = new L.MoveTotals(); t.reset(route); t.es = es;
    let late = r() < 0.5 ? 2 : 0; // its kvm.take comes after a few of the lane's packets
    if (!late) steps.push(['take', route]);
    const wss = [], air = []; // the session keeps the order; the air doesn't
    for (let k = 0; k < 25; k++) {
      if (late && k === late) { steps.push(['take', route]); for (const m of wss.splice(0)) steps.push(['wire', m]); late = 0; }
      if (r() < 0.65) {
        const s = t.add(Math.floor(r() * 41) - 20, (Math.floor(r() * 41) - 20) / 4);
        if (r() < 0.75) air.push(['move', s]);
        if (r() < 0.1) air.push(['move', s]);
      } else {
        const s = t.current(), m = { t: pick(TYPES), n: ++es, es, route, mn: s.mn, mc: [s.cx, s.cy] };
        t.es = es;
        evs.push(m); wss.push(m);
        if (r() < 0.7) air.push(['events', evs.slice(-4)]);
      }
      if (r() < 0.15 && air.length > 1) air.push(air.shift());
      while (air.length > 2) steps.push(air.shift());
      if (!late) while (wss.length && r() < 0.6) steps.push(['wire', wss.shift()]);
      if (r() < 0.05) steps.push(['junk', Math.floor(r() * 6)]);
      if (r() < 0.04 && !late && !wss.length) steps.push(['wire', { t: 'k.mm', dx: 0, dy: 0, route, mn: t.mn, mc: [t.cx, t.cy] }]);
    }
    if (late) steps.push(['take', route]);
    steps.push(...air, ...wss.map((m) => ['wire', m]), ['move', t.current()], ['sync']);
  }
  return steps;
}

async function driven(s, seed, host) {
  const p = await s.up('A', host);
  for (const [what, x] of script(seed)) {
    if (what === 'take') { await p.through(); s.op('take', { id: 'A', route: x }); await s.sync('A'); }
    else if (what === 'wire') { await s.sync('A'); await s.ask('wire', { id: 'A', m: x }); }
    else if (what === 'move') p.send(L.TYPE.MOVE, L.encodeMove(x));
    else if (what === 'events') p.send(L.TYPE.EVENTS, L.encodeEvents(x.map(({ es, ...m }) => ({ es, json: Buffer.from(JSON.stringify(m)) }))));
    else if (what === 'sync') await s.sync('A');
    else { // not ours, broken, or no sense in it
      const good = p.pack(L.TYPE.MOVE, L.encodeMove({ route: 1, mn: 1e6, es: 0, cx: 1e6, cy: 1e6 }));
      const events = (json, n = 1, len = json.length) => { const h = Buffer.alloc(7); h[0] = n; h.writeUInt32LE(9999, 1); h.writeUInt16LE(len, 5); return Buffer.concat([h, Buffer.from(json)]); };
      if (x === 0) { good[30] ^= 1; p.put(good); }
      else if (x === 1) p.put(crypto.randomBytes(56));
      else if (x === 2) p.send(L.TYPE.MOVE, L.encodeMove({ route: 1, mn: 1e6, es: 0, cx: NaN, cy: Infinity }));
      else if (x === 3) { p.send(L.TYPE.EVENTS, events('{"t":"k.kd"', 1)); p.send(L.TYPE.EVENTS, events('[1]')); p.send(L.TYPE.EVENTS, events('{"t":5}')); }
      else if (x === 4) p.send(L.TYPE.EVENTS, events('{"t":"k.kd"}', 200, 60000));
      else p.send(77, Buffer.alloc(40));
    }
  }
  await s.sync('A');
}

async function drives(s, seed) {
  const r = random(seed), a = await s.up('A', true), b = await s.up('B', false), ends = [];
  let route = 0;
  for (const id of ['A', 'B', 'A']) {
    const p = s.peers[id];
    s.op('drive', { id, route: ++route }); s.op('active', { on: true });
    for (let k = 0; k < 40; k++) {
      if (r() < 0.7) s.op('move', { dx: Math.floor(r() * 9) - 4 + 0.5, dy: Math.floor(r() * 9) - 4 });
      else s.op('event', { m: { t: TYPES[Math.floor(r() * 7)], code: `Key${k}`, é: '"\\' } });
      if (r() < 0.1) await sleep(4);
    }
    s.op('move', { dx: 1, dy: 1 });
    await s.sync(id);
    const last = s.d.log.filter((l) => l[0] === 'wss').pop()[1];
    await until('the last event there', () => p.events.has(last.es));
    await sleep(60);
    // Different on purpose too: a move waits for the last click only, not for keys and scrolls.
    const m = { ...p.moves[p.moves.length - 1] }, click = Math.max(0, ...[...p.events].filter(([es, e]) => es <= last.es && (e.t === 'k.md' || e.t === 'k.mu')).map(([es]) => es));
    assert.strictEqual(m.es, s.name === 'cpp' ? click : last.es, 'what the last move waits for');
    ends.push([id, { ...m, es: click }]);
    if (r() < 0.5) s.op('idle');
  }
  s.op('idle');
  s.op('move', { dx: 5, dy: 5 }); // nobody
  s.op('event', { m: { t: 'k.kd', code: 'KeyZ' } });
  await s.sync();
  return [ends, [...a.events], [...b.events]];
}

(async () => {
  const seed = Number(seed0) || 1;
  // Side by side, each on a few sockets of its own.
  const scenes = [];
  for (let k = 0; k < 24; k++) scenes.push(() => both(`driven, seed ${seed + k}`, (s) => driven(s, seed + k, k % 2)));
  for (let k = 0; k < 6; k++) scenes.push(() => both(`drives, seed ${seed + k}`, (s) => drives(s, seed + k)));

  scenes.push(() => both('what isn\'t an offer', async (s) => {
    const key = 'ab'.repeat(32), out = [];
    s.op('new', { id: 'A' });
    for (const il of [null, 5, [], {}, { v: 2, port: 9 }, { v: '1', port: 9 }, { v: 1 }, { v: 1, port: 0 }, { v: 1, port: 65536 }, { v: 1, port: -4 }, { v: 1, port: 9.5 }, { v: 1, port: 'x' }, { v: 1, port: '99999' }]) {
      out.push(await s.ask('offer', { id: 'A', il, ip: '127.0.0.1' }), await s.ask('accept', { id: 'A', il: il && { ...il, key }, ip: '127.0.0.1' }));
    }
    for (const k of [undefined, 5, 'ab', key.toUpperCase(), `${key}0`, 'zz'.repeat(32)]) out.push(await s.ask('accept', { id: 'A', il: { v: 1, port: 9, key: k }, ip: '127.0.0.1' }));
    for (const ip of ['', 'nobody', '1.2.3', '1.2.3.4.5']) out.push(await s.ask('offer', { id: 'A', il: { v: 1, port: 9 }, ip }), await s.ask('accept', { id: 'A', il: { v: 1, port: 9, key }, ip }));
    assert.ok(out.every((x) => !x), JSON.stringify(out));
    s.op('move', { dx: 1, dy: 1 });
    return out;
  }));

  scenes.push(() => both('the lane goes down and comes back while we drive', async (s) => {
    const p = await s.up('A', true);
    s.op('drive', { id: 'A', route: 4 }); s.op('active', { on: true });
    s.op('move', { dx: 3, dy: 0 });
    await until('a move there', () => p.moves.length);
    p.mute = true;
    await until('down', () => s.d.log.some((l) => l[0] === 'down'));
    s.op('move', { dx: 4, dy: 1 });
    s.op('event', { m: { t: 'k.md', b: 0 } });
    assert.strictEqual((await s.sync())[3], false);
    p.mute = false;
    await until('up again', () => s.d.log.filter((l) => l[0] === 'up').length === 2);
    s.op('move', { dx: 5, dy: 1 });
    await until('it all there', () => p.moves.some((m) => m.cx === 12));
    return p.moves[p.moves.length - 1];
  }));

  scenes.push(() => both('a shared controller, both ways', async (s) => {
    const p = await s.up('A', true), state = (n) => { const b = crypto.createHash('sha256').update(String(n)).digest().subarray(0, 12); return [...b]; };
    for (const n of [1, 2, 4294967295]) s.op('pad', { id: 'A', n, b: state(n) });
    for (const b of [[], state(1).slice(1), [...state(1), 0]]) s.op('pad', { id: 'A', n: 5, b }); // not a state
    await until('them there', () => p.pads.length === 3);
    for (const n of [7, 6, 0, 4294967295]) { const b = Buffer.alloc(16); b.writeUInt32LE(n); Buffer.from(state(n)).copy(b, 4); p.send(L.TYPE.PAD, b); await s.sync('A'); }
    for (const size of [0, 4, 15, 17]) p.send(L.TYPE.PAD, Buffer.alloc(size, 1));
    await s.sync('A');
    s.op('stop', { id: 'A' }); s.op('pad', { id: 'A', n: 9, b: state(9) }); await s.sync(); // no session
    return p.pads;
  }));

  scenes.push(() => both('a new session starts again at 1', async (s) => {
    const p = await s.up('A', false);
    for (const route of [3, 4]) {
      s.op('take', { id: 'A', route });
      await s.sync('A');
      p.send(L.TYPE.MOVE, L.encodeMove({ route, mn: 1, es: 0, cx: route, cy: 1 }));
      await s.ask('wire', { id: 'A', m: { t: 'k.kd', code: 'KeyA', es: 1, route, mn: 1, mc: [route, 1] } });
      await s.sync('A');
      s.op('stop', { id: 'A' });
      await s.ask('wire', { id: 'A', m: { t: 'k.kd', es: 2, route } }); // no lane: as always
      if (route === 3) { const n = s.d.log.filter((l) => l[0] === 'up').length; await s.again('A'); await until('up', () => s.d.log.filter((l) => l[0] === 'up').length > n); }
    }
  }));

  scenes.push(() => both('a number that never comes', async (s) => {
    await s.up('A', false);
    s.op('take', { id: 'A', route: 1 });
    for (let es = 2; es <= 4100; es++) s.op('wire', { id: 'A', m: { t: 'k.kd', es } });
    for (const es of [1, 4101, -1, 1.5, 4103, 4102]) s.op('wire', { id: 'A', m: { t: 'k.ku', es } });
    for (const mc of [null, [1], [1, 'x'], ['1', 2]]) s.op('wire', { id: 'A', m: { t: 'k.mm', route: 1, mn: 9, mc } });
    await s.sync('A');
  }));

  scenes.push(() => both('two devices, and Bluetooth', async (s) => {
    const a = await s.up('A', true), b = await s.up('B', true);
    s.op('take', { id: 'B', route: 2 });
    await s.sync('B');
    a.send(L.TYPE.MOVE, L.encodeMove({ route: 2, mn: 1, es: 0, cx: 50, cy: 50 })); // not who drives us
    b.send(L.TYPE.MOVE, L.encodeMove({ route: 2, mn: 1, es: 0, cx: 7, cy: 8 }));
    await s.sync('A'); await s.sync('B');
    s.op('home');
    s.op('ble', { on: true });
    s.op('drive', { id: 'A', route: 3 });
    s.op('move', { dx: 1, dy: 1 });
    s.op('event', { m: { t: 'k.md' } });
    s.op('close', { id: 'B' });
    await s.sync('A');
  }));

  scenes.push(() => both('a move on the session ahead of its kvm.take', async (s) => {
    await s.up('A', false);
    for (const [route, mn, x] of [[2, 3, 30], [2, 2, 20], [1, 9, 90]]) await s.ask('wire', { id: 'A', m: { t: 'k.mm', dx: 1, dy: 0, route, mn, mc: [x, 1] } });
    s.op('take', { id: 'A', route: 2 });
    await s.ask('wire', { id: 'A', m: { t: 'k.md', es: 1, route: 2, mn: 3, mc: [30, 1] } });
    await s.sync('A');
  }));

  scenes.push(() => both('faster', async (s) => {
    const p = await s.up('A', true);
    s.op('take', { id: 'A', route: 1, speed: 2.5 });
    await s.sync('A');
    p.send(L.TYPE.MOVE, L.encodeMove({ route: 1, mn: 1, es: 0, cx: 4, cy: -2 }));
    await s.ask('wire', { id: 'A', m: { t: 'k.md', es: 1, route: 1, mn: 2, mc: [6, -2] } });
    await s.sync('A');
  }));

  // Only the C++ one does these (tdfast does in the helpers).
  scenes.push(async () => {
    const s = new Side('cpp'), p = await s.up('A', true);
    const move = (mn, cx) => p.send(L.TYPE.MOVE, L.encodeMove({ route: 1, mn, es: 0, cx, cy: 0 }));
    const x = async () => { await s.sync('A'); return (s.said().pop().A || [0])[0]; };
    s.op('take', { id: 'A', route: 1 });
    s.op('hold', { on: true });
    await s.sync();
    move(1, 3); move(2, 8);
    assert.strictEqual(await x(), 0, 'held');
    s.op('hold', { on: false });
    assert.strictEqual(await x(), 8, 'then all of it');
    s.op('home');
    await s.sync();
    move(3, 20);
    assert.strictEqual(await x(), 8, 'home: nothing more moves here');
    await s.end();
  });

  // No lane where it's switched off.
  scenes.push(async () => {
    const s = new Side('cpp', { TWINDESK_NO_IL: '1' });
    s.op('new', { id: 'A' });
    assert.strictEqual(await s.ask('hello', { id: 'A' }), null);
    assert.strictEqual(await s.ask('offer', { id: 'A', il: { v: 1, port: 9 }, ip: '127.0.0.1' }), null);
    await s.end();
    const t = new Side('cpp');
    t.op('new', { id: 'A' });
    t.op('tcp', { on: true });
    assert.strictEqual(await t.ask('hello', { id: 'A' }), null);
    assert.strictEqual(await t.ask('accept', { id: 'A', il: { v: 1, port: 9, key: 'ab'.repeat(32) }, ip: '127.0.0.1' }), false);
    await t.end();
  });

  // In hello and welcome, with the C++ link and server; and with a guest that has none.
  scenes.push(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tdlane-'));
    try {
      cp.execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '30', '-subj', '/CN=MacShare', '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`], { stdio: 'ignore' });
      const fp = new crypto.X509Certificate(fs.readFileSync(`${dir}/cert.pem`)).fingerprint256.replace(/:/g, '').toLowerCase();
      for (const il of ['il', 'none']) {
        const p = await new Promise((ok) => cp.execFile(program, [dir, fp, il], (e, out, err) => ok({ e, out, err })));
        assert.ok(!p.e, `a session (${il}): ${p.out}${p.err}`);
        assert.strictEqual(p.out, il === 'il' ? '["guest down"]\n["session",0]\n' : '["session",0]\n');
      }
    } finally { fs.rmSync(dir, { recursive: true }); }
  });

  const n = scenes.length;
  await Promise.all([1, 2, 3, 4].map(async () => { while (scenes.length) await scenes.shift()(); }));
  log(`lane: ${n} scenes the same, seed ${seed}`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
