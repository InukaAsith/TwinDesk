// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// screenset.cpp against shared/pcscreen-set.js, whose PcScreens only say what they're told. node screenset.js <program> [scripts] [seed]
'use strict';
const path = require('path'), { EventEmitter } = require('events');
const count = Number(process.argv[3]) || 600, seed = Number(process.argv[4]) || 1;
const T = require('./pretend.js')(seed), { r, int, pick, w, say, quiet } = T, yes = (p = 0.5) => r() < p, J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
const { PcScreenSet } = require('../../../shared/pcscreen-set.js');
const lines = [], want = [], seen = {}, IDS = ['a', 'b', 'c', 'd'], DISPLAYS = ['1', '2', '3'];
let x = null;
class Fake {
  constructor() { Object.assign(this, { mode: 'off', busy: false, monitorId: '', place: '', mac: null, status: { status: 'off', error: '' } }); }
  get name() { return this.link.id + '#' + (this.ch || 0); }
  async setMode(m) { say('mode', this.name, m); if (this.busy) return; this.mode = m; this.status = { status: m === 'off' ? 'off' : 'live', error: '' }; }
  sendState() { say('state', this.name, this.monitorId, this.place); }
  welcome() {} view() { return {}; } _extendSize() { return [1920, 1080]; }
}
const scoped = (id) => { const l = new EventEmitter(); l.id = id; l.bind = (v) => { l.id = v; }; l.send = () => {}; return l; };
const DO = {
  new(v) {
    const hub = x = Object.assign(new EventEmitter(), { facts: v, sessions: { get: (id) => ({ connected: x.facts.ids.includes(id), displayName: () => 'The ' + id, peerOs: 'win' }) }, scoped, _connectedIds: () => x.facts.ids });
    Object.defineProperty(hub, 'selectedId', { get: () => x.facts.selected });
    x.set = new PcScreenSet({ hub, make: () => new Fake(), model: () => x.facts.displays, onChange: () => say('change') });
  },
  facts(v) { Object.assign(x.facts, v); }, came(id) { x.set._ensure(id); }, gone(id) { x.emit('peerRemoved', id); },
  unit(id, ch, v) { const u = ch ? (x.set.extras.get(id) || new Map()).get(ch) : x.set.byId.get(id); if (!u) return; if ('busy' in v) u.busy = v.busy; if ('mode' in v) { u.mode = v.mode; u.status.status = v.mode === 'off' ? 'off' : 'live'; } u.mac = u.mac || { told: true }; if ('multi' in v) u.mac.multi = v.multi; if ('accept' in v) u.mac.accept = v.accept; },
  set: (id, c) => x.set.setTarget(id, c),
};
async function ask(op, ...a) {
  if (op === 'came' && x.set.byId.has(a[0])) return; // the hub says it once
  if (op === 'unit' && !(a[1] ? (x.set.extras.get(a[0]) || new Map()).get(a[1]) : x.set.byId.get(a[0]))) return;
  w.log = [];
  const res = await DO[op](...J(a)); await quiet();
  const { deviceId, displays, targets } = x.set.view();
  lines.push(JSON.stringify([op, ...a]));
  const log = op === 'came' ? [] : w.log; // it only says that something changed
  want.push(J([log, op === 'set' ? (({ ok, error, ch }) => ({ ok, error, ch }))(res) : null, { deviceId: deviceId || null, displays, targets }]));
  for (const l of w.log) seen[l[0]] = (seen[l[0]] || 0) + 1;
  if (op === 'set') { const k = res.ok ? (res.ch ? 'more' : 'given') : res.error; seen[k] = (seen[k] || 0) + 1; }
}
const displays = () => DISPLAYS.filter(() => yes(0.8)).map((id, n) => ({ id, name: 'M' + id, x: n * 1000, y: 0, w: 1000, h: 800, scale: 1, primary: yes(0.3) }));
(async () => {
  for (let k = 0; k < count; k++) {
    await ask('new', { ids: [], selected: '', displays: displays() });
    for (let n = 0; n < 25; n++) {
      const d = int(0, 11), id = x.facts.ids.length && d > 3 && yes(0.9) ? pick(x.facts.ids) : pick(IDS);
      if (d === 0) await ask('facts', { displays: displays() });
      else if (d === 1) await ask('facts', { selected: pick(['', ...IDS]) });
      else if (d < 4) { if (!x.facts.ids.includes(id)) { await ask('facts', { ids: [...x.facts.ids, id] }); await ask('came', id); if (yes(0.6)) await ask('unit', id, 0, { multi: true }); } else if (yes(0.4)) { await ask('facts', { ids: x.facts.ids.filter((i) => i !== id) }); await ask('gone', id); } }
      else if (d < 6) await ask('unit', id, int(0, 3), pick([{ multi: true }, { multi: true, accept: true }, { accept: yes() }, { busy: yes(0.3) }, { mode: pick(['off', 'mirror', 'extend']) }]));
      else await ask('set', id, pick([{ mode: 'off' }, { mode: 'mirror' }, { mode: 'extend' }, { mode: 'mirror', displayId: pick(DISPLAYS), place: pick(['7', '', 5, 'x'.repeat(60)]) }, { mode: 'mirror', displayId: 2 }, { mode: 'x' }, { mode: 'mirror', displayId: pick(DISPLAYS), place: '3', add: true }, { mode: 'mirror', displayId: pick(DISPLAYS), add: true }, { mode: 'mirror', displayId: pick(DISPLAYS), ch: pick([1, 2, 3, 9]) }, { mode: 'off', ch: int(1, 3) }]));
    }
  }
  T.compare(path.resolve(process.argv[2]), lines, want);
  console.log(`screens to several devices: ${count} scripts, ${lines.length} lines the same (seed ${seed}); ${Object.entries(seen).map(([k, v]) => `${v} ${k}`).join(', ')}`);
})().catch((e) => { process.stderr.write(e.stack + '\n'); process.exit(1); });
