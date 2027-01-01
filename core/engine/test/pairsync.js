// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// pairsync.cpp against {linux,windows,mac}/pairsync.js, shared/pairsync-mesh.js and shared/consent.js: the same connections, switches
// and messages, good ones and rubbish; what's sent, set, saved and kept has to be the same after each.
// node pairsync.js <program> [scripts] [seed]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const { EventEmitter } = require('events');
const path = require('path');
const root = path.join(__dirname, '../../..');
const need = (f) => require(path.join(root, f));
const MODULES = { linux: need('linux/pairsync.js'), win: need('windows/pairsync.js'), mac: need('mac/pairsync.js') };
const { pairSyncMesh } = need('shared/pairsync-mesh.js');
const { consent: makeConsent } = need('shared/consent.js');

let s = 0;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (l) => l[Math.floor(r() * l.length)];
const plain = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
const at = (o, p) => p.reduce((v, k) => (v == null ? undefined : v[k]), o);
const put = (o, p, v) => { p.slice(0, -1).reduce((x, k) => (x[k] = x[k] && typeof x[k] === 'object' ? x[k] : {}), o)[p[p.length - 1]] = v; };

const MESH = ['clipboard', 'notifs', 'apps', 'audio', 'cursor', 'terminal', 'files'];
const IDS = ['A', 'B', 'C', 'phone', 'pad', '7'];

function script(os, many) {
  const { FEATURES, VALUES } = MODULES[os];
  const only = many ? MESH : r() < 0.2 ? Object.keys(FEATURES).filter(() => r() < 0.6).concat('clipboard') : [];
  const value = (k) => (r() < 0.85 ? pick(VALUES[k].allowed) : pick([null, 7, 'x', '', 1.1, [], {}]));
  const pair = () => {
    const o = r() < 0.9 ? { values: {} } : {};
    for (const f of Object.keys(FEATURES)) if (r() < 0.7) { o[f] = {}; for (const d of ['out', 'in']) if (r() < 0.9) o[f][d] = r() < 0.95 ? r() < 0.5 : pick([null, 1, 'true']); if (r() < 0.03) o[f] = pick([null, 1, []]); }
    if (o.values) for (const k of Object.keys(VALUES)) if (r() < 0.5) o.values[k] = value(k);
    if (r() < 0.1) o.unknown = { out: true };
    return o;
  };
  const settings = {};
  for (const d of Object.values(FEATURES)) for (const dir of ['out', 'in']) if (d[dir] && r() < 0.97) put(settings, d[dir], r() < 0.5);
  for (const d of Object.values(VALUES)) if (r() < 0.97 || (os === 'mac' && !many)) put(settings, d.path, pick(d.allowed));
  for (const d of Object.values(VALUES)) if (d.path.length > 1 && !settings[d.path[0]]) settings[d.path[0]] = {};
  if (r() < 0.8) { settings.pairSync = {}; for (const id of IDS) if (r() < 0.5) { settings.pairSync[id] = pair(); if (!many) delete settings.pairSync[id].unknown; } }
  // What a file on the disk can't bring there: each app cleans its settings first.
  for (const p of Object.values(settings.pairSync || {})) for (const k of Object.keys(p)) if (!p[k] || typeof p[k] !== 'object' || Array.isArray(p[k])) delete p[k]; else if (k !== 'values') for (const d of Object.keys(p[k])) p[k][d] = p[k][d] === true;
  for (const p of Object.values(settings.pairSync || {})) for (const [k, v] of Object.entries(p.values || {})) if (!VALUES[k].allowed.includes(v)) delete p.values[k];
  if (!many) for (const p of Object.values(settings.pairSync || {})) p.values = p.values || {};
  const devices = Object.fromEntries(IDS.map((id) => [id, { os: id === 'phone' ? 'android' : id === 'pad' ? 'ios' : pick(['win', 'mac', 'linux']), role: pick(['guest', 'guest', 'host']) }]));
  const ops = [{ op: 'start', os, mac: os === 'mac', many, only, settings, devices, shown: many ? pick(['', 'A', 'B', 'phone']) : '', push: r() < 0.6 }];
  const feature = () => pick(Object.keys(FEATURES).concat('nothing'));
  const guard = () => (r() < 0.4 ? 'terminal' : feature());
  const message = () => {
    const k = r();
    const m = k < 0.45 ? { feature: guard(), dir: pick(['out', 'in', 'in', 'out', 'up']), on: r() < 0.92 ? r() < 0.6 : pick([1, null, 'yes', 0, undefined]) }
      : k < 0.65 ? (() => { const key = pick(Object.keys(VALUES)); return { key, value: value(key) }; })()
        : k < 0.95 ? { all: pair() } : pick([{}, { all: [] }, { all: 1 }, { key: 'nope', value: true }, { feature: 7, dir: 'out', on: true }]);
    return { t: 'pair.sync', ...m };
  };
  const change = () => {
    const paths = Object.values(FEATURES).flatMap((d) => [d.out, d.in]).filter(Boolean).map((p) => [p, () => r() < 0.5]).concat(Object.values(VALUES).map((d) => [d.path, () => pick(d.allowed)]));
    const [p, v] = pick(paths);
    return { op: 'put', path: p, v: v() };
  };
  let up = '';
  for (let n = 0; n < 40; n++) {
    const k = r();
    const id = pick(IDS);
    if (!many) {
      if (k < 0.15 || !up) { if (up && r() < 0.8) ops.push({ op: 'closed' }); up = id; ops.push({ op: 'welcome', id, host: r() < 0.6, os: devices[id].os }); }
      else if (k < 0.25) { ops.push({ op: 'closed', still: os === 'mac' && r() < 0.3 }); up = ''; if (r() < 0.3) ops.push({ op: 'message', m: message() }); if (r() < 0.3) ops.push(change(), { op: 'check' }); }
      else if (k < 0.6) ops.push({ op: 'message', m: message() });
      else ops.push(change(), ...(r() < 0.8 ? [{ op: 'check' }] : []));
    } else if (k < 0.12) ops.push({ op: 'welcome', id });
    else if (k < 0.4) ops.push({ op: 'message', id, m: message() });
    else if (k < 0.62) ops.push(change(), ...(r() < 0.8 ? [{ op: 'check' }] : []));
    else if (k < 0.72) ops.push({ op: 'show', id: r() < 0.9 ? id : '' });
    else if (k < 0.8) ops.push({ op: 'answer', id, feature: r() < 0.9 ? 'terminal' : feature(), yes: r() < 0.6 });
    else if (k < 0.84) ops.push({ op: 'asks' });
    else if (k < 0.87) ops.push({ op: 'pairOf', id });
    else if (k < 0.93) ops.push({ op: 'get', id: r() < 0.9 ? id : '', feature: guard(), dir: pick(['out', 'in']) });
    else if (k < 0.95) ops.push({ op: 'any', ids: IDS.filter(() => r() < 0.5), feature: guard(), dir: pick(['out', 'in']) });
    else ops.push({ op: 'set', id: r() < 0.9 ? id : '', feature: guard(), dir: pick(['out', 'in']), on: r() < 0.6 });
  }
  return plain(ops);
}

function today(ops) {
  const first = plain(ops[0]);
  const { settings, devices, push } = first;
  settings.pairSync = settings.pairSync || {}; // the Mac's app makes it when it's first needed
  const { PairSync, FEATURES, VALUES } = MODULES[first.os];
  let log = [];
  const say = (...x) => log.push(plain(x));
  const save = () => say('save');
  const only = first.only.length ? first.only : null;
  const names = Object.keys(FEATURES).filter((f) => !only || only.includes(f));
  let one = null, many = null, consent = null;
  const pushed = () => { if (push) { if (one) one.check(); if (many) many.check(); } };
  const link = Object.assign(new EventEmitter(), { status: { state: '' }, snapshot: () => ({ session: link.id ? { id: link.id } : null }), send: (m) => say('send', m) });
  const server = Object.assign(new EventEmitter(), { current: null, send: (c, m) => say('send', m), sendToClient: (m) => say('send', m) });
  const hub = Object.assign(new EventEmitter(), { selectedId: first.shown || null });
  const heard = {}, welcomed = [];
  const now = Date.now;
  let time = 1700000000000;
  if (first.many) {
    const features = Object.fromEntries(names.map((f) => [f, FEATURES[f]]));
    const send = (id, m) => say('send', id, m);
    consent = makeConsent({ features, settings: () => settings, selectedId: () => hub.selectedId, send, save });
    consent.on('change', (id) => say('change', id || ''));
    many = pairSyncMesh({ bus: { on: (t, fn) => { heard[t] = fn; }, onPeer: (e, fn) => welcomed.push(fn), send }, hub, features, values: VALUES, settings: () => settings, save,
      setFeature: (f, dir, on) => { say('feature', f, dir, on); put(settings, features[f][dir], on); pushed(); },
      setValue: (k, v) => { say('value', k, v); put(settings, VALUES[k].path, v); pushed(); },
      peerRole: (id) => devices[id].role, peerOs: (id) => devices[id].os, onPair: (id) => consent.changed(id), onAsk: (id, f) => { say('ask', id, f); pushed(); } });
  } else if (first.mac) {
    one = new PairSync({ server, getSettings: () => settings, saveSettings: save, only,
      apply: (f, dir, v) => { say('apply', f, dir, v); if (f === 'rezume') put(settings, ['rezume', dir === 'out' ? 'send' : 'receive'], v); pushed(); } });
  } else one = new PairSync({ link, settings, save, only, set: (sec, x) => { say('set', sec, x); for (const [k, v] of Object.entries(x)) put(settings, [sec, k], v); pushed(); } });
  const DO = {
    start: () => null,
    welcome: (m) => {
      if (many) return welcomed.forEach((fn) => fn(m.id));
      if (first.mac) { server.current = { deviceId: m.id, os: m.os, role: m.host ? 'guest' : 'host' }; return void server.emit('client', server.current); }
      Object.assign(link, { id: m.id, peerOs: m.os, hosting: m.host, status: { state: 'connected' } });
      return void link.emit('welcome');
    },
    closed: (m) => { if (!m.still) { server.current = null; link.status = { state: '' }; } (first.mac ? server : link).emit('closed'); },
    message: (m) => { if (many) heard['pair.sync'](m.m, m.id); else (first.mac ? server : link).emit(first.mac ? 't:pair.sync' : 'pair.sync', m.m); },
    put: (m) => put(settings, m.path, m.v),
    check: () => (one || many).check(),
    show: (m) => { hub.selectedId = m.id || null; hub.emit('selected', m.id || null); },
    answer: (m) => many.answer(m.id, m.feature, m.yes), asks: () => many.asks(), pairOf: (m) => many.pairOf(m.id),
    get: (m) => consent.get(m.id, m.feature, m.dir), any: (m) => consent.any(m.ids, m.feature, m.dir), set: (m) => consent.set(m.id, m.feature, m.dir, m.on),
  };
  try {
    return ops.map((m) => {
      Date.now = () => time;
      const back = plain(DO[m.op](m));
      time += 1000;
      const said = [['answer', 'asks', 'pairOf', 'get', 'any', 'set'].includes(m.op) ? back : null, log, plain(settings)];
      log = [];
      return said;
    });
  } finally { Date.now = now; }
}

const scripts = Number(process.argv[3]) || 1500, seed = Number(process.argv[4]) || Math.floor(Date.now() / 1000) % 1000000;
const all = Array.from({ length: scripts }, (_, k) => { s = seed + k; return script(['linux', 'win', 'mac'][k % 3], k % 6 > 2); });
const c = cp.spawnSync(process.argv[2], { input: all.flat().map((m) => JSON.stringify(m)).join('\n') + '\n', maxBuffer: 1 << 30 });
assert.strictEqual(c.status, 0, String(c.stderr).slice(0, 3000));
const out = c.stdout.toString().split('\n');
let n = 0, sent = 0, asked = 0;
all.forEach((ops, k) => today(ops).forEach((want, i) => {
  const got = JSON.parse(out[n++]);
  sent += want[1].filter((x) => x[0] === 'send').length, asked += want[1].filter((x) => x[0] === 'ask').length;
  try { assert.deepStrictEqual(got, want); } catch (e) {
    console.log(`FAIL pairsync: script ${k} (seed ${seed + k}, ${ops[0].os}, ${ops[0].many ? 'several' : 'one'}), op ${i}:`, JSON.stringify(ops.slice(Math.max(1, i - 3), i + 1)), `\n${e.message.slice(0, 2500)}`);
    process.exit(1);
  }
}));
assert(sent > scripts && asked > 0);
console.log(`pairsync: ${scripts} scripts from seed ${seed}, ${n} steps the same, ${sent} things sent, ${asked} requests`);
