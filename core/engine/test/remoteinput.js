// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a device does on a shared screen (in.*), through remoteinput.cpp and today's windows/remote-input.js: the helper has
// to be told the same, message by message, also of nonsense.   node remoteinput.js <program> [messages] [seed]
'use strict';

const assert = require('assert');
const cp = require('child_process');
const RemoteInput = require('../../../windows/remote-input.js');
const [program, count = '40000', seed = String(Date.now() % 1e6)] = process.argv.slice(2);
let n = Number(seed);
const r = () => { n = (n + 0x6d2b79f5) | 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const pick = (l) => l[Math.floor(r() * l.length)], chance = (p) => r() < p;
const odd = (v) => (chance(0.03) ? pick([null, true, 'x', [], {}, -1, 1e9, undefined, 3.5]) : v);
const at = () => odd(pick([0, 1, 0.5, -0.2, 1.3, r(), r()]));
const CODES = ['KeyA', 'Enter', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'MetaLeft', 'MetaRight', 'CapsLock', 'Left', 'F5', ''];
const pen = () => odd(chance(0.7) ? undefined : { p: at(), tx: odd(r() * 200 - 100), ty: odd(r() * 200 - 100), tw: odd(r() * 1600 - 800), c: chance(0.7), er: chance(0.2), bar: chance(0.2), out: chance(0.1) });
const made = () => {
  const t = pick(['in.mm', 'in.mm', 'in.md', 'in.mu', 'in.wh', 'in.kd', 'in.kd', 'in.ku', 'in.tc', 'in.tc', 'in.other']);
  if (t === 'in.wh') return { t, dx: odd(r() * 90 - 45), dy: odd(r() * 90 - 45) };
  if (t[3] === 'k') return { t, code: odd(pick(CODES)), mods: odd(chance(0.3) ? undefined : Math.floor(r() * 16)) };
  if (t === 'in.tc') return { t, p: odd(Array.from({ length: Math.floor(r() * 4) }, (_, k) => odd([odd(chance(0.05) ? 0 : k), at(), at()]))) };
  return { t, x: at(), y: at(), b: odd(Math.floor(r() * 6)), pen: pen(), pts: odd(chance(0.6) ? undefined : Array.from({ length: Math.floor(r() * 5) }, () => odd([at(), at(), at(), odd(r() * 9), odd(r() * 9)]))) };
};
// A text or a list where a number belongs: JavaScript makes a number of some. No version sends that, so it isn't asked.
const strange = (v) => v !== undefined && typeof v !== 'number';
const sane = () => { for (;;) { const m = JSON.parse(JSON.stringify(made())); if (![m.x, m.y, m.dx, m.dy].some(strange) && !(Array.isArray(m.p) && m.p.some((c) => Array.isArray(c) && c.slice(1).some(strange)))) return m; } };
let on = true, said = [], swap = false;
const js = new RemoteInput({ link: { get peerOs() { return swap ? 'mac' : 'android'; } }, helper: { send: (c, a) => said.push(a ? [c, a] : [c, null]) }, settings: { pcScreen: { input: true }, keys: { swapCtrlCmd: true } }, inputAllowed: () => on });
const asked = [], told = [];
for (let k = 0; k < Number(count); k++) {
  if (chance(0.01)) on = !on || chance(0.2);
  if (chance(0.01)) swap = !swap;
  const rect = pick([{ x: 0, y: 0, width: 1920, height: 1080 }, { x: -2560, y: 13, width: 2560, height: 1441 }]);
  const o = JSON.parse(JSON.stringify({ on, swap, rect, ...(chance(0.01) ? { release: true } : { m: sane(), plain: chance(0.1), force: chance(0.02) }) }));
  asked.push(JSON.stringify(o)); said = [];
  const px = (x, y) => ({ x: Math.round(rect.x + x * (rect.width - 1)), y: Math.round(rect.y + y * (rect.height - 1)) });
  const send = (c, a) => said.push([c, a]);
  if (o.release) js.release();
  else js.handle(o.m, (x, y) => send('moveTo', px(x, y)), o.plain ? () => said.push(['before']) : null, o.plain ? null : (x, y, p) => send('pen', { ...px(x, y), pen: p }), o.force, o.plain ? null : (l) => send('touch', RemoteInput.touchCmd(l, px)));
  told.push(JSON.parse(JSON.stringify(said)));
}
const p = cp.spawnSync(program, [], { input: asked.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 28 });
assert.strictEqual(p.status, 0, p.stderr.slice(-3000));
const l = p.stdout.trim().split(/\r?\n/).map((x) => JSON.parse(x));
told.forEach((x, k) => assert.deepStrictEqual(l[k], x, `seed ${seed}, message ${k}: ${asked[k]}`));
console.log(`remote input: ${told.length} messages, the helper told the same (seed ${seed})`);
