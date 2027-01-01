// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ Share screen against today's pcscreen.js and screen.js: the same script to both, what they ask for, send and
// show has to be the same, line for line.   node engine/test/pcscreen.js <program> [seed] [scripts]
'use strict';

const cp = require('child_process');
const path = require('path');
const [program, seed0 = String(Date.now() % 1e6), count = '60'] = process.argv.slice(2);
const D1 = { id: 1, label: 'Built-in', x: 0, y: 0, w: 1920, h: 1080, scale: 1, hz: 60, internal: true, primary: true };
const D2 = { id: 2, label: '', x: 1920, y: 0, w: 1280, h: 675, scale: 1.6, hz: 143.9, internal: false, primary: false };
const D3 = { id: 3, label: 'V', x: 1920, y: 0, w: 1281, h: 721, scale: 1, hz: 0, internal: false, primary: false };
const S1 = { id: 'screen:1', name: 'One', displayId: '1' }, S2 = { id: 'screen:2', name: 'Two', displayId: '2' }, ANY = { id: 'screen:p', name: 'Picked', displayId: '' };
const VM = { name: 'V-1', x: 1920, y: 0, width: 1281, height: 721 };
const set = (v) => ({ op: 'set', v }), config = (v) => ({ op: 'config', v }), op = (o, more) => ({ op: o, ...more });
const msg = (m) => op('message', { m }), hear = (m) => op('watchMessage', { m });
const policy = (accept, more) => msg({ t: 'screen.policy', accept, ...more }), ctl = (m) => msg({ t: 'screen.ctl', ...m });
const live = op('sender', { status: 'live', error: '' }), ended = (status, error) => op('sender', { status, error });
const mode = (m) => op('mode', { mode: m });
const base = [set({ displays: [D1, D2], sources: [S1, S2], size: [1920, 1080] })];
const VIRTUAL = { installed: true, checked: true, kind: 'mutter' };
const scripts = {
  'the viewer opens, looks and closes': [...base, op('welcome'), mode('mirror'), policy(true), live, op('pass', { ms: 5000 }), msg({ t: 'in.move', x: 0.5, y: 0.5 }), msg({ t: 'in.move', wid: 3, x: 0.5, y: 0.5 }), policy(false), policy(true, { width: 1000, height: 700 }), mode('off')],
  'an older app never says it watches': [...base, op('welcome'), mode('mirror'), op('pass', { ms: 1400 }), op('pass', { ms: 200 }), live, op('closed'), op('welcome')],
  'the viewer starts it, switches it, stops it': [...base, op('welcome'), policy(true), ctl({ share: true }), live, ctl({ mode: 'extend' }), ctl({ share: false }), config({ remote: false }), ctl({ share: true }), mode('mirror'), ctl({ share: false }), ctl({ share: false, close: true })],
  'the screen locks, and is there again': [...base, op('welcome'), mode('mirror'), policy(true), live, ended('ended', 'gone'), op('pass', { ms: 2100 }), ended('failed', 'Capturing: no'), op('pass', { ms: 2100 }), op('pass', { ms: 4100 }), op('awake'), live, op('pass', { ms: 40000 })],
  'over Bluetooth nothing goes': [...base, set({ transport: 'ble' }), op('welcome'), mode('mirror'), policy(true), set({ transport: 'ip' }), op('transport'), live, set({ transport: 'ble' }), op('transport')],
  'sound, a smaller picture, another rate': [...base, config({ sound: true, maxHeight: 720, fps: 30, monitor: '2' }), op('welcome'), mode('mirror'), policy(true), live, config({ fps: 0, steady: true }), op('apply'), set({ sound: '!no device' }), config({ mbps: 8.5 }), op('apply'), config({ sound: false }), op('apply'), op('shutdown')],
  'extend, at the size the viewer has': [...base, set({ virtual: VIRTUAL, monitor: VM, displays: [D1, D3], sources: [S1, { ...S2, displayId: '3' }] }), op('welcome'), policy(true, { width: 1500, height: 900 }), mode('extend'), live, policy(true, { width: 1600, height: 1000 }), set({ addMode: true }), policy(true, { width: 1700, height: 1000 }), config({ extendSize: '1280x800' }), op('sizeExtend'), mode('mirror'), mode('last'), mode('extend'), mode('off'), mode('last')],
  'extend for a phone, slowly': [...base, set({ virtual: VIRTUAL, monitor: VM, displays: [D1, D3], sources: [ANY], slow: true, os: 'android' }), op('welcome'), mode('extend'), policy(true, { width: 1179, height: 2556 }), ...Array(12).fill(op('answer')), live, mode('off'), op('answer'), op('answer')],
  'no virtual monitor to be had': [...base, op('welcome'), policy(true), mode('last'), ctl({ mode: 'extend' }), set({ virtual: VIRTUAL, monitor: null }), mode('off'), mode('extend'), set({ extendFree: false }), mode('extend')],
  'stopped while it was being picked': [...base, set({ slow: true }), op('welcome'), policy(true), mode('mirror'), mode('off'), op('answer'), mode('mirror'), op('apply'), op('apply'), op('answer'), op('answer')],
  'nothing to pick from': [...base, set({ sources: [] }), op('welcome'), policy(true), mode('mirror'), set({ sources: [ANY] }), op('awake'), ended('failed', 'Capturing: x'), op('pass', { ms: 9000 })],
  'a stream of multi-device': [...base, set({ channel: 0 }), op('welcome'), op('place', { monitor: '2', place: 'left' }), policy(true, { multi: true }), mode('mirror'), op('state'), ctl({ mode: 'mirror' }), op('pass', { ms: 2000 })],
  'an extra stream': [...base, set({ channel: 2 }), op('welcome'), mode('mirror'), op('pass', { ms: 2000 }), policy(true)],
  'watching: it starts there, and stops there when closed': [...base, op('watchWelcome'), hear({ t: 'screen.state', on: false, mode: 'off', remote: true, modes: ['mirror'] }), op('open'), hear({ t: 'screen.state', on: true, mode: 'mirror', remote: true, modes: [] }), hear({ t: 'stream.info', name: 'A', width: 800, height: 600 }), op('minimize'), op('restore'), op('close'), op('open')],
  'watching: opened before its state came': [...base, op('watchWelcome'), op('open'), hear({ t: 'screen.state', on: false, remote: true }), op('watchClosed'), op('watchWelcome'), hear({ t: 'screen.state', on: false, remote: false })],
  'watching: it begins by itself': [...base, set({ self: 'me', multi: true }), op('watchWelcome'), hear({ t: 'screen.state', on: false }), hear({ t: 'screen.state', on: true, by: 'other' }), hear({ t: 'screen.state', on: false }), hear({ t: 'screen.state', on: true, by: 'me', place: 'x' }), hear({ t: 'stream.input', on: false }), hear({ t: 'stream.stop' })],
};

function run(js, sys, text) {
  const r = js ? cp.spawnSync(process.execPath, [path.join(__dirname, 'pcscreen-today.js'), sys], { input: text, encoding: 'utf8', maxBuffer: 1 << 28 }) : cp.spawnSync(program, [sys], { input: text, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`${js ? 'JavaScript' : 'C++'} ended with ${r.status} ${r.signal || ''}\n${r.stderr.slice(-3000)}`);
  return r.stdout.trimEnd().split('\n');
}
let bad = 0;
// Windows' says nothing of why it doesn't send, lets go of the input more often than it has to, and keeps less of what the viewer said.
const plain = (l, sys) => (sys !== 'windows' ? l : l.filter((s) => !/^\["(release|log)"/.test(s)).map((s) => s.replace(/,"multi":(true|false)/, '')));
function hold(name, sys, ops) {
  const text = `${ops.map((o) => JSON.stringify(o)).join('\n')}\n`;
  const a = plain(run(true, sys, text), sys), b = plain(run(false, sys, text), sys);
  // JavaScript looks which display it is a turn later (an await), so what it tells the viewer meanwhile goes first. The two
  // have nothing to do with each other, and only these two may change places.
  for (let i = 0; i + 1 < b.length; i++) if (a[i] !== b[i] && a[i] === b[i + 1] && a[i + 1] === b[i] && b[i] === '["ask","sources"]' && a[i].startsWith('["send",{"t":"screen.state"')) [b[i], b[i + 1]] = [b[i + 1], b[i]];
  const k = a.findIndex((l, i) => l !== b[i]);
  if (k < 0 && a.length === b.length) return a.length;
  bad++;
  const at = k < 0 ? a.length : k;
  console.error(`${name} (${sys}): line ${at}\n${a.slice(Math.max(0, at - 14), at).map((l) => `    ${l}`).join('\n')}\n  JavaScript: ${a[at]}\n  C++:        ${b[at]}`);
  return 0;
}

const random = (n) => () => { n = (n + 0x6d2b79f5) | 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
function made(seed) {
  const r = random(seed), pick = (...l) => l[Math.floor(r() * l.length)], yes = (p = 0.5) => r() < p;
  const side = () => pick(1280, 800, 1179, 2556, 300, 7681, 1000.5, null, 'x');
  const some = [
    () => set({ slow: yes(0.3) }), () => set({ transport: pick('ip', 'ip', 'ble') }), () => set({ sources: pick([S1, S2], [S1], [ANY], []) }), () => set({ sound: pick('loop', '!no') }),
    () => set({ addMode: yes(), monitor: pick(VM, VM, null, { ...VM, x: 5 }) }), () => set({ virtual: pick(VIRTUAL, VIRTUAL, { installed: false, checked: true, kind: '' }, { ...VIRTUAL, kind: 'sway' }, { ...VIRTUAL, on: true }) }),
    () => set({ displays: pick([D1], [D1, D2], [D1, D3], [D2, D1]) }), () => set({ allowed: yes(), extendFree: yes(0.8), os: pick('win', 'android', 'mac') }), () => set({ size: [pick(1920, 1080), 1080], apps: yes(0.2) }),
    () => config({ sound: yes(), fps: pick(0, 30, 60, 7), maxHeight: pick(0, 720, 1080), mbps: pick(20, 8.5) }), () => config({ remote: yes(0.8), input: yes(), steady: yes(), monitor: pick('', '2', '9') }), () => config({ extendSize: pick('mac', '1280x800', 'x', '12x') }),
    () => op('welcome'), () => op('welcome'), () => op('closed'), () => op('transport'), () => op('displays'), () => op('watchDisplays'), () => op('awake'), () => op('apply'), () => op('sizeExtend'), () => op('applyInput'), () => op('state'),
    ...Array(4).fill(() => mode(pick('off', 'mirror', 'extend', 'last', 'odd'))), ...Array(6).fill(() => op('answer')), ...Array(5).fill(() => op('pass', { ms: pick(10, 500, 1600, 2500, 9000, 31000) })),
    ...Array(4).fill(() => policy(yes(0.8), yes() ? { width: side(), height: side() } : {})), ...Array(3).fill(() => ctl({ ...(yes() ? { share: yes(0.7) } : {}), ...(yes() ? { mode: pick('extend', 'mirror', 'x') } : {}), ...(yes(0.2) ? { close: true } : {}) })),
    ...Array(4).fill(() => live), ...Array(3).fill(() => ended(pick('ended', 'failed'), pick('', 'Capturing: no', 'broke'))), () => op('sender', { status: 'live', error: '', other: 1 }), () => op('place', { monitor: pick('', '1', '2'), place: pick('', 'left') }),
    () => msg({ t: 'in.move', x: r(), y: 0 }), () => op('stats', { fps: pick(30, 60), ...(yes(0.2) ? { other: 1 } : {}) }),
    () => op('watchWelcome'), () => op('watchClosed'), () => op('open'), () => op('close'), () => op('minimize'), () => op('restore'), () => op('policy'), () => op('control', { share: pick(true, false, undefined), mode: pick('', 'mirror', 'extend') }),
    ...Array(3).fill(() => hear({ t: 'screen.state', on: yes(), mode: pick('mirror', 'off'), ...(yes(0.3) ? { remote: yes() } : {}), modes: pick([], ['mirror', 'extend']), ...(yes(0.3) ? { by: pick('me', 'other') } : {}), ...(yes(0.3) ? { place: 'left' } : {}) })),
    () => hear({ t: 'stream.info', ...(yes() ? { name: 'N' } : {}), width: pick(800, 0), height: 600, audio: yes() }), () => hear({ t: 'stream.stop' }), () => op('watchStats', { st: { width: pick(0, 800, 804, 600, 1920), height: pick(0, 600, 800, 1080), fps: r() } }), () => hear({ t: 'stream.input', ...(yes(0.8) ? { on: yes() } : {}) }),
  ];
  return [...base, set({ virtual: pick(VIRTUAL, { installed: false, checked: true, kind: '' }), monitor: VM, channel: pick(-1, -1, 0, 1), self: pick('', 'me'), multi: yes() }), op('welcome'), ...Array.from({ length: 150 }, () => some[Math.floor(r() * some.length)]())];
}

// One device on Windows: windows/pcscreen.js. Its sound is the sender's own business; the page beside it is tried above.
const forWindows = (ops) => ops.filter((o) => !/^(place|watch|open|close$|minimize|restore|control|policy)/.test(o.op)).map((o) => {
  if (o.op === 'config') { const v = { ...o.v }; delete v.sound; if (v.maxHeight === 720) v.maxHeight = 'extend'; return config(v); }
  if (o.op !== 'set') return o;
  const v = { ...o.v, channel: -1 }; delete v.extendFree; delete v.multi;
  return set(JSON.parse(JSON.stringify(v).replace(/1281/g, '1282').replace(/721/g, '722'))); // an odd size is made even here: the encoders want that
});

let lines = 0;
for (const [name, ops] of Object.entries(scripts)) lines += hold(name, 'windows', forWindows(ops));
for (let k = 0; k < Number(count) && bad < 3; k++) lines += hold(`seed ${Number(seed0) + k}`, 'windows', forWindows(made(Number(seed0) + k)));
for (const sys of ['x11', 'wayland']) for (const [name, ops] of Object.entries(scripts)) lines += hold(name, sys, ops);
for (let k = 0; k < Number(count) && bad < 3; k++) lines += hold(`seed ${Number(seed0) + k}`, k % 2 ? 'wayland' : 'x11', made(Number(seed0) + k));
if (bad) process.exit(1);
console.log(`pcscreen: ${Object.keys(scripts).length * 2} scripts and ${count} random ones from seed ${seed0}, ${lines} lines the same`);
