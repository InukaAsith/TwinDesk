// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// hands.h's pen against shared/viewer-pen.js: the same strokes, and the same said to the other computer, sample by sample.
//   node native/screen/test/pen.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process'), fs = require('fs'), path = require('path'), vm = require('vm');
const exe = path.resolve(process.argv[2]), scenes = Number(process.argv[3]) || 500; let seed = Number(process.argv[4]) || 1; const first = seed;
const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) / 0x800000; }, pick = (l) => l[Math.floor(rnd() * l.length)], maybe = (p) => rnd() < p;
const src = fs.readFileSync(path.join(__dirname, '../../../shared/viewer-pen.js'), 'utf8');
function scene() {
  const l = []; let held = 0, t = 5000, last = -1;
  const sample = () => { t += pick([0, 1, 4, 7.5, 8, 30]); return [t, maybe(0.9) ? 100 + rnd() * 800 : rnd() * 1400 - 200, maybe(0.9) ? 260 + rnd() * 480 : rnd() * 1000, pick([0, rnd(), rnd(), 1]), Math.floor(rnd() * 120) - 60, Math.floor(rnd() * 120) - 60, Math.floor(rnd() * 400), held]; };
  for (let n = 3 + Math.floor(rnd() * 25); n > 0; n--) {
    const wait = pick([0, 0, 1, 3, 8, 16, 40, 600]), r = rnd();
    if (r < 0.15 && !held) { last = pick([0, 0, 0, 2, 5, 1]); held = { 0: 1, 2: 2, 5: 32, 1: 4 }[last]; l.push(['down', wait, last, [sample()]]); }
    else if (r < 0.3 && held) { held = 0; l.push(['up', wait, last, [sample()]]); }
    else if (r < 0.35) { held = 0; l.push([pick(['away', 'blur']), wait, -1, []]); }
    else l.push(['move', wait, -1, Array.from({ length: pick([1, 1, 2, 3, 6]) }, sample)]);
  }
  return l;
}
function real(l) {
  let now = 1000, timers = [], id = 0; const on = {}, out = [];
  const w = { addEventListener: (n, f) => { on[n] = f; } };
  vm.runInNewContext(src, { window: w, performance: { now: () => now }, document: { documentElement: { addEventListener: (n, f) => { on[n] = f; } } }, Math, Set, Array, setTimeout: (fn, ms) => { timers.push({ at: now + ms, fn, id: ++id }); return id; }, clearTimeout: (x) => { timers = timers.filter((t) => t.id !== x); } });
  const norm = (e, clamp) => { let u = e.clientX / 1000, v = (e.clientY - 250) / 500; if (!clamp && (u < 0 || u > 1 || v < 0 || v > 1)) return null; u = Math.min(1, Math.max(0, u)); v = Math.min(1, Math.max(0, v)); return { x: u, y: v }; };
  w.TDViewerPen.attach({ norm, enabled: () => true, send: (m) => { const p = m.pen; out.push([m.t.slice(3), m.x, m.y, m.b || 0, p.p, p.tx || 0, p.ty || 0, p.tw, [p.c, p.er, p.bar, p.out].map((x) => (x ? 1 : 0)).join('')]); } });
  const ev = (s, button) => ({ pointerType: 'pen', preventDefault() {}, button, timeStamp: s[0], clientX: s[1], clientY: s[2], pressure: s[3], tiltX: s[4], tiltY: s[5], twist: s[6], buttons: s[7] });
  for (const [what, wait, which, samples] of l) {
    const to = now + wait;
    for (;;) { timers.sort((a, b) => a.at - b.at); if (!timers.length || timers[0].at > to) break; const t = timers.shift(); now = Math.max(now, t.at); t.fn(); }
    now = to;
    if (what === 'move') { const all = samples.map((s) => ev(s, -1)); on.pointermove({ ...all[all.length - 1], getCoalescedEvents: () => all }); }
    else if (what === 'down' || what === 'up') on['pointer' + what](ev(samples[0], which));
    else if (what === 'away') on.pointerleave({ pointerType: 'pen' }); else on.blur();
    for (;;) { timers.sort((a, b) => a.at - b.at); if (!timers.length || timers[0].at > now + 0.5) break; timers.shift().fn(); }
    out.push(w.TDViewerPen.recent());
  }
  return out;
}
const l = Array.from({ length: scenes }, scene);
const got = cp.execFileSync(exe, [], { input: l.map((s) => s.map(([w, t, b, all]) => [w, t, b, all.length, ...all.flat()].join(' ')).join(';') + '\n').join(''), encoding: 'utf8', maxBuffer: 1e9 }).trim().split('\n');
let n = 0;
l.forEach((s, k) => {
  const same = (x, y) => (Array.isArray(x) ? Array.isArray(y) && x.length === y.length && x.every((v, j) => same(v, y[j])) : typeof x === 'number' && typeof y === 'number' ? Math.abs(x - y) < 1e-9 : x === y);
  const a = got[k].split(';').filter(Boolean).map((x) => { if (x === 'r' || x === '-') return x === 'r'; const f = x.split(' '); return [f[0], ...f.slice(1, 8).map((y) => Number(y)), f[8]]; });
  const b = real(s); n += b.length;
  if (!same(a, b)) { const i = b.findIndex((x, j) => !same(x, a[j])); console.log(`FAIL pen, seed ${first}, scene ${k}, at ${i}: ${JSON.stringify(s)}\nwant ${JSON.stringify(b.slice(Math.max(0, i - 2), i + 3))}\ngot  ${JSON.stringify(a.slice(Math.max(0, i - 2), i + 3))}`); process.exit(1); }
});
console.log(`ok   a pen over a shown screen: ${n} the same (seed ${first})`);
