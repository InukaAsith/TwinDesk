// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// pads.cpp and phoneremote.cpp against shared/{pad-share,phone-remote,perphone}.js: controllers shared between computers, and one or two phones as this
// computer's remote, with a driver that's there, missing, installed or refused.
// node pads.js <program> [seed] [scripts]
'use strict';
const path = require('path'), { EventEmitter } = require('events');
const seed = Number(process.argv[3]) || 1, count = Number(process.argv[4]) || 500;
const T = require('./pretend.js')(seed), { r, int, pick, many, w, say, quiet } = T;
const shared = path.join(__dirname, '../../../shared');
const load = require('module')._load;
require('module')._load = function (id, ...a) { return id === './laser.js' ? { Laser: class { set(on) { say('laser', on); } } } : load.call(this, id, ...a); };
const { PadShare, clean } = require(shared + '/pad-share.js'), PR = require(shared + '/phone-remote.js'), { phoneRemote } = require(shared + '/perphone.js');
T.clock();
process.on('unhandledRejection', (e) => { console.error(e); process.exit(1); });
const J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v)), yes = () => r() < 0.5, may = (v, p = 0.5) => (r() < p ? v : undefined);
const lines = [], want = [], seen = {};
const note = (k) => { seen[k] = (seen[k] || 0) + 1; };

let x, feeds, gone;
const driver = (motion) => {
  say('driver');
  return { name: 'Xbox 360 controller', motion, ...(motion ? { kinds: ['xbox', 'ds4'] } : null), check: () => T.ask('check'), install: () => T.ask('install'),
    feed: (over, kind, { motion: m = false } = {}) => {
      const id = ++feeds;
      say('feed start', id, kind, m);
      let ended = false;
      // Two answers at once make today's sharing start two and forget the first, which runs on. Ours ends it.
      if (!x.remote) { if (x.forget) x.forget(); x.forget = () => { if (!ended) say('feed end', id); ended = true; }; }
      gone[id] = (code) => { if (!ended) say('feed end', id); ended = true; over(code); }; // ours lets go of it
      return { stdin: { write: (b) => { if (!ended) say('feed', id, b.toString('base64')); }, end: () => { ended = true; say('feed end', id); } }, kill() {} };
    } };
};
const fresh = (id, n) => {
  const u = x.units[id];
  if (!x.up[id] || !u.made || !u.made.padProc || (n <= (u.n || 0) && u.n - n < 10000)) return false;
  u.n = n;
  return true;
};
const DO = {
  bytes: (v) => [PR.padBytes(v).toString('base64'), PR.motionBytes(v).toString('base64'), PR.padTouched(PR.padBytes(v))],
  clean,
  share(v) {
    T.fresh(), feeds = 0, gone = {};
    const y = x = { ...v, on: {}, lanes: {} };
    const lane = (id) => (y.lane ? y.lanes[id] = y.lanes[id] || Object.assign(new EventEmitter(), { sendPad: (n, b) => say('lane', id, n, b.toString('base64')) }) : null);
    y.p = new PadShare({ send: (to, m) => say('send', to, m), on: (t, f) => { y.on[t] = f; }, connected: (id) => y.up[id] === true, devices: () => y.here, lane, getSettings: () => y.settings,
      save: () => say('saved', y.settings), onChange: () => say('changed'), ...(v.driver ? { loadPad: () => driver(v.motion) } : null) });
  },
  remote(v) {
    T.fresh(), feeds = 0, gone = {};
    const y = x = { ...v, remote: true, units: {} };
    for (const id of ['a', 'b']) y.units[id] = { link: Object.defineProperty(Object.assign(new EventEmitter(), { sendToClient: (m) => say('tell', id, m) }), 'current', { get: () => (y.up[id] ? { os: 'android' } : null) }) };
    const opts = { helper: { send: (what, m) => say('helper', what, m), request: () => T.ask('keyLayout') }, getSettings: () => y.settings, atHome: () => y.home, onChange: () => say('changed', y.p ? y.p.view : null),
      save: () => say('saved', y.settings), padNote: v.note, ...(v.driver ? { loadPad: () => driver(v.motion) } : null) };
    const PhoneRemote = class extends PR.PhoneRemote { constructor(o) { super(o); Object.values(y.units).find((u) => u.link === o.server).made = this; } };
    y.p = phoneRemote({ PhoneRemote, opts, wanted: () => y.settings.remote.allow || y.settings.kvm.keyboard, phones: () => ({ active: y.units[y.active], all: Object.values(y.units) }) });
    for (const u of Object.values(y.units)) y.p.unit(u);
  },
  up(id, on) { x.up[id] = on; if (!x.remote) { if (on) x.p.hello(id); } else if (!on) x.units[id].n = 0, x.units[id].link.emit('closed'); },
  home(on) { x.home = on; x.p.refresh(); },
  active(id) { x.active = id; },
  allow: (on) => x.p.setAllow(on), load: () => { x.p.load(); }, keyboard(on) { x.settings.kvm.keyboard = on; }, pad: (on) => x.p.setPad(on), kind: (k) => x.p.setPadKind(k),
  said(id, m) { if (x.remote && m.n && !fresh(id, m.n)) return; if (x.remote) x.units[id].link.emit(`t:${m.t}`, m); else if (x.on[m.t]) x.on[m.t](m, id); },
  // Today's has no lane for phones: it's to do just what the same state's remote.pad would, when it's the first copy and no newer one came.
  fast(id, n, m, moves) {
    if (x.remote) { if (fresh(id, n)) x.units[id].link.emit('t:remote.pad', moves ? m : { ...m, b: (Number(m.b) >>> 0) & 0x3fff, g: undefined, a: undefined, tp: undefined }); }
    else if (x.lanes[id]) x.lanes[id].emit('pad', n, PR.padBytes(m));
  },
  window: (m) => x.p.fromWindow(m), set: (m) => x.p.set(m), stop: () => x.p.stop(),
  gone(id, failed) { if (gone[id]) gone[id](failed ? 1 : 0); },
  answer: (k, why, v) => { if (w.asked.has(k)) T.answer(k, why, v); else say('never asked', k); },
  tick: (ms) => T.tick(ms),
};
async function ask(op, ...a) {
  w.log = [];
  lines.push(JSON.stringify([op, ...J(a)]));
  const out = await DO[op](...J(a));
  if (op === 'bytes' || op === 'clean') return void want.push(J(out));
  await quiet();
  want.push(J([w.log, x.remote ? x.p.view : x.p.view(), x.settings]));
  for (const l of w.log) note(l[0] === 'ask' ? l[2] : l[0]);
}

const num = () => pick([0, 0, 1, -1, 0.5, -0.4999, 0.13, 2, -7, '0.5', 'x', null, true, r() * 2 - 1, r() * 2 - 1, 1e-9]);
const state = () => ({ b: pick([0, 0, 1, 0x3fff, 0xffff, 5000, -1, '3', 2 ** 33 + 5, 1.5]), lx: num(), ly: num(), rx: num(), ry: num(), lt: num(), rt: num(),
  g: may([num(), num(), num() * 300]), a: may(pick([[0, 1, 0], [num(), num(), num()], 'x', [9, -9]])), tp: may(pick([[0, 1], [r(), r()], [2, 0], ['0', 0], [0.5]])) });
const ID = ['a', 'b', 'c'], NAME = ['Xbox Wireless', '  Pad\u200b\u0007 x ', '', 'P'.repeat(90), '手柄', 7, null];
const padsOf = () => pick([undefined, null, {}, { to: 'a' }, { to: ['a', 'b', '', 7, 'a'], share: true, on: true }, { on: true, receive: true, kind: 'ds4', from: 'a' }, { on: true, receive: true, share: true, to: ['a', 'c'] }, { on: 1, share: 0, pad: 7, to: [], from: 3 },
  { on: true, receive: true }, { to: many(14, (k) => 'd' + k), receive: 'yes' }]);
const answers = async () => {
  for (const [k, a] of [...w.asked]) if (r() < 0.75) {
    if (a.what === 'check') await ask('answer', k, pick(['', '', '', '', 'no adapter']), pick([{ supported: true, installed: true }, { supported: true, installed: true }, { supported: true, installed: false }, { supported: false }, { supported: false, message: 'Not in this build' }]));
    else if (a.what === 'install') await ask('answer', k, pick(['', '', 'The password prompt was closed']), null);
    else await ask('answer', k, pick(['', '', 'gone']), pick([{ type: true }, { type: true }, { type: false }, {}]));
  }
};
async function shareScript() {
  await ask('share', { settings: { pads: padsOf() }, up: { a: yes(), b: yes() }, here: many(int(0, 4), (k) => ({ id: pick(['a', 'b', 'c', '']), name: may('N' + k), os: pick(['win', 'mac', 'android', undefined]), connected: yes() })), lane: yes(), driver: r() < 0.85, motion: yes() });
  for (let n = int(10, 40); n--;) {
    const what = pick(['set', 'set', 'window', 'window', 'window', 'said', 'said', 'said', 'said', 'fast', 'tick', 'tick', 'up', 'answers', 'answers', 'gone', 'stop']);
    if (what === 'answers' || (what === 'fast' && !x.lane)) { await answers(); continue; }
    if (what === 'set') await ask('set', { on: may(r() < 0.8, 0.3), share: may(yes(), 0.3), pad: may('p', 0.2), padName: may(pick(NAME), 0.3), to: may(pick([['a'], ['a', 'b'], [], 'b', ['a', 'b', 'c']]), 0.4), receive: may(r() < 0.8, 0.5), from: may(pick(['', 'a', 'b']), 0.3), kind: may(pick(['xbox', 'ds4', 'x']), 0.3), install: may(yes(), 0.3) });
    else if (what === 'window') { const s = state(); await ask('window', s); if (yes()) { await ask('tick', int(1, 12)); await ask('window', yes() ? s : { ...s, lx: r() }); } }
    else if (what === 'said') await ask('said', pick(ID), pick([{ t: 'pad.offer', name: pick(NAME) }, { t: 'pad.off' }, ...many(5, () => ({ t: 'pad.state', n: pick([undefined, int(1, 12), int(1, 12), 1.5, 20000]), ...state() }))]));
    else if (what === 'fast') await ask('fast', pick(ID), int(1, 30), state());
    else if (what === 'tick') await ask('tick', pick([5, 100, 1000, 5000, 20000, 31000, 70000]));
    else if (what === 'up') await ask('up', pick(ID), yes());
    else if (what === 'gone') await ask('gone', feeds, yes());
    else await ask('stop');
  }
}
async function remoteScript() {
  await ask('remote', { settings: { remote: { allow: r() < 0.75, pad: may(yes()), padKind: may('ds4', 0.3) }, kvm: { keyboard: yes() } }, up: { a: r() < 0.85, b: yes() }, active: pick(['a', 'a', 'b', '']), home: r() < 0.8, driver: r() < 0.85, motion: r() < 0.7, note: pick(['', 'A Mac can’t']) });
  for (let n = int(12, 50); n--;) {
    const id = pick(['a', 'a', 'a', 'b']), what = pick(['m', 'm', 'm', 'm', 'm', 'pads', 'pads', 'hello', 'home', 'allow', 'pad', 'pad', 'kind', 'up', 'tick', 'tick', 'answers', 'answers', 'answers', 'load', 'keyboard', 'active', 'gone']);
    if (what === 'm') await ask('said', id, pick([{ t: 'remote.mm', dx: pick([3, -9000, 'x', '4', null]), dy: num(), smooth: pick([true, 1]) }, { t: 'remote.md', b: pick([0, 1, 4, 5, '0', 1.5]) }, { t: 'remote.mu', b: 0 }, { t: 'remote.wh', dx: 1, dy: num() },
      { t: 'remote.kd', code: pick(['KeyA', 'Key-A', '', 'x'.repeat(33), 4]), voice: may(true) }, { t: 'remote.ku', code: 'KeyA', voice: may(true) }, { t: 'remote.text', text: pick(['Привет\u0007', '\u0001', 'é'.repeat(70), '😀\u0085b', 5]), voice: may(true) },
      { t: 'remote.laser', on: pick([true, true, false]) }, { t: 'remote.release' }, { t: 'remote.padKind', kind: pick(['xbox', 'ds4', 'x', null]) }]));
    else if (what === 'pads') for (let k = int(1, 3); k--;) { const n = pick([int(1, 30), int(1, 30), int(1, 30), 20000]); await (yes() ? ask('said', id, { t: 'remote.pad', n: may(n), ...state() }) : ask('fast', id, n, state(), yes())); if (yes()) await ask('tick', int(1, 200)); }
    else if (what === 'hello') await ask('said', id, { t: 'remote.hello' });
    else if (what === 'home') await ask('home', r() < 0.7);
    else if (what === 'allow') { const on = r() < 0.7; await ask('allow', on); if (on) await ask('load'); }
    else if (what === 'pad') await ask('pad', r() < 0.75);
    else if (what === 'kind') await ask('kind', pick(['xbox', 'ds4', 'x']));
    else if (what === 'up') await ask('up', id, r() < 0.65);
    else if (what === 'tick') await ask('tick', pick([1, 120, 300, 1001, 3100, 5000]));
    else if (what === 'answers') await answers();
    else if (what === 'load') await ask('load');
    else if (what === 'keyboard') await ask('keyboard', yes());
    else if (what === 'active') await ask('active', pick(['a', 'b', '']));
    else await ask('gone', feeds, yes());
  }
}
(async () => {
  for (let k = 0; k < 3000; k++) await ask('bytes', pick([state(), state(), state(), {}]));
  for (let k = 0; k < 60; k++) await ask('clean', padsOf());
  for (let k = 0; k < count; k++) await (k % 2 ? remoteScript() : shareScript());
  T.compare(path.resolve(process.argv[2]), lines, want);
  console.log(`pads: ${count} scripts, ${lines.length} lines the same (seed ${seed}); ${Object.entries(seen).map(([k, n]) => n + ' ' + k).join(', ')}`);
})();
