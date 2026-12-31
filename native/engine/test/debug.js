// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// applog.cpp, peerlogs.cpp, meshdebug.cpp and the watchdog's judge against today's: the log's files byte for byte, what's sent, answered,
// passed on and refused after each step. node debug.js <program> [sessions of each] [seed]
'use strict';
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const [bin, runs = '40', seed = '1'] = process.argv.slice(2);
const print = console.log.bind(console), consoles = Object.fromEntries(['log', 'info', 'warn', 'error', 'debug'].map((k) => [k, console[k]]));

let s = Number(seed) | 0, now = 1790000000000, ids = 0, timers = [];
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const n = (k) => Math.floor(r() * k), chance = (p) => r() < p, pick = (l) => l[n(l.length)], some = (l, p = 0.5) => l.filter(() => chance(p));
const Real = Date, turn = setImmediate;
global.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
const timer = (fn, ms, every) => { const t = { at: now + (ms || 0), id: ++ids, fn, every, unref() {} }; timers.push(t); return t; };
global.setTimeout = (fn, ms) => timer(fn, ms, 0);
global.setInterval = (fn, ms) => timer(fn, ms, ms);
global.clearTimeout = global.clearInterval = (t) => { timers = timers.filter((x) => x !== t); };
Math.random = () => 0.5; // a request's letters: "i"
const settle = async () => { for (let k = 0; k < 4; k++) await new Promise((ok) => turn(ok)); };
const pass = async (ms) => { for (const end = now + ms; ;) { const t = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0]; if (!t) { now = end; return; } timers = timers.filter((x) => x !== t); now = t.at; if (t.every) { t.at += t.every; t.id = ++ids; timers.push(t); } t.fn(); await settle(); } };

for (const x of [process.stdout, process.stderr]) x.setMaxListeners(0); // applog listens anew each time
const { PeerLogs } = require('../../../shared/peerlogs.js');
const { MeshDebug, OPS } = require('../../../shared/meshdebug.js');
const { Judge } = require('../../../shared/watchdog.js');
const LOG = require.resolve('../../../shared/applog.js');
process.env.TWINDESK_LINK_STATS = '1';
require('perf_hooks').monitorEventLoopDelay = () => { throw new Error('not here'); }; // by a real clock
const { KvmMoves } = require('../../../shared/kvm-moves.js');

const top = fs.mkdtempSync(path.join(os.tmpdir(), 'debug-'));
const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let rest = '', over = false;
const lines = [], wakes = [];
child.stdin.on('error', () => {});
child.stdout.setEncoding('utf8').on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const w = wakes.shift(); if (w) w(x); else lines.push(x); } });
child.on('close', (c, sig) => { fs.rmSync(top, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); if (over && !c) return; print(`FAIL debug: the program ended: ${c} ${sig} (seed ${seed})`); process.exit(1); });
const line = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((w) => wakes.push(w)));

let env, said, steps = 0, dirs, kind;
const past = [];
const say = (...a) => said.push(a);
const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);
// What's sent to different devices has no order between them.
const plain = (l) => { const by = {}; for (const x of JSON.parse(JSON.stringify(l))) (by[Array.isArray(x) && typeof x[0] === 'string' ? x[0] : ''] ||= []).push(x); return JSON.stringify(sorted(by)); };
const tree = (d) => { const o = {}; const go = (p) => { for (const e of fs.readdirSync(path.join(d, p), { withFileTypes: true })) { const q = path.join(p, e.name); if (e.isDirectory()) go(q); else { const t = fs.statSync(path.join(d, q)), k = `${t.size} ${t.mtimeMs} ${t.ino}`; o[q] = { k, get b() { return fs.readFileSync(path.join(d, q)); } }; } } }; go(''); return o; };
const text = (b) => b.toString('utf8');
let was = [{}, {}];
const fail = (W, H) => {
  let at = 0;
  while (W[at] === H[at] && at < W.length) at++;
  print(`FAIL debug (${kind}), seed ${seed}, step ${steps}:\n${past.map((x) => '  ' + JSON.stringify(x).slice(0, 500)).join('\n')}\n js  ${W.slice(Math.max(0, at - 300), at + 300)}\n cpp ${H.slice(Math.max(0, at - 300), at + 300)}`);
  process.exit(1);
};
async function step(m, fn) {
  m = { ...m, env, now };
  past.push(m); if (past.length > 10) past.shift();
  child.stdin.write(JSON.stringify(m) + '\n');
  said = [];
  await fn();
  await settle();
  const W = plain(said), H = plain(JSON.parse(await line()));
  steps++;
  if (W !== H) fail(W, H);
  if (!dirs) return;
  const [a, b] = dirs.map(tree);
  if (Object.keys(a).join() !== Object.keys(b).join()) fail(Object.keys(a).join(), Object.keys(b).join());
  for (const k of Object.keys(a)) {
    if (was[0][k] && was[1][k] && was[0][k].k === a[k].k && was[1][k].k === b[k].k) continue; // nothing new in it
    const x = a[k].b, y = b[k].b;
    if (!x.equals(y)) fail(`${k}: ${text(x)}`, `${k}: ${text(y)}`);
  }
  was = [a, b];
}
const two = (k) => { dirs = ['js', 'cpp'].map((x) => path.join(top, `${k}-${x}`)); for (const d of dirs) fs.mkdirSync(d); was = [{}, {}]; };
const WORDS = ['ready', 'Connected: Mäc', 'the same again', 'two\nlines', 'x'.repeat(300), '100% of it', ''];

const sessions = {
  async log(k) {
    two(`log${k}`);
    env = { link: null, moves: 0 };
    const most = pick([600, 3000, 100000]), crash = pick([500, 3000]);
    let L, app, stop;
    await step({ op: 'begin', kind: 'log', dir: dirs[1], most, crash, what: `9.9.9 started (${process.platform} ${process.arch}, Electron )` }, () => {
      Object.assign(console, consoles);
      for (const e of ['uncaughtException', 'unhandledRejection']) process.removeAllListeners(e);
      delete require.cache[LOG];
      L = require(LOG);
      app = { getPath: () => dirs[0], getVersion: () => '9.9.9', on() {} };
      L.start(app, { maxBytes: most, crashBytes: crash, quietConsole: true });
      for (const e of ['uncaughtException', 'unhandledRejection']) process.removeAllListeners(e);
      KvmMoves.count = 0;
      stop = L.linkStats(() => env.link);
    });
    for (let q = n(60) + 20; q--;) {
      now += n(3000);
      const c = r();
      if (c < 0.35) { const t = pick(WORDS) + pick(['', '', n(5)]), level = n(4), N = pick([1, 1, 1, 2, 12, chance(0.2) ? 101 : 3]); for (let i = 0; i < N; i++) await step({ op: 'say', text: t, level }, () => console[['log', 'warn', 'error', 'debug'][level]](t)); }
      else if (c < 0.5) { const what = pick(['uncaughtException', 'page']), t = pick(['Error: boom', 'Error: other\n  at here', `Error ${n(9)}`]), N = pick([1, 1, 11]); for (let i = 0; i < N; i++) await step({ op: 'crash', kind: what, text: t }, () => L.crash(what, t)); }
      else if (c < 0.56) { const args = some(['--hidden', 'twindesk://pair?code=123456', 'C:\\Users\\me\\a file.txt', 'x:/a', 'mailto:x', 'ü'.repeat(150), '/home/a:b', 'a:b', '', '1a:b']); await step({ op: 'handover', args }, () => L.handover(['TwinDesk', ...args])); }
      else if (c < 0.66) { const tags = some(['link', 'lane', 'all', 'bus', 'link', ''], 0.3), until = now + pick([-1, 0, 5000, 60000, 1e9]); await step({ op: 'verbose', tags, until }, () => said.push(L.verbose(tags, until))); }
      else if (c < 0.85) { const tag = pick(['link', 'kvm', 'bus']), t = pick(WORDS); await step({ op: 'more', tag, text: t }, () => { L.v(tag, t); said.push(L.verboseState()); }); }
      else { env = { link: chance(0.3) ? null : { rtt: pick([null, n(50), n(500) / 10]), lane: pick([null, n(90) / 10]), queued: n(5000) }, moves: env.moves + n(9000) }; KvmMoves.count = env.moves; const ms = pick([900, 5000, 31000, 40000]); await step({ op: 'pass', ms }, () => pass(ms)); }
    }
    stop();
    Object.assign(console, consoles);
  },
  async peers(k) {
    two(`peers${k}`);
    env = { up: [], names: { a: 'PC', b: 'PC', 'cccccccc-1234': 'Mäc of / me', d: '' }, share: true, collect: true };
    const all = Object.keys(env.names);
    let P, handlers = {}, asked = {};
    const grow = (f, b) => { for (const d of dirs) fs.appendFileSync(path.join(d, f), b); };
    if (k % 8 === 0) for (const d of dirs) { const p = path.join(d, 'peers', 'PC-a'); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, 'TwinDesk.log'), Buffer.alloc(10 * 1024 * 1024 - 50, 65)); }
    await step({ op: 'begin', kind: 'peers', dir: dirs[1] }, () => {
      const send = (id, m) => { if (m.t === 'log.get') asked[id] = m; say(id, m); };
      P = new PeerLogs({ bus: { on: (t, fn) => { handlers[t] = fn; }, send, connectedIds: () => env.up }, nameOf: (id) => env.names[id], dir: () => dirs[0], share: () => env.share, collect: () => env.collect, log: (l) => say('log', l), now: () => now }).start();
    });
    const say2 = (from, m) => step({ op: 'message', from, m }, () => handlers[m.t](m, from));
    for (let q = n(40) + 20; q--;) {
      const c = r();
      if (c < 0.3) await (async () => { const ms = pick([1000, 30000, 30000, 61000, 130000, 310000]); await step({ op: 'pass', ms }, () => pass(ms)); })();
      else if (c < 0.4) env = { ...env, up: some(all, 0.6), share: chance(0.8), collect: chance(0.9) };
      else if (c < 0.6) {
        if (chance(0.4)) grow(pick(['TwinDesk.log', 'crash.log']), Buffer.alloc(pick([10, 1000, 140000, 1100000]), 60 + n(30)));
        await say2(pick(all), { t: 'log.get', req: pick([1, 'x', n(99)]), file: pick(['TwinDesk.log', 'crash.log', '../secret', undefined]), from: pick([null, 0, 5, 1000, 200000, 1e9, -4, undefined]) });
      } else {
        const id = pick(all), a = asked[id] || { req: 0, from: 0 };
        const from = pick([a.from, a.from, a.from, a.from, 0, 7777]) || 0, data = Buffer.alloc(pick([0, 3, 500, 131072]), 97 + n(20)), more = chance(0.3);
        await say2(id, chance(0.15) ? { t: 'log.data', req: a.req, error: pick(['off', 'EACCES', 'no log']) } : { t: 'log.data', req: chance(0.9) ? a.req : a.req + 1, file: a.file, size: from + data.length + (more ? 1000 : 0), from, data: data.toString('base64'), more });
      }
    }
    P.stop();
  },
  async mesh() {
    dirs = null;
    const IDS = ['a', 'b', 'c', 'd'];
    const made = (b) => Buffer.from(b.of.repeat(Math.ceil(b.n / b.of.length)).slice(0, b.n));
    const hash = (b) => `${b.length}:${crypto.createHash('sha256').update(b).digest('hex').slice(0, 12)}`;
    const brief = (m) => (typeof m.bin === 'string' && m.bin.length > 40 ? { ...m, bin: hash(Buffer.from(m.bin)) } : m);
    const fresh = () => ({
      route: Object.fromEntries(IDS.map((x) => [x, chance(0.6) ? x : chance(0.7) ? pick(IDS) : ''])), deaf: some(IDS, 0.1), ble: some(IDS, 0.15), queued: Object.fromEntries(some(IDS, 0.15).map((x) => [x, 9e5])),
      allowed: some(IDS, 0.7), any: chance(0.5), granted: chance(0.3), slow: chance(0.15), broken: chance(0.1) ? 'it broke' : '',
      files: [{ name: 'TwinDesk.log', n: pick([0, 100, 5000, 400000]), of: pick(['a line\nanother one\n', 'x', 'é\n', 'one\r\ntwo\n']) }, { name: 'crash.log', n: 30, of: 'boom\n' }], shot: { n: pick([10, 131072, 131073, 500000]), of: 'PNG' },
    });
    env = fresh();
    let D, handlers = {}, waiting = [], count = 0, reqs = 0;
    const later = async (v) => { if (env.slow) await new Promise((ok) => waiting.push(ok)); v = v(); if (v instanceof Error) throw v; return v; };
    const act = (op) => (args, b) => { say('do', op, args, b ? b.length : 0); return later(() => (env.broken ? new Error(env.broken) : op === 'shot' ? { data: { did: op }, bin: made(env.shot) } : { did: op })); };
    const tools = {
      hello: () => later(() => ({ name: 'me', version: '9' })), files: () => later(() => (env.broken ? new Error(env.broken) : env.files.map((f) => ({ name: f.name, size: f.n })))),
      read: async (name, from, len) => made(env.files.find((f) => f.name === name)).subarray(from, from + len), granted: () => env.granted, status: () => act('status')({}),
      ...Object.fromEntries(['verbose', 'shot', 'diag', 'run', 'restart', 'put', 'update'].map((op) => [op, act(op)])),
    };
    await step({ op: 'begin', kind: 'mesh' }, () => {
      D = new MeshDebug({
        bus: { on: (t, fn) => { handlers[t] = fn; }, send: (id, m) => { if (m.from === 'me' && m.t === 'dbg.req') reqs++; say(id, brief(m)); return !env.deaf.includes(id); } }, self: 'me', local: tools,
        route: (id) => env.route[id] || null, nameOf: (id) => `N${id}`, transportOf: (id) => (env.ble.includes(id) ? 'ble' : 'ip'), queued: (id) => env.queued[id] || 0, allowed: () => env.allowed, anyCommand: () => env.any,
        phone: (id) => (id === 'phone' ? tools : null), hold: (k, on) => say('hold', k, on), onServed: (e) => say('served', e.at, e.from, e.op, e.ok, e.error), onAsked: (e) => say('asked', e.at, e.to, e.op, e.ok, e.error), log: (l) => say('log', l), now: () => now,
      }).start();
    });
    const ARGS = {
      log: () => ({ file: pick(['TwinDesk.log', 'TwinDesk.log', 'crash.log', 'no.log']), ...pick([{}, { from: n(6000) }, { from: 10, len: 200 }, { tail: pick([50, 200000]) }, { grep: pick(['another', 'é', 'none', 'one']) }]) }),
      put: () => ({ name: 'x.exe', at: pick([0, 131072, null, undefined]) }), run: () => ({ cmd: 'x'.repeat(pick([5, 5000])), list: ['a', 4, 'b'.repeat(90)], deep: { a: 1 }, nil: null }),
    };
    const args = (op) => (ARGS[op] ? ARGS[op]() : pick([{}, { name: 'network', on: true }, undefined, 'text']));
    const mine = [];
    for (let q = n(80) + 40; q--;) {
      now += n(400);
      const c = r();
      if (c < 0.1) env = fresh();
      else if (c < 0.22) await (async () => { const ms = pick([40, 60, 5000, 11000, 61000, 131000]); await step({ op: 'pass', ms }, () => pass(ms)); })();
      else if (c < 0.27) await step({ op: 'answered' }, async () => { while (waiting.length) { waiting.shift()(); await settle(); } });
      else if (c < 0.5) {
        const to = pick([...IDS, ...IDS, 'me', 'phone', 'nobody']), what = pick([...OPS, 'log', 'log', 'put', 'bad']), a = args(what), b = what === 'put' || chance(0.03) ? { n: pick([5, 1000, 131072, 131073]), of: 'EXE' } : null, k = ++count;
        await step({ op: 'ask', to, what, args: a, bin: b, n: k }, () => {
          D.ask(to, what, a, b && made(b)).then((v) => say('answer', k, '', v.data === undefined ? null : v.data, hash(v.bin || Buffer.alloc(0))), (e) => say('answer', k, e.code || e.message, null, null));
          said.push(D.answers(to));
        });
        const m = said.find((x) => x[1] && x[1].t === 'dbg.req' && x[1].from === 'me');
        if (m) mine.push(m[1]);
      } else {
        const res = chance(0.5), from = pick(IDS), other = pick(IDS);
        const m = res
          ? (mine.length && chance(0.7) ? { t: 'dbg.res', req: pick(mine.slice(-3)).req, from: chance(0.9) ? pick(mine.slice(-3)).to : other, to: 'me' } : { t: 'dbg.res', req: `q${n(12)}`, from: other, to: pick(IDS) })
          : { t: 'dbg.req', req: `q${n(12) + (chance(0.4) ? 100 + n(999) : 0)}`, from: chance(0.6) ? from : other, to: pick(['me', 'me', 'me', 'phone', ...IDS]), hops: pick([0, 0, 1, 3, 4, undefined]) };
        if (res) Object.assign(m, { part: n(3), more: chance(0.3) }, chance(0.6) ? { data: { x: n(9) } } : {}, chance(0.2) ? { error: pick(['not allowed', 'x'.repeat(300)]) } : {}, chance(0.4) ? { bin: { n: pick([3, 70000, 131072]), of: 'abc' } } : {});
        else { m.op = pick([...OPS, 'log', 'shot', 'put', 'odd']); m.args = args(m.op); if (m.op === 'put' ? chance(0.9) : chance(0.05)) m.bin = pick([{ n: 1000, of: 'EXE' }, { n: 131072, of: 'EXE' }, { n: 140000, of: 'EXE' }]); }
        await step({ op: 'message', from, m }, () => { const x = JSON.parse(JSON.stringify(m)); if (x.bin) x.bin = made(x.bin).toString('base64'); handlers[x.t](x, from); }); // its answer may come later
      }
    }
    timers = [];
  },
  async judge() {
    dirs = null; env = {};
    let j, count = 0;
    await step({ op: 'begin', kind: 'judge' }, () => { j = new Judge({ warnMs: 2000, limitMs: 5000, pauseMs: 1500 }); });
    let still = 0;
    for (let q = 80; q--;) {
      const dt = pick([500, 500, 500, 700, 1500, 1501, 100000]);
      now += dt;
      if (still) still--; else if (chance(0.15)) still = n(25); else count++;
      if (q > 70 && chance(0.5)) count = 0;
      await step({ op: 'look', count, dt }, () => { const x = j.judge(count, dt, now); if (x) say({ held: 'h', start: 'b', stuck: 's' }[x.t], x.ms, x.since || null, !!x.start); });
    }
  },
};

(async () => {
  const done = [];
  for (kind of (process.env.ONLY || 'log peers mesh judge').split(' ')) {
    const from = steps;
    for (let k = 0; k < Number(runs); k++) { past.length = 0; timers = []; await sessions[kind](k); if (dirs) for (const d of dirs) fs.rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); dirs = null; }
    done.push(`${kind} ${steps - from}`);
  }
  over = true;
  child.stdin.end();
  print(`debug: ok, ${done.join(', ')} steps (seed ${seed})`);
})().catch((e) => { print('FAIL debug', e); process.exit(1); });
