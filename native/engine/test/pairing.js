// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ pairing against the JavaScript one it's a rewrite of: the same made-up conversations to both,
// every answer, event and saved file compared. node engine/test/pairing.js <program> [conversations] [seed] [mesh]
'use strict';

const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '../../..');
const [program, count = '300', seed0 = String(process.pid), mesh = ''] = process.argv.slice(2);
console.log = ((log) => (m, ...a) => { if (!/^\[pairing\]/.test(m)) log(m, ...a); })(console.log);

let dir = '';
const load = Module._load;
Module._load = function (n, ...r) { return n === 'electron' ? { app: { getPath: () => dir } } : load.call(this, n, ...r); };
const P = require(path.join(ROOT, 'shared/protocol.js'));
const { unauthRoute } = require(path.join(ROOT, 'shared/reclaim.js'));
const Tail = require(path.join(ROOT, 'shared/tailnet.js')), Lan = require(path.join(ROOT, 'shared/lanaddrs.js')), Relay = require(path.join(ROOT, 'shared/relay.js')), Ports = require(path.join(ROOT, 'shared/ports.js'));
Tail.mine = Lan.mine = Relay.welcome = () => undefined;

class World {
  constructor(d, sys) {
    this.dir = d; this.sys = sys; this.time = 1700000000000; this.randoms = 0; this.timers = []; this.seq = 0; this.clients = new Map(); this.waiting = []; this.log = [];
    this.busy = this.keep = this.one = false;
    this.Pairing = require(path.join(ROOT, { win: 'windows', mac: 'mac' }[sys] || 'linux', mesh, sys === 'mac' ? 'pairing.js' : 'hostpair.js')).Pairing;
    this.start();
  }
  say(m) { this.log.push(JSON.stringify(m)); }
  number(c) { for (const [n, x] of this.clients) if (x === c) return n; return -1; }
  inside(fn) {
    const keep = [Date.now, global.setTimeout, global.clearTimeout, P.randomHex, Ports.one];
    dir = this.dir;
    if (this.sys === 'mac') require(path.join(ROOT, 'mac/store.js')).init(this.dir);
    Date.now = () => this.time;
    global.setTimeout = (f, ms) => { this.timers.push({ id: ++this.seq, at: this.time + ms, f }); return this.seq; };
    global.clearTimeout = (id) => { this.timers = this.timers.filter((t) => t.id !== id); };
    P.randomHex = (n) => P.sha256Hex(String(++this.randoms)).slice(0, n * 2);
    Ports.one = () => this.one;
    try { return fn(); } finally { [Date.now, global.setTimeout, global.clearTimeout, P.randomHex, Ports.one] = keep; }
  }
  start() {
    this.inside(() => {
      if (this.p) { this.timers = []; }
      const s = this.server = Object.assign(new EventEmitter(), {
        current: this.server ? this.server.current : null, phoneGrace: this.server ? this.server.phoneGrace : null,
        send: (c, m) => this.say(['send', this.number(c), m]), fail: (c, code, m) => this.say(['fail', this.number(c), code, m]), closeDevice: (id, code, m) => this.say(['closeDevice', id, code, m]),
        authenticate: (c, who, welcome, gate) => this.waiting.push({ c, who, welcome: JSON.parse(JSON.stringify(welcome, (k, v) => (k === 'relay' && v === null ? undefined : v))), gate }),
        endPhoneGrace: () => { this.say(['endPhoneGrace']); s.phoneGrace = null; }, phoneHolds: () => !!(s.current && s.current.authed && P.isPhoneOs(s.current.os)) || !!(s.phoneGrace && this.time < s.phoneGrace.until),
      });
      const p = this.p = new this.Pairing(s, { id: 'HOST', name: 'Höst', macId: 'HOST', macName: 'Höst', fp: 'a'.repeat(64) }, mesh ? {} : { busy: () => this.busy, yieldTo: () => { this.say(['yieldTo']); this.busy = false; }, keep: () => this.keep });
      p.isWired = (v) => v === 'cable'; p.isQr = (v) => v === 'qr'; p.consumeQr = () => this.say(['consumeQr']);
      p.on('change', () => this.say(['change'])); p.on('request', () => this.say(['request']));
    });
  }
  op(o) {
    this.inside(() => {
      const s = this.server, c = this.clients.get(o.c);
      if (o.op === 'open') { const x = { address: o.address, ws: { close: () => this.say(['close', this.number(x)]) } }; this.clients.set(o.c, x); }
      else if (o.op === 'msg') s.emit('preauth', c, structuredClone(o.m));
      else if (o.op === 'closed') { if (s.current === c) s.current = null; s.emit('closed', c); }
      else if (o.op === 'respond') this.p.respond(o.allow);
      else if (o.op === 'forget') this.p.forget(o.id);
      else if (o.op === 'grant') this.say(['grant', this.p.grantFor(structuredClone(o.who))]);
      else if (mesh && ['clearReturn', 'expect', 'grace'].includes(o.op)) { /* not with several */ }
      else if (o.op === 'clearReturn') this.say(this.p.clearReturn(o.id));
      else if (o.op === 'expect') this.p.expect(o.id);
      else if (o.op === 'set') Object.assign(this, { busy: o.busy, keep: o.keep, one: o.one });
      else if (o.op === 'grace') s.phoneGrace = o.id ? { id: o.id, until: this.time + o.ms } : null;
      else if (o.op === 'restart') { this.waiting = []; s.current = null; this.start(); }
      else if (o.op === 'tick') { this.time += o.ms; for (let t; (t = this.timers.find((x) => x.at <= this.time));) { this.timers = this.timers.filter((x) => x !== t); t.f(); } }
      else if (o.op === 'commit') {
        for (const x of this.waiting.splice(0)) {
          const r = x.gate ? x.gate() : { ok: true };
          if (!r.ok) { s.fail(x.c, r.code, r.message); continue; }
          if (!mesh && s.current && s.current !== x.c) s.current.authed = false;
          Object.assign(x.c, x.who, { authed: true });
          s.current = x.c;
          this.say(['in', this.number(x.c), x.who.deviceId, x.who.name, x.who.os, x.welcome, x.c.fxWanted, x.c.fx2Wanted, ...(mesh ? [] : [x.c.fxPlainWanted]), x.c.ilWanted, ...(mesh ? [!!x.c.mesh] : [!!x.c.automaticReturn, x.c.canRevokeReturn(), x.c.returnBase ? this.number(x.c.returnBase) : -1])]);
          s.emit('client', x.c);
        }
      }
      this.say({ list: this.p.list(), pending: this.p.pendingView(), ...(mesh ? {} : { back: this.p.returnPhone || '' }), timers: this.timers.length });
    });
    return this.log.splice(0).join('\n');
  }
}

// ---- conversations: mostly right ones, with things that shouldn't be there ----

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const one = (r, l) => l[Math.floor(r() * l.length)];
const ODD = [null, undefined, 0, 1, 1.5, -3e25, 1e-7, '', 'x', true, false, [], [1, null, 'a', [2]], {}, { a: 1 }, 'Ünï\u0007"\\\n\u2028💻', 'n'.repeat(90), '💻'.repeat(40), 'qr', 'cable', 'linux'];

function next(r, st) {
  const c = one(r, st.open.length ? st.open : [0]);
  const id = one(r, ['A', 'B', 'phone', 'Ü']), sys = one(r, ['win', 'mac', 'linux', 'android', 'ios', 'beos', undefined]);
  const nonce = P.sha256Hex(id + c).slice(0, 32);
  const m = (x) => { if (r() < 0.06) x[one(r, Object.keys(x))] = one(r, ODD); if (r() < 0.05) x[one(r, ['wired', 'rc', 'takeover', 'name', 'os'])] = one(r, ODD); return { op: 'msg', c, m: JSON.parse(JSON.stringify(x)) }; };
  const k = r();
  // Most of the time: someone pairing as it should go, then coming in.
  if (st.open.length && !st.flow.length && r() < 0.06) st.flow = ['start', 'reveal', ...(r() < 0.5 ? ['confirm', 'allow'] : ['allow', 'confirm']), 'hello', 'commit'].map((step) => ({ step, c, id, sys: one(r, ['win', 'mac', 'linux', 'android', 'android', 'ios']) }));
  if (st.flow.length && r() < 0.8) {
    const f = st.flow.shift(), n = P.sha256Hex(`flow${f.id}${f.c}`).slice(0, 32), say = (m) => ({ op: 'msg', c: f.c, m: JSON.parse(JSON.stringify(m)) });
    if (f.step === 'start') return say({ t: 'pair.start', v: 1, id: f.id, name: one(r, ['Ann', 'Bob’s 💻']), os: f.sys, commit: P.commitOf(n), wired: one(r, [undefined, 'cable', 'qr']) });
    if (f.step === 'reveal') return say({ t: 'pair.reveal', nonce: n });
    if (f.step === 'confirm') return say({ t: 'pair.confirm' });
    if (f.step === 'allow') return { op: 'respond', allow: true };
    if (f.step === 'hello') return say({ t: 'hello', v: 1, id: f.id, token: st.tokens.get(f.id) || 'none', name: 'New', os: f.sys, fx: 1, fx2: 1, fxPlain: 1, il: { v: 1 }, takeover: one(r, [undefined, true]), rc: one(r, [undefined, undefined, undefined, 1]) });
    return { op: 'commit' };
  }
  if (!st.open.length || k < 0.08) { const n = st.n++; st.open.push(n); if (st.open.length > 6) st.open.shift(); return { op: 'open', c: n, address: one(r, ['10.0.0.1', '10.0.0.2', '10.0.0.3', '127.0.0.1']) }; }
  if (k < 0.2) return m({ t: 'pair.start', v: 1, id, name: one(r, ['Ann', 'Bob’s 💻', undefined, 'x'.repeat(70)]), os: sys, commit: P.commitOf(nonce), wired: one(r, [undefined, undefined, 'cable', 'qr']) });
  if (k < 0.32) return m({ t: 'pair.reveal', nonce: P.sha256Hex(one(r, ['A', 'B', 'phone', 'Ü']) + c).slice(0, 32) });
  if (k < 0.42) return m({ t: 'pair.confirm' });
  if (k < 0.45) return m({ t: 'pair.cancel' });
  if (k < 0.53) return { op: 'respond', allow: r() < 0.85 };
  if (k < 0.71) return m({ t: 'hello', v: 1, id, token: st.tokens.get(id) || 'none', name: one(r, [undefined, 'New', 'Name 💻']), os: sys, fx: 1, fx2: one(r, [1, 0]), fxPlain: one(r, [1, 2]), il: one(r, [undefined, { v: 1 }, [], 5]), takeover: one(r, [undefined, undefined, true]), rc: one(r, [undefined, undefined, 1]) });
  if (k < 0.8) return { op: 'commit' };
  if (k < 0.84) { st.open = st.open.filter((x) => x !== c); return { op: 'closed', c }; }
  if (k < 0.89) return { op: 'tick', ms: one(r, [10, 1000, 31000, 61000, 700000]) };
  if (k < 0.92) return { op: 'set', busy: r() < 0.25, keep: r() < 0.3, one: r() < 0.2 };
  if (k < 0.94) return { op: 'grace', id: one(r, ['phone', 'A', '']), ms: 30000 };
  if (mesh && k < 0.96) return { op: 'grant', who: r() < 0.1 ? one(r, [{}, { id: 5 }, { id: 'HOST' }, { id: '' }, { id: 'x', name: 7, os: 'beos' }]) : JSON.parse(JSON.stringify({ id: r() < 0.3 ? `g${Math.floor(r() * 14)}` : id, name: one(r, ['Known', undefined, 'n💻'.repeat(40)]), os: sys })) };
  if (k < 0.96) return { op: 'expect', id };
  if (k < 0.97) return { op: 'forget', id };
  if (k < 0.98) return { op: 'clearReturn', id: one(r, [id, '']) };
  return r() < 0.4 ? { op: 'restart' } : m({ t: one(r, ['pair.', 'pair.ok', 'pair."x']) });
}

async function conversation(seed) {
  const r = rng(seed), sys = mesh ? ['linux', 'win', 'mac'][seed % 3] : seed % 2 ? 'linux' : 'win', base = fs.mkdtempSync(path.join(os.tmpdir(), 'tdpair-'));
  const [a, b] = ['js', 'cpp'].map((d) => { fs.mkdirSync(path.join(base, d)); return path.join(base, d); });
  if (seed % 7 === 0) for (const d of [a, b]) fs.writeFileSync(path.join(d, 'paired.json'), JSON.stringify([{ id: 'phone', name: 'Old', os: 'android', tokenHash: P.sha256Hex('old'), ...(mesh ? { oldHashes: [P.sha256Hex('older'), 5, P.sha256Hex('oldest')] } : {}), pairedAt: 5, lastSeen: 6, later: { kept: [1.25] } }, { id: 'A', name: 'No os', tokenHash: P.sha256Hex('none') }], null, 2));
  const c = cp.spawn(program, [b, sys], { stdio: ['pipe', 'pipe', 'inherit'] });
  c.stdin.on('error', () => {});
  let text = '', wake = null, gone = null;
  c.stdout.setEncoding('utf8').on('data', (d) => { text += d; if (wake) wake(); });
  c.on('exit', (code, sig) => { gone = sig || code; if (wake) wake(); });
  const st = { open: [], flow: [], n: 0, tokens: new Map([['phone', 'old']]) }, counts = {}, ops = [];
  const w = new World(a, sys);
  try {
    for (let k = 0; k < 160; k++) {
      const o = next(r, st);
      ops.push(o);
      if (o.op === 'msg' && (!w.clients.has(o.c) || !['preauth', 'reclaim'].includes(unauthRoute(o.m, { reclaim: !mesh })))) continue; // server.js's gate
      const want = w.op(o);
      c.stdin.write(JSON.stringify(o) + '\n');
      while (!/(^|\n)\.\n$/.test(text) && gone === null) await new Promise((ok) => { wake = ok; });
      assert.strictEqual(text.replace(/\n?\.\n$/, ''), want, `seed ${seed}, op ${k}: ${JSON.stringify(ops.slice(-6), null, 1)} ${gone === null ? '' : `ended: ${gone}`}`);
      text = '';
      for (const l of want.split('\n')) {
        const x = JSON.parse(l);
        if (Array.isArray(x)) { const w = x[0] === 'send' ? x[2].t : x[0]; counts[w] = (counts[w] || 0) + 1; }
        if (x[0] === 'grant' && x[1] && r() < 0.6) st.tokens.set(o.who.id, x[1].token); // or it got lost on its way
        if (x[0] === 'send' && x[2].t === 'pair.ok') for (const e of w.p.paired) if (P.tokenMatches(x[2].token, e.tokenHash)) st.tokens.set(e.id, x[2].token);
      }
      for (const f of mesh ? ['paired-mesh.json', 'multi.json', 'paired.json'] : ['paired.json', 'phone-return.json']) assert.strictEqual(read(b, f), read(a, f), `seed ${seed}, op ${k}: ${f}`);
    }
  } finally { c.stdin.end(); fs.rmSync(base, { recursive: true, force: true }); }
  if (gone === null) await new Promise((ok) => c.on('exit', (code) => { gone = code; ok(); }));
  assert.strictEqual(gone, 0, `seed ${seed}: the program ended with ${gone}`);
  return counts;
}
const read = (d, f) => { try { return fs.readFileSync(path.join(d, f), 'utf8'); } catch (_) { return null; } };

(async () => {
  const total = {}, first = Number(seed0), n = Number(count);
  for (let k = 0; k < n; k += 8) for (const x of await Promise.all(Array.from({ length: Math.min(8, n - k) }, (_, j) => conversation(first + k + j)))) for (const [a, b] of Object.entries(x)) total[a] = (total[a] || 0) + b;
  console.log(`${n} conversations the same${mesh ? ', several devices' : ''} (seed ${first}):`, JSON.stringify(total));
})().catch((e) => { console.error(e.message.slice(0, 5000)); process.exit(1); });
