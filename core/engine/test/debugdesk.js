// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// debugdesk.cpp against shared/debug-start.js, phone-debug.js and debug-settings.js: what's asked of whom, what the window and the Local
// API are told, the files kept, an update sent to another device from its first piece until it's back. node debugdesk.js <program> [sessions] [seed]
'use strict';
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const [bin, runs = '40', seed = '1'] = process.argv.slice(2);
const print = console.log.bind(console);
console.log = () => {};
let s = Number(seed) | 0, now = 1790000000000, ids = 0, timers = [];
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const n = (k) => Math.floor(r() * k), chance = (p) => r() < p, pick = (l) => l[n(l.length)], some = (l, p = 0.5) => l.filter(() => chance(p));
const Real = Date, turn = setImmediate, wait = setTimeout;
global.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
const timer = (fn, ms, every) => { const t = { at: now + (ms || 0), id: ++ids, fn, every, unref() {} }; timers.push(t); return t; };
const execFile = cp.execFile; // its own time limit is a real one
let running = 0;
cp.execFile = (c, a, o, cb) => { running++; return execFile(c, a, { ...o, timeout: 0 }, (...x) => { running--; cb(...x); }); };
global.setTimeout = (fn, ms) => timer(fn, ms, 0);
global.setInterval = (fn, ms) => timer(fn, ms, ms);
global.clearTimeout = global.clearInterval = (t) => { timers = timers.filter((x) => x !== t); };
let first = null; // the letters of a request: "i"; of an update, each its own
Math.random = () => { if (first === null) return 0.5; const v = first; first = null; return v; };
let reading = 0;
const createReadStream = fs.createReadStream;
fs.createReadStream = (...a) => { reading++; return createReadStream(...a).on('close', () => reading--); };
const settle = async () => { for (let k = 0; k < 6; k++) await new Promise((ok) => turn(ok)); while (running || reading) await new Promise((ok) => wait(ok, 1)); for (let k = 0; k < 6; k++) await new Promise((ok) => turn(ok)); };
const pass = async (ms) => { for (const end = now + ms; ;) { const t = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0]; if (!t) { now = end; return; } timers = timers.filter((x) => x !== t); now = t.at; t.fn(); await settle(); } };

const applog = require('../../../shared/applog.js');
const { startDebug } = require('../../../shared/debug-start.js');
const { normalizeDebug } = require('../../../shared/debug-settings.js');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'debugdesk-'));
const at = (...p) => path.join(top, ...p);
const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let rest = '', over = false;
const lines = [], wakes = [];
child.stdin.on('error', () => {});
child.stdout.setEncoding('utf8').on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const w = wakes.shift(); if (w) w(x); else lines.push(x); } });
child.on('close', (c, sig) => { fs.rmSync(top, { recursive: true, force: true }); if (over && !c) return; print(`FAIL debugdesk: the program ended: ${c} ${sig} (seed ${seed})`); process.exit(1); });
const line = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((w) => wakes.push(w)));

let env, said, steps = 0, back = 0;
const past = [];
const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);
const plain = (l) => { const by = {}; for (const x of JSON.parse(JSON.stringify(l))) (by[Array.isArray(x) && typeof x[0] === 'string' ? x[0] + (x[0] === 'answer' ? x[1] : '') : ''] ||= []).push(x); return JSON.stringify(sorted(by)).replaceAll(JSON.stringify(at('js')).slice(1, -1), '~').replaceAll(JSON.stringify(at('cpp')).slice(1, -1), '~').replace(/screencap failed[^"]*/g, 'screencap failed'); };
const tree = (d) => { const o = []; const go = (p) => { for (const e of fs.readdirSync(path.join(d, p), { withFileTypes: true })) { const q = path.join(p, e.name); if (e.isDirectory()) go(q); else o.push(`${q} ${crypto.createHash('sha256').update(fs.readFileSync(path.join(d, q))).digest('hex')}`); } }; go(''); return o.sort().join('\n'); };
const fail = (W, H) => { let k = 0; while (W[k] === H[k] && k < W.length) k++; print(`FAIL debugdesk, seed ${seed}, step ${steps}:\n${past.map((x) => '  ' + JSON.stringify({ ...x, env: undefined }).slice(0, 400)).join('\n')}\n  env ${JSON.stringify(env).slice(0, 900)}\n js  ${W.slice(Math.max(0, k - 300), k + 300)}\n cpp ${H.slice(Math.max(0, k - 300), k + 300)}`); process.exit(1); };
async function step(m, fn) {
  m = { ...m, env, now };
  past.push(m); if (past.length > 8) past.shift();
  child.stdin.write(JSON.stringify(m) + '\n');
  said = [];
  await fn();
  await settle();
  const W = plain(said), H = plain(JSON.parse(await line()));
  steps++;
  if (W !== H) fail(W, H);
  const a = tree(at('js')), b = tree(at('cpp'));
  if (a !== b) fail(a, b);
}

const made = (b) => { const of = Buffer.from(b.of), o = Buffer.alloc(b.n); for (let k = 0; k < b.n; k += of.length) of.copy(o, k); return o; };
const hash = (b) => `${b.length}:${crypto.createHash('sha256').update(b).digest('hex').slice(0, 12)}`;
fs.writeFileSync(at('adb'), '#!/bin/sh\n[ "$2" = good ] || exit 1\nexec cat "$(dirname "$0")/screen"\n', { mode: 0o755 });
const P = 128 * 1024;
const FILES = ['TwinDesk-9.exe', 'TwinDesk 9.AppImage'].flatMap((f) => [1, 50, P, P + 1, 3 * P, 9 * P + 77].map((size, k) => { const p = at(`${k}`, f); fs.mkdirSync(at(`${k}`), { recursive: true }); fs.writeFileSync(p, crypto.randomBytes(size)); return p; }));
FILES.push(at('0'), 'odd/x.exe', at('5', 'TwinDesk-9.exe'), at('5', 'TwinDesk-9.exe'));

async function session() {
  for (const d of ['js', 'cpp']) fs.rmSync(at(d), { recursive: true, force: true }), fs.mkdirSync(at(d));
  const peers = [{ id: 'aaaaaaaa-1', name: 'Mäc of / me', os: 'darwin' }, { id: 'bbbbbbbb-2', name: 'PC', os: 'win32', via: ['aaaaaaaa-1'] }, { id: 'cccccccc-3', name: 'pc', os: 'linux', rtt: 3 }, { id: 'phone', name: 'POCO', os: 'android' }];
  const fresh = () => {
    env = {
      peers: peers.filter(() => chance(0.95)).map((p) => ({ ...p, state: 'connected', called: chance(0.5) ? `${p.name}!` : '', up: chance(0.93) })), deaf: chance(0.03), phoneSession: chance(0.7),
      phones: chance(0.85) ? [{ id: 'phone', name: 'POCO', serial: pick(process.platform === 'win32' ? ['', 'bad'] : ['', 'good', 'good', 'bad']), info: pick([{}, { model: 'X5', maker: 'POCO', release: 14, sdk: 34, app: '3.2', battery: 0, charging: true, caps: ['debug.log'], display: { w: 1 } }, { model: 'X5', caps: ['debug.log', 'x'], battery: null }, { caps: 'debug.log' }]), bridge: pick([{ state: 'idle', message: '' }, {}]) }] : [],
      debug: { allow: some(peers.map((p) => p.id), 0.7), anyCommandUntil: chance(0.5) ? now + 3600000 : 0, verbose: { tags: [], until: 0 } }, log: { n: pick([0, 10, 5000, 300000]), of: pick(['a line\n', 'é one\n', 'none']) }, shot: { n: pick([10, 9000]), of: 'PIC' },
    };
    fs.writeFileSync(at('screen'), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), made(env.shot)]));
  };
  fresh();
  let D, handlers = {}, count = 0, phoneAsks = [], jobs = [], open = [];
  const settings = { get mesh() { return this.m; }, set mesh(v) { this.m = v; } };
  const peer = (id) => env.peers.find((p) => p.id === id);
  const real = { sessions: { get: (id) => { const p = peer(id); return id === 'phone' ? (env.phoneSession ? { connected: !!(p && p.up), transport: 'ip', rtt: 4, displayName: () => (p && (p.called || p.name)) || 'phone' } : null) : p ? { connected: p.up, transport: 'ip', bufferedAmount: 0, displayName: () => p.called || p.name } : null; }, list: () => [] } };
  const brief = (m) => { m = { ...m }; if (m.t === 'phone.dbg') { phoneAsks.push(m.req); m.req = `#${phoneAsks.length - 1}`; } if (typeof m.bin === 'string') m.bin = hash(Buffer.from(m.bin, 'base64')); return m; };
  await step({ op: 'begin', dir: at('cpp') }, () => {
    applog.dir = () => at('js'), applog.verboseState = () => null, applog.verbose = () => {};
    const bus = { on: (t, fn) => { handlers[t] = fn; }, send: (id, m) => { if (m.t === 'dbg.req' && m.from === 'me') open.push({ m, id }); if (m.t === 'phone.dbg') open.push({ phone: phoneAsks.length, m, id }); said.push([id, brief(m)]); return !env.deaf; }, connectedIds: () => [] };
    settings.mesh = { debug: normalizeDebug(env.debug) };
    // The name of a session that has none yet is the list's.
    const hub = { bus, sessions: { get: (id) => real.sessions.get(id), list: () => [] }, peers: () => env.peers, mesh: null };
    D = startDebug({ app: { getVersion: () => '9' }, hub, device: { id: 'me', name: 'me' }, settings, save() {}, phones: () => env.phones.map((p) => ({ ...p, adb: () => (p.serial ? { bin: at('adb'), serial: p.serial } : null) })), onChange: () => said.push(['changed']) });
    Object.assign(D.local, {
      name: () => 'me', hello: async () => ({ name: 'me', os: 'linux', version: '9', uptime: 5 }), files: async () => [{ name: 'TwinDesk.log', size: env.log.n }], read: async (f, a, b) => made(env.log).subarray(a, a + b), granted: () => false, diagNames: () => ['d'],
      shot: async () => ({ data: { did: 'shot' }, bin: made(env.shot) }), diag: async () => { throw new Error('it broke'); }, ...Object.fromEntries(['status', 'verbose', 'run', 'restart', 'put', 'update'].map((op) => [op, async () => ({ did: op })])),
    });
  });
  const named = (v) => { v = { ...v }; const k = jobs.indexOf(v.job); if (k >= 0) v.job = `#${k}`; if (typeof v.bin === 'string') v.bin = hash(Buffer.from(v.bin, 'base64')); return v; };
  const call = async (m, fn) => { const k = ++count; await step({ ...m, n: k }, () => { fn().then((v) => said.push(['answer', k, Array.isArray(v) ? v : named(v)])); }); };
  const to = () => pick(['self', 'me', 'aaaaaaaa-1', 'bbbbbbbb-2', 'phone', 'phone', 'nobody', 'PC', 'cccccc', 'mäc of / me', 'aaa']);
  const what = () => pick(['hello', 'status', 'files', 'log', 'log', 'log', 'shot', 'shot', 'diag', 'run', 'bad']);
  const args = () => pick([{ file: 'TwinDesk.log' }, { file: 'TwinDesk.log', tail: pick([50, 270000]) }, { file: 'TwinDesk.log', grep: pick(['one', 'a b/ü c', 'x'.repeat(30)]) }, {}]);
  const answer = async (o) => { // as the other device would
    if (o.phone !== undefined) return step({ op: 'message', from: 'phone', m: { t: 'phone.dbg.res', req: o.phone, ...o.x } }, () => { const x = { t: 'phone.dbg.res', req: phoneAsks[o.phone], ...o.x }; if (x.data && x.data.of) x.data = made(x.data).toString('base64'); handlers['phone.dbg.res'](x, 'phone'); });
    const m = { t: 'dbg.res', req: o.m.req, from: o.m.to, to: 'me', part: 0, more: false, ...o.x };
    return step({ op: 'message', from: o.id, m }, () => { const x = { ...m }; if (x.bin) x.bin = made(x.bin).toString('base64'); handlers['dbg.res'](x, o.id); });
  };
  for (let q = 90; q--;) {
    now += n(300);
    const c = r();
    if (open.length && c < 0.62) {
      const o = open.splice(chance(0.8) ? 0 : n(open.length), 1)[0];
      if (o.phone !== undefined) o.x = chance(0.1) ? { error: 'x'.repeat(pick([3, 300])) } : o.m.op === 'files' ? { files: [{ name: 'TwinDesk.log', size: 600000 }, { name: 'TwinDesk.log.1', size: '7' }, { name: '../x', size: 1 }] } : { data: pick([{ n: Math.min(o.m.len, 262144), of: 'phone\n' }, { n: Math.min(o.m.len, 262144), of: 'phone\n' }, { n: 0, of: 'x' }, undefined]) };
      else if (o.m.op === 'hello') o.x = chance(0.05) ? { error: 'odd' } : { data: { name: 'x', version: pick(['8', '9']), uptime: pick([0, 3, 9999]), ...pick([{ update: { kind: 'win' } }, { update: { kind: 'win' } }, { update: { kind: 'win' } }, { update: { kind: '' } }, {}]) } };
      else if (['put', 'update'].includes(o.m.op)) o.x = chance(0.02) ? { error: pick(['timeout', 'put: bad']) } : { data: { ok: 1 } };
      else o.x = chance(0.1) ? { error: 'not allowed' } : { data: { file: pick(['TwinDesk.log', 'a b/c']), z: 1 }, ...(['shot', 'log'].includes(o.m.op) && chance(0.9) ? { bin: { n: pick([1, 5000, 131072]), of: pick(['pic', 'é']) } } : {}) };
      await answer(o);
      if (jobs.length && chance(0.1)) { const k = n(jobs.length + 1); await call({ op: 'api', what: 'job', body: { job: `#${k}` } }, () => D.api.job(jobs[k])); }
    } else if (c < 0.68) await (async () => { const ms = pick([100, 2100, 5100, 5100, 12000, 65000, 700000]); await step({ op: 'pass', ms }, () => pass(ms)); })();
    else if (c < 0.72) { fresh(); await step({ op: 'view' }, () => { settings.mesh.debug = normalizeDebug(env.debug); said.push(D.view()); }); }
    else if (c < 0.8) { const t = to(), w = what(), a = args(); await call({ op: 'ask', to: t, what: w, args: a }, () => D.ask(t, w, a)); }
    else if (c < 0.86) { const t = to(), w = what(), a = args(); await call({ op: 'api', what: 'ask', body: { to: t, op: w, args: a } }, () => D.api.ask(t, w, a)); }
    else if (c < 0.88) await call({ op: 'api', what: 'devices', body: {} }, () => D.api.devices());
    else if (c < 0.94) {
      const t = pick([to(), 'aaaaaaaa-1', 'bbbbbbbb-2', 'cccccccc-3']), f = pick(FILES), force = chance(0.3), k = ++count;
      await step({ op: 'api', what: 'update', body: { to: t, path: f, force }, n: k }, () => { first = 0.1 + jobs.length / 1000; D.api.update(t, f, force).then((v) => { if (v.ok) jobs.push(v.job); said.push(['answer', k, named(v)]); }); });
      first = null;
    } else if (c < 0.96) { const o = pick([{ any: true }, { any: false }, { allow: ['x'] }, {}]); await step({ op: 'next', o }, () => said.push(D.next(o))); }
    else if (c < 0.98) {
      const m = { t: 'dbg.req', req: `r${steps}`, from: pick(['aaaaaaaa-1', 'bbbbbbbb-2', 'phone']), to: pick(['me', 'me', 'phone']), hops: 0, op: pick(['status', 'diag', 'hello']), args: {} };
      await step({ op: 'message', from: m.from, m }, () => { handlers['dbg.req'](m, m.from); });
      await step({ op: 'view' }, () => said.push(D.view()));
    } else {
      const o = pick([null, 'x', {}, { allow: ['a', 'a', 'b c', 5, 'ü', 'x'.repeat(81), ...Array(70).fill(0).map((_, k) => `d${k}`)], anyCommandUntil: pick(['12', -4, 5, 'x', null]), verbose: { tags: pick([['link', 'BAD', 'a1', 'x'.repeat(17), 3], [], 'link', Array(12).fill('bus')]), until: pick([5, '7', -1, null]) } }]);
      await step({ op: 'normalize', o }, () => said.push(normalizeDebug(o)));
    }
  }
  back += (await Promise.all(jobs.map((j) => D.api.job(j)))).filter((j) => j.state === 'done').length;
  timers = [];
}

(async () => {
  for (let k = 0; k < Number(runs); k++) { past.length = 0; timers = []; await session(); }
  over = true;
  child.stdin.end();
  print(`debugdesk: ok, ${steps} steps, ${back} updates to their end (seed ${seed})`);
  process.exitCode = 0;
})().catch((e) => { print('FAIL debugdesk', e); process.exit(1); });
