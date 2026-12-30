// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phonedrive.cpp against today's six {linux,windows,mac}/{,mesh/}phone-bridge.js with the real shared/{phonewake,phonechat,phonetype,
// uhidkbd,pinch,phoneinput,adbrest}.js under them: the same crossings, input, sessions that come and go, settings and time to both,
// and after every step what each did, in order. node phonedrive.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process');
const { EventEmitter } = require('events');
const Module = require('module');
const path = require('path');
const ROOT = path.join(__dirname, '../../..');
const [bin, count = '240', seed = '1'] = process.argv.slice(2);
const print = console.log;
console.log = () => {}; // theirs

// One clock for the JavaScript, moved by hand, as the C++ has.
const real = { immediate: setImmediate };
let now = 1000000, next = 0, timers = [], turns = [];
Date.now = () => now;
global.setTimeout = (fn, ms) => { const t = { at: now + Math.max(ms, 1), id: ++next, fn, unref() {} }; timers.push(t); return t; };
global.clearTimeout = (t) => { timers = timers.filter((x) => x !== t); };
global.setInterval = () => ({ unref() {} });
global.setImmediate = (fn) => { turns.push(fn); };
const settle = () => new Promise((r) => real.immediate(r));
const pass = async (ms) => { const to = now + ms; for (;;) { const t = timers.sort((a, b) => a.at - b.at || a.id - b.id)[0]; if (!t || t.at > to) break; timers.shift(); now = t.at; t.fn(); await settle(); } now = to; };

const load = Module._load;
Module._load = function (request, ...a) { return request === 'electron' ? { app: { getPath: () => '/nowhere' }, BrowserWindow: class {}, screen: {}, clipboard: {} } : load.call(this, request, ...a); };

let s = Number(seed) >>> 0;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const chance = (p) => r() < p;

// ---- today's ----
let log = [], sessions = 0, handling = false;
const say = (what, v = null) => log.push([what, v]);
class Control { // scrcpy's Session
  constructor() { this.n = ++sessions; this.closed = false; this.ev = new EventEmitter(); }
  on(...a) { this.ev.on(...a); }
  async start() {}
  stop() { this.closed = true; }
  to(what, ...a) { if (!this.closed) say(what, [this.n, ...a]); }
  mouse(...a) { this.to('mouse', ...a); }
  scroll(...a) { this.to('scroll', ...a); }
  key(a, k, m = 0) { this.to('key', a, k, m); }
  tap(k, m = 0) { this.key(0, k, m); this.key(1, k, m); }
  backOrScreenOn(a) { this.to('back', a); }
  touch(...a) { this.to('touch', ...a.slice(0, 6)); }
  text(t) { this.to('text', t); }
  uhidCreate(id, v, p, name, d) { this.to('uhidCreate', id, v, p, name, d.toString('hex')); }
  uhidInput(id, d) { this.to('uhidInput', id, d.toString('hex')); }
}
const BRIDGES = {};
for (const dir of ['linux', 'windows', 'mac']) {
  const mod = require(path.join(ROOT, dir, 'scrcpy.js'));
  mod.Session = Control; // before the bridges take it
  for (const several of [false, true]) BRIDGES[dir + several] = require(path.join(ROOT, dir, several ? 'mesh' : '.', 'phone-bridge.js')).PhoneBridge;
}

function make(dir, several) {
  Object.defineProperty(process, 'platform', { value: { linux: 'linux', windows: 'win32', mac: 'darwin' }[dir] });
  delete require.cache[require.resolve(path.join(ROOT, 'shared/phonewake.js'))]; // Return or Enter, by the system
  timers = []; turns = []; sessions = 0;
  const o = { shells: [], fingers: [], swap: chance(0.3) };
  const server = new EventEmitter(), phone = new EventEmitter();
  const settings = o.settings = { phone: ph(), kvm: kvm(), audio: {}, keys: {} };
  server.current = { deviceId: 'p', os: 'android', name: pick(['Pixel', '', 'Ann’s phone']), address: '10.0.0.5' };
  server.sendToClient = (m) => say('send', m);
  server.inject = (m) => say('kvm', m);
  server.keySwap = () => o.swap;
  const adb = { shell: (serial, line, { timeout }) => { say('shell', [serial, line, timeout]); return new Promise((done) => o.shells.push(done)); } };
  const b = o.b = new BRIDGES[dir + several]({ server, phone, getSettings: () => settings, clipboard: null, adb });
  Object.assign(b, { adb, clipWatch: {}, serial: 'phone:5555', state: 'ready', views: { a11y: false, activeApp: '', list: () => [], views: new Map() } });
  b.rest.b = b;
  b._boundId = b.boundId = 'p';
  b._kick = () => { if (handling) say('kick'); }; // the others are the main thread's half
  b._set = (state) => { b.state = state; };
  b.on('popup', (_, m) => say('popup', m));
  b.on('change', () => { if (handling) say('change'); });
  o.phone = phone;
  return o;
}
const stateOf = ({ b, settings, swap, phone }) => plain({
  state: b.state, serial: b.serial || '', name: b.server.current.name, display: phone.info ? phone.info.display : null, phone: settings.phone, kvm: settings.kvm, swap,
  phoneInput: b.phoneInput, typesThere: !!b.kbViaPhone, blocked: b.inputBlocked, resting: b.rest.resting, tv: !!(phone.info && phone.info.caps.includes('tv')),
  a11y: b.views.a11y, app: b.views.activeApp, finger: !!(b.finger && b.finger.ready),
});
const plain = (x) => JSON.parse(JSON.stringify(x));

// ---- what's asked ----
const maybe = (o, k, l, p = 0.4) => { if (chance(p)) o[k] = pick(l); return o; };
function ph() {
  const o = {};
  maybe(o, 'input', ['auto', 'adb', 'phone'], 0.5); maybe(o, 'inputPicked', [true, false], 0.6); maybe(o, 'hover', [true, false], 0.3); maybe(o, 'hopWake', [true, false]);
  maybe(o, 'uhid', [true, false]); maybe(o, 'enterSends', [true, false], 0.3); maybe(o, 'enterAll', [true, false]); maybe(o, 'tvAdb', [true, false]);
  return o;
}
const kvm = () => maybe(maybe(maybe({}, 'speed', [1, 0.5, 2.25, 0], 0.7), 'resistancePx', [0, 30, 120, 400]), 'reverseScroll', [true, false]);
const info = () => (chance(0.06) ? null : { display: chance(0.05) ? undefined : maybe({ w: pick([1080, 1440, 2400, 320]), h: pick([2400, 1080, 3200, 320]) }, 'dpi', [420, 160, 640, 30, 0, 213.5], 0.8), caps: pick([[], ['tv'], ['mirror.native', 'tv']]) });
const CODES = ['KeyA', 'KeyQ', 'KeyM', 'Digit1', 'Numpad5', 'Enter', 'Enter', 'NumpadEnter', 'Space', 'ArrowUp', 'F5', 'F13', 'IntlBackslash', 'Lang1', 'Fn', 'Power', 'Semicolon', 'CapsLock'];
const MODS = ['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'];
const APPS = ['', 'com.whatsapp', 'com.Instagram.android', 'org.telegram.messenger', 'com.android.chrome', 'com.facebook.orca'];
const held = [];
function key() {
  if (held.length && chance(0.5)) return { t: 'k.ku', code: held.splice(int(0, held.length - 1), 1)[0] };
  const code = chance(0.3) ? pick(MODS) : pick(CODES);
  if (!chance(0.1)) held.push(code);
  const m = { t: 'k.kd', code: chance(0.01) ? 7 : code };
  maybe(m, 'ch', ['a', 'Q', 'z', 'é', '1', '', 4], 0.4); maybe(m, 'tc', ['a', 'é', 'ç', '€', ''], 0.3);
  if (chance(0.08)) m.dead = true;
  return m;
}
const SIDES = ['left', 'right', 'top', 'bottom'];
let zoom = 0;
function step(o) {
  const { b } = o, on = !!b.kvm, k = r();
  if (!on && k < 0.4) return ['handle', maybe(maybe(maybe({ t: 'kvm.take', route: int(1, 9) }, 'side', SIDES, 0.9), 'offset', [0, 0.25, r(), 1, 3, '0.5', null], 0.9), 'mouse', [true, false], 0.1)];
  if (k < 0.52) {
    const x = r();
    if (zoom > 0 || x < 0.08) { zoom = zoom > 0 ? zoom - 1 : int(3, 14); return ['handle', { t: 'k.ge', g: 'zoom', phase: zoom ? pick(['begin', 'change', 'change', 'change']) : 'end', v: pick([0.1, 0.3, -0.2, 0.9, -0.6, 0, 3, 'x']) }]; }
    if (x < 0.4) { const f = pick([3, 40, 900]); return ['handle', { t: 'k.mm', dx: (r() - 0.5) * f, dy: chance(0.1) ? null : (r() - 0.5) * f }]; }
    if (x < 0.55) return ['handle', { t: pick(['k.md', 'k.mu']), b: pick([0, 0, 0, 1, 2, 3, 4, 9, '1']) }];
    if (x < 0.65) return ['handle', maybe({ t: 'k.wh', dx: pick([0, 3, -40]), dy: pick([0, 120, -7.5, 1]) }, 'mode', ['line', 'pixel'])];
    if (x < 0.95) return ['handle', key()];
    return ['handle', maybe({ t: 'k.ge', g: pick(['back', 'overview', 'appWindows', 'desktop', 'launcher', 'spaceLeft', 'dock', 'dock', 'odd']), mean: pick(['back', 'spaceRight', 'desktop', 'launcher', 'appWindows', 5]) }, 'phase', ['begin', 'change', 'end', 'end'], 0.8)];
  }
  if (k < 0.7) return ['pass', pick([1, 5, 8, 17, 40, 60, 150, 300, 400, 620, 1200, 3000, 8000, 9000])];
  if (k < 0.82 && o.shells.length) return ['answer', !chance(0.2), pick(['  showing=true\n  secure=true\n', '    mIsShowing=true\nsecure=false', 'showing=false\n', 'x showing=true', '', '34\n', '33', '30', ' showing=true\n'])];
  if (k < 0.84) return ['finger', chance(0.5)];
  if (k < 0.87) return b.control ? ['lost'] : ['up'];
  if (k < 0.9) return b.control ? ['rest'] : ['up'];
  if (k < 0.905) return ['handle', { t: 'kvm.release' }];
  if (k < 0.92) return ['handle', { t: 'kvm.lock', on: pick([true, false]) }];
  if (k < 0.925) return ['end', chance(0.5)];
  return ['set', pick(['phone', 'kvm', 'info', 'phoneInput', 'kb', 'blocked', 'app', 'a11y', 'finger', 'state', 'serial'])];
}

const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let rest = '';
const lines = [], waits = [];
child.stdout.on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const w = waits.shift(); if (w) w(x); else lines.push(x); } });
child.on('close', (c, sig) => { if (c || sig) print(`FAIL phonedrive: the program ended: ${c} ${sig} (seed ${seed})`); process.exit(c || sig ? 1 : 0); });
const line = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((w) => waits.push(w)));

(async () => {
  let steps = 0, things = 0;
  const kinds = {};
  for (let n = 0; n < Number(count); n++) {
    const dir = ['linux', 'windows', 'mac'][n % 3], several = n % 6 > 2;
    const o = make(dir, several), { b } = o;
    held.length = 0; zoom = 0;
    b.phoneInput = chance(0.4);
    o.phone.info = info();
    const history = [];
    for (let k = 0; k < 160; k++) {
      let op = !k ? ['new', dir, several] : k === 1 && chance(0.85) ? ['up'] : step(o);
      log = [];
      const [what, a, x] = op;
      if (what === 'set') {
        if (a === 'phone') o.settings.phone = ph();
        else if (a === 'kvm') o.settings.kvm = kvm();
        else if (a === 'info') { const i = info(); if (!b.kvm || (i && i.display)) o.phone.info = i; } // it doesn't go while the pointer is there (theirs throws)
        else if (a === 'phoneInput') b.phoneInput = !b.phoneInput;
        else if (a === 'kb') b.kbViaPhone = dir === 'mac' && !several && chance(0.5); // only that one knows it
        else if (a === 'blocked') b.inputBlocked = chance(0.3);
        else if (a === 'app') b.views.activeApp = pick(APPS);
        else if (a === 'a11y') b.views.a11y = !b.views.a11y;
        else if (a === 'serial') b.serial = b.control || chance(0.7) ? 'phone:5555' : null;
        else if (a === 'finger') b.finger = chance(0.5) ? null : { ready: true, open: () => { say('finger'); return new Promise((done) => o.fingers.push(done)); } };
        else if (!b.control) b.state = pick(['connecting', 'error', 'needsPair', 'idle', 'ready']);
      }
      let state = stateOf(o);
      if (what === 'up') { b.serial = b.serial || 'phone:5555'; state = { ...stateOf(o), state: 'ready', resting: false }; if (b.rest.resting) { b.rest.resting = false; b.rest.back = true; } op = ['up', sessions + 1, b.rest.back]; await b._startControl(); }
      if (what === 'lost') { const c = b.control; c.closed = true; c.ev.emit('closed', 'gone'); }
      if (what === 'rest') { const c = b.control; b.rest.resting = chance(0.7); b.control = null; c.stop(); op = ['drop']; }
      if (what === 'handle') { handling = true; b.handle(a); handling = false; }
      if (what === 'end') { handling = true; b._kvmEnd(a); handling = false; }
      if (what === 'pass') { await pass(a); }
      if (what === 'answer') o.shells.shift()({ code: a ? 0 : 1, out: x, err: '' });
      if (what === 'finger' && o.fingers.length) o.fingers.shift()({ ok: a });
      await settle();
      while (turns.length) turns.shift()();
      say('driving', !!b.kvm);
      history.push(op);
      child.stdin.write(`${JSON.stringify({ op, state })}\n`);
      const tidy = (l) => JSON.stringify(l.filter((e) => e[0] !== 'change' || what === 'handle' || what === 'end').filter((e) => e[0] !== 'kick' || what === 'handle'));
      const want = tidy(JSON.parse(JSON.stringify(log))), got = tidy(JSON.parse(await line()));
      if (want !== got) {
        print(`FAIL phonedrive: scene ${n} (${dir}${several ? ', several' : ''}), step ${k}, seed ${seed}: ${JSON.stringify(op)}\n  state ${JSON.stringify(state)}\n  js  ${want.slice(0, 2500)}\n  c++ ${got.slice(0, 2500)}\n  before: ${history.slice(-9, -1).map((h) => JSON.stringify(h)).join(' ')}`);
        process.exit(1);
      }
      steps++; things += log.length;
      for (const [w] of log) kinds[w] = (kinds[w] || 0) + 1;
    }
  }
  print(`phonedrive: ${count} scenes the same, ${steps} steps, ${things} things done (seed ${seed})`);
  if (process.env.KINDS) print(kinds);
  child.stdin.end();
})().catch((e) => { print(e); process.exit(1); });
