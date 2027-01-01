// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phonebackup.cpp and vcard.cpp against shared/{photo-backup,contacts-backup,vcard}.js: made-up phones with albums and contacts, answers in
// any order or none, files changed and taken away meanwhile, on a real disk, one folder for each side. What's sent, shown, kept and written
// has to be the same after every step.
// node phonebackup.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '../../..');
const [bin, count = '100', seed = '1'] = process.argv.slice(2);

const immediate = setImmediate;
let now = 0, timerIds = 0, timers = [];
const RealDate = Date;
Date.now = () => now;
global.setTimeout = (fn, ms) => { const t = { at: now + (ms || 0), id: ++timerIds, fn, unref() { return t; } }; timers.push(t); return t; };
global.clearTimeout = (t) => { timers = timers.filter((x) => x !== t); };
const settle = () => new Promise((r) => immediate(() => immediate(r)));
const pass = async (ms) => {
  const to = now + ms;
  for (;;) {
    await settle();
    const t = timers.sort((a, b) => a.at - b.at || a.id - b.id)[0];
    if (!t || t.at > to) break;
    timers.shift(); now = t.at; t.fn();
  }
  now = to;
};
console.error = () => {};

let s = Number(seed) >>> 0;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const chance = (p) => r() < p;

let uuids = 0, refs = 0;
crypto.randomUUID = () => `u${++uuids}`;
const bytes = crypto.randomBytes;
crypto.randomBytes = (n) => { if (n === 4) return bytes(n); const h = (++refs).toString(16).padStart(8, '0'); return Buffer.from((h + h).slice(0, n * 2), 'hex'); };
require(path.join(ROOT, 'shared/atomicfile.js')).write = (f, d) => { fs.writeFileSync(`${f}.new`, d); fs.renameSync(`${f}.new`, f); };
require('./mended.js')('shared/vcard.js', ["`URL:${s(x.v).replace(", "`URL:${s(x.v).replace(/[\\r\\n]+/g, '').replace("]); // a line break in an address goes (PR 998)
const { PhotoBackup } = require(path.join(ROOT, 'shared/photo-backup.js'));
const { ContactsBackup } = require(path.join(ROOT, 'shared/contacts-backup.js'));
const vcard = require(path.join(ROOT, 'shared/vcard.js'));

const top = fs.mkdtempSync(path.join(os.tmpdir(), 'td-keep-'));
let dirs = [], said = [], env = {}, changed = false, trashed = 0, trash = new Map(), js, receiver, kind = '';
const say = (...l) => { said.push(l); };
const plain = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);
// Each side's own folder is "@"; what a disk says is wrong is only that.
const same = (x, side) => (Array.isArray(x) ? x.map((y) => same(y, side)) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, same(v, side)])) : typeof x === 'string' ? x.split(dirs[side]).join('@').replace(/\\/g, '/').replace(/^E[A-Z]+: [^]*/, 'the disk') : x);
const there = (x, side) => JSON.parse(JSON.stringify(x).split('"@').join(JSON.stringify(dirs[side]).slice(0, -1)));

const server = new EventEmitter();
server.sendToClient = (m) => { if (env.peer) say('send', plain(m)); };
const hub = {
  server, policy: () => say('policy'), get phone() { return env.peer ? { deviceId: env.peer.id, name: env.peer.name, os: env.peer.os, transport: env.ble ? 'ble' : 'wifi' } : null; },
  get settings() { return { media: env.can }; }, get state() { return { media: { backup: env.can }, contacts: env.contacts }; },
};
const make = () => {
  const common = { chooseFolder: async () => there(env.dir, 0), reveal: (d) => say('reveal', d) };
  if (kind === 'photos') {
    receiver = new EventEmitter();
    Object.assign(receiver, { expectBackup: (b, d) => say('expect', b, d), busy: () => env.busy });
    js = new PhotoBackup(hub, { ...common, file: path.join(dirs[0], 'set/photo-backup.json'), pictures: path.join(dirs[0], 'Pictures'), receiver: () => receiver, trash: (f) => new Promise((yes, no) => { say('trash', ++trashed, f); trash.set(trashed, (e) => (e ? no(new Error(e)) : yes())); }) });
  } else js = new ContactsBackup(hub, { ...common, file: path.join(dirs[0], 'set/contacts-backup.json'), documents: path.join(dirs[0], 'Documents') });
  js.on('change', () => { changed = true; });
};

const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let buf = '', waiting = null;
child.stdout.setEncoding('utf8');
child.stdout.on('data', (d) => { buf += d; const at = buf.indexOf('\n'); if (at >= 0 && waiting) { const w = waiting, l = buf.slice(0, at); buf = buf.slice(at + 1); waiting = null; w(l); } });
child.on('exit', (code) => { if (waiting) { console.log(`FAIL phonebackup: the program ended with ${code}, seed ${seed}`, JSON.stringify(last).slice(0, 2000)); process.exit(1); } });
child.stdin.on('error', () => {});

const tree = (side) => {
  const o = {};
  const walk = (d) => {
    let l = [];
    try { l = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of l) {
      const p = path.join(d, e.name), k = path.relative(dirs[side], p).replace(/\\/g, '/').replace(/[0-9a-f]{8}\.tmp$/, 'tmp');
      if (e.isDirectory()) { o[k] = 'folder'; walk(p); continue; }
      const t = fs.readFileSync(p, 'utf8');
      if (/\.json$/.test(k)) try { o[k] = sorted(same(JSON.parse(t), side)); continue; } catch (_) { /* rubbish of ours */ }
      o[k] = t;
    }
  };
  walk(dirs[side]);
  return sorted(o);
};

let scene = 0, steps = 0, total = 0, last = null, log = [];
const did = {}, states = {};
async function step(l, fn) {
  steps++;
  last = l;
  log.push(l); if (log.length > 14) log.shift();
  said = []; changed = false;
  let text = null;
  const answer = new Promise((ok) => { waiting = ok; });
  child.stdin.write(`${JSON.stringify(there({ step: l, env }, 1))}\n`);
  if (fn) text = fn(); // not waited for: it may need an answer first
  if (l[0] === 'pass') await text, text = null;
  await settle();
  await settle();
  if (l[0] !== 'card') text = null;
  const want = { said, changed, text, view: null };
  if (js) Object.assign(want, { view: js.view });
  if (js && kind === 'photos') { want.wanted = js.wanted; try { want.on = /"on":true/.test(fs.readFileSync(js.opts.file, 'utf8')); } catch (_) { want.on = false; } }
  if (js && kind === 'contacts') try { want.on = /"auto":true/.test(fs.readFileSync(js.opts.file, 'utf8')); } catch (_) { want.on = false; }
  const W = sorted(same(plain(want), 0)), G = sorted(same({ view: null, ...JSON.parse(await answer) }, 1));
  W.files = tree(0); G.files = tree(1);
  if (!js) delete G.on;
  for (const x of W.said) { total++; const k = x[0] === 'send' ? x[1].t : x[0]; did[k] = (did[k] || 0) + 1; }
  if (W.view && W.view.state) states[W.view.state] = (states[W.view.state] || 0) + 1;
  if (JSON.stringify(W) === JSON.stringify(G)) return W;
  console.log(`FAIL phonebackup: ${kind}, scene ${scene}, step ${steps}, seed ${seed}: ${JSON.stringify(l).slice(0, 1500)}`);
  for (const k of Object.keys(W)) if (JSON.stringify(W[k]) !== JSON.stringify(G[k])) {
    if (k === 'files') for (const f of new Set([...Object.keys(W.files), ...Object.keys(G.files)])) { if (JSON.stringify(W.files[f]) !== JSON.stringify(G.files[f])) console.log(`  ${f}\n    js   ${JSON.stringify(W.files[f])}\n    c++  ${JSON.stringify(G.files[f])}`); }
    else console.log(`  ${k}\n    js   ${JSON.stringify(W[k])}\n    c++  ${JSON.stringify(G[k])}`);
  }
  console.log(`  env ${JSON.stringify(env)}\n  before:\n${log.slice(0, -1).map((x) => `    ${JSON.stringify(x).slice(0, 400)}`).join('\n')}`);
  process.exit(1);
}

const NAMES = ['Pixel', 'Pixel', 'pixel', 'Ann’s  phone', 'a/b:c*?', 'con', '..', '. .', 'x'.repeat(130), '😀'.repeat(90), 'Ünï\u0007 é.', '', ' lead ', 'COM1', '日本語'.repeat(40)];
const FILES = ['IMG_1.jpg', 'IMG_1.jpg', 'IMG_2.jpg', 'VID 3.mp4', 'a/b.png', 'con.jpg', 'NUL', '..', '', ' x ', 'é.heic', 'tail.', `${'n'.repeat(300)}.jpg`, 'b.tar.gz', 5, null, '日'.repeat(100) + '.png'].filter((n) => process.platform !== 'win32' || n !== 'NUL'); // no file there: Windows' own
const os_ = () => pick(['android', 'android', 'android', 'ios']);
const peers = () => [1, 2, 3].map((n) => ({ id: `ph${n}`, name: pick(NAMES), os: kind === 'photos' ? os_() : n === 3 ? os_() : 'android' }));
const both = (fn) => { for (const d of dirs) try { fn(d); } catch (_) { /* not there */ } };
const inside = (sub) => { const l = []; const walk = (d) => { try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (!p.endsWith('.tmp')) l.push(path.relative(dirs[0], p)); } } catch (_) { /* none */ } }; walk(path.join(dirs[0], sub)); return l; };
const disk = (sub) => { // someone else changes what's there
  const l = inside(sub), f = l.length ? pick(l) : `${sub}/x`, x = int(0, 3), t = 'y'.repeat(int(1, 5));
  both((d) => { const p = path.join(d, f); if (x === 0) fs.rmSync(p); else if (x === 1) fs.writeFileSync(p, t); else if (x === 2) fs.renameSync(p, `${p}.old`); else fs.appendFileSync(p, t); });
};
const DIRS = ['@/Other', '@/Other/', '@/Other/deep//er', '', 'relative/x', '@/file'];

async function photos(all) {
  const library = new Map();
  const albums = ['Al1', '-55', 'dcim/Camera', 'Al4'];
  let n = 0;
  const item = () => ({ key: `i${++n}`, id: `m${n}`, name: pick(FILES), size: pick([1, 2, 3, 3, 4, 5, 0, '3', null, -2]), video: chance(0.2), at: n });
  for (const a of albums) library.set(a, Array.from({ length: int(0, 7) }, item));
  const keen = chance(0.6); // it stays on, and what's removed there goes here too
  let asks = [], files = [], bins = [];
  const take = (w) => { for (const x of w.said) { if (x[0] === 'send') asks.push(x[1]); else if (x[0] === 'expect') files.push(x); else if (x[0] === 'trash') bins.push(x[1]); } };
  const ALBUMS = () => Object.fromEntries(albums.filter(() => chance(0.6)).map((a) => [a, pick(['Camera', 'Screens', 'con', '', 'a/b', 'Camera', 'Ünï  x.', 5])]).concat(chance(0.1) ? [['bad id', 'x'], ['é', 'y']] : []));
  take(await step(['act', { a: 'set', on: chance(0.9), albums: ALBUMS(), ...(keen ? { deletes: true } : {}) }], () => js.act({ a: 'set', ...last[1] })));
  for (let k = int(30, 90); k; k--) {
    const x = asks.length || bins.length ? r() : 0.71 + r() * 0.29;
    if (bins.length && x < 0.6) { const b = bins.shift(), e = chance(0.2) ? 'no' : ''; take(await step(['trashed', b, e], () => { const fn = trash.get(b); trash.delete(b); fn(e); })); }
    else if (asks.length && x < 0.72) {
      const m = asks.shift();
      if (chance(0.02)) continue; // never answered
      if (m.t === 'media.index') {
        const l = (library.get(m.album) || []).filter((i) => m.videos || !i.video || chance(0.1)).slice().reverse();
        const at = m.before ? Number(m.before) : 0, size = pick([2, 3, 100]), page = l.slice(at, at + size);
        if (chance(0.1)) page.push(pick([null, {}, { key: 'bad key', id: 'x' }, { key: 'k', id: 5 }, { key: 'x'.repeat(81), id: 'x' }]));
        const a = { t: 'media.index', album: m.album, before: m.before, items: chance(0.03) ? 5 : page, more: at + size < l.length || chance(0.05), next: pick([String(at + size), String(at + size), String(at + size), String(at + size), m.before, '', 7]) };
        if (chance(0.05)) a.before = 'z'; else if (chance(0.05)) asks.push(m);
        take(await step(['answer', a], () => js.onAnswer(a)));
      } else if (m.t === 'media.has') {
        const have = new Set([...library.values()].flat().map((i) => i.key));
        const a = { t: 'media.has', keys: chance(0.08) ? pick([null, 5]) : m.keys.filter((q) => have.has(q)).concat(chance(0.1) ? [5] : []) };
        take(await step(['answer', a], () => js.onAnswer(a)));
      } else if (m.t === 'media.backup') {
        const f = files.find((q) => q[1] === m.batch), it = [...library.values()].flat().find((i) => i.id === m.id);
        files = files.filter((q) => q !== f);
        if (!f || !it || chance(0.15)) { const a = { t: 'media.backup', batch: m.batch, ok: pick([false, false, false, 0]), gone: pick([!it, !it, 1, undefined]) }; take(await step(['answer', a], () => js.onAnswer(a))); continue; }
        const size = Number(it.size) > 0 && !chance(0.1) ? Number(it.size) : 1, name = typeof it.name === 'string' && /^[\w .é]+$/.test(it.name) && /\w/.test(it.name) && !/\.\s*$/.test(it.name) && Buffer.byteLength(it.name) < 200 ? it.name.trim() : `made ${n}.jpg`;
        const rel = path.join(f[2].replace(/^@\/?/, ''), chance(0.1) ? `new ${name}` : name), none = chance(0.05), ok = !chance(0.05);
        if (!none) both((d) => fs.writeFileSync(path.join(d, rel), 'x'.repeat(size)));
        const l = none ? [] : [`@/${rel.replace(/\\/g, '/')}`];
        take(await step(['placed', m.batch, ok, l], () => receiver.emit('backup', { batch: m.batch, ok, placed: there(l, 0) })));
      }
    } else if (x < 0.745) await take(await step(['pass', pick([10, 2000, 2000, 30000, 61000, 125000, 7 * 3600000])], () => pass(last[1])));
    else if (x < 0.83) { const l = library.get(pick(albums)), had = Object.keys((js.data.phones[(env.peer || {}).id] || {}).done || {}).filter((q) => [...library.values()].flat().some((i) => i.key === q)); if (had.length && chance(0.8)) { for (let q = int(1, 3); q; q--) { const key = pick(had); for (const [a, v] of library) if (chance(0.95)) library.set(a, v.filter((i) => i.key !== key)); } if (chance(0.7)) take(await step(['kick', true], () => js.kick(true))); } else if (chance(0.3) && l.length) l.splice(int(0, l.length - 1), 1); else l.push(item()); take(await step(['answer', { t: 'media.changed' }], () => js.onAnswer(last[1]))); }
    else if (x < 0.86) { if (chance(0.3)) disk('Pictures'); env = { ...env, busy: chance(0.3) }; take(await step(['kick', chance(0.6)], () => js.kick(last[1]))); }
    else if (x < 0.93) {
      const reset = !bins.length && !asks.some((m) => m.t === 'media.has');
      const a = pick([{ a: 'set', on: keen || chance(0.85) }, { a: 'set', deletes: keen || chance(0.6) }, { a: 'set', videos: chance(0.5) }, { a: 'set', albums: ALBUMS() }, { a: 'set', on: 1, videos: 'x' }, { a: 'show' }, { a: 'now' }, ...(reset ? [{ a: 'folder' }, { a: 'default' }] : []), { a: 'x' }, 5, null]);
      env = { ...env, dir: pick(DIRS) };
      take(await step(['act', a], () => js.act(a)));
    } else if (x < 0.96) {
      const was = env.peer;
      env = { ...env, peer: chance(0.3) ? null : pick(all), ble: chance(0.1), can: !chance(0.1) };
      if (!env.peer || env.peer !== was) { take(await step(['stop'], () => js.stop())); asks = []; files = []; }
      take(await step(['kick', true], () => js.kick(true)));
    } else if (x < 0.98) {
      env = { ...env, peer: null };
      await step(['stop'], () => js.stop());
      asks = []; files = []; bins = [];
      if (chance(0.15)) { const bad = pick(['', '{', '{"phones":5}', '[]']); both((d) => fs.writeFileSync(path.join(d, 'set/photo-backup.json'), bad)); }
      await step(['new', 'photos', '@', false], () => { js.shutdown(); trash.clear(); timers = []; make(); });
      env = { ...env, peer: pick(all) };
      take(await step(['kick', true], () => js.kick(true)));
    } else { env = { ...env, busy: chance(0.4), ble: chance(0.2), can: !chance(0.2) }; take(await step(['nothing'])); }
  }
}

const TEXT = () => pick(['Ann', 'Bo Lee', 'a;b,c\\d', 'two\r\nlines\n', 'x\ty\u0001', ' Ünïcödé 😀 ', '', '😀'.repeat(int(1, 40)), 'w'.repeat(int(60, 160)), 5, null, undefined, 'half \ud800 pair', '\u2028sep', 'é'.repeat(37)]);
const one = () => ({ v: pick(['+1 555 0100', 'a@b.c', TEXT(), 'https://x.y/a b\tc']), types: pick([undefined, ['home'], ['work', 'fax'], ['cell', 'x', 5], 'home']), label: pick([undefined, '', 'Mum’s', TEXT()]) });
const some = (f) => pick([undefined, null, [], 5, [f()], [f(), f()], [null, f(), 'x', []]]);
const contact = () => (chance(0.4) ? { name: `P${int(1, 99)}` } : {
  name: TEXT(), n: pick([undefined, 5, { given: TEXT(), family: TEXT() }, { given: TEXT(), family: TEXT(), middle: TEXT(), prefix: 'Dr', suffix: TEXT() }]), nick: TEXT(), nums: some(one), emails: some(one),
  addrs: some(() => ({ ...one(), ...(chance(0.6) ? { street: TEXT(), city: TEXT(), zip: '1', country: TEXT(), pobox: TEXT() } : {}) })), org: pick([undefined, null, { company: TEXT(), dept: TEXT(), title: TEXT() }]),
  bday: pick([undefined, '1990-04-12', '--02-29', '--0230', '19900412', '2023-02-29', '2024-02-29T10:00', '2024-02-29 x', '2024-02-29T\nx', '1990-13-45', '0000-01-01', '1900-02-29', '2000-02-29', '1990-4-12', 'soon', '--1-1', '1990-04-1', TEXT()]), note: TEXT(), urls: some(one),
  photo: pick([undefined, '', 'QUJD', 'QUI=', 'QQ==', 'Q===', '====', 'not base64', bytes(int(50, 400)).fill(int(0, 255)).toString('base64')]),
});

async function contacts(all) {
  let asks = [], sent = 0;
  const take = (w) => { for (const x of w.said) if (x[0] === 'send') asks.push(x[1]); };
  for (let k = int(25, 60); k; k--) {
    const x = asks.length ? r() : 0.6 + r() * 0.4;
    if (asks.length && x < 0.6) {
      const m = asks.shift();
      if (chance(0.03)) continue;
      if (!m.after) sent = 0;
      const n = pick([0, 1, 3, 10, 10, 20]);
      const a = { t: 'contacts.dump', ref: m.ref, items: Array.from({ length: n }, contact), next: m.after + pick([n, n, n, n, 0]), done: chance(0.5) };
      sent += n;
      if (!m.after) Object.assign(a, { total: pick([n, n, sent + 5, '3', null]), stamp: pick(['s1', 's1', 's2', 5, '']) });
      if (chance(0.1)) a.items.push(5, null);
      if (chance(0.08)) Object.assign(a, pick([{ error: pick(['off', 'permission', 'bluetooth', 'away', 'read', 'x', 5]) }, { items: 7 }, { ref: 'other' }, { done: 1 }]));
      if ((m.stamp && chance(0.7)) || chance(0.04)) a.same = true;
      if (a.ref === 'other') asks.push(m);
      take(await step(['answer', a], () => server.emit('t:contacts.dump', a)));
    } else if (x < 0.7) take(await step(['run', chance(0.5)], () => { js.run(last[1]).then((q) => say('result', plain(q))); }));
    else if (x < 0.76) take(await step(['pass', pick([10, 59000, 61000, 3600000, 24 * 3600000, 25 * 3600000])], () => pass(last[1])));
    else if (x < 0.88) { env = { ...env, dir: pick(DIRS) }; const a = pick([{ a: 'now' }, { a: 'auto', on: true }, { a: 'auto', on: true }, { a: 'auto', on: pick([false, 1]) }, { a: 'folder' }, { a: 'reveal' }, {}, null]); take(await step(['act', a], () => { js.act(a); })); }
    else if (x < 0.91) { if (chance(0.5)) disk('Documents'); else { const at = int(1.5e9, 1.8e9); both((d) => { for (const f of inside('Documents')) fs.utimesSync(path.join(d, f), at, at); }); } take(await step(['nothing'])); }
    else if (x < 0.96) {
      const next = chance(0.2) ? null : pick(all);
      env = { ...env, peer: null };
      take(await step(['stop'], () => js.stop()));
      asks = [];
      env = { ...env, peer: next, ble: chance(0.1), contacts: pick([{ on: true, perm: 'ok' }, { on: true, perm: 'ok' }, { on: true, perm: 'ok' }, { on: false, perm: 'ok' }, { on: true, perm: 'ask' }, null]) };
      take(await step(['kick'], () => js.kick()));
    } else if (x < 0.98) {
      const was = env.peer;
      env = { ...env, peer: null };
      await step(['stop'], () => js.stop());
      asks = [];
      if (chance(0.2)) { const bad = pick(['', '{', '{"phones":5}', '[]']); both((d) => fs.writeFileSync(path.join(d, 'set/contacts-backup.json'), bad)); }
      await step(['new', 'contacts', '@', false], () => { timers = []; server.removeAllListeners(); make(); });
      env = { ...env, peer: was };
      take(await step(['kick'], () => js.kick()));
    } else for (let q = 0; q < 10; q++) { const c = contact(); await step(['card', c], () => vcard.card(plain(c)).toWellFormed()); }
  }
}

// On a loop, with the disk on its thread.
function real() {
  const d = path.join(top, 'real');
  fs.mkdirSync(d);
  const got = cp.spawnSync(bin, ['real', d], { encoding: 'utf8', timeout: 40000 });
  let has = {}, kept = '', state = {};
  try { has = JSON.parse(got.stdout); kept = fs.readFileSync(path.join(d, 'Documents/TwinDesk/Pixel contacts.vcf'), 'latin1'); state = JSON.parse(fs.readFileSync(path.join(d, 'set/photo-backup.json'), 'utf8')); } catch (_) { /* told below */ }
  const l = has.done === 5 && has.over && fs.readdirSync(path.join(d, 'Pictures/TwinDesk/Pixel/Camera')).sort().join();
  if (l === '1.jpg,2.jpg,3.jpg,4.jpg,5.jpg' && (kept.match(/BEGIN:VCARD/g) || []).length === 2 && Object.keys(state.phones.p.done).length === 5 && fs.readdirSync(path.join(d, 'Documents/TwinDesk')).length === 1) return;
  console.log(`FAIL phonebackup: with a loop: ${got.status} ${got.stderr} ${got.stdout.slice(0, 1500)} ${l} ${JSON.stringify(state).slice(0, 500)}`);
  process.exit(1);
}

(async () => {
  real();
  for (scene = 1; scene <= Number(count); scene++) {
    kind = scene % 3 ? 'photos' : 'contacts';
    dirs = ['js', 'cc'].map((x) => { const d = path.join(top, `${scene}-${x}`); fs.mkdirSync(path.join(d, 'set'), { recursive: true }); fs.writeFileSync(path.join(d, 'file'), 'no folder'); return d; });
    log = []; timers = []; now = 1.75e12 + int(0, 1e9); uuids = refs = trashed = 0; trash.clear(); server.removeAllListeners();
    const all = peers();
    env = { peer: pick(all), ble: false, can: true, busy: false, dir: '', contacts: { on: true, perm: 'ok' } };
    await step(['new', kind, '@', true, now], make);
    await (kind === 'photos' ? photos(all) : contacts(all));
    js = null;
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  }
  child.stdin.end();
  fs.rmSync(top, { recursive: true, force: true });
  console.log(`phonebackup: ${count} scenes the same, ${steps} steps, ${total} things done (seed ${seed}): ${JSON.stringify(did)}, ${JSON.stringify(states)}`);
  process.exit(0);
})();
