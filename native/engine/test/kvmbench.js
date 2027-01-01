// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What kvm.js and kvm1.js have in common: the JavaScript's clock moved by hand, its surroundings that only write down what
// they're told, made-up settings and input, and the comparing itself.
'use strict';
const assert = require('assert');
const cp = require('child_process');
const { EventEmitter } = require('events');
const spawn = cp.spawn;
const path = require('path');

// One clock for the JavaScript, moved by hand, as the C++ has.
const real = { immediate: setImmediate };
let now = 1000000, next = 0, timers = [], turns = [];
Date.now = () => now;
require('perf_hooks').performance.now = () => now;
const timer = (fn, ms) => { const t = { at: now + Math.max(ms, 1), id: ++next, fn, unref() {} }; timers.push(t); return t; };
global.setTimeout = timer;
global.clearTimeout = (t) => { timers = timers.filter((x) => x !== t && !(t && x === t.t)); if (t) t.gone = true; };
global.setInterval = (fn, ms) => { const o = {}; const go = () => { fn(); if (!o.gone) o.t = timer(go, ms); }; o.t = timer(go, ms); return o; };
global.clearInterval = global.clearTimeout;
global.setImmediate = (fn) => { const t = { fn }; turns.push(t); return t; };
global.clearImmediate = (t) => { turns = turns.filter((x) => x !== t); };
const settle = () => new Promise((r) => real.immediate(r));
const pass = async (ms) => { const to = now + ms; for (;;) { const t = timers.sort((a, b) => a.at - b.at || a.id - b.id)[0]; if (!t || t.at > to) break; timers.shift(); now = t.at; t.fn(); await settle(); } now = to; };

const b = { env: {}, log: [], then: [] }; // then: steps that belong together
const say = (...l) => b.log.push(JSON.parse(JSON.stringify(l))); // as it was at that moment
const root = path.join(__dirname, '../../..');
const stub = (file, exports) => { const f = path.join(root, file); require.cache[f] = { id: f, filename: f, loaded: true, exports, children: [], paths: [] }; };
stub('linux/inputmethod.js', { wrap: (request, send) => ({ request, send }) });
stub('linux/pointeraccel.js', { watch() {}, get: () => ({ accelProfile: 'flat', accelSpeed: 0.5 }) });
stub('linux/edgeflash.js', { play: (o) => say('flash', o.side, o.leaving) });
stub('shared/flick-land.js', { flickOff: () => b.env.flickOff });
for (const f of ['mac/mesh/store.js', 'mac/store.js']) stub(f, { saveSettings: (s) => say('save', s.kvm) });
stub('mac/gesture-mode.js', { nativeDockSwipes: () => b.env.dock && !b.env.gestureKeys, missionControl: (a) => say('mission', a || '') });
cp.execFile = (file, args, done) => { if (args[1] === 'Apps') say('launcher'); done(b.env.noLauncher ? new Error() : null); };
require(path.join(root, 'shared/blepipe.js')).backlog = () => b.env.bleQueued;
const print = console.log;
console.log = (...a) => say('log', a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
const P = require('../../../shared/protocol.js');
P.KVM_EDGE_DWELL_MS = 0; // different on purpose: a push at the edge never waits (docs/native-progress.md)

const seed = Number(process.argv[3]) || 1, scenes = Number(process.argv[4]) || 90;
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const some = (l, n) => [...l].sort(() => r() - 0.5).slice(0, n);
const often = (p, a, b) => (r() < p ? a : b);

// ---- what's asked ----
const SIDES = P.SIDES;
const DEVS = { mac: ['Studio', 'mac'], mac2: ['MacBook', 'mac'], win: ['Desk', 'win'], lin: ['Thinkpad', 'linux'], phone: ['Pixel', 'android'], iph: ['iPhone', 'ios'], tab: ['Tablet', 'android'], new: ['Newer', ''] };
const IDS = Object.keys(DEVS);
const SIZES = [[1920, 1080], [1440, 900], [1080, 1920], [2560, 1440]];
const screens = () => { let x = 0, y = 0; return Array.from({ length: pick([1, 1, 2, 3]) }, (_, k) => { const [w, h] = pick(SIZES), d = { id: String(k + 1), x, y, w, h, scale: 1, primary: k === 0, name: pick(['A', 'B', 'C']) }; if (r() < 0.6) x += w; else y += h; return d; }); };
const end = () => { const a = pick([0, 0, 0.25]); return { display: pick(['1', '1', '2']), side: pick(SIDES), from: a, to: pick([1, 0.75]), ...(r() < 0.5 ? { name: pick(['A', 'B', 'C']) } : {}) }; };
const rule = (k) => ({ id: `r${k}`, source: end(), target: end(), modifiers: some(['Shift', 'Alt', 'Command', 'Control'], pick([0, 0, 1, 2])), key: pick(['', '', 'KeyA']) });
const rules = () => Array.from({ length: int(1, 4) }, (_, k) => rule(k));
const linkedBy = () => Object.fromEntries(some(IDS, int(0, 2)).map((id) => [id, r() < 0.7]));
const settingsOf = () => ({
  kvm: { mouse: r() < 0.93, keyboard: r() < 0.9, driveOther: true, beDriven: true, linked: r() < 0.93, linkedBy: linkedBy(), ble: r() < 0.6, resistancePx: pick([0, 40]), crossingModifier: pick(['', 'Alt', 'Command']), stayFullscreen: r() < 0.3,
    syncPads: r() < 0.2, crossCooldownMs: 250, arrivalGuardMs: 500, arrivalGuardPx: 8, speed: pick([1, 1, 1.5, 0.5]), scrollSpeed: pick([1, 1.5, 0.5]), reverseScroll: r() < 0.3, gestures: r() < 0.9, crossAnim: r() < 0.8, shakeHome: r() < 0.8, shakeLevel: pick(['', 'hard']),
    portalsOn: r() < 0.5, portalKeys: pick(['there', 'back', 'both']), portalsByPeer: Object.fromEntries(some([...IDS, 'self'], int(0, 5)).map((id) => [id, r() < 0.03 ? 'x' : rules()])), jumps: { mac: 'Control+Alt+1', self: 'Control+Alt+2', phone: 'Control+Alt+3' } },
  keys: { swapCtrlCmd: r() < 0.7, hotkey: pick(['AltRight', '', 'F14']), lockKeys: pick(['Scrolllock', 'Scrolllock', 'F14']), emergencyKeys: pick(['Control+Alt+Q', 'x']), typeTheirs: r() < 0.3, modMap: { on: r() < 0.3, keys: { AltLeft: 'ControlLeft' } },
    presets: { active: pick(['base', 'p']), profiles: [{ id: 'p', name: 'P', icon: 1, mods: true, explicitIME: true, rules: [['CapsLock', 'ime'], ['F8', 'shot'], ['Control+C', 'copy'], ['F7', 'desk'], ['Shift+Meta', 'ime']] }] } },
  files: { edgeDrag: r() < 0.85, dropToMac: r() < 0.85, acceptFromMac: r() < 0.7, flickThrow: r() < 0.5, shortcuts: r() < 0.5, copyKeys: 'Control+Alt+C', pasteKeys: 'Control+Alt+V' },
});
const CODES = ['KeyA', 'KeyC', 'KeyQ', 'ScrollLock', 'F14', 'Escape', 'CapsLock', 'F7', 'F8', 'F13', 'Digit1', 'Digit2', 'Digit3', 'ControlLeft', 'AltLeft', 'MetaLeft', 'ShiftRight', 'NumLock'];
const inputEv = (own) => pick([ // own: from our own helper, which sends numbers
  () => ({ t: 'k.mm', dx: int(-9, 9), dy: often(0.9, int(-9, 9), own ? 0 : pick(['4', null])) }), () => ({ t: 'k.mm', dx: 1.5, dy: 0, ...(r() < 0.1 ? { smooth: true } : {}) }),
  () => ({ t: pick(['k.md', 'k.mu', 'k.mu']), b: pick([0, 0, 0, 1, 4]) }), () => ({ t: 'k.wh', dx: pick([0, 1, -3]), dy: pick([1, -1, 0.4, 12]), mode: pick(['line', 'pixel', 'pixel']) }),
  () => ({ t: pick(['k.kd', 'k.ku']), code: pick(CODES), ...(r() < 0.3 ? { ch: pick(['a', 'q', 'ж']) } : {}), ...(r() < 0.2 ? { tx: 'ж' } : {}) }),
  () => ({ t: 'k.kd', code: pick(CODES) }),
  () => ({ t: 'k.ge', g: pick(['zoom', 'zoom', 'dock', 'smartZoom', 'back', 'forward', 'overview', 'appWindows', 'desktop', 'spaceLeft', 'spaceRight', 'launcher', 'rotate']), v: pick([0.1, 0.4, -0.35, 'x']), phase: pick(['begin', 'change', 'end', 'cancel', 'odd']), motion: int(0, 5), mean: pick(['overview', 'desktop', 'dock', 3]) }),
  () => ({ t: 'k.mod', flags: pick([0, 5, 16]) }), () => ({ t: 'k.kd', code: own ? 'KeyA' : 5 }),
])();
const offset = () => pick([0, 0.1, 0.25, 0.5, 0.5, 0.75, 1]);
const drag = (os) => often(0.3, { drag: pick([{ paths: ['/a', '/b'] }, { paths: ['bad'] }, { paths: ['/a', 'bad'] }, ...(os === 'mac' ? [] : [{}, { paths: 'x' }])]) }, {});
const answers = () => ['answer', some(['portalCapabilities', 'kvmConfig', 'placePortal', 'capsLock', 'flickSides', 'keyLayout'], often(0.1, 1, 0)), { portalCapabilities: { version: often(0.95, 3, 2), localDisplays: true }, kvmConfig: {}, placePortal: {},
  keyLayout: { ok: true, layout: { KeyA: 'a', KeyC: 'c', KeyQ: 'q', Digit1: '1' }, type: true }, caps: { ok: true, on: r() < 0.5, num: r() < 0.5 }, capsLock: { ok: true, on: r() < 0.5, num: r() < 0.5 } }];


// The helper, its answers, and time.
function around() {
  const asked = [];
  const helper = Object.assign(new EventEmitter(), { running: true, error: '', composited: true,
    request: (cmd, args = {}, ms = 3000) => new Promise((yes, no) => { say('ask', cmd, args, ms); asked.push([cmd, yes, no]); }),
    send: (cmd, args = {}) => say('helper', cmd, args), sendMove: (x, y) => say('move', x, y), stop() {} });
  return { helper, pass, turn: () => { while (turns.length) for (const t of turns.splice(0)) t.fn(); },
    answer: async (no, by) => { for (let n = asked.length; n; n--) { const x = asked.shift(); if (no.includes(x[0])) x[2](new Error('no')); else x[1](by[x[0]]); await settle(); } } };
}
const good = (paths) => paths.filter((p) => p !== 'bad').length;

// From a little before the two part.
const near = (a, b, k) => { const x = JSON.stringify(a.slice(k, k + 4)), y = JSON.stringify(b.slice(k, k + 4)); let n = 0; while (n < x.length && x[n] === y[n]) n++; return x.slice(0, 60) + ' … ' + x.slice(Math.max(60, n - 80), n + 500); };

// first(n, os): how scene n starts; then `ups` and `steps` of nextStep, each done to both.
const compare = async ({ first, make, nextStep, ups, steps: count, modesOf, what }) => {
  let steps = 0, things = 0;
  const seen = {}, modes = {};
  for (let n = 0; n < scenes; n++) {
    now = 1000000; next = 0; timers = []; turns = []; b.log = [];
    const os = ['linux', 'windows', 'mac'][n % 3], start = JSON.parse(JSON.stringify(first(os)));
    if (start.env.gestureKeys) process.env.MACSHARE_GESTURE_KEYS = '1'; else delete process.env.MACSHARE_GESTURE_KEYS;
    const c = spawn(process.argv[2], []);
    let got = '', err = '', wake = () => {};
    c.stdout.on('data', (d) => { got += d; wake(); });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', () => { got += '\n'; wake(); });
    const done = [];
    let o = null;
    const both = async (q) => {
      q = JSON.parse(JSON.stringify(q));
      const text = JSON.stringify(q);
      b.log = [];
      if (q[0] === 'new') o = make(JSON.parse(text)[1]);
      else if (q[0] === 'helper') o.helper.emit('event', q[1], q[2]);
      else await o[q[0]](...q.slice(1));
      await settle();
      done.push(text);
      c.stdin.write(text + '\n');
      while (!got.includes('\n')) await new Promise((w) => { wake = w; });
      const line = got.slice(0, got.indexOf('\n'));
      got = got.slice(line.length + 1);
      const want = JSON.stringify(b.log);
      if (line !== want) {
        const a = JSON.parse(want), b = (() => { try { return JSON.parse(line); } catch { return []; } })();
        let k = 0;
        while (k < a.length && JSON.stringify(a[k]) === JSON.stringify(b[k])) k++;
        print(`scene ${n} (${os}, ${o.kvm.mode}), step ${done.length}, seed ${seed}: ${text.slice(0, 900)}\n  before it: ${done.slice(-5, -1).map((x) => x.slice(0, 300)).join(' ')}\n  the ${k + 1}th thing\n  js  ${near(a, b, k)}\n  c++ ${near(b, a, k)}\n${err.slice(0, 2500)}`);
        process.exit(1);
      }
      steps++; things += b.log.length;
      for (const l of b.log) { const w = l[0] === 'send' ? l[2].t : l[0] === 'helper' ? `helper ${l[1]}` : l[0]; seen[w] = (seen[w] || 0) + 1; }
      modes[o.kvm.mode] = (modes[o.kvm.mode] || 0) + 1;
      for (const m of modesOf(o.kvm)) modes[m] = (modes[m] || 0) + 1;
    };
    b.then.length = 0;
    await both(['new', start]);
    await both(answers());
    for (const q of ups(start)) await both(q);
    for (let k = 0; k < count; k++) {
      const q = b.then.length ? b.then.shift() : nextStep(o);
      const step = typeof q === 'function' ? q() : q;
      if (Array.isArray(step[1]) && step[0] === 'down') continue;
      await both(step);
    }
    await both(['shutdown']);
    c.stdin.end();
    assert.strictEqual(await new Promise((w) => c.on('exit', w)), 0, err.slice(0, 3000));
  }
  print(`${what}: ${scenes} scenes the same, ${steps} steps, ${things} things done (seed ${seed}): ${JSON.stringify(modes)}${process.env.SEEN ? JSON.stringify(seen) : ''}`);
};

module.exports = Object.assign(b, { P, root, say, stub, int, pick, some, often, r, now: () => now, SIDES, DEVS, IDS, screens, end, rule, rules, linkedBy, settingsOf, inputEv, offset, drag, answers, around, good,
  compare: (o) => compare(o).catch((e) => { print(e); process.exit(1); }) });
