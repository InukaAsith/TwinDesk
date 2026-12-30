// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// keys.cpp, moves.h and portals.cpp against shared/{keylayout,cursorlock,jumpkeys,crossing,capsync,kvm-moves,silence,cursor-portals}.js:
// the same keys, answers and time to both, and what each said after every one. node keys.js <program> [seed]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// One clock for the JavaScript, moved by hand, as the C++ has.
const real = { now: Date.now, immediate: setImmediate };
let now = 1000000, next = 0, timers = [], turns = [];
Date.now = () => now;
global.setTimeout = (fn, ms) => { const t = { at: now + Math.max(ms, 1), id: ++next, fn, unref() {} }; timers.push(t); return t; };
global.clearTimeout = (t) => { timers = timers.filter((x) => x !== t); };
global.setImmediate = (fn) => { const t = { fn }; turns.push(t); return t; };
global.clearImmediate = (t) => { turns = turns.filter((x) => x !== t); };
const settle = () => new Promise((r) => real.immediate(r));
const pass = async (ms) => { const to = now + ms; for (;;) { const t = timers.sort((a, b) => a.at - b.at || a.id - b.id)[0]; if (!t || t.at > to) break; timers.shift(); now = t.at; t.fn(); await settle(); } now = to; };

const S = '../../../shared/';
const { KeyLayout } = require(S + 'keylayout.js');
const CL = require(S + 'cursorlock.js');
const J = require(S + 'jumpkeys.js');
const X = require(S + 'crossing.js');
const { CapsSync } = require(S + 'capsync.js');
const { KvmMoves } = require(S + 'kvm-moves.js');
const { Silence } = require(S + 'silence.js');
const P = require(S + 'cursor-portals.js');

const seed = Number(process.argv[3]) || 1;
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const some = (l, n) => [...l].sort(() => r() - 0.5).slice(0, n);

// ---- what's asked ----
const CODES = ['KeyA', 'KeyB', 'KeyY', 'KeyZ', 'KeyQ', 'Quote', 'Digit1', 'Slash', 'Space', 'ScrollLock', 'F14', 'ArrowUp', 'CapsLock', 'NumLock', 'Fn', 'Enter'];
const MODS = ['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'];
const TYPES = ['a', 'b', 'y', 'z', 'q', 'ж', 'я', 'ß', 'é', 'ö', 'Σ', 'ς', 'ා', 'ක', 'ක්‍ෂ', 'ك', 'ŉ', 'İ', 'ı', '1', '.', "'", '´', '', '\u0007', 'abcdefghi', 'ǆ', 'ა', 'ﬁ', '𐐨', '漢', 'か', 5, null];
const table = (n) => Object.fromEntries(some(CODES, n).map((c) => [c, pick(TYPES)]));
const layout = () => {
  const l = table(int(3, 14));
  if (r() < 0.6) for (const c of CODES) if (c.startsWith('Key') && r() < 0.8) l[c] = pick(r() < 0.5 ? ['a', 'b', 'y', 'z', 'q'] : ['ж', 'я', 'ක', 'ා', 'ك']);
  const dead = r() < 0.5 ? { [pick(['Quote', 'Shift+Quote', 'KeyA', 'KeyB'])]: Object.fromEntries(CODES.slice(0, 5).map((c) => [pick(['', 'Shift+']) + c, pick(['É', 'é', 'á', '', 7])])), KeyQ: pick([null, 'x', {}]) } : undefined;
  return { ok: true, layout: pick([l, l, l, l, null]), shift: r() < 0.7 ? table(8) : undefined, dead, type: r() < 0.8, selectInput: r() < 0.7, im: pick([undefined, 'ja', 'zh-Hans', 'JA', 'zh-', 'ko-x', 'abcd', 'zh-Hant12345']), letters: pick([undefined, 'жяк', 'абвгдежзя', 'කා', 'ك'.repeat(5000), 'σςß']) };
};
const event = () => { const code = r() < 0.35 ? pick(MODS) : pick(CODES); return { t: pick(['k.kd', 'k.kd', 'k.ku', r() < 0.1 ? 'k.mm' : 'k.ku']), code: r() < 0.01 ? 5 : code, ...(r() < 0.3 ? { ch: pick(['a', 'z', 'y', 'ж', 3]) } : {}), ...(r() < 0.4 ? { tx: pick(TYPES) } : {}), ...(r() < 0.2 ? { im: pick(['ja', 'ko', 'x', 4]) } : {}) }; };
const ACC = ['Scrolllock', 'F14', 'Control+Alt+L', 'Super+Up', 'Command+Up', 'Alt+1', 'Shift+A', 'A', 'F12', 'F24', 'F25', 'F01', 'Control+Control+A', 'Control+', '+', 'Control+Escape', 'Option+Z', 'Ctrl+Alt+A', 'Control+Alt+Q', 'Meta+Shift+Z', 'Control+Alt+Shift+Super+B', 'F20', 'Shift+F5', 'Alt+Space', 'x'.repeat(61), ''];
const SIZES = [[1920, 1080], [1440, 900], [3, 900], [800, 600], [1080, 1920]];
const screens = () => { let x = pick([0, -500]), y = 0; return Array.from({ length: int(0, 3) }, (_, k) => { const [w, h] = pick(SIZES), d = { id: String(k + 1), name: pick(['A', 'B', 'C', 'É', undefined, '']), x, y, w, h }; if (r() < 0.6) x += w; else y += h; if (r() < 0.03) d.w = 0; return d; }); };
const end = () => { const a = pick([0, 0.25, r()]), e = { display: pick(['1', '2', '3']), side: pick(['left', 'right', 'top', 'bottom']), from: a, to: pick([1, a + 0.25, 0.5]) }; if (r() < 0.5) e.name = pick(['A', 'B', 'C', 'É', '']); if (r() < 0.03) e[pick(['display', 'side', 'from', 'to', 'name'])] = pick([null, 'x', 2, -1, 'a'.repeat(201)]); if (r() < 0.1) e.unmatched = true; return e; };
const rule = (k) => { const o = { id: `r${k}`, source: end(), target: end(), modifiers: some(['Shift', 'Alt', 'Command', 'Control'], pick([0, 0, 1, 3])) }; if (r() < 0.6) o.key = pick(['', 'KeyA', 'F20', 'Digit9', 'ArrowUp', ...(r() < 0.1 ? ['F21', 'F0', 'keyA', null] : [])]); if (r() < 0.02) o[pick(['id', 'modifiers', 'source'])] = pick(['r0', 'a b', '', null, ['Alt', 'Alt'], ['Fn']]); return o; };
function script() {
  const l = [['refresh'], ['answer', true, { keyLayout: layout() }], ['caps', pick(['mac', 'win', 'linux'])]];
  const lights = () => ['lights', pick([[], ['input3::capslock', 1], ['input3::capslock', 0, 'input9::capslock', 1]]).concat(pick([[], ['input3::numlock', 0], ['x::numlock', 1], ['x::numlockx', 1]]))];
  const caps = () => ({ ok: pick([true, true, undefined, false]), on: pick([true, false, null]), num: pick([true, false, undefined]) });
  for (let k = 0; k < 220; k++) {
    const n = r();
    if (n < 0.1) l.push(['tag', event()]);
    else if (n < 0.14) l.push([pick(['typed', 'press', 'press']), pick([...CODES, ...MODS])]);
    else if (n < 0.34) l.push(['code', event()].map((x) => (x.code === 5 ? { ...x, code: 'KeyA' } : x)));
    else if (n < 0.44) l.push(['lock', r() < 0.3 ? { t: pick(['k.kd', 'k.kd', 'k.ku']), code: pick(['ScrollLock', 'F14']) } : event()]);
    else if (n < 0.5) l.push(['answer', r() < 0.85, { keyLayout: layout(), caps: pick([caps(), caps(), null]) }]);
    else if (n < 0.52) l.push(['refresh']);
    else if (n < 0.55) l.push(['pass', pick([1, 50, 399, 400, 3001])]);
    else if (n < 0.57) l.push([pick(['reset', 'silent'])]);
    else if (n < 0.6) l.push(pick([['lockkeys', pick(r() < 0.5 ? ['Scrolllock', 'F14'] : ACC)], ['always', r() < 0.5], ['jumps', pick([null, [], { self: pick(ACC), b: pick(ACC), 7: pick(ACC), c: pick(ACC) }, { ['x'.repeat(81)]: 'Alt+1', '': 'Alt+1', d: 'Control+Alt+Q' }])]]));
    else if (n < 0.62) l.push(['valid', pick([...ACC, 'Command', 'Alt', 3, 15, 16, 1.5, null, {}]), pick(['mac', 'win', 'linux'])]);
    else if (n < 0.76) l.push(pick([['driving'], ['forwarded', pick(CODES)], ['expect'], ['taken'], ['release'], ['handOver', r() < 0.5], ['handOver', false], ['peer', { t: 'kvm.caps', on: pick([true, false, 1]), num: pick([true, false, undefined]) }], ['peer', { on: r() < 0.5, num: r() < 0.5 }], lights()]));
    else if (n < 0.9) l.push(pick([['add', int(-9, 9), r()], ['add', int(-9, 9), 1], ['turn'], ['turn'], ['flush'], ['drop'], ['pass', pick([1, 2, 7])], ['way', pick([0, 0, 7]), pick([0, 100, 101]), pick([-1, 20])]]));
    else if (n < 0.94) l.push(['heard', pick([1, 1, 1, 2])]);
    else l.push(['portals', { mine: pick([screens(), screens(), screens(), null]), theirs: screens(), rules: r() < 0.03 ? pick([null, {}, Array.from({ length: 33 }, (_, i) => rule(i))]) : Array.from({ length: int(0, 3) }, (_, i) => rule(i)), good: [{ id: 'g', source: { display: '1', side: 'top', from: 0, to: 1 }, target: { display: '2', side: 'left', from: 0, to: 0.5, name: 'B' }, modifiers: ['Alt'], key: '' }], end: end(), offset: pick([0, 0.3, 1, r(), 1.5]), to: pick([null, { display: '1', side: 'left' }, { display: 2, side: 'top', offset: r() }, { display: '1', side: 'up', offset: 3 }]) }]);
  }
  return l;
}

// ---- the JavaScript's side ----
const leds = fs.mkdtempSync(path.join(os.tmpdir(), 'td-leds-'));
function make() {
  const o = { log: [], asked: [], always: false, lock: 'Scrolllock', jumps: {}, way: [0, 0, 0] };
  const helper = { request: (cmd, args) => new Promise((yes, no) => { o.log.push(['ask', cmd, args]); o.asked.push([cmd, yes, no]); }), send: (cmd, args) => o.log.push(['send', cmd, args]) };
  o.helper = helper;
  o.keys = new KeyLayout(helper.request, helper.send, () => o.always);
  o.lockKey = new CL.LockKey(() => o.lock);
  o.jumpKeys = new J.JumpKeys(() => o.jumps, (id) => o.log.push(['jump', id]));
  o.moves = new KvmMoves({ send: (m) => o.log.push(['move', m.dx, m.dy]), delay: () => o.way[0], backlog: () => o.way[1], limit: () => 100, maxWait: () => (o.way[2] < 0 ? Infinity : o.way[2]) });
  o.silence = new Silence(() => now);
  return o;
}
const DO = {
  pass: (o, ms) => pass(ms),
  turn: () => { while (turns.length) for (const t of turns.splice(0)) t.fn(); },
  answer: (o, ok, by) => { const x = o.asked.shift(); if (x) ok ? x[1](by[x[0]]) : x[2](new Error('no')); },
  always: (o, on) => { o.always = on; },
  refresh: (o) => { o.keys.refresh(); },
  tag: (o, e) => o.log.push(['tag', o.keys.tag(e)]),
  typed: (o, c) => o.log.push(['typed', o.keys.typed(c)]),
  press: (o, c) => { const t = o.keys.press(c); o.log.push(['press', !!t.swallow, t.text || '']); },
  code: (o, e) => o.log.push(['code', o.keys.code(e.t === 'k.kd', e.code, e.ch, e.tx, e.im)]),
  reset: (o) => { o.keys.reset(); o.lockKey.reset(); o.jumpKeys.reset(); },
  lockkeys: (o, v) => { o.lock = v; },
  jumps: (o, v) => { o.jumps = J.clean(v); o.log.push(['jumps', o.jumps]); },
  lock: (o, e) => { const h = o.lockKey.intercept(e); o.log.push(['lock', h === 'press' ? 2 : h ? 1 : 0]); const u = o.jumpKeys.intercept(e); o.log.push(['jumped', u]); },
  valid: (o, v, sys) => o.log.push([CL.validKeys(v, 'F14'), CL.keysLabel(CL.validKeys(v, 'F14'), sys), X.emergency(v), X.modifier(v), X.validBits(v), X.bits(v)]),
  caps: (o, platform) => { o.caps = new CapsSync({ helper: o.helper, platform, leds }); },
  driving: (o) => o.caps.driving(), forwarded: (o, c) => o.caps.forwardedKey(c), expect: (o) => o.caps.expect(), taken: (o) => o.caps.taken(),
  release: (o) => { o.caps.release(); }, handOver: (o, home) => { o.caps.handOver((m) => o.log.push(['to', m]), home); o.log.push(['after']); }, peer: (o, m) => o.caps.onPeer(m),
  add: (o, x, y) => o.moves.add(x, y), flush: (o) => o.moves.flush(), drop: (o) => o.moves.drop(), way: (o, ...w) => { o.way = w; },
  silent: (o) => o.silence.start(), heard: (o, n) => o.log.push([o.silence.ms(n)]),
  portals: (o, { mine, theirs, rules, good, end: e, offset, to }) => {
    const n = P.normalize(rules), l = n || good;
    o.log.push([n, P.normalize(rules, { local: true }), P.endpoint(e), P.resolve(mine, theirs, l), P.named(mine, theirs, l), P.withNames(mine, theirs, l), P.landing(theirs, to)]);
    o.log.push([P.helperRules(mine, l), P.helperList(P.helperRules(mine, l)), P.helperEnd(mine, e), P.exposed(mine, e), P.usableTarget(mine, e), P.desktopOffset(mine, e, offset)]);
    o.log.push([P.entryPoint(mine, e, offset)]);
    for (const x of l) o.log.push([P.mapOffset(x, offset), P.usableSource(mine, x), P.usableLocal(mine, x), P.overlaps(x.source, P.endpoint(e) || x.target)]);
  },
};

(async () => {
  let steps = 0, things = 0;
  const SCENES = 120;
  for (let n = 0; n < SCENES; n++) {
    now = 1000000; next = 0; timers = []; turns = [];
    for (const f of fs.readdirSync(leds)) fs.rmSync(path.join(leds, f), { recursive: true });
    const o = make(), l = script().map((x) => JSON.parse(JSON.stringify(x)));
    const c = cp.spawn(process.argv[2], [leds]);
    let got = '', err = '', wake = () => {};
    c.stdout.on('data', (d) => { got += d; wake(); });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', () => { got += '\n'; wake(); });
    for (let k = 0; k < l.length; k++) {
      const [what, ...a] = l[k];
      if (what === 'lights') {
        for (const f of fs.readdirSync(leds)) fs.rmSync(path.join(leds, f), { recursive: true });
        for (let i = 0; i < a[0].length; i += 2) { fs.mkdirSync(path.join(leds, a[0][i])); fs.writeFileSync(path.join(leds, a[0][i], 'brightness'), `${a[0][i + 1]}\n`); }
        continue;
      }
      o.log = [];
      await DO[what](o, ...a);
      await settle();
      c.stdin.write(`${JSON.stringify(l[k])}\n`);
      while (!got.includes('\n')) await new Promise((w) => { wake = w; });
      const line = got.slice(0, got.indexOf('\n'));
      got = got.slice(line.length + 1);
      const want = JSON.stringify(o.log);
      if (line !== want) { console.log(`scene ${n}, step ${k}, seed ${seed}: ${JSON.stringify(l[k]).slice(0, 1500)}\n  js  ${want.slice(0, 1500)}\n  c++ ${line.slice(0, 1500)}\n${err.slice(0, 2000)}`); process.exit(1); }
      steps++; things += o.log.length;
    }
    c.stdin.end();
    const code = await new Promise((w) => c.on('exit', w));
    assert.strictEqual(code, 0, err.slice(0, 3000));
  }
  fs.rmSync(leds, { recursive: true });
  console.log(`keys: ${SCENES} scenes the same, ${steps} steps, ${things} things said (seed ${seed})`);
})().catch((e) => { console.error(e); process.exit(1); });
