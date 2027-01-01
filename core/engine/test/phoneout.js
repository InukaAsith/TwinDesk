// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phoneout.cpp and phonetray.cpp against shared/{phoneout,phonetray}.js: photos and files dragged off the pages and out of the tray, videos
// played, let go early, stopped, stalled, refused by the phone, files taken away meanwhile, on a real disk, one folder for each side.
// node phoneout.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '../../..');
const [bin, count = '120', seed = '1'] = process.argv.slice(2);

const immediate = setImmediate;
let now = 0, timerIds = 0, timers = [];
Date.now = () => now;
const arm = (fn, ms, every) => { const t = { at: now + (ms || 0), id: ++timerIds, fn, every, unref() { return t; } }; timers.push(t); return t; };
global.setTimeout = (fn, ms) => arm(fn, ms);
global.setInterval = (fn, ms) => arm(fn, ms, ms);
global.clearTimeout = global.clearInterval = (t) => { timers = timers.filter((x) => x !== t); };
const settle = () => new Promise((r) => immediate(() => immediate(r)));
const pass = async (ms) => {
  const to = now + ms;
  for (;;) {
    await settle();
    const t = timers.sort((a, b) => a.at - b.at || a.id - b.id)[0];
    if (!t || t.at > to) break;
    now = t.at;
    if (t.every) { t.at += t.every; t.id = ++timerIds; } else timers.shift();
    t.fn();
  }
  now = to;
};
console.warn = () => {};

let s = Number(seed) >>> 0;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const chance = (p) => r() < p;

let uuids = 0, numbers = 0;
crypto.randomUUID = () => `u${++uuids}`;
crypto.randomInt = () => 1e9 + ++numbers;
const { PhoneTray, safeName } = require(path.join(ROOT, 'shared/phonetray.js'));
const { PhoneOut } = require(path.join(ROOT, 'shared/phoneout.js'));
const { PhoneHub } = require(path.join(ROOT, 'shared/phonehub.js'));
const imgsize = require(path.join(ROOT, 'shared/imgsize.js'));

const top = fs.mkdtempSync(path.join(os.tmpdir(), 'td-out-'));
let dirs = [], runs = ['', ''], said = [], env = {}, js = null, kind = '', expected = new Map(), pulls = new Map();
const say = (...l) => { said.push(l); };
const plain = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().filter((k) => x[k] !== null).map((k) => [k, sorted(x[k])])) : x);
const RUN = /@\/root\/\d+-[0-9A-Za-z]{6}/g;
const same = (x, side) => (Array.isArray(x) ? x.map((y) => same(y, side)) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, same(v, side)])) : typeof x === 'string' ? x.split(dirs[side]).join('@').split(pathToFileURL(dirs[side]).href).join('file:@').replace(/\\/g, '/').replace(RUN, '@run') : x);
const there = (x, side) => (Array.isArray(x) ? x.map((y) => there(y, side)) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, there(v, side)])) : typeof x === 'string' && /^@run\//.test(x) ? path.join(runs[side] || dirs[side], x.slice(5)) : typeof x === 'string' && x.startsWith('@/') ? path.join(dirs[side], x.slice(2)) : x);

const picture = { createFromDataURL: (u) => u, createEmpty: () => '' };
const receiver = {
  expectBackup: (b, d, on) => { say('expect', b, d); expected.set(b, on); }, stopBatch: (b) => say('stopBatch', b),
  progress: (b) => (env.progress && env.progress[b]) || null, recentOf: () => there(env.recent, 0),
};
class Hub extends EventEmitter {
  constructor() { super(); this.taps = new Set(); this.server = { sendToClient: (m) => say('send', plain(m)) }; this.backupOpts = { receiver: () => receiver }; }
  get phone() { return env.peer ? { deviceId: env.peer.id, os: env.peer.os, transport: env.ble ? 'ble' : 'wifi' } : null; }
  get settings() { return env.on; }
  get state() { return env.state; }
  act(m) { say('act', plain(m)); }
}
Hub.phonePath = PhoneHub.phonePath;
let hub;
const make = () => {
  hub = new Hub();
  const root = path.join(dirs[0], 'root');
  if (kind === 'pages') {
    js = new PhoneOut(hub, { root, openPath: (f) => say('open', f), icon: (t) => (/^data:image\/(jpeg|png|webp);base64,/.test(t) && t.length < 4e6 ? imgsize.fromDataURL(picture, t, imgsize.PIXELS.PHOTO) : '') });
    hub.on('data', (m) => say('data', plain(m)));
    hub.on('drag', (d) => say('drag', d.files || [d.file], d.icon));
  } else {
    const adb = { run: ([, , , from, to]) => new Promise((ok) => { say('pull', from, to); pulls.set(to, ok); }) };
    js = new PhoneTray({ hub: () => hub, dev: () => env.dev, adb: () => (env.adb ? { adb, serial: 'S' } : null), send: (m) => say('show', plain(m)), startDrag: (f, t) => say('drag', f, t ? imgsize.fromDataURL(picture, t, imgsize.PIXELS.PHOTO) : ''), root });
    js.gone = () => say('gone');
  }
};

const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let buf = '', waiting = null, last = null;
child.stdout.setEncoding('utf8');
child.stdout.on('data', (d) => { buf += d; const at = buf.indexOf('\n'); if (at >= 0 && waiting) { const w = waiting, l = buf.slice(0, at); buf = buf.slice(at + 1); waiting = null; w(l); } });
child.on('exit', (code) => { if (waiting) { console.log(`FAIL phoneout: the program ended with ${code}, seed ${seed}`, JSON.stringify(last).slice(0, 2000)); process.exit(1); } });
child.stdin.on('error', () => {});

const tree = (side) => {
  const o = {};
  const walk = (d) => {
    let l = [];
    try { l = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of l) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { o[same(p, side)] = 'folder'; walk(p); } else o[same(p, side)] = fs.readFileSync(p, 'utf8').length;
    }
  };
  walk(dirs[side]);
  return sorted(o);
};

let scene = 0, steps = 0, total = 0, log = [];
const did = {};
async function step(l, fn) {
  steps++;
  last = l;
  log.push(l); if (log.length > 16) log.shift();
  said = [];
  const answer = new Promise((ok) => { waiting = ok; });
  child.stdin.write(`${JSON.stringify(there({ step: l, env }, 1))}\n`);
  let value = fn ? fn(there(l, 0)) : null;
  if (l[0] === 'pass') { await value; value = null; }
  await settle();
  const got = JSON.parse(await answer);
  for (const [side, list] of [[0, said], [1, got.said]]) for (const x of list) if (x[0] === 'expect' || x[0] === 'pull') runs[side] = path.dirname(x[0] === 'expect' ? x[2] : path.dirname(x[2]));
  const W = sorted(same(plain({ said, value: ['name', 'url', 'owns', 'answer'].includes(l[0]) ? value : null }), 0)), G = sorted(same(got, 1));
  W.files = tree(0); G.files = tree(1);
  for (const x of W.said) { total++; const k = x[0] === 'data' ? `${x[1].a} ${x[1].state}${x[1].why ? ` ${x[1].why}` : ''}` : x[0] === 'send' ? x[1].t : x[0] === 'show' ? Object.keys(x[1])[0] + (x[1].item ? ` ${x[1].item.state}` : '') : x[0]; did[k] = (did[k] || 0) + 1; }
  if (JSON.stringify(W) === JSON.stringify(G)) return W;
  console.log(`FAIL phoneout: ${kind}, scene ${scene}, step ${steps}, seed ${seed}: ${JSON.stringify(l).slice(0, 1500)}`);
  for (const k of new Set([...Object.keys(W), ...Object.keys(G)])) if (JSON.stringify(W[k]) !== JSON.stringify(G[k])) console.log(`  ${k}\n    js   ${JSON.stringify(W[k]).slice(0, 3000)}\n    c++  ${JSON.stringify(G[k]).slice(0, 3000)}`);
  console.log(`  env ${JSON.stringify(env)}\n  before:\n${log.slice(0, -1).map((x) => `    ${JSON.stringify(x).slice(0, 400)}`).join('\n')}`);
  process.exit(1);
}

const NAMES = ['IMG_1.jpg', 'IMG_1.jpg', 'VID 2.mp4', 'a.MOV', 'b#c%d.mkv', 'con.txt', 'COM1', '..', '', '.hid', 'x. .', 'a:b?*.png', 'dir/evil.exe', 'back\\slash.webm', 'é ü.pdf', `${'n'.repeat(300)}.jpeg`, '😀'.repeat(60) + '.ts', 'x\u202egpj.exe', 'tab\tx\u007f', 5, null, 'lpt9.a.b', '日本 語.mpg'];
const NICE = ['IMG_1.jpg', 'VID 2.mp4', 'a.MOV', 'b#c%d.mkv', 'é ü.pdf', 'x.exe', '日本 語.mpg'];
const PNG = (w) => { const b = Buffer.alloc(33); b.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(100, 20); return `data:image/png;base64,${b.toString('base64')}`; };
const THUMBS = [PNG(100), PNG(100), PNG(2e6), PNG(100).replace('png', 'gif'), 'data:image/png;base64,', 'x', '', 5, undefined];
const STATE = () => pick([{ media: { perm: 'ok', backup: true }, files: { perm: 'ok', one: true, folders: true } }, { media: { perm: 'ok', backup: true }, files: { perm: 'ok', one: true, folders: true } }, { media: { perm: 'ok', backup: true }, files: { perm: 'ok', one: true, folders: true } },
  { media: { perm: 'ok', backup: true }, files: { perm: 'ok', one: true } }, { media: { perm: pick(['ok', 'none', 'ask']) }, files: { perm: pick(['ok', 'ok', 'none', 'ask']) } }, null]);
const both = (fn) => { for (const side of [0, 1]) try { fn(side); } catch (_) { /* not there */ } };
const write = (f, n) => both((side) => fs.writeFileSync(there(f, side), 'x'.repeat(n)));
let asks = [];
const take = (w) => {
  for (const x of w.said) {
    if (x[0] === 'expect') asks.push({ batch: x[1], dir: x[2] });
    else if (x[0] === 'pull') asks.push({ pull: x[2] });
    else if (x[0] === 'stopBatch') asks = asks.filter((a) => a.batch !== x[1] || chance(0.3));
  }
};
// What was asked for comes, or doesn't.
async function comes() {
  const a = pick(asks);
  if (a.pull) {
    if (chance(0.3)) { write(a.pull, int(1, 9)); return take(await step(['pass', 500], () => pass(500))); }
    asks = asks.filter((x) => x !== a);
    const ok = !chance(0.2);
    if (ok && !chance(0.1)) write(a.pull, 9);
    return take(await step(['pulled', a.pull, ok], (l) => { const fn = pulls.get(l[1]); pulls.delete(l[1]); if (fn) fn({ code: ok ? 0 : 1 }); }));
  }
  if (chance(0.25)) {
    env = { ...env, progress: { ...env.progress, [a.batch]: { got: int(0, 5), total: pick([0, 9, 9]) } } };
    return take(await step(['pass', 500], () => pass(500)));
  }
  asks = asks.filter((x) => x !== a);
  if (chance(0.15)) { const m = pick([{ t: 'media.backup', batch: a.batch, ok: false }, { t: 'fs.done', ref: a.batch, ok: false }, { t: 'fs.done', ref: a.batch, ok: true }, { t: 'media.backup', batch: a.batch, ok: 0 }]); return take(await step(['answer', m], tapped)); }
  const f = `${a.dir}/${pick(NICE)}`, x = r(), l = x < 0.05 ? [] : x < 0.1 ? ['@/file'] : x < 0.13 ? [a.dir] : [f];
  if (x >= 0.17) write(f, 3); // else it says so, but it isn't there
  const ok = !chance(0.07);
  take(await step(['placed', a.batch, ok, l], (q) => { const fn = expected.get(q[1]); expected.delete(q[1]); if (fn) fn({ ok, placed: q[3] }); }));
}
const tapped = (l) => [...hub.taps].map((fn) => fn(l[1])).some(Boolean);
const lose = () => { const l = Object.entries(tree(0)).filter(([, v]) => v !== 'folder').map(([k]) => k).filter((k) => k !== '@/file'); if (l.length) { const f = pick(l); both((side) => fs.rmSync(there(f, side))); } };
const WAITS = [10, 500, 500, 1500, 4000, 31000, 61000, 6 * 60000];

async function pages() {
  const photo = () => ({ id: pick(['1', '2', '3', '4', '5', 'v6', 'x', '1234567890123456789', 7]), name: pick(NAMES), size: pick([3, 3, 3, 0, 5, '7', null, -1, 1.2e9]) });
  const file = () => ({ path: pick(['DCIM/a.jpg', 'Download/b.mp4', 'Download/c.exe', 'Docs', '/x//y.mkv', '../etc', 'a/../b', '', 5, './q w.pdf']), size: pick([3, 0, 9, 1.5e9]), at: pick([1, 1, 2, undefined]), dir: chance(0.15) });
  const items = (n) => { const what = pick(['media', 'media', 'files', undefined]); return { what, items: chance(0.03) ? pick([null, 5]) : Array.from({ length: n }, what === 'files' ? file : photo).concat(chance(0.05) ? [null, 5, []] : []) }; };
  for (let k = int(25, 60); k; k--) {
    const x = asks.length ? r() : 0.5 + r() * 0.5;
    if (x < 0.5) await comes();
    else if (x < 0.72) { const a = { a: 'drag', ...items(pick([1, 1, 2, 3, 6])), thumb: pick(THUMBS) }; take(await step(['act', a], () => js.act(plain(a)))); }
    else if (x < 0.8) { const a = { a: pick(['play', 'open']), ...items(1) }; take(await step(['act', a], () => js.act(plain(a)))); }
    else if (x < 0.86) { const a = pick([{ a: 'up' }, { a: 'stop' }, { a: 'x' }]); take(await step(['act', a], () => js.act(a))); }
    else if (x < 0.93) take(await step(['pass', pick(WAITS)], () => pass(last[1])));
    else if (x < 0.95) lose();
    else if (x < 0.97) { const f = pick(['@run/1/a', '@run', '@/file', '@run/../x']); await step(['owns', f], (l) => js.owns(l[1])); }
    else if (x < 0.985) { env = { ...env, state: STATE(), ble: chance(0.1), on: { media: !chance(0.1), files: !chance(0.1) }, peer: chance(0.1) ? null : { id: 'p1', os: 'android' } }; }
    else take(await step(['reset'], () => js.reset()));
  }
  await step(['end'], () => js.close());
}

async function tray() {
  const recent = () => Array.from({ length: pick([0, 1, 3, 15]) }, () => { const i = int(1, 20); return { path: `@/recv/${i}.txt`, at: i }; });
  let lists = [];
  const look = (w) => { for (const x of w.said) if (x[0] === 'send' && ['media.list', 'fs.list'].includes(x[1].t)) lists.push(x[1]); take(w); };
  const shown = () => [...js.items.keys()];
  for (let i = 1; i < 18; i++) write(`@/recv/${i}.txt`, i);
  env = { ...env, recent: recent() };
  look(await step(['act', { a: 'open' }], (l) => js.handle(l[1])));
  for (let k = int(30, 70); k; k--) {
    const x = r();
    if (lists.length && x < 0.35) {
      const m = lists.shift();
      if (chance(0.05)) continue;
      const n = pick([0, 2, 5, 30]);
      const a = m.t === 'media.list' ? { ...m, items: chance(0.03) ? null : Array.from({ length: n }, () => ({ id: pick(['1', '2', '3', '4', '', 'z'.repeat(201), 5, String(int(5, 99))]), name: pick(NAMES), size: pick([3, 3, '4', null]), video: chance(0.2) })).concat(chance(0.1) ? [null] : []) }
        : { ...m, ...(chance(0.05) ? { error: 'no' } : {}), items: Array.from({ length: n }, () => ({ name: pick([...NAMES, 'f1.pdf', 'f2.pdf', 'f3.pdf', 'y.crdownload', 'z.PART', 'a/b']), size: pick([3, 3, 5]), at: int(1, 5), dir: chance(0.1) })) };
      if (chance(0.1)) a[m.t === 'media.list' ? 'before' : 'path'] = 'Download';
      look(await step(['answer', a], tapped));
    } else if (asks.length && x < 0.6) await comes();
    else if (x < 0.8) { const a = { a: pick(['fetch', 'drag', 'drag', 'drag', 'stop']), key: chance(0.03) ? pick(['zz', 5]) : pick(shown().length ? shown() : ['p1']) }; look(await step(['act', a], (l) => js.handle(l[1]))); }
    else if (x < 0.83) { const a = pick([{ a: 'up' }, { a: 'on', what: 'media' }, { a: 'ask', what: 'files' }, { a: 'on', what: 'x' }, { a: 'x' }]); look(await step(['act', a], (l) => js.handle(l[1]))); }
    else if (x < 0.87) { const a = { t: 'media.thumb', id: pick(['1', '2', '3', '4', '9']), data: pick(THUMBS) }; look(await step(['answer', a], tapped)); }
    else if (x < 0.91) look(await step(['pass', pick(WAITS)], () => pass(last[1])));
    else if (x < 0.92) lose();
    else if (x < 0.94) { env = { ...env, recent: recent() }; look(await step(['arrived'], () => { if (receiver.onRecent) receiver.onRecent(); })); }
    else if (x < 0.96) { env = { ...env, state: STATE(), adb: chance(0.5), ble: chance(0.07), on: { media: !chance(0.1), files: !chance(0.1) }, peer: chance(0.05) ? null : pick([{ id: 'p1', os: 'android' }, { id: 'p1', os: 'android' }, { id: 'p1', os: 'ios' }, { id: 'p2', os: 'android' }]) }; look(await step(['changed'], () => hub.emit('change'))); }
    else if (x < 0.98) { const f = pick(['@run/1/a', '@run', '@/recv/3.txt', '@/recv/1.txt', '@/file']); await step(['owns', f], (l) => js.owns(l[1])); }
    else { look(await step(['act', { a: 'shut' }], (l) => js.handle(l[1]))); if (chance(0.5)) { const a = { a: 'fetch', key: pick(shown().length ? shown() : ['p1']) }; look(await step(['act', a], (l) => js.handle(l[1]))); } look(await step(['act', { a: 'open' }], (l) => js.handle(l[1]))); }
  }
  const at = chance(0.4);
  await step(['close', at], () => js.close(at));
  if (!at) await step(['pass', 200000], () => pass(200000));
  if (at) return;
  if (chance(0.5)) await step(['close', true], () => js.close(true)); // quitting: ours says it's gone once
  else await step(['pass', 200000], () => pass(200000));
}

function real() {
  const d = path.join(top, 'real');
  const got = cp.spawnSync(bin, ['real', d], { encoding: 'utf8', timeout: 40000 });
  let o = {};
  try { o = JSON.parse(got.stdout); } catch (_) { /* told below */ }
  if (o.there && o.last[0] === 'drag' && o.last[1].length === 2 && fs.readdirSync(d).length === 0) return;
  console.log(`FAIL phoneout: with a loop: ${got.status} ${got.stderr} ${got.stdout.slice(0, 1500)}`);
  process.exit(1);
}

(async () => {
  real();
  for (scene = 1; scene <= Number(count); scene++) {
    kind = scene % 2 ? 'pages' : 'tray';
    dirs = ['js', 'cc'].map((x) => { const d = path.join(top, `${scene}-${x}`); for (const f of ['recv', 'root/old', 'root/new']) fs.mkdirSync(path.join(d, f), { recursive: true }); fs.writeFileSync(path.join(d, 'file'), 'x'); return d; });
    log = []; timers = []; asks = []; runs = ['', '']; now = 1.75e12 + int(0, 1e9); uuids = numbers = 0; expected.clear(); pulls.clear(); receiver.onRecent = null;
    for (const d of dirs) for (const [f, h] of [['old', 25], ['new', 23]]) fs.utimesSync(path.join(d, 'root', f), now / 1000 - h * 3600, now / 1000 - h * 3600);
    env = { peer: { id: 'p1', os: 'android' }, dev: 'p1', ble: false, on: { media: true, files: true }, state: STATE(), adb: chance(0.5), progress: {}, recent: [] };
    if (chance(0.03)) both((side) => { fs.rmSync(path.join(dirs[side], 'root'), { recursive: true }); fs.writeFileSync(path.join(dirs[side], 'root'), 'no folder'); });
    await step(['new', kind, '@/root', now], make);
    if (scene === 1) {
      for (const n of NAMES) if (typeof n === 'string') await step(['name', n], () => safeName(n));
      for (const n of NICE.concat('a b?c"<>`{}\\\'&=+,;:@!$()*.x')) // of ^|~[] each Node has its own idea
        await step(['url', path.join(top, n)], () => pathToFileURL(path.join(top, n)).href);
    }
    await (kind === 'pages' ? pages() : tray());
    js = null;
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  }
  child.stdin.end();
  fs.rmSync(top, { recursive: true, force: true });
  console.log(`phoneout: ${count} scenes the same, ${steps} steps, ${total} things done (seed ${seed}): ${JSON.stringify(did)}`);
  process.exit(0);
})();
