// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// alerts.cpp and phonestate.cpp against shared/{battery-alerts,disconnect-alerts,task-alerts,phonestate,near}.js: phones that come, go, move, are measured
// near and away, fill and drain, and commands that end. Everything each does has to be the same, step by step.
// node alerts.js <program> [scenes] [seed]
'use strict';

const path = require('path'), crypto = require('crypto'), { spawnSync } = require('child_process'), { EventEmitter } = require('events'), assert = require('assert');
const ROOT = path.join(__dirname, '../../..');
const program = path.resolve(process.argv[2]), scenes = +process.argv[3] || 200, seed0 = +process.argv[4] || 1;

const immediate = setImmediate, settle = () => new Promise((r) => immediate(() => immediate(r)));
const clock = { now: 0, ids: 0, timers: [], keys: 0 };
Date.now = () => clock.now;
global.setTimeout = (fn, ms) => { const t = { at: clock.now + (ms || 0), id: ++clock.ids, fn, unref() { return t; } }; clock.timers.push(t); return t; };
global.clearTimeout = (t) => { clock.timers = clock.timers.filter((x) => x !== t); };
const key = (n) => crypto.createHash('sha256').update(`key${++clock.keys}`).digest().subarray(0, n);
crypto.randomBytes = key;
const { createPhoneBatteryWatch } = require(ROOT + '/shared/battery-alerts.js'), { createDisconnectWatch } = require(ROOT + '/shared/disconnect-alerts.js');
const { TaskAlerts } = require(ROOT + '/shared/task-alerts.js'), { PhoneState } = require(ROOT + '/shared/phonestate.js');

const OPEN = 1;
class World {
  constructor(m) {
    Object.assign(clock, { now: 0, ids: 0, timers: [], keys: 0 });
    this.said = []; this.settings = m.settings; this.radio = 'on'; this.notes = 0; this.ctxs = new Map(); this.now = new Map(); this.units = new Map(); this.infos = {};
    const say = (...l) => this.said.push(JSON.parse(JSON.stringify(l)));
    this.say = say;
    this.battery = createPhoneBatteryWatch({ getEnabled: () => this.settings.notifs.batteryAlerts === true, notify: (a) => say('battery', a.kind, a.deviceId, a.name, a.battery) });
    this.dropped = createDisconnectWatch({ getEnabled: () => this.settings.notifs.disconnectAlerts === true, notify: (a) => { say('dropped', a.deviceId, a.name); const n = ++this.notes; return { close: () => say('undropped', n) }; } });
    this.server = Object.assign(new EventEmitter(), { send: (ctx, x) => say('send', ctx.deviceId, x) });
    this.tasks = new TaskAlerts(this.server);
    this.helper = m.helper ? Object.assign(new EventEmitter(), { request: (cmd, a) => { say('ble', a); return new Promise((r) => setTimeout(() => r({ state: this.radio }), 5)); } }) : null;
    this.phones = new PhoneState({
      settings: () => this.settings, helper: () => this.helper, onChange: () => say('change'), popup: (k, v) => say('popup', k, v),
      lock: () => ({ movedAway: (c) => say('away', c.deviceId), cameBack: (id) => say('back', id) }),
    });
  }
  link(id) { // each phone's, in the order they come (the C++ makes one when it does)
    const say = this.say;
    const link = Object.assign(new EventEmitter(), { current: null, sendToClient: (x) => say('send', id, x) });
    const views = { views: new Map([[1, { id: 1, kind: 'screen' }], [2, { id: 2, kind: 'app', relay: {} }], [3, { id: 3, kind: 'mic' }]]), close: (n) => { assert.equal(n, 1); say('close', id); } };
    const infos = this.infos;
    const u = this.phones.add({ link, phone: { get info() { return infos[id] || null; } }, views });
    return { link, u, views };
  }
  async act(m) {
    const { op, id } = m, ctx = this.ctxs.get(m.key), say = this.say;
    if (op === 'here') {
      const ws = { n: m.key, readyState: OPEN, OPEN };
      const c = { deviceId: id, name: m.name, os: m.android ? 'android' : 'ios', authed: true, resumeKey: `k${m.key}`, ws };
      const was = this.now.get(id); if (was) was.ws.readyState = 3; // the server ends the one it replaces
      this.ctxs.set(m.key, c); this.now.set(id, c);
      this.server.emit('client', c);
      this.battery.begin(c); this.dropped.begin(c);
      if (m.android) {
        const had = this.units.get(id);
        if (had) { had.link.emit('closed', had.link.current); this.phones.units = this.phones.units.filter((u) => u !== had.u); }
        const x = this.link(id);
        this.units.set(id, x); x.link.current = c; x.link.emit('client', c);
      }
    } else if (op === 'gone') {
      const mine = this.now.get(id) === ctx;
      if (mine) this.now.delete(id);
      ctx.ws.readyState = 3; ctx.closed = true; if (m.meant) ctx.expectedClose = true;
      this.server.emit('closed', ctx); this.battery.end(ctx); this.dropped.end(ctx);
      const x = mine && this.units.get(id);
      if (x) { x.link.emit('closed', ctx); this.units.delete(id); this.phones.units = this.phones.units.filter((u) => u !== x.u); }
      if (mine) delete this.infos[id];
    } else if (op === 'moved') { const c = this.now.get(id); c.ws = { n: m.to, readyState: OPEN, OPEN }; this.server.emit('transport', c); }
    else if (op === 'info') { this.battery.info(m.m, ctx); this.infos[id] = m.m; }
    else if (op === 'got') { const x = this.units.get(id); if (x) x.link.emit('t:' + m.m.t, m.m, x.link.current); say(!!x); }
    else if (op === 'policy') { const c = this.now.get(id); this.server.emit('message', m.m, c, c && c.ws.n === m.key ? c.ws : { readyState: OPEN, OPEN }); }
    else if (op === 'task') { const r = this.tasks[m.what](m.m); say('task', r.code, r.body); }
    else if (op === 'gate') { const x = this.units.get(id); say(x ? x.views.gate() : true); }
    else if (op === 'set') { this.settings = m.settings; this.battery.setting(m.settings.notifs.batteryAlerts); this.phones.apply(); if (!m.settings.notifs.disconnectAlerts) this.dropped.reset(); }
    else if (op === 'forget') { this.phones.forget(); this.battery.forget(id); this.dropped.forget(id); }
    else if (op === 'radio') this.radio = m.to;
    else if (op === 'ble') { if (this.helper) this.helper.emit('event', 'ble.near', m.m); }
    else if (op === 'ready') { if (this.helper) this.helper.emit('ready'); }
    else if (op === 'pass') {
      const to = clock.now + m.ms;
      for (;;) {
        await settle();
        const t = clock.timers.sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!t || t.at > to) break;
        clock.now = Math.max(clock.now, t.at); clock.timers.shift(); t.fn();
      }
      clock.now = to;
    } else if (op === 'clear') this.tasks.clear();
    await settle();
    say('view', this.phones.view(), this.dropped.pending);
    const out = this.said; this.said = [];
    return out;
  }
}

function scene(seed) {
  let s = seed >>> 0;
  const any = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const chance = (p) => any() < p, pick = (l) => l[Math.floor(any() * l.length)], n = (k) => Math.floor(any() * k);
  const set = () => ({ notifs: { batteryAlerts: chance(0.8), disconnectAlerts: chance(0.8), followDnd: pick([true, false, undefined]) }, app: { proximityLockAway: chance(0.5) }, net: { ble: pick([true, true, true, false, undefined]) } });
  const ops = [{ op: 'begin', settings: set(), helper: chance(0.85) }], here = new Map(), old = [], tasks = [];
  let keys = 100;
  const phone = { a: true, b: true, c: false };
  const names = ['Pixel', '', 'Tab 💻' + 'x'.repeat(90)];
  const state = () => ({ t: 'near.state', near: pick([true, false, 1]), why: pick(['here', 'far', 'lost', 'searching', 'btoff', 'odd', undefined]), hold: chance(0.3), screen: chance(0.5),
    lock: pick([undefined, null, { near: true, why: 'here' }, { near: false, why: 'far' }, { near: false, why: 'btoff' }, { near: true, why: 'signal' }, { near: false, why: 'lost' }]) });
  for (let k = 0; k < 90; k++) {
    const id = pick(['a', 'b', 'c']), h = here.get(id), r = any();
    if (r < 0.14 || !here.size) { if (h) old.push([id, h]); const key = keys++; here.set(id, { key, name: pick(names) }); ops.push({ op: 'here', id, android: phone[id], ...here.get(id) }); }
    else if (r < 0.2 && old.length) { const [i, x] = old.shift(); ops.push({ op: 'gone', id: i, meant: chance(0.3), ...x }); }
    else if (r < 0.27 && h) { here.delete(id); ops.push({ op: 'gone', id, meant: chance(0.3), ...h }); }
    else if (r < 0.3 && h) { h.sock = keys++; ops.push({ op: 'moved', id, to: h.sock }); }
    else if (r < 0.45 && h) ops.push({ op: 'info', id, key: h.key, name: h.name, m: { t: 'phone.info', battery: pick([15, 14, 16, 20, 21, 100, 99, 95, 96, 101, -1, null, '50']), charging: pick([true, false, true, false, undefined]), dnd: pick([true, false, undefined, 1]), caps: pick([['near'], ['x'], undefined, 'near']) } });
    else if (r < 0.52 && h) ops.push({ op: 'got', id, m: { t: 'near.want', on: pick([true, true, true, false, 1]), beacon: chance(0.7) } });
    else if (r < 0.64) ops.push({ op: 'got', id, m: state() });
    else if (r < 0.7 && h) ops.push({ op: 'policy', id, key: chance(0.85) ? h.sock || h.key : 5, m: { t: 'task.alert.policy', on: pick([true, true, true, false, 'yes']) } });
    else if (r < 0.79) {
      const what = pick(['start', 'start', 'finish', 'cancel']), t = tasks.length ? pick(tasks) : 1;
      ops.push({ op: 'task', what, m: what === 'start' ? { title: pick(['Build', '  make  ', '', 'x'.repeat(81), 'a\u200bb', 'a\nb', 5, undefined, '💻'.repeat(40)]) } : { id: chance(0.85) ? crypto.createHash('sha256').update(`key${t}`).digest('hex').slice(0, 32) : pick(['x', 5, undefined]), ok: pick([true, false, true, 'y']) } });
      if (what === 'start') tasks.push(1 + n(8));
    } else if (r < 0.82) ops.push({ op: 'gate', id });
    else if (r < 0.87) ops.push({ op: 'set', settings: set() });
    else if (r < 0.88) ops.push({ op: 'forget', id });
    else if (r < 0.9) ops.push({ op: 'radio', to: pick(['on', 'btoff', 'cant']) });
    else if (r < 0.915) ops.push({ op: 'ble', m: pick([{ state: 'on' }, { state: 'btoff' }, { state: 'zz' }]) });
    else if (r < 0.925) ops.push({ op: 'ready' });
    else if (r < 0.93) ops.push({ op: 'clear' });
    else ops.push({ op: 'pass', ms: pick([3, 5, 100, 4999, 5000, 61000, 150000, 300000, 25 * 3600000]) });
  }
  return ops;
}

(async () => {
  const all = [], out = [];
  for (let k = 0; k < scenes; k++) all.push(...scene(seed0 * 100003 + k));
  let w, did = 0;
  for (const m of all) { if (m.op === 'begin') w = new World(m); out.push(await w.act(m)); }
  const r = spawnSync(program, { input: all.map((m) => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 30 });
  assert.equal(r.status, 0, r.stderr);
  const theirs = r.stdout.trim().split('\n').map((l) => JSON.parse(l));
  let from = 0;
  for (let k = 0; k < all.length; k++) {
    if (all[k].op === 'begin') from = k;
    did += out[k].length - 1;
    try { assert.deepEqual(theirs[k], out[k]); } catch (e) { console.error(all.slice(Math.max(from, k - 12), k + 1).map((m) => JSON.stringify(m)).join('\n')); console.error('C++  ', JSON.stringify(theirs[k])); console.error('today', JSON.stringify(out[k])); process.exit(1); }
  }
  console.log(`alerts: ${scenes} scenes the same, ${all.length} steps, ${did} things done (seed ${seed0})`);
  process.exit(0);
})();
