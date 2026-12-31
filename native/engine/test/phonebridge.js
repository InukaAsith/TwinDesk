// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phonebridge.cpp against today's six {linux,windows,mac}/{,mesh/}phone-bridge.js with the real shared/{adbrest,listenerfix,clippoll,
// phonemodes}.js under them: the same phones that come and go, answers of adb (or none), settings, windows, codes and time to both, and
// after every step what each did, in order, what the page shows and what the pointer's half knows.
// node phonebridge.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process');
const { EventEmitter } = require('events');
const fs = require('fs');
const Module = require('module');
const path = require('path');
const ROOT = path.join(__dirname, '../../..');
const [bin, count = '240', seed = '1'] = process.argv.slice(2);
const print = console.log;
console.log = console.warn = () => {}; // theirs
const oops = [];
process.on('unhandledRejection', (e) => { if (!/null \(reading 'deviceId'\)/.test(e.message)) oops.push(e); }); // their look goes on for a phone that has left

// One clock for the JavaScript, moved by hand, as the C++ has.
const real = { immediate: setImmediate };
let now = 1000000, next = 0, timers = [];
Date.now = () => now;
global.setTimeout = (fn, ms) => { const t = { at: now + Math.max(ms, 1), id: ++next, fn, unref() {} }; timers.push(t); return t; };
global.setInterval = (fn, ms) => { const t = { at: now + ms, id: ++next, fn: () => { t.at = now + ms; t.id = ++next; timers.push(t); fn(); }, unref() {} }; timers.push(t); return t; };
global.clearTimeout = global.clearInterval = (t) => { timers = timers.filter((x) => x !== t); };
const settle = () => new Promise((r) => real.immediate(r));
const pass = async (ms) => { const to = now + ms; for (;;) { const t = timers.sort((a, b) => a.at - b.at || a.id - b.id)[0]; if (!t || t.at > to) break; timers.shift(); now = t.at; t.fn(); await settle(); } now = to; };

let s = Number(seed) >>> 0;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const chance = (p) => r() < p;
const plain = (x) => JSON.parse(JSON.stringify(x));
const maybe = (o, k, l, p = 0.4) => { if (chance(p)) o[k] = pick(l); return o; };

// ---- what's under theirs ----
let log = [], sessions = 0, o = null;
const say = (what, v = null) => log.push([what, plain(v)]);
const load = Module._load;
Module._load = function (request, ...a) { return request === 'electron' ? { app: { getPath: () => '/nowhere' }, BrowserWindow: class {}, screen: {}, clipboard: {} } : load.call(this, request, ...a); };
const write = fs.writeFileSync;
fs.writeFileSync = (f, d, ...a) => (String(f).endsWith('phone-adb-known.json') ? say('known', JSON.parse(d)) : write(f, d, ...a));
require(path.join(ROOT, 'shared/nativescreen.js')).NativeScreen = { closeAll: () => say('closeScreens'), state: (m) => say('screen', m) };
Object.assign(require(path.join(ROOT, 'shared/androidfull.js')), { appContext: () => ({}), fullApk: ({ onProgress }) => { say('apk'); return new Promise((done, fail) => { o.apk = { onProgress, done, fail }; }); } });
class Control extends EventEmitter { // scrcpy's Session
  constructor(adb, serial, opts) { super(); this.n = ++sessions; this.closed = false; say('session', [this.n, serial]); if (JSON.stringify(opts) !== '{"video":false,"audio":false,"control":true,"clipboardAutosync":true,"powerOn":false}') throw new Error('options'); }
  start() { return new Promise((done, fail) => { o.starting = { c: this, done, fail }; }); }
  stop() { this.end('stopped'); }
  end(why) { if (this.closed) return; this.closed = true; if (why === 'stopped') say('stop', this.n); this.emit('closed', why); }
  mouse() {}
  getClipboard() { say('clipboard', this.n); }
}
const BRIDGES = {};
for (const dir of ['linux', 'windows', 'mac']) {
  require(path.join(ROOT, dir, 'scrcpy.js')).Session = Control; // before the bridges take it
  for (const several of [false, true]) BRIDGES[dir + several] = require(path.join(ROOT, dir, several ? 'mesh' : '.', 'phone-bridge.js')).PhoneBridge;
}

const IP = '192.168.8.17', OWN = '10.0.0.7';
const PEERS = {
  p: { deviceId: 'p', os: 'android', name: 'Pixel' }, q: { deviceId: 'q', os: 'android', name: 'Ann’s phone' },
  i: { deviceId: 'i', os: 'ios', name: 'iPhone' }, m: { deviceId: 'm', os: 'mac', name: 'Mac' },
};
let made = 0;
const peerOf = (k) => ({ ...PEERS[k], session: ++made, address: pick([IP, IP, IP, `::ffff:${IP}`, '192.168.49.5', '192.168.43.9', '127.0.0.1', '::1', '::ffff:127.0.0.1', 'fe80::1']), transport: pick(['wifi', 'wifi', 'wifi', 'ble', 'usb']) });

function make(dir, several) {
  timers = []; sessions = 0; now += 700000;
  o = { dir, several, waits: [], cable: '', finger: null, available: true, exists: true, views: { list: [], camera: null, screenWithSound: false, nativeScreenSound: false, a11y: false, activeApp: '' } };
  const server = o.server = new EventEmitter(), phone = o.phone = new EventEmitter();
  server.setMaxListeners(50);
  server.current = null;
  server.sendToClient = (m) => say('send', m);
  server.inject = (m) => say('clip', m.text);
  o.settings = { phone: ph(), audio: audio(), rezume: maybe({}, 'on', [true, false]), kvm: {}, keys: maybe({}, 'swapCtrlCmd', [true, false]) };
  Object.assign(phone, { info: null, adb: null, connect: (id) => say('ask', id), _reset() { phone.info = phone.adb = null; say('forget'); } });
  phone.on('change', () => say('forget')); // the Mac's _resetPhoneInfo
  const ask = (kind, args, what, v) => { say(what, v); return new Promise((done) => o.waits.push({ kind, args, done })); };
  const adb = {
    get available() { return o.available; }, get bin() { return o.exists ? '/adb' : null; },
    wake: () => say('wake'),
    run(args, { timeout = 15000 } = {}) { return ask('run', args, 'run', [args, timeout]); },
    shell(serial, line, opts) { return this.run(['-s', serial, 'shell', line], opts); },
    disconnect(serial) { return this.run(['disconnect', serial], { timeout: 5000 }); },
    devices: () => ask('devices', [], 'devices').then((x) => x.list),
    mdns: () => ask('mdns', [], 'mdns').then((x) => x.list),
    pair: (a, p, c) => ask('pair', [a, p, c], 'pair', [a, p, c]),
    connect: (a, p) => ask('connect', [a, p], 'connect', [a, p]),
  };
  const B = BRIDGES[dir + several];
  const b = o.b = several ? new B({ server, phone, getSettings: () => o.settings, clipboard: null, adb }) : alone(B, { server, phone, getSettings: () => o.settings, clipboard: null }, adb);
  const v = o.views;
  b.views = {
    list: () => v.list, cameraState: () => v.camera, closeAll: () => say('closeViews'), releaseAppPanel: () => say('panel'),
    sound: (on) => say('sound', on), netSound: (on) => say('netSound', on), mic: (on, out) => say('mic', [on, out]), netMic: (on, out) => say('netMic', [on, out]),
    netAudio: (m) => say('netAudio', m), netMicAudio: (m) => say('netMicAudio', m),
    get screenWithSound() { return v.screenWithSound; }, get nativeScreenSound() { return v.nativeScreenSound; }, get a11y() { return v.a11y; }, get activeApp() { return v.activeApp; },
    get views() { return new Map(v.list.map((w, k) => [k, w])); },
  };
  b.wired = { serialOf: () => o.cable || null };
  b.finger = null;
  b.on('change', () => say('change'));
  b.on('save', () => say('save', o.settings.phone));
  b.on('popup', (where, m) => say('popup', [where, m]));
  // The pointer's half is phonekvm.js's.
  b._kvmEnd = (tell) => { b.kvm = null; if (!tell) say('leave'); };
  b._goHome = b._hover = () => {};
  b.rest.woke = () => { say('use', b.rest.back); b.rest.back = false; };
  b.known = new Set(chance(0.4) ? ['p'] : []);
  if ((o.quiet = chance(0.12))) o.settings.phone = { input: 'phone', inputPicked: true, adbHold: false };
  else if ((o.lost = chance(0.08))) { b.known.add('p'); o.settings.phone = { input: 'adb', inputPicked: true }; }
  return b;
}
// The single-device ones make an Adb of their own.
function alone(B, args, adb) {
  const { AdbRest } = require(path.join(ROOT, 'shared/adbrest.js'));
  const b = new B(args);
  b.adb = adb;
  const { usedAt } = b.rest;
  b.rest = Object.assign(new AdbRest(b), { usedAt });
  return b;
}
const stateOf = () => {
  const { b, phone, settings } = o;
  return plain({
    state: b.state, serial: b.serial || '', name: o.server.current ? o.server.current.name : '', display: phone.info ? phone.info.display : null, phone: settings.phone, kvm: settings.kvm,
    swap: o.dir === 'mac' && settings.keys.swapCtrlCmd !== false, phoneInput: b.phoneInput, typesThere: !!b.kbViaPhone, blocked: b.inputBlocked, resting: b.rest.resting,
    tv: !!(phone.info && phone.info.caps.includes('tv')), a11y: o.views.a11y, app: o.views.activeApp, finger: !!(o.finger && o.finger.ready),
  });
};

// ---- what's asked ----
function ph() {
  const x = {};
  maybe(x, 'input', ['auto', 'adb', 'adb', 'phone'], 0.6); maybe(x, 'inputPicked', [true, false], 0.7); maybe(x, 'mirror', ['adb', 'native', 'auto']); maybe(x, 'soundVia', ['adb', 'native', 'auto']);
  maybe(x, 'adbHold', [true, false, false], 0.6); maybe(x, 'wallpaper', [true, false]); maybe(x, 'tvAdb', [true, true, false], 0.5);
  return x;
}
const audio = () => maybe(maybe(maybe({}, 'receive', [true, false], 0.6), 'micReceive', [true, false]), 'micOut', ['', 'Speakers']);
const info = () => ({ display: pick([null, { w: 1080, h: 2400, dpi: 420 }]), caps: pick([[], ['mirror.native'], ['tv'], ['tv', 'mirror.native']]), unbound: chance(0.3) });
const adbState = () => ({ devOptions: chance(0.8), wifi: chance(0.8), canEnable: chance(0.4), address: pick([IP, IP, OWN, '', `::ffff:${OWN}`]), port: pick([0, 37001, 41234]), net: chance(0.93), ...(chance(0.05) ? { hotspot: true } : {}) });
const address = () => { const c = o.server.current; return pick([c && c.address ? c.address.replace(/^::ffff:/, '') : IP, IP, IP, OWN]); };
const SERIALS = () => [`${address()}:${pick([5555, 37001, 41234])}`, `${address()}:5555`, `adb-X (${address()})._adb-tls-connect._tcp`, `${IP}5:5555`, `adb-Y (1${IP})._adb-tls-connect._tcp`, 'USB123', 'USB123', 'emulator-5554'];
const ports = () => Array.from({ length: int(0, 3) }, () => ({ type: pick(['connect', 'connect', 'pairing']), address: address(), port: pick([37001, 40000, 41234, 0]) }));
function answer(w) {
  const bad = chance(0.12), text = () => pick(['failed to connect', 'failed to authenticate', 'error: unauthorized', '', 'No route to host', 'x\nlast words']);
  if (w.kind === 'devices') return { list: Array.from({ length: pick([0, 1, 1, 1, 2, 3]) }, () => ({ serial: chance(0.4) && o.b.serial ? o.b.serial : pick(SERIALS()), state: pick(['device', 'device', 'device', 'device', 'offline', 'unauthorized']) })) };
  if (w.kind === 'mdns') return { list: ports() };
  if (w.kind !== 'run') return chance(0.6) ? { ok: true, text: 'connected' } : { ok: false, text: text() };
  const line = w.args[3] || '';
  const out = /adbinput/.test(line) ? pick(['Google\n\n', 'Google\n1\n', 'Xiaomi\n0\n', 'POCO\n0', 'Redmi\n1\n', '', '0\n'])
    : /tcp.port/.test(line) ? pick(['5555\n', '5555\n', '', '0\n']) : /wlan0/.test(line) ? pick([`  inet ${address()}/24 brd`, 'inet 192.168.8.175/24', ''])
      : w.args[2] === 'install' ? pick(['Success\n', 'Success\n', 'Performing\nFailure [X]\n', 'INSTALL_FAILED_USER_RESTRICTED: no', '']) : '';
  return { code: bad ? 1 : 0, out, err: bad ? text() : '' };
}
const win = () => pick([{ kind: 'app' }, { kind: 'screen' }, { kind: 'screen', native: true }, { kind: 'camera' }, { kind: 'netsound' }, { kind: 'sound', net: true }]);
function message() {
  const t = pick(['phone.input', 'phone.input', 'phone.input', 'adb.pair', 'phone.mirror.state', 'phone.sound.state', 'phone.sound', 'phone.mic', 'phone.mic.state', 'clip', 'clip']);
  const m = { t };
  if (t === 'phone.input') { m.on = chance(0.7); maybe(m, 'kbHide', [true, false]); maybe(m, 'via', ['adb', 'phone', 'auto', 5], 0.6); }
  if (t === 'adb.pair') { maybe(m, 'code', ['123456', '12 34 56', '12345', 123456, null], 0.95); maybe(m, 'port', [40000, 0, 70000, '41000', -3], 0.7); }
  if (/state$/.test(t)) { maybe(m, 'on', [true, false, 1], 0.9); maybe(m, 'waiting', [true, false]); maybe(m, 'error', ['no', 'x'.repeat(300), 4]); }
  if (t === 'clip') m.text = pick(['a', 'b', 'c', '']);
  return m;
}
function step() {
  const { b, several, waits } = o, k = r(), here = o.server.current;
  if (o.lost && here && k < 0.985) { // on, but never found: looked for ever more seldom
    if (!o.phone.adb) return ['adb', { devOptions: true, wifi: true, canEnable: false, address: '', port: 37001, net: true }];
    if (waits.length) return ['answer', waits[0].kind === 'run' ? { code: 0, out: '', err: '' } : { list: [], ok: false, text: 'failed to connect' }];
    return ['pass', pick([3000, 3000, 3000, 1500])];
  }
  if (o.quiet && b.state === 'ready' && k < 0.97) { // nothing but a window that uses adb now and then: it's let go of in between
    if (waits.length) return ['answer', { code: 0, out: '', err: '', list: [], ok: true, text: '' }];
    return k < 0.3 && b.serial ? ['use', ['-s', b.serial, 'forward', ...(chance(0.5) ? ['tcp:0', 'localabstract:x'] : ['--remove', 'tcp:5'])]] : ['pass', pick([3000, 10000, 61000])];
  }
  if (!here && k < 0.5) return ['client', peerOf(several ? 'p' : pick(['p', 'p', 'p', 'q', 'i', 'm']))];
  if (o.starting && k < 0.5) return ['started', chance(0.88) ? null : pick(['stopped', 'the server said no'])];
  if (waits.length && k < 0.72) return ['answer', answer(waits[0])];
  if (k < 0.8) return ['pass', pick([1, 50, 50, 500, 1000, 1500, 2000, 3000, 3000, 6000, 10000, 20000, 61000])];
  const x = r();
  if (x < 0.1) return ['adb', chance(0.05) ? null : adbState()];
  if (x < 0.17) return ['info', chance(0.05) ? null : info()];
  if (x < 0.3) return ['message', message(), here && chance(0.93) ? here : peerOf(pick(['p', 'q', 'i']))];
  if (x < 0.36 && b.control) return ['ended', pick(['gone', 'the phone left'])];
  if (x < 0.4 && b.control) return ['copied', pick(['a', 'b', 'c', ''])];
  if (x < 0.44) return ['settings', { ...o.settings, ...pick([{ phone: ph() }, { phone: ph() }, { audio: audio() }, { rezume: maybe(maybe({ on: chance(0.7) }, 'apps', [true, false]), 'mirror', [true, false]) }]) }];
  if (x < 0.5) return ['around', pick(['views', 'views', 'cable', 'finger', 'adb'])];
  if (x < 0.56) return ['driving', chance(0.6)];
  if (x < 0.6) return ['retry'];
  if (x < 0.66) return ['pair', pick(['123456', '1 2 3 4 5 6', '12', 'abc']), pick(['', `${IP}:40001`, ' 10.0.0.9:5 ', 'x:5', '10.0.0.9'])];
  if (x < 0.68) return ['paired'];
  if (x < 0.72) return ['modes'];
  if (x < 0.76) return ['install'];
  if (x < 0.82 && o.apk) return chance(0.4) ? ['progress', r()] : ['apk', '/x/full.apk', chance(0.15) ? 'GitHub didn’t answer (500)' : ''];
  if (x < 0.84 && several) return ['hold', chance(0.5)];
  if (x < 0.86) return ['nudge'];
  if (x < 0.875 && b.serial) return ['use', ['-s', b.serial, ...pick([['forward', 'tcp:0', 'localabstract:x'], ['forward', '--remove', 'tcp:5'], ['forward', '--list'], ['shell', 'ls']])]]; // a window's
  if (x < 0.89 && b.waitSerial) return ['wait', pick([2000, 60000])];
  if (x < 0.91 && here) return ['transport', { ...here, transport: pick(['wifi', 'ble', 'usb']) }];
  if (several) return !b.polling && here && x < 0.95 ? ['closed', null] : here ? ['pass', 3000] : ['client', peerOf('p')]; // theirs goes wrong when its phone leaves during a look
  return x < 0.96 ? ['client', peerOf(pick(['p', 'p', 'p', 'q', 'q', 'i', 'm']))] : ['closed', chance(0.7) ? null : here];
}

const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let rest = '';
const lines = [], wakes = [];
child.stdout.on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const w = wakes.shift(); if (w) w(x); else lines.push(x); } });
child.on('close', (c, sig) => { if (c || sig) print(`FAIL phonebridge: the program ended: ${c} ${sig} (seed ${seed})`); process.exit(c || sig ? 1 : 0); });
const line = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((w) => wakes.push(w)));
// When the session is taken into use is the pointer's half's, and a window that waited hears of its serial a moment later: only that they do counts. The Mac names the app's parts in its own way.
const LAST = ['use', 'serial'];
const tidy = (l) => [...l.filter((e) => !LAST.includes(e[0])), ...LAST.flatMap((w) => l.filter((e) => e[0] === w))].map((e) => JSON.stringify(e).replace(/com\.twindesk\.android\/\.(Home|Main)Activity/g, 'com.twindesk.android/com.twindesk.android.$1Activity'));

(async () => {
  let steps = 0, things = 0;
  const kinds = {}, states = {};
  for (let n = 0; n < Number(count); n++) {
    const dir = ['linux', 'windows', 'mac'][n % 3], several = n % 6 > 2;
    log = [];
    const b = make(dir, several), { server, phone, waits } = o;
    const history = [];
    for (let k = 0; k < 260; k++) {
      let op = k ? step() : ['new', dir, several];
      const before = k ? undefined : { settings: plain(o.settings), known: [...b.known] };
      log = [];
      const [what, a, x] = op;
      const ctx = () => Object.assign(a, { deviceId: a.deviceId });
      if (what === 'client') { server.current = ctx(); server.emit('client', server.current); }
      if (what === 'closed') { server.current = a; server.emit('closed'); }
      if (what === 'transport') { Object.assign(server.current, a); server.emit('transport'); }
      if (what === 'info') { phone.info = a; if (a) phone.emit('info', a); }
      if (what === 'adb') { phone.adb = a; if (a) phone.emit('adb', a); }
      if (what === 'message') { op = plain(op); server.emit(`t:${a.t}`, a, x); }
      if (what === 'settings') { op = plain(op); o.settings = a; }
      if (what === 'around') {
        const v = o.views;
        if (a === 'views') Object.assign(v, { list: Array.from({ length: pick([0, 0, 1, 2]) }, win), camera: pick([null, { on: true }]), screenWithSound: chance(0.2), nativeScreenSound: chance(0.15), a11y: chance(0.4), activeApp: pick(['', 'com.whatsapp']) });
        if (a === 'cable') o.cable = pick(['', '', 'USB123']);
        if (a === 'finger' && dir !== 'linux') { o.finger = pick([null, { kind: 'touchid', ready: true }, { kind: 'touchid', ready: false }]); b.finger = o.finger && { state: () => o.finger, ready: o.finger.ready }; }
        if (a === 'adb') { o.available = chance(0.8); o.exists = o.available || chance(0.5); }
        b._tellPhone(); b._sound();
      }
      const around = plain({ cable: o.cable, finger: o.finger, available: o.available, exists: o.exists, views: o.views });
      if (what === 'pass') await pass(a);
      if (what === 'answer') waits.shift().done(a);
      if (what === 'started') { const { c, done, fail } = o.starting; o.starting = null; op = ['started', c.n, a]; if (a) { c.closed = true; fail(new Error(a)); } else done(); }
      if (what === 'ended') { op = ['ended', b.control.n, a]; b.control.end(a); }
      if (what === 'copied') { op = ['copied', b.control.n, a]; b.control.emit('clipboard', a); }
      if (what === 'driving') b.kvm = a ? {} : null;
      if (what === 'retry') b.retry();
      if (what === 'pair') b.pair(a, x);
      if (what === 'paired') b.pairedNow();
      if (what === 'modes') b.modesChanged();
      if (what === 'install') b.installFull();
      if (what === 'progress') o.apk.onProgress(a);
      if (what === 'apk') { const { done, fail } = o.apk; o.apk = null; if (x) fail(new Error(x)); else done(a); }
      if (what === 'hold') b.relayHold(a);
      if (what === 'nudge') b.rest.nudge();
      if (what === 'use') b.adb.run(a);
      if (what === 'wait') b.waitSerial(a).then((v) => say('serial', v || ''));
      await settle();
      if (oops.length) throw oops[0];
      history.push(op);
      child.stdin.write(`${JSON.stringify({ op, around, ...before })}\n`);
      const view = plain({ ...b.view, windows: o.views.list });
      const js = { said: tidy(log), view, setup: plain(b.setupView()), state: stateOf() }, ours = JSON.parse(await line());
      ours.said = tidy(ours.said);
      if (dir === 'linux') delete js.view.finger;
      if (!k) js.said = ours.said = [];
      // Giving notification access again and looking for the phone can both wait for it to come back from its rest. Neither needs the
      // other: which goes first doesn't count.
      if (JSON.stringify(js.said) !== JSON.stringify(ours.said)) for (const x of [js, ours]) {
        const again = (l) => JSON.stringify(l).includes('cmd notification disallow_listener');
        x.said = [...x.said.filter((l) => !again(l)), ...x.said.filter(again)];
      }
      for (const part of ['said', 'view', 'setup', 'state']) {
        const want = JSON.stringify(js[part]), got = JSON.stringify(ours[part]);
        if (want === got) continue;
        print(`FAIL phonebridge: scene ${n} (${dir}${several ? ', several' : ''}), step ${k}, seed ${seed}, ${part}: ${JSON.stringify(op).slice(0, 900)}\n  js  ${want.slice(0, 2500)}\n  c++ ${got.slice(0, 2500)}\n  state ${JSON.stringify(js.state)}\n  before: ${history.slice(-9, -1).map((h) => JSON.stringify(h).slice(0, 260)).join(' ')}`);
        process.exit(1);
      }
      steps++; things += log.length;
      for (const [w] of log) kinds[w] = (kinds[w] || 0) + 1;
      states[`${b.state}: ${b.message.slice(0, 60)}`] = (states[`${b.state}: ${b.message.slice(0, 60)}`] || 0) + 1;
    }
  }
  print(`phonebridge: ${count} scenes the same, ${steps} steps, ${things} things done (seed ${seed})`);
  if (process.env.KINDS) print(kinds, states);
  child.stdin.end();
})().catch((e) => { print(e); process.exit(1); });
