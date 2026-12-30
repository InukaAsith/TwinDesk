// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phonedrive.cpp against windows/phone-bridge.js (and shared/{pinch,phonetype,phonewake,phonechat,phoneinput}.js): random crossings
// to a phone, through wireless debugging and through TwinDesk there. node phonedrive.js <program> [seed] [scripts]
'use strict';
const assert = require('assert');
const { spawnSync } = require('child_process');
const { EventEmitter } = require('events');
const Module = require('module');
const path = require('path');
const [program, seed0 = Date.now() % 1e6, count = 400] = process.argv.slice(2);

let now = 1000000, ids = 0, timers = [], turns = [], out = [], answers = [];
Date.now = () => now;
global.setTimeout = (fn, ms) => { const t = { at: now + Math.max(ms || 0, 1), id: ++ids, fn, unref() {} }; timers.push(t); return t; };
global.clearTimeout = (t) => { timers = timers.filter((x) => x !== t); };
global.setInterval = () => ({}); // it only looks for the phone's adb
global.setImmediate = (fn) => { turns.push(fn); };
const pass = (ms) => { for (const to = now + ms; ;) { const t = timers.sort((a, b) => a.at - b.at || a.id - b.id)[0]; if (!t || t.at > to) { now = to; return; } timers.shift(); now = t.at; t.fn(); } };
const load = Module._load;
Module._load = (n, ...a) => (n === 'electron' ? { app: { getPath: () => '/nowhere' } } : /devadb(\.js)?$/.test(n) ? { lockState: () => new Promise(() => {}), openPad: () => new Promise(() => {}) } : load(n, ...a));
const root = path.join(__dirname, '../../..'), { PhoneBridge } = require(path.join(root, 'windows/phone-bridge.js'));

const seed = Number(seed0);
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = (l) => l[int(0, l.length - 1)];
const maybe = (o, k, l) => { if (r() < 0.4) o[k] = pick(l); };
const settings = () => {
  const phone = {}, kvm = { speed: pick([1, 1, 1.5, 0.5]), reverseScroll: r() < 0.3 };
  maybe(phone, 'input', ['phone', 'adb', 'auto']); maybe(phone, 'inputPicked', [true, false]); maybe(phone, 'hopWake', [true, false]); maybe(phone, 'hover', [true, false]);
  maybe(phone, 'enterSends', [true, false]); maybe(phone, 'enterAll', [true, false]); maybe(kvm, 'resistancePx', [0, 40, 200]);
  return { phone, kvm, keys: { swapCtrlCmd: true } };
};
const CODES = ['KeyA', 'KeyQ', 'KeyQ', 'Enter', 'Enter', 'NumpadEnter', 'Numpad4', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'MetaLeft', 'AltRight', 'Digit2', 'Semicolon', 'F3', 'F20', 'Escape', 'Nothing'];
const input = () => pick([
  ...Array(5).fill(() => ({ t: 'k.mm', dx: pick([-1, 1]) * int(0, pick([4, 60, 900])), dy: pick([-1, 1]) * int(0, pick([4, 60, 900])) })),
  () => ({ t: pick(['k.md', 'k.mu', 'k.mu']), b: pick([0, 0, 0, 1, 2, 3, 4]) }), () => ({ t: 'k.wh', dx: pick([0, 0, 40, -3]), dy: pick([1, -1, 80, 12, 0]), mode: pick(['line', 'pixel']) }),
  ...Array(3).fill(() => ({ t: pick(['k.kd', 'k.kd', 'k.ku']), code: pick(CODES), ...(r() < 0.4 ? { ch: pick(['a', 'q', 'é', 'Z', 'ж']) } : {}) })),
  ...Array(2).fill(() => ({ t: 'k.ge', g: 'zoom', phase: pick(['begin', 'change', 'change', 'change', 'change', 'end']), v: pick([0.1, 0.6, -0.4, -0.1, 0, 2]) })),
  () => ({ t: 'k.ge', g: pick(['back', 'overview', 'desktop', 'launcher', 'spaceLeft']), phase: pick([undefined, undefined, 'begin', 'end']) }),
  () => ({ t: 'kvm.lock', on: r() < 0.4 }),
])();
let route = 0;
const step = () => {
  const n = r();
  if (n < 0.06) return ['msg', { t: 'kvm.take', route: ++route, side: pick(['left', 'right', 'top', 'bottom', undefined]), offset: pick([0, 0.25, 0.5, 1, 7]), ...(r() < 0.2 ? { mouse: r() < 0.5 } : {}) }];
  if (n < 0.075) return ['msg', { t: 'kvm.release', route }];
  if (n < 0.1) return ['display', pick([{ w: 1080, h: 2400, dpi: 420 }, { w: 2400, h: 1080, dpi: 420 }, { w: 1200, h: 1920, dpi: 240 }, { w: 720, h: 1280, dpi: 0 }])];
  if (n < 0.12) return ['input', r() < 0.8];
  if (n < 0.14) return ['app', pick(['', 'com.whatsapp', 'com.android.chrome', 'org.telegram.messenger'])];
  if (n < 0.16) return ['control', r() < 0.6];
  if (n < 0.18) return ['settings', settings()];
  if (n < 0.36) return ['pass', pick([1, 7, 8, 20, 40, 41, 61, 150, 601])];
  return ['msg', input()];
};
const scripts = Array.from({ length: Number(count) }, () => [['new', settings()], ['display', { w: 1200, h: 1920, dpi: 240 }], ['input', r() < 0.9], ...Array.from({ length: int(20, 120) }, step)]);

const clean = (v) => JSON.parse(JSON.stringify(v), (k, x) => (typeof x === 'number' ? Math.round(x * 1e6) / 1e6 + 0 : x));
function today(script) {
  let b, cfg, views;
  const all = [], server = Object.assign(new EventEmitter(), { current: { os: 'android', deviceId: 't', name: 'T' }, sendToClient: (m) => out.push(['send', m]), inject: (m) => answers.push(['answer', m]), keySwap: () => false });
  const say = (...a) => { out.push(a); };
  const control = { closed: false, mouse: (...a) => say('mouse', ...a), scroll: (...a) => say('scroll', ...a), key: (a, k, m = 0) => say('key', a, k, m), tap(k) { this.key(0, k); this.key(1, k); }, backOrScreenOn: (a) => say('back', a), touch: (...a) => say('touch', ...a) };
  timers = []; turns = [];
  for (const [op, v] of script) {
    if (op === 'new') {
      cfg = v;
      const phone = Object.assign(new EventEmitter(), { info: null });
      b = new PhoneBridge({ server, phone, getSettings: () => cfg });
      b.rest = { resting: false, took() {}, kick() {}, stop() {}, woke() {} };
      b.views = views = { activeApp: '', a11y: false, list: () => [] };
      b.on('popup', (kind, x) => say('popup', x.key));
      b._tellPhone = () => {};
    } else if (op === 'settings') cfg = v;
    else if (op === 'display') b.phone.info = { display: v };
    else if (op === 'input') b.phoneInput = v;
    else if (op === 'app') { views.activeApp = v; views.a11y = !!v; }
    else if (op === 'control') { // as its 'closed' and _startControl
      const was = b.control;
      b.control = v ? control : null; b.state = v ? 'ready' : 'connecting';
      if (was && !v && b.kvm) b._kvmEnd(true);
    } else if (op === 'msg') b.handle(v);
    else if (op === 'pass') pass(v);
    for (const f of turns.splice(0)) f();
    all.push(clean([...out, ...answers]));
    out = []; answers = [];
  }
  return all;
}
const got = spawnSync(path.resolve(program), { input: scripts.flat().map((x) => JSON.stringify(x)).join('\n') + '\n', maxBuffer: 1 << 28, encoding: 'utf8' });
assert.strictEqual(got.status, 0, got.stderr);
const lines = got.stdout.trim().split('\n').map((l) => clean(JSON.parse(l)));
let at = 0, things = 0;
scripts.forEach((script, n) => {
  now = 1000000;
  today(script).forEach((want, k) => {
    things += want.length;
    try { assert.deepStrictEqual(lines[at], want); } catch (e) {
      console.log(`FAIL phonedrive: seed ${seed}, script ${n}, step ${k}\n  ${script.slice(Math.max(0, k - 6), k + 1).map((x) => JSON.stringify(x)).join('\n  ')}\n  js  ${JSON.stringify(want)}\n  cpp ${JSON.stringify(lines[at])}`);
      process.exit(1);
    }
    at++;
  });
});
console.log(`phonedrive: ${scripts.length} scripts from seed ${seed} the same, ${at} steps, ${things} things done on the phone`);
