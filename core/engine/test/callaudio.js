// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// callaudio.cpp and callsound.cpp against {linux,windows,mac}/callaudio.js and shared/{callsound,callbridge}.js: a made-up BlueZ, PipeWire,
// macshare-calls and phone, answering in any order, and a person on the Calls page. What's run, told, saved and shown has to be the same
// after every step.
// node callaudio.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process');
const fs = require('fs');
const net = require('net');
const nodeCrypto = require('crypto');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '../../..');
const [bin, count = '120', seed = '1'] = process.argv.slice(2);

const immediate = setImmediate, spawn = cp.spawn;
let now = 1000000, timerIds = 0, timers = [];
Date.now = () => now;
global.setTimeout = (fn, ms) => { const t = { at: now + (ms || 0), id: ++timerIds, fn, unref() { return t; } }; timers.push(t); return t; };
global.clearTimeout = (t) => { timers = timers.filter((x) => x !== t); };
global.setInterval = (fn, ms) => { const t = global.setTimeout(() => {}, ms); t.every = ms; t.fn = fn; return t; };
global.clearInterval = global.clearTimeout;
const settle = () => new Promise((r) => immediate(r));
const pass = async (ms) => {
  const to = now + ms;
  for (;;) {
    await settle();
    const t = timers.sort((a, b) => a.at - b.at || a.id - b.id)[0];
    if (!t || t.at > to) break;
    now = t.at;
    if (t.every) t.at += t.every, t.id = ++timerIds; else timers.shift();
    t.fn();
  }
  now = to;
};

let s = Number(seed) >>> 0;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const chance = (p) => r() < p;
const yes = () => chance(0.5);
const plain = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);

// ---- the computer, made up ----
let said = [], env = {}, asked = new Map(), jobs = new Map(), tcps = new Map(), wins = new Map(), ids = {}, dice = 0;
const say = (...l) => { said.push(l); };
const next = (k) => (ids[k] = (ids[k] || 0) + 1);
const ask = (l, fn) => { const n = next('ask'); say('ask', n, ...l); asked.set(n, { l, fn }); };
let kind = '';
const PHONE = 'adb';
function proc(cmd, args) {
  const p = new EventEmitter(), n = next('job');
  Object.assign(p, { n, cmd, args, stdout: new EventEmitter(), stderr: new EventEmitter(), told: '' });
  p.kill = () => { if (!p.over) { p.over = true; say('kill', n); } };
  p.stdin = new EventEmitter();
  p.stdin.end = () => { say('end', n); if (kind !== 'sound') p.over = true; };
  p.stdin.write = (t) => { if (cmd === PHONE) { const x = said.find((e) => e[0] === 'spawn' && e[1] === n); if (x) x[4] += t; } else for (const l of t.trim().split('\n')) say('to', n, JSON.parse(l)); };
  jobs.set(n, p);
  if (cmd === PHONE) say('spawn', n, args[1], args[3], '');
  else if (kind === 'linux') say('spawn', n, cmd === 'pactl' ? ['env', 'LC_ALL=C', cmd, ...args] : [cmd, ...args]);
  return p;
}
const fakes = {
  child_process: {
    ...cp, spawn: proc,
    execFile: (cmd, args, o, cb) => ask(['run', [cmd, ...args], o.timeout], (a) => cb(a.ok ? null : Object.assign(new Error(a.why), { code: a.missing ? 'ENOENT' : a.late ? null : 1, killed: a.late }), a.out, a.err)),
  },
  fs: {
    ...fs,
    existsSync: (p) => (p === '/sys/class/bluetooth' || /macshare-calls|twindesk-calls|callsound\.jar/.test(p) ? (p.startsWith('/sys') ? env.adapter : env.there) : fs.existsSync(p)),
    readdirSync: (p) => (p === '/sys/class/bluetooth' ? ['hci0'] : fs.readdirSync(p)),
  },
  net: {
    ...net,
    connect: ({ port }) => {
      const c = new EventEmitter(), n = next('tcp');
      Object.assign(c, { setNoDelay() {}, write: (b) => say('wrote', n, b.toString('base64')), destroy: () => say('hang', n) });
      Object.defineProperty(c, 'writableLength', { get: () => env.waiting });
      say('dial', n, port); tcps.set(n, c);
      return c;
    },
  },
  crypto: { ...nodeCrypto, randomBytes: (k) => Buffer.from(Array.from({ length: k }, () => dice++ & 255)) },
  readline: { createInterface: ({ input }) => { const l = new EventEmitter(); input.on('data', (d) => l.emit('line', String(d))); return l; } },
  './ps': { script: (_n, a) => new Promise((ok, no) => ask(['package', a.Force], (x) => (x.error && x.thrown ? no(new Error(x.error)) : ok(x.text)))) },
};
const pages = new Map(), ipc = new EventEmitter();
class BrowserWindow {
  constructor() {
    this.n = next('win'); this.on_ = {};
    this.webContents = { send: (_c, m) => say('win', this.n, plain(m)) };
    say('open', this.n); pages.set(this.n, this);
  }
  isDestroyed() { return !!this.gone; }
  loadFile() {}
  on(_e, f) { this.closed = f; }
  destroy() { this.gone = true; say('shut', this.n); this.closed(); }
}
const load = Module._load;
Module._load = function (id, parent, ...rest) {
  if (parent && /callaudio|callsound|callbridge/.test(parent.filename || '') && !/test/.test(parent.filename)) {
    if (id === 'electron') return { BrowserWindow, ipcMain: ipc };
    if (fakes[id]) return fakes[id];
  }
  return load.call(this, id, parent, ...rest);
};
const fresh = (f) => { const p = path.join(ROOT, f); delete require.cache[require.resolve(p)]; return require(p); };

const child = spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let rest = '', over = false;
const lines = [], wakes = [], past = [];
child.stdout.setEncoding('utf8').on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const w = wakes.shift(); if (w) w(x); else lines.push(x); } });
child.on('close', (c, sig) => { if (c || sig || !over) console.log(`FAIL callaudio: the program ended: ${c} ${sig} (seed ${seed}) at ${JSON.stringify(past[past.length - 1]).slice(0, 900)}`); process.exit(c || sig || !over ? 1 : 0); });
const line = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((w) => wakes.push(w)));

let steps = 0, things = 0, scene = 0, it = null;
const kinds = {}, states = {};
async function step(op, fn) {
  const m = { op, ...(op[0] === 'new' ? { env } : {}) };
  child.stdin.write(`${JSON.stringify(m)}\n`);
  past.push(op);
  if (past.length > 14) past.shift();
  said = [];
  fn(); // what it promises may need an answer first
  await pass(op[0] === 'pass' ? op[1] : 0);
  await settle(); await settle();
  const view = kind === 'bridge' ? [it.state, it.why] : it.view;
  const cer = (x) => JSON.parse(JSON.stringify(x).replace('"call undefined:', '"call null:').replace(/TrustedPeople \\"[^"]*?twindesk-calls\.cer/g, 'TrustedPeople \\"CER'));
  const W = sorted(cer({ said, view, ...(kind === 'linux' || kind === 'windows' || kind === 'mac' ? { line: [it.status || '', it.who || null] } : {}) }));
  const G = sorted(JSON.parse(await line()));
  // A program asked for after a promise that had nothing to wait for comes a moment later there.
  if (kind === 'linux') for (const x of [W, G]) x.said = [...x.said.filter((e) => e[0] !== 'ask'), ...x.said.filter((e) => e[0] === 'ask')];
  steps++; things += said.length;
  for (const x of said) { const k = x[0] === 'ask' ? x[2] : x[0]; kinds[k] = (kinds[k] || 0) + 1; }
  if (view.state) states[`${kind} ${view.state}`] = (states[`${kind} ${view.state}`] || 0) + 1;
  if (JSON.stringify(G) === JSON.stringify(W)) return;
  const k = Object.keys(W).find((x) => JSON.stringify(G[x]) !== JSON.stringify(W[x]));
  const cut = (x, y) => (k === 'said' ? x.said.map((e, i) => `${JSON.stringify(e) === JSON.stringify(y.said[i]) ? ' ' : '*'} ${JSON.stringify(e).slice(0, 700)}`).join('\n      ') : JSON.stringify(x[k]));
  console.log(`FAIL callaudio: ${kind}, scene ${scene}, step ${steps}, seed ${seed}: ${JSON.stringify(op).slice(0, 1200)}\n  ${k}\n  js  ${cut(W, G)}\n  c++ ${cut(G, W)}\n  env ${JSON.stringify(env).slice(0, 500)}\n  before:\n${past.slice(0, -1).map((x) => `    ${JSON.stringify(x).slice(0, 260)}`).join('\n')}`);
  process.exit(1);
}
const change = async (o) => { Object.assign(env, plain(o)); await step(['env', plain(o)], () => {}); };

// ---- answers ----
const NAMES = ['Pixel 7', 'pixel 7 ', 'Galaxy', 'ÜBER Phone', '', 'Ann’s iPhone'];
const ADDR = ['A1:B2:C3:D4:E5:F6', 'a1:b2:c3:d4:e5:f7', '00:11:22:33:44:55', ''];
const AG = '0000111f-0000-1000-8000-00805f9b34fb';
const MICS = ['USB Audio', 'Built-in Audio', 'Gone', 'Headset (Bluetooth)', 'USB Audio (0d8c:0014)', ''];
const ERRS = ['Call failed: No route to host\nmore', 'Call failed: org.freedesktop.DBus.Error.ServiceUnknown', 'The name org.bluez was not provided by any .service files', 'org.bluez.Error.AlreadyConnected', 'Already Connected', 'Call failed: Invalid arguments', 'org.bluez.Error.InvalidArguments', 'org.bluez.Error.NotSupported', 'br-connection-profile-unavailable ProfileUnavailable', '', 'x'.repeat(300), 'CALL FAILED:   Page Timeout'];
const bad = (cmd) => { const e = pick(ERRS), late = chance(0.15); return pick([{ missing: true, out: '', err: '', why: `spawn ${cmd[0]} ENOENT` }, { late, out: '', err: late ? '' : e, why: `Command failed: ${cmd.join(' ')}\n${late ? '' : e}` }, { late, out: '', err: late ? '' : e, why: `Command failed: ${cmd.join(' ')}\n${late ? '' : e}` }]); };
const v = (data, type = 's') => (chance(0.02) ? data : { type, data });
function bluez() {
  if (chance(0.45)) return { '/org/bluez/hci0': { 'org.bluez.Adapter1': { Address: v(ADDR[2]), Powered: v(true, 'b') } }, '/org/bluez/hci0/dev_1': { 'org.bluez.Device1': { Address: v(ADDR[0]), Paired: v(true, 'b'), Adapter: v('/org/bluez/hci0', 'o'), Alias: v('Pixel 7'), UUIDs: v([AG], 'as') } } };
  const o = {}, free = [...ADDR].sort(() => r() - 0.5), ads = pick([1, 1, 1, 1, 2, 0]);
  if (yes()) o['/org/bluez'] = { 'org.bluez.AgentManager1': {} };
  for (let k = 0; k < ads; k++) o[`/org/bluez/hci${k}`] = { 'org.bluez.Adapter1': { Address: v(pick([ADDR[2], ADDR[2], ADDR[1], ''])), Powered: v(chance(0.88), 'b') } };
  for (let k = chance(0.06) ? 60 : int(0, 4); k; k--) o[`/org/bluez/hci${int(0, 1) && chance(0.3) ? 1 : 0}/dev_${k}`] = { 'org.bluez.Device1': {
    Address: v(k > 4 ? `AA:${k}` : free.pop()), Paired: v(chance(0.9), 'b'), Adapter: v(chance(0.95) ? '/org/bluez/hci0' : '/org/bluez/hci1', 'o'),
    ...(chance(0.9) ? { Alias: v(pick(NAMES)) } : {}), ...(yes() ? { Name: v(pick(NAMES)) } : {}),
    ...(chance(0.8) ? { UUIDs: v(pick([[AG], [AG.toUpperCase(), 'x'], ['x'], []]), 'as') } : {}), ...(chance(0.7) ? { Class: v(pick([0x5a020c, 0x240404, 0x200, 0, -1]), 'u') } : {}) } };
  return o;
}
const pactl = () => Array.from({ length: int(0, 5) }, () => pick([null, { index: pick([int(1, 90), int(1, 90), int(1, 90), 1.5, 'x']), name: pick(['alsa.usb', 'alsa.pci', 'bt.1']), description: pick([...MICS, 'USB Audio (0D8C:0014)', undefined]),
  properties: pick([{ 'node.name': 'bluez_input.A1_B2_C3_D4_E5_F6.0' }, { 'api.bluez5.address': 'A1:B2:C3:D4:E5:F6' }, { 'api.bluez5.address': 'A1:B2:C3:D4:E5:F6', p: 'a2dp-source' }, { a: 'Firefox', b: 'é' }, undefined]) }]));
function answerTo(l) {
  if (l[0] === 'run') {
    const c = l[1], ok = (out = '') => ({ ok: true, out, err: '', why: '' });
    if (chance(c.includes('ConnectProfile') ? 0.3 : 0.06)) return bad(c);
    if (c.includes('GetManagedObjects')) return ok(chance(0.03) ? pick(['', '{"type":"x"}', 'rubbish']) : JSON.stringify({ type: 'a{oa{sa{sv}}}', data: [bluez()] }));
    if (c.includes('get-property')) return ok(pick(['{"type":"b","data":true}', '{"type":"b","data":false}', 'x']));
    if (c.includes('list')) return ok(chance(0.05) ? pick(['', '{}', 'x']) : JSON.stringify(pactl()));
    if (c.includes('get-source-mute')) return ok(pick(['Mute: yes\n', 'Mute: no\n']));
    return ok();
  }
  if (l[0] === 'package') {
    return pick([{ ok: true }, { ok: true }, { ok: true }, { ok: true }, { error: 'root certificate which is not trusted by the TRUST provider' }, { error: '0x80073CFF' }, { error: 'x'.repeat(200) }, {}, { error: 'Timed out', thrown: true }]);
  }
  if (l[0] === 'push') return pick([{ code: 0, out: '', err: '' }, { code: 0, out: '', err: '' }, { code: 0, out: '', err: '' }, { code: 1, out: 'said ', err: '' }, { code: 1, out: '', err: ' no device\n' }, { code: 1, out: '', err: '' }]);
  if (l[0] === 'forward') return chance(0.85) ? { port: int(1024, 65535), error: '' } : { error: 'cannot bind' };
  return { may: chance(0.85) };
}
async function answer() {
  if (!asked.size) return;
  const all = [...asked.keys()], n = chance(0.75) ? all[0] : pick(all), { l, fn } = asked.get(n);
  asked.delete(n);
  const a = answerTo(l), m = plain(a);
  await step(['answer', n, m], () => fn(l[0] === 'package' ? { ...a, text: chance(0.9) || !a.ok ? `noise\n${JSON.stringify(m)}\n` : `${JSON.stringify(m)}` } : a));
}
// What the helper of Windows or the Mac says.
const devices = () => pick([[], undefined, Array.from({ length: chance(0.05) ? 25 : int(1, 3) }, (_, k) => pick([{ id: ADDR[k % 3] || 'z', name: pick(NAMES) }, { id: ADDR[k % 3], name: pick(NAMES) }, { id: `d${k}`, ...(kind === 'windows' ? {} : { name: 'Old' }) }, { id: 5 }, null, { id: '' }]))]);
const helperSays = (win) => pick([
  () => ({ ev: 'info', devices: devices(), address: pick([ADDR[0], ADDR[2], '', undefined]), ...(chance(0.1) ? { power: false } : {}), ...(win && chance(0.14) ? { identity: false } : {}), ...(win && chance(0.04) ? { calls: false } : {}) }),
  () => ({ ev: 'info', devices: [{ id: ADDR[0], name: 'Pixel 7' }] }),
  () => ({ ev: 'state', state: pick(['connected', 'connected', 'connecting', 'released', 'waiting', 'lost', 'failed']), ...(yes() ? { why: pick(['mic', 'headset', '']) } : {}), ...(chance(0.2) ? { access: pick(win ? ['DeniedByUser', 'Allowed', 'Allowed', 'DeniedBySystem', ''] : ['x']) } : {}), ...(chance(0.4) ? { error: pick(['unregistered', 'busy', 'e'.repeat(200), '']) } : {}) }),
  () => ({ ev: 'call', status: pick(['incoming', 'dialing', 'talking', 'held', 'ended', 'lost', undefined]), here: pick([true, true, false, undefined]), out: yes(), name: pick(['Ann', '', 'n'.repeat(140), undefined]), number: pick(['+94 77', '1'.repeat(60), undefined]) }),
  () => ({ ev: 'routing', local: pick([true, false, undefined]) }), () => ({ ev: 'sco', open: yes() }), () => ({ ev: 'other' }), () => null,
])();
const live = (f = () => true) => [...jobs.values()].filter((p) => !p.over && f(p));
const gone = (p, missing) => step(['gone', p.n, { missing }], () => { p.over = true; if (missing) p.emit('error', new Error('ENOENT')); else p.emit('exit', 1); });

async function audio() {
  env = { saved: pick(['', ADDR[0], ADDR[0], ADDR[2], 'gone']), adapter: chance(0.9), there: chance(0.96), picks: { mic: '', out: '' } };
  if (yes()) env.picks = { mic: pick(MICS), out: pick(MICS) };
  const guard = kind === 'windows' && yes();
  await step(['new', kind, guard], () => {
    it = fresh(`${kind}/callaudio.js`).create({ device: () => env.saved, save: (id) => { env.saved = id; say('save', id); }, guard, picks: () => env.picks });
    it.on('change', () => say('change', plain(it.view)));
    it.on('address', (a) => say('address', a));
    if (kind === 'windows') it._log = (t) => { if (t !== 'ENOENT') say('log', t); };
  });
  for (let k = int(50, 130); k; k--) {
    const x = r();
    if (x < 0.4) await answer();
    else if (x < 0.62 && live().length) {
      const p = pick(live());
      if (kind === 'linux') {
        const l = p.cmd === 'gdbus' ? pick(["PropertiesChanged ('org.bluez.Device1', {'Connected': <false>}, @as [])", "{'RSSI': <int16 -60>}"]) : pick(["Event 'new' on sink-input #5", "Event 'new' on source #3", "Event 'change' on sink-input #5", "Event 'new' on client #9", "Event 'new' on source-output #1"]);
        await step(['out', p.n, Buffer.from(l).toString('base64')], () => p.stdout.emit('data', l));
      } else { const l = JSON.stringify(helperSays(kind === 'windows')); if (l !== 'null') await step(['out', p.n, Buffer.from(l).toString('base64')], () => p.stdout.emit('data', l)); }
    } else if (x < 0.65 && live().length) {
      const p = pick(live());
      await gone(p, kind === 'linux' && p.cmd === 'gdbus' ? true : kind === 'linux' && yes());
    } else if (x < 0.72) { const n = pick(NAMES); await step(['start', n], () => it.start(n)); }
    else if (x < 0.76) { const n = pick(NAMES); await step(['phone', n], () => it.phone(n)); }
    else if (x < 0.78) await step(['stop'], () => it.stop());
    else if (x < 0.8) { if (it.unpair) await step(['unpair'], () => it.unpair()); }
    else if (x < 0.83) { if (it.check) await step(['check'], () => it.check()); }
    else if (x < 0.86) await step(['idle'], () => it.idle());
    else if (x < 0.9) { const h = yes(); await step(['transfer', h], () => it.transfer(h)); }
    else if (x < 0.93) { const h = yes(); await step(['mute', h], () => it.mute(h)); }
    else if (x < 0.945) await change({ picks: { mic: pick(MICS), out: pick(MICS) } });
    else if (x < 0.95) await change({ there: chance(0.8), adapter: chance(0.8), saved: pick(['', ADDR[0], env.saved]) });
    else if (x < 0.96 && kind === 'windows') { const c = pick([['answerCall', 'answer'], ['endCall', 'end'], ['release', 'release'], ['dial', 'dial', '117']]); await step([c[0], ...c.slice(2)], () => it[c[1]](c[2])); }
    else await step(['pass', pick([150, 1500, 5000, 5000, 15000, 20000, 40000, 120000])], () => {});
  }
}

async function sound() {
  env = { adb: chance(0.95), serial: chance(0.95) ? 'S1' : '', there: chance(0.96), waiting: 0 };
  const mic = chance(0.4);
  await step(['new', 'sound', mic], () => {
    const adb = {
      bin: PHONE, server: '/x/scrcpy-server', get available() { return env.adb; },
      push: (p, l, m) => new Promise((ok) => ask(['push', p, 'JAR', m], ok)),
      forward: (p, name) => new Promise((ok, no) => ask(['forward', p, name], (a) => (a.error ? no(new Error(a.error)) : ok(a.port)))),
      unforward: async (p, port) => say('unforward', p, port),
    };
    it = new (fresh('shared/callsound.js').CallSound)({
      adb, serial: () => env.serial || null, askMic: mic ? () => new Promise((ok) => ask(['microphone'], (a) => ok(a.may))) : null, log: (t) => say('log', t),
      makeWindow: (cb) => {
        const n = next('win'), w = { cb };
        w.ready = new Promise((ok) => { w.open = ok; });
        w.send = (m) => say('win', n, m.pcm ? { pcm: Buffer.from(m.pcm).toString('base64') } : m);
        w.close = () => { say('shut', n); wins.delete(n); };
        say('open', n); wins.set(n, w);
        return w;
      },
    });
    it.on('change', () => say('change', plain(it.view)));
  });
  const APPS = ['', '', '', '', 'com.whatsapp', 'com.whatsapp', 'com.discord', 'x; reboot', 'a.', '.a', 'a..b', 'A1_.b', '1a.b', 'com', 'a.1'];
  for (let k = int(50, 130); k; k--) {
    const x = r(), l = live(), w = [...wins.keys()];
    if (x < 0.3) await answer();
    else if (x < 0.4 + (it.view.state === 'starting' ? 0.06 : 0) && w.length) { const n = pick(w); await step(['ready', n], () => wins.get(n).open()); }
    else if (x < 0.44 && w.length) { const n = pick(w); await step(['failed', n, 'no such device'], () => wins.get(n).cb.failed('no such device')); }
    else if (x < 0.5 && w.length) { const n = pick(w), b = Buffer.from([int(0, 255), 1]); await step(['mic', n, b.toString('base64')], () => wins.get(n).cb.sound(b)); }
    else if (x < 0.66 && l.length) {
      const p = pick(l), chats = /chats$/.test(p.args[3]);
      if (!chats && !(it.run && it.run.proc === p) && !p.listed) continue; // stopped before it listens: ours doesn't ask for its port any more
      const listed = p.listed; p.listed = true;
      let t = chats ? pick(['CHAT com.discord Discord\n', 'CHAT bad;rm x\n', 'CHAT com.x\r\n', `CHAT com.y ${'n'.repeat(80)}\nCHAT com.z  two\n`, 'CHAT a.b B\n'.repeat(20), 'DONE\n', 'DONE\n', 'ERR old because\n', 'ERR\n'])
        : !listed ? 'LISTEN\n' : pick(['OK redirected\n', 'OK redirected\r\n', 'OK\n', 'NOTE something\n', 'NOTE\n', '\n', `ERR ${pick(['old', 'phone', 'nocall', 'nochat', 'sound', 'mic', 'what'])} be cause\n`, 'END closed\n', 'END left\n', 'END mic x\n']);
      while (t) { const c = chance(0.8) ? t.length : int(1, t.length), b = t.slice(0, c); t = t.slice(c); await step(['out', p.n, Buffer.from(b).toString('base64')], () => { const mine = it.run && it.run.proc === p; p.stdout.emit('data', b); if (!mine) said = said.filter((e) => e[0] !== 'log'); }); } // one that's stopped still writes its log there
    } else if (x < 0.69 && l.length) { const p = pick(l), t = pick(['Killed\n', 'e'.repeat(300), ' ']); await step(['err', p.n, Buffer.from(t).toString('base64')], () => p.stderr.emit('data', t)); }
    else if (x < 0.72 && l.length) await gone(pick(l), false);
    else if (x < 0.77 && tcps.size) { const n = pick([...tcps.keys()]), c = tcps.get(n); if (!c.up) { c.up = true; if (!said.some((e) => e[0] === 'hang' && e[1] === n) && it.run && it.run.socket === c) await step(['up', n], () => c.emit('connect')); } else if (it.run && it.run.socket === c) { const b = Buffer.from([int(0, 255)]); await step(['data', n, b.toString('base64')], () => c.emit('data', b)); } }
    else if (x < (it.view.state === 'on' || it.view.state === 'starting' ? 0.785 : 0.86)) { const a = pick(APPS); await step(['start', a], () => { it.start(a); }); }
    else if (x < 0.86) await answer();
    else if (x < 0.875) await step(['stop'], () => it.stop());
    else if (x < 0.92) { const h = yes(); await step(['mute', h], () => it.mute(h)); }
    else if (x < 0.93) await step(['forget'], () => { it.pushed = ''; });
    else if (x < 0.95) await step(['chats'], () => { it.chats().then((c) => say('chats', c, ''), (e) => say('chats', null, e.message)); });
    else if (x < 0.965) await change({ adb: chance(0.9), serial: chance(0.9) ? pick(['S1', 'S2']) : '', there: chance(0.9), waiting: pick([0, 0, 15999, 16000]) });
    else await step(['pass', pick([100, 3999, 4000, 10000, 20000])], () => {});
  }
}

async function bridge() {
  env = {};
  const log = console.log;
  await step(['new', 'bridge'], () => { it = new (fresh('shared/callbridge.js').CallBridge)(() => say('change', [it.state, it.why])); });
  console.log = (t) => { if (/^\[calls\] /.test(t)) say('log', t.slice(8)); else log(t); };
  for (let k = int(10, 40); k; k--) {
    const x = r(), l = [...pages.values()].filter((w) => !w.gone);
    if (x < 0.3) { const o = { phone: 'iPhone', mic: pick(MICS), out: pick(MICS), muted: yes() }; await step(['start', o], () => it.start({ ...o })); }
    else if (x < 0.65 && l.length) {
      const w = pick(l), m = pick([{ state: 'ready' }, { state: 'ready' }, { state: 'on', mic: 'M', out: 'O' }, { state: 'on', mic: '', out: 'O' }, { state: 'failed', why: pick(['no line', 'w'.repeat(200), '']) }, { state: 'x' }, {}]);
      await step(['page', w.n, m], () => ipc.emit('callbridge-state', { sender: w.webContents }, m));
    } else if (x < 0.7 && l.length) { const w = pick(l); await step(['closed', w.n], () => { w.gone = true; w.closed(); }); }
    else if (x < 0.85) { const h = yes(); await step(['mute', h], () => it.mute(h)); }
    else if (x < 0.95) await step(['stop'], () => it.stop());
  }
  console.log = log;
  ipc.removeAllListeners();
}

// The same with real programs: what a missing, a late and a failing one is taken for, lines while they come, and one whose stdin closes.
function real() {
  if (process.platform === 'win32') return;
  const got = cp.spawnSync(bin, ['real'], { encoding: 'utf8', timeout: 20000 });
  const want = [['missing', { ok: false, missing: true, late: false, out: '', err: '' }], ['fails', { ok: false, missing: false, late: false, out: 'o\n', err: 'why not' }], ['silent', { ok: false, missing: false, late: false, out: '', err: '', why: 'Command failed: sh -c exit 4\n' }],
    ['late', { ok: false, missing: false, late: true, out: '', err: '' }], ['fine', { ok: true, missing: false, late: false, out: 'é\n', err: 'noted' }], ['line', 'one'], ['line', 'two'], ['watched', false], ['nothing to watch', true],
    ['helper', { ev: 'got', m: { cmd: 'info' } }], ['helper gone'], ['held', 'got key'], ['held', 'let go'], ['held ended', 7]].map((x) => JSON.stringify(sorted(x))).sort().join('\n');
  const has = got.stdout.trim().split('\n').map((l) => JSON.stringify(sorted(JSON.parse(l)))).sort().join('\n');
  if (got.status === 0 && has === want) return;
  console.log(`FAIL callaudio: real programs: ended with ${got.status} ${got.stderr}\n${has}\n  should be\n${want}`);
  process.exit(1);
}

(async () => {
  real();
  for (scene = 1; scene <= Number(count); scene++) {
    past.length = 0; timers = []; asked = new Map(); jobs = new Map(); tcps = new Map(); wins = new Map(); pages.clear(); ids = {}; dice = 0;
    kind = ['linux', 'windows', 'sound', 'mac', 'linux', 'sound', 'windows', 'bridge'][scene % 8];
    await (kind === 'sound' ? sound() : kind === 'bridge' ? bridge() : audio());
  }
  over = true;
  console.log(`callaudio: ${count} scenes the same, ${steps} steps, ${things} things done (seed ${seed}): ${JSON.stringify(kinds)}, ${JSON.stringify(states)}`);
  child.stdin.end();
})();
