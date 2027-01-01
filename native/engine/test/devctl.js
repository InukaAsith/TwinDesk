// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// devctl, devlocal and perf in C++ against shared/{devctl,devctl-mesh,devadb,appinfo,devlocal,perf}.js in the same made-up world: a clock, one device
// or three, the system's programs that say anything, fail or answer late, a phone's adb. After every step what was sent, run and shown is
// the same. node devctl.js <program> [sessions] [seed]
'use strict';
const cp = require('child_process');
const { EventEmitter } = require('events');
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');
const [bin, sessions = '60', seed = '1'] = process.argv.slice(2);
const print = console.log.bind(console);
console.log = () => {};
let s = Number(seed) | 0;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const n = (k) => Math.floor(r() * k), chance = (p) => r() < p, pick = (l) => l[n(l.length)];
const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });

// ---- the world ----
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'devctl-'));
process.on('exit', () => fs.rmSync(top, { recursive: true, force: true }));
let now = 1790000000000, timers = [], ids = 0, said = [], env, runs, shells, rings, note, last = [];
Date.now = () => now;
global.setTimeout = (fn, ms) => { timers.push({ at: now + ms, id: ++ids, fn }); return ids; };
global.setInterval = (fn, ms) => { const key = { every: true }; const go = (at) => timers.push({ at, id: ++ids, key, fn: () => { go(at + ms); fn(); } }); go(now + ms); return key; };
global.clearTimeout = global.clearInterval = (id) => { timers = timers.filter((t) => t.id !== id && t.key !== id); };
const flush = async () => { for (let k = 0; k < 4; k++) await new Promise((w) => setImmediate(w)); };
async function pass(ms) {
  const end = now + ms;
  for (;;) {
    let t = null;
    for (const x of timers) if (x.at <= end && (!t || x.at < t.at || (x.at === t.at && x.id < t.id))) t = x;
    if (!t) break;
    now = t.at, timers.splice(timers.indexOf(t), 1), t.fn();
    await flush();
  }
  now = end;
}
cp.execFile = (c, a, o, done) => { said.push(['run', [c, ...a], o.timeout]); runs.push({ c: [c, ...a], done }); };
cp.spawn = (c, a) => {
  const p = new EventEmitter(), k = rings.length;
  p.pid = 5000 + k, p.kill = () => said.push(['kill', k]);
  said.push(['spawn', [c, ...a]]), rings.push(p);
  return p;
};
const kill = process.kill;
process.kill = (pid, how) => (pid <= -5000 ? said.push(['kill', -pid - 5000]) : kill.call(process, pid, how));
class Notification extends EventEmitter {
  constructor(o) { super(); this.o = o; }
  static isSupported() { return true; }
  show() { note = this; said.push(['note', { title: this.o.title, body: this.o.body, actions: this.o.actions.map((a) => a.text) }]); }
  close() { note = null; said.push(['note', null]); }
}
const load = Module._load;
Module._load = (what, ...a) => (what === 'electron' ? { Notification } : load(what, ...a));
const under = (f) => (typeof f === 'string' && /^\/(sys\/class\/power_supply|usr\/share\/sounds|opt\/homebrew|usr\/local\/bin|System\/Library|win)/.test(f) ? path.join(top, 'root', f) : f);
for (const k of ['existsSync', 'readdirSync', 'readFileSync']) { const was = fs[k]; fs[k] = (f, ...a) => was(under(f), ...a); }
process.env.SystemRoot = '/win';
const shared = '../../../shared/';
const { DevCtl } = require(shared + 'devctl.js');
const { onHub } = require(shared + 'devctl-mesh.js');
const { DevLocal } = require(shared + 'devlocal.js');
const AppInfo = require(shared + 'appinfo.js');
const perf = require(shared + 'perf.js');
let reading;
perf.shared = ({ battery }) => { reading.battery = battery; return reading; };

// ---- both ----
let rest = '', over = false;
const lines = [], wakes = [];
child.stdin.on('error', () => {});
child.stdout.setEncoding('utf8').on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const w = wakes.shift(); if (w) w(x); else lines.push(x); } });
child.on('close', (c, sig) => { if (over && !c) return; print(`FAIL devctl: the program ended: ${c} ${sig} (seed ${seed})\n${last.slice(-4).join('\n')}`); process.exit(1); });
const line = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((w) => wakes.push(w)));
const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);
function plain([l, v]) { // each kind in its order: what a promise puts off by a moment isn't a difference
  const o = {};
  for (const x of l) (o[x[0] === 'send' ? 'send ' + x[1] : /kill|spawn|note/.test(x[0]) ? 'ring' : x[0]] ||= []).push(x);
  return JSON.stringify(sorted([o, v === undefined ? null : v]));
}
let steps = 0, all = {}, local, hub, set, solo;
async function step(op, fn, view = true) {
  steps++, said = [];
  const m = JSON.stringify({ ...op, now, env });
  last.push(m), last = last.slice(-9);
  child.stdin.write(m + '\n');
  const theirs = line();
  let v = await fn();
  await flush();
  if (view) v = solo ? solo.view : set.view;
  for (const x of said) { const w = x[0] === 'send' ? x[2].t : x[0]; all[w] = (all[w] || 0) + 1; }
  const a = plain(JSON.parse(JSON.stringify([said, v === undefined ? null : v]))), b = plain(JSON.parse(await theirs));
  if (a === b) return;
  let k = 0;
  while (a[k] === b[k]) k++;
  print(`FAIL devctl, seed ${seed}, step ${steps}:\n  ${last.join('\n  ')}\n js  ${a.slice(Math.max(0, k - 300), k + 300)}\n cpp ${b.slice(Math.max(0, k - 300), k + 300)}`);
  process.exit(1);
}

// ---- what comes ----
const TOOLS = ['paplay', 'pw-play', 'canberra-gtk-play', 'loginctl', 'systemctl', 'bluetoothctl', 'gsettings', 'wpctl', 'pactl', 'blueutil'];
const ODD = [null, 0, 1, -1, 0.5, 2, 1e9, '0.4', '', ' 1 ', 'x', true, false, [], [0.3], [1, 2], {}, { a: 1 }];
const DOS = ['ring', 'ringStop', 'lock', 'sleep', 'bluetooth', 'dnd', 'volume', 'qs', 'ringer', 'mediaHere', 'unlock', 'toString', 7];
const QS = ['wifi', 'bluetooth', 'data', 'hotspot', 'torch', 'dnd', 'rotate', 'autobright', 'saver', 'nfc'];
const maybe = (o, k, v, p = 0.7) => { if (chance(p)) o[k] = chance(0.12) ? pick(ODD) : v; };
const version = () => pick(['3.6.5', '3.6.4', '3.7.0-beta.2', '3.7.0-beta.10', '3.7.0-beta', '3.7.0', '4.0.0', '3.7.0-beta.2.1', '3.7.0-1', '3.7.0-', '3.7.0-beta.x', '3.7', 'x', '', '3.7.0+7', '10.0.0', '3.7.0-é', '3.7.0--x', '3.7.0-beta.-']);
function state() {
  const m = { t: 'dev.state' }, can = {};
  for (const k of DOS) if (chance(0.7)) can[k] = chance(0.9) ? true : pick(ODD);
  maybe(m, 'can', can, 0.95), maybe(m, 'ringing', chance(0.3)), maybe(m, 'bluetooth', chance(0.5)), maybe(m, 'dnd', chance(0.5)), maybe(m, 'volume', r());
  if (chance(0.6)) {
    const q = {}, detail = {}, panel = {}, vols = {};
    for (const k of QS) { maybe(q, k, chance(0.5)); maybe(detail, k, 'Wi-Fi ' + 'é'.repeat(n(60)), 0.3); maybe(panel, k, true, 0.4); }
    for (const k of ['ring', 'notification', 'alarm', 'odd']) maybe(vols, k, r() * 1.2);
    maybe(q, 'detail', detail), maybe(q, 'panel', panel), maybe(q, 'volume', r()), maybe(q, 'vols', vols), maybe(q, 'ringer', pick(['ring', 'vibrate', 'silent', 'loud']));
    maybe(m, 'qs', q, 1);
  }
  if (chance(0.4)) maybe(m, 'info', Object.fromEntries(['storageUsed', 'storageTotal', 'wifi', 'cell', 'signal'].map((k) => [k, chance(0.2) ? pick(ODD) : k.startsWith('s') && k !== 'signal' ? r() * 1e11 : 'n'.repeat(n(80))])), 1);
  maybe(m, 'app', { v: chance(0.1) ? pick(ODD) : version(), f: chance(0.1) ? pick(ODD) : ['lane', 'fastFiles', 'h265', 'chats', 'new', 3].filter(() => chance(0.7)) }, 0.8);
  maybe(m, 'asks', 1, 0.7), maybe(m, 'ask', true, 0.4), maybe(m, 'battery', pick([0, 57, 100, 101, 33.3])), maybe(m, 'charging', chance(0.5));
  maybe(m, 'top', Array.from({ length: n(16) }, () => (chance(0.1) ? 5 : 'com.app' + 'x'.repeat(n(250)))), 0.3);
  return m;
}
const command = () => { const c = { do: pick(DOS) }; maybe(c, 'on', chance(0.5)), maybe(c, 'level', pick([r(), 0.125, 0.0625, 0.375, 1, 0, 0.005])), maybe(c, 'id', pick(QS)), maybe(c, 'mode', pick(['ring', 'silent', 'a longer one than'])), maybe(c, 'stream', pick(['media', 'ring', 'alarm', 'notification']), 0.5); return c; };
function answer(c) { // what a program says
  if (chance(0.06)) return pick(['', 'something else', 'null', '7', '[]', '{"bt":5}', 'Volume: x 7', '%', 'é']);
  const l = c.join(' ');
  if (l.includes('ConvertTo-Json')) return JSON.stringify({ ...(chance(0.8) ? { bt: pick(['On', 'Off', 'Unknown', '']) } : {}), dnd: chance(0.5), ...(chance(0.6) ? { batt: pick([0, 55, 100, 255]), plug: 1 + n(11) } : {}) });
  if (l.includes('::Get()')) return pick(['0.5', '0,37', '1', '0', '4.2E-05', '1.5', '-1', 'NaN']);
  if (l.includes('BatteryStatus')) return pick(['', `${n(120)} ${1 + n(11)}`, '5', '55 x', '7 2 3', ' 7 2']);
  if (l.includes('output volume of')) return pick(['50', '0', '100', 'missing value', '33.5']);
  if (l.endsWith('-p')) return pick(['1', '0']);
  if (c[0] === 'pmset') return pick(["Now drawing from 'Battery Power'", "Now drawing from 'AC Power'"]) + '\n' + pick([` -InternalBattery-0 (id=1234)\t${n(101)}%; ${pick(['charging', 'discharging', 'charged', 'AC attached; not charging', 'finishing charge', '', '(no)', ' 5'])}; 3:12 remaining present: true`, ' -Mouse\t40%; charging', ' -InternalBattery-0 5% 6%; charged', ' -InternalBattery-0\n 7%; charged', '']);
  if (c[0] === 'wpctl') return pick(['Volume: 0.45', 'Volume: 1.20 [MUTED]', 'Volume: 0.5.5', 'Volume:', 'Volume: x Volume:\t0.3']);
  if (c[0] === 'pactl') return pick(['Volume: front-left: 29491 /  45% / -20.8 dB,   front-right: 29491 /  45% / -20.8 dB', 'No sink', 'Volume: front-left: 80000 / 122%']);
  if (c[0] === 'bluetoothctl') return pick(['Controller AA\n\tPowered: yes\n', 'Controller AA\n\tPowered: no\n', 'Controller AA\n\tPowered:yes', 'No default controller available']);
  if (c[0] === 'gsettings') return pick(['true', 'false']);
  return '';
}
const put = (f, v) => { const at = path.join(top, f); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, v); };
function computer() { // its files and tools
  fs.rmSync(path.join(top, 'root'), { recursive: true, force: true }), fs.mkdirSync(path.join(top, 'root'), { recursive: true });
  for (const b of ['hidpp_battery_0', 'BAT1', 'AC', 'BAT0']) if (chance(0.4)) {
    put(`root/sys/class/power_supply/${b}/type`, b === 'AC' ? 'Mains\n' : 'Battery\n');
    if (b[0] === 'h' || chance(0.1)) put(`root/sys/class/power_supply/${b}/scope`, 'Device\n');
    if (chance(0.9)) put(`root/sys/class/power_supply/${b}/capacity`, pick(['57\n', '100', '0\n', '', 'x\n', '255']));
    put(`root/sys/class/power_supply/${b}/status`, pick(['Charging\n', 'Full\n', 'Not charging\n', 'Discharging\n']));
  }
  for (const f of ['usr/share/sounds/freedesktop/stereo/phone-incoming-call.oga', 'usr/share/sounds/freedesktop/stereo/bell.oga', 'opt/homebrew/bin/blueutil', 'usr/local/bin/blueutil', 'win/Media/Alarm01.wav', 'win/Media/notify.wav', 'System/Library/CoreServices/Menu Extras/User.menu/Contents/Resources/CGSession']) if (chance(0.5)) put('root/' + f, '');
}
function tools() {
  const d = path.join(top, 'bin');
  fs.rmSync(d, { recursive: true, force: true }), fs.mkdirSync(d);
  env.tools = {};
  for (const t of TOOLS) if (chance(0.75)) put('bin/' + t, ''), env.tools[t] = true;
}

async function begin() {
  timers = [], runs = [], shells = [], rings = [], note = null;
  const platform = pick(['linux', 'linux', 'darwin', 'win32']), one = chance(0.35), v = chance(0.9) ? version() : '', watches = chance(0.8), called = chance(0.5) ? 'Their name' : '', busy = chance(0.8);
  env = { tools: {}, peers: {}, selected: 'a', watching: true, adb: chance(0.6), look: { idle: 10, all: 20 }, levels: { ram: 0.5, temp: 50 }, disk: { used: 5, total: 10 } };
  for (const id of ['a', 'b', 'c']) env.peers[id] = { up: false, name: pick(['PC', 'Mäc', '']), os: pick(['win', 'mac', 'linux', 'android', 'android', 'ios']) };
  computer(), tools();
  const desktop = pick(['GNOME', 'ubuntu:GNOME', 'KDE', 'X-Budgie', '']);
  process.env.XDG_CURRENT_DESKTOP = desktop, process.env.PATH = path.join(top, 'bin');
  const mine = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...mine, value: platform });
  local = new DevLocal();
  // Different on purpose: a ringing stopped after its two minutes is told too, and one that ended leaves no timer.
  const ring = local._ring;
  local._ring = function (on) { const was = this.ringTimer; ring.call(this, on); if (on && this.ringer && this.ringTimer !== was) { clearTimeout(this.ringTimer); this.ringTimer = setTimeout(() => { this._ring(false); if (this.onStop) this.onStop(); }, 120000); } };
  Object.defineProperty(process, 'platform', mine);
  reading = new perf.Perf({ now: () => now, counters: () => env.look, levels: async () => ({ ram: env.levels.ram ?? undefined, temp: env.levels.temp ?? undefined }), disk: async () => env.disk });
  const changed = () => said.push(['change']), old = (o) => said.push(['outdated', o]);
  const adb = () => (env.adb ? { serial: 's', adb: { shell: (serial, l, { timeout }) => new Promise((ok, no) => { said.push(['adb', l, timeout]); shells.push({ ok, no }); }) } } : null);
  solo = set = hub = null;
  await step({ op: 'begin', platform, solo: one, version: v, watches, called, perf: busy, desktop, root: path.join(top, 'root'), memTotal: os.totalmem() }, () => {
    const watching = watches ? () => env.watching : null;
    const cur = (id) => { const p = env.peers[id]; return p.up ? { deviceId: id, name: p.name, os: p.os } : null; };
    if (one) {
      const link = new EventEmitter();
      link.send = (m) => said.push(['send', 'a', m]);
      Object.defineProperty(link, 'current', { get: () => cur('a') });
      solo = new DevCtl({ link, local, version: v, adb, watching, peerName: called ? () => called : null, perf: busy ? {} : null });
      solo.on('change', changed), solo.on('outdated', old);
      return;
    }
    hub = new EventEmitter();
    const links = {};
    Object.defineProperty(hub, 'selectedId', { get: () => env.selected });
    hub.scoped = (id) => (links[id] = Object.assign(new EventEmitter(), { send: (m) => said.push(['send', id, m]), status: {} }));
    hub.links = links, hub._connectedIds = () => [];
    hub.sessions = { get: (id) => { const p = env.peers[id]; return p && { connected: p.up, displayName: () => p.name, peerOs: p.os }; } };
    set = onHub(hub, { local, make: (link, id) => new DevCtl({ link, local, sharedLocal: true, version: v, watching: watching && (() => watching() && hub.selectedId === id), adb: () => (hub.selectedId === id ? adb() : null) }) });
    set.on('change', changed), set.on('outdated', old);
  });
}
const send = (id, type, m) => (solo ? solo.link.emit(type, m) : hub.links[id] && hub.links[id].emit(type, m));

(async () => {
  for (let k = Number(sessions); k--;) {
    await begin();
    for (let left = 60 + n(120); left--;) {
      if (chance(0.1)) env.watching = chance(0.6);
      if (chance(0.1)) env.adb = chance(0.6);
      if (chance(0.05)) env.selected = pick(['a', 'b', 'c', '']);
      if (chance(0.03)) tools();
      if (chance(0.03)) computer();
      if (chance(0.3)) env.look = { idle: env.look.idle + n(100), all: env.look.all + n(200), net: chance(0.3) ? null : { down: n(1e6), up: n(1e6) } }, env.levels = { ram: pick([null, r(), 1.4]), temp: pick([null, 61.5, 40]) }, env.disk = pick([null, { used: 3, total: 9 }]);
      const id = solo ? 'a' : pick(['a', 'b', 'c']), p = env.peers[id], what = r();
      const wait = runs.map((x, i) => [x, i]).filter(([x]) => x);
      if (wait.length && chance(0.45)) { // mostly the first
        const [x, i] = chance(0.8) ? wait[0] : pick(wait), ok = chance(0.92), out = answer(x.c);
        runs[i] = null;
        await step({ op: 'ran', n: i, ok, out: out.trim() }, () => x.done(ok ? null : new Error('no'), out));
      } else if (!p.up || what < 0.04) {
        p.up = !p.up;
        if (p.up && chance(0.2)) p.name = pick(['PC', 'New']);
        await step({ op: p.up ? 'up' : 'down', id }, () => { send(id, p.up ? 'welcome' : 'closed', {}); if (hub && p.up) hub.emit('peerAdded', id); });
      } else if (what < 0.24) { const m = state(); await step({ op: 'message', id, m }, () => send(id, m.t, m)); }
      else if (what < 0.4) { const m = { t: 'dev.do', ...command() }; await step({ op: 'message', id, m }, () => send(id, m.t, m)); }
      else if (what < 0.47) await step({ op: 'message', id, m: { t: 'perf.ask' } }, () => send(id, 'perf.ask', {}));
      else if (what < 0.62) { const c = command(); const v = (solo || set).view, open = v && v.qs ? Object.keys(v.qs.panel) : []; if (chance(0.4)) Object.assign(c, { do: 'qs', id: pick(open.length ? open : QS) }); await step({ op: 'act', c }, () => { (solo || set).do(c); }); }
      else if (what < 0.66) await step({ op: 'look' }, () => (solo || set).look());
      else if (what < 0.7) await step({ op: 'peek', id }, () => { const d = solo || set.byId.get(id); if (d) d.peek(); });
      else if (what < 0.76 && shells.some(Boolean)) { const i = shells.findIndex(Boolean), h = shells[i], ok = chance(0.7); shells[i] = null; await step({ op: 'shell', n: i, ok }, () => (ok ? h.ok({ code: 0 }) : chance(0.5) ? h.ok({ code: 1 }) : h.no(new Error('gone')))); }
      else if (what < 0.78 && rings.length) { const i = rings.length - 1 - (rings.length > 1 ? n(2) : 0), t = rings[i] === local.ringer ? local.ringTimer : 0; await step({ op: 'rung', n: i }, () => { rings[i].emit('exit'); if (t) clearTimeout(t); }); }
      else if (what < 0.8 && note) await step({ op: 'click' }, () => { note.emit(pick(['click', 'action'])); });
      else if (what < 0.84) { const known = chance(0.4); await step({ op: 'battery', known }, () => (known ? local.batteryKnown() : local.batteryNow()), false); }
      else if (what < 0.85) await step({ op: 'powerCan' }, () => local.powerCan(), false);
      else if (what < 0.86) { const act = pick(['restart', 'shutdown', 'unlock']); await step({ op: 'power', act }, () => { local.power(act); }); }
      else if (what < 0.87) { const a = version(), b = version(), f = pick([null, ['lane'], []]), phone = chance(0.3); await step({ op: 'versions', a, b, f, phone }, () => [AppInfo.compare(a, b), AppInfo.clean({ v: a, f }), AppInfo.check(a, AppInfo.clean({ v: b, f }), { phone })], false); }
      else { const ms = pick([100, 300, 600, 1500, 5000, 30000, 60000, 60000, 125000]); await step({ op: 'pass', ms }, () => pass(ms)); }
    }
  }
  for (const text of ['MemTotal: 1000 kB\nMemFree: 10 kB\nMemAvailable:  750 kB\n', '', 'MemTotal: 0 kB\nMemAvailable: 5 kB', 'MemTotal:5\nMemAvailable: 5 kB']) await step({ op: 'ram', text }, () => perf.linuxRam(text), false);
  const base = 'net';
  put(`${base}/eth0/device/x`, ''), put(`${base}/eth0/statistics/rx_bytes`, '100\n'), put(`${base}/eth0/statistics/tx_bytes`, '7\n'), put(`${base}/tun0/statistics/rx_bytes`, '9'), put(`${base}/tun0/statistics/tx_bytes`, '9'), put(`${base}/wlan0/device/x`, ''), put(`${base}/wlan0/statistics/rx_bytes`, ''), put(`${base}/wlan0/statistics/tx_bytes`, '4');
  for (const root of [path.join(top, base), path.join(top, 'none')]) await step({ op: 'net', root }, () => perf.linuxNet(root), false);
  over = true, child.stdin.end();
  print(`devctl: ok, ${steps} steps (seed ${seed}): ${JSON.stringify(all)}`);
  process.exit(0);
})().catch((e) => { print(`FAIL devctl, seed ${seed}: ${e.stack}\n${last.join('\n')}`); process.exit(1); });
