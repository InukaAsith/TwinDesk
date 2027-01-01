// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's shared/sound-mesh.js, with its graph and linux/sound.js, against soundmesh.cpp: the same random scripts with up to ten
// devices, what each says compared line by line. node soundmesh.js <soundmesh-test> [seed] [scripts]
'use strict';

const { EventEmitter } = require('events');
const Module = require('module');
const path = require('path');
const ROOT = path.join(__dirname, '../../..');
const [program, seed0 = Date.now() % 1e6, count = 150] = process.argv.slice(2);

const ipcMain = new EventEmitter(), load = Module._load;
ipcMain.setMaxListeners(0);
let mock = null;
const loopback = { acquire: () => mock.acquire(), release: () => mock.release(), setMute() {} };
Module._load = function (n, ...r) { return n === 'electron' ? { BrowserWindow: class {}, ipcMain } : n === './loopback' ? loopback : load.call(this, n, ...r); };
const Sound = require(path.join(ROOT, 'linux/sound.js'));
Module._load = load;
const { SoundSet } = require(path.join(ROOT, 'shared/sound-mesh.js'));

async function today(script) {
  const out = [], say = (...m) => out.push(JSON.stringify(m)), log = console.log, later = global.setTimeout, never = global.clearTimeout, os = Object.getOwnPropertyDescriptor(process, 'platform');
  const turn = () => new Promise((ok) => setImmediate(ok));
  let s, hub, e, cfg, captures, timers = [];
  console.log = (...a) => say('log', a.map(String).join(' '));
  global.setTimeout = (f) => { const t = { f, unref() {} }; timers.push(t); return t; };
  global.clearTimeout = (t) => { timers = timers.filter((x) => x !== t); };
  try {
    for (const o of script) {
      out.push(JSON.stringify(o));
      const find = (id) => e.devices.find((d) => d.id === id), of = (id) => s.byId.get(id);
      if (o.op === 'new') {
        ipcMain.removeAllListeners();
        e = structuredClone(o.e); cfg = structuredClone(o.cfg); captures = []; timers = [];
        Object.defineProperty(process, 'platform', { value: { mac: 'darwin', win: 'win32', linux: 'linux' }[e.self.os], configurable: true });
        mock = { acquire: () => { say('acquire'); return new Promise((ok, no) => captures.push({ ok, no })); }, release: () => say('release') };
        class Mine extends Sound {
          _create() {
            const id = this.link.id;
            say(id, 'open');
            this.ready = false;
            this.win = { webContents: { send: (c, m) => say(id, 'win', m) }, isDestroyed: () => false, destroy: () => say(id, 'close') };
          }
        }
        hub = new EventEmitter();
        hub.links = new Map();
        const session = (d) => ({ id: d.id, get connected() { return d.connected; }, peerOs: d.os, displayName: () => d.name, status: {}, ctx: null, link: null, hostUp: false });
        hub.sessions = { get: (id) => { const d = find2(id); return d && session(d); }, list: () => e.devices.map(session) };
        const find2 = (id) => e.devices.find((d) => d.id === id);
        Object.defineProperty(hub, 'selectedId', { get: () => e.selected || null });
        hub.device = { id: e.self.id, name: e.self.name };
        hub.consent = e.consent ? { get: (id, f, dir) => e.consent[`${id}/${dir}`] === true } : null;
        hub._connectedIds = () => e.devices.filter((d) => d.connected).map((d) => d.id);
        hub.scoped = (id) => {
          const link = new EventEmitter();
          link.id = id;
          link.send = (m) => say(id, 'send', m);
          Object.defineProperty(link, 'status', { get: () => ({ state: (find2(id) || {}).connected ? 'connected' : 'off' }) });
          hub.links.set(id, link);
          return link;
        };
        s = new SoundSet({ Sound: Mine, hub, settings: { audio: cfg }, save: () => say('save'), onChange: () => say('change') });
      } else if (o.op === 'set') Object.assign(e, structuredClone(o.v));
      else if (o.op === 'cfg') { Object.assign(cfg, structuredClone(o.v)); s.apply(); }
      else if (o.op === 'up') { const d = find(o.id); if (d) d.connected = true; if (of(o.id)) hub.links.get(o.id).emit('welcome', {}); hub.emit('peerAdded', o.id); }
      else if (o.op === 'down') { const d = find(o.id); if (d) d.connected = false; if (of(o.id)) hub.links.get(o.id).emit('closed', { name: o.name }); hub.emit('peerRemoved', o.id); }
      else if (o.op === 'select') { e.selected = o.id; hub.emit('change'); }
      else if (o.op === 'message') { if (of(o.id)) hub.links.get(o.id).emit(o.m.t, o.m); }
      else if (o.op === 'out') { const x = of(o.id); if (x && x.win) ipcMain.emit(o.m.t !== undefined ? 'sound-out' : o.m.ready ? 'sound-ready' : 'sound-state', { sender: x.win.webContents }, o.m); }
      else if (o.op === 'captured') { const c = captures.shift(); if (c) { if (o.ok) c.ok('TwinDesk-Sound'); else c.no(new Error('TwinDesk-Sound')); await turn(); } }
      else if (o.op === 'time') { const l = timers; timers = []; for (const t of l) t.f(); }
      else if (o.op === 'speakers') s.setSpeakers(o.list);
      else if (o.op === 'route') say('route', s.setRoute(o.id, o.dir, o.outs));
      say('view', s.view());
    }
  } finally {
    console.log = log; global.setTimeout = later; global.clearTimeout = never; Object.defineProperty(process, 'platform', os);
  }
  return out;
}

function script(seed) {
  let x = seed * 2654435761 >>> 0 || 1;
  const r = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  const pick = (...a) => a[Math.floor(r() * a.length)], yes = (p = 0.5) => r() < p;
  const ids = ['b', 'a', 'dev-10', 'dev-9', 'Z', '￿', '😀', 'é', '12', '7'].slice(0, 2 + Math.floor(r() * 9)), id = () => (yes(0.03) ? pick('gone', '') : pick(...ids));
  const speakers = () => pick([{ id: 'x', name: 'Headphones (WH-1000XM5) (Bluetooth)', def: true }], [{ id: 'x', name: 'Speakers', def: true }, { id: 'y', name: 'HDMI' }], []);
  const devices = () => ids.map((i) => ({ id: i, name: pick('Host', 'Phone', 'Höst'), os: pick('mac', 'win', 'linux', 'android', 'ios', 'linux', ''), connected: yes(0.7) }));
  const consent = () => (yes(0.8) ? Object.fromEntries(ids.flatMap((i) => [[`${i}/out`, yes(0.85)], [`${i}/in`, yes(0.7)]])) : null);
  const cfg = () => ({ send: yes(0.8), receive: yes(0.7), volume: pick(1, 0.5), muteLocal: yes(0.1), sync: yes(0.3) });
  const out = (m) => () => ({ op: 'out', id: id(), m: m() }), msg = (m) => () => ({ op: 'message', id: id(), m: m() });
  const all = [
    () => ({ op: 'up', id: pick(...ids) }), () => ({ op: 'up', id: pick(...ids) }), () => ({ op: 'down', id: pick(...ids), name: 'Host' }), () => ({ op: 'select', id: id() }), () => ({ op: 'cfg', v: cfg() }), () => ({ op: 'time' }),
    () => ({ op: 'speakers', list: speakers() }), () => ({ op: 'route', id: id(), dir: pick('in', 'out'), outs: pick(null, [{ id: 'x', vol: 0.5 }]) }),
    msg(() => ({ t: 'audio.policy', accept: yes(0.85) })), msg(() => ({ t: 'audio.policy', accept: true })), msg(() => ({ t: 'audio.policy', accept: true })), msg(() => ({ t: 'audio.offer', dir: 'm2w', session: 1, sdp: 'v=0' })),
    msg(() => ({ t: 'audio.outs', outs: speakers(), lat: 5, custom: yes(0.3) })), out(() => ({ ready: true })), out(() => ({ ready: true })),
    out(() => ({ receiving: yes(), sending: yes(), error: pick('', '', 'why'), info: { outs: speakers(), lat: pick(0, 20, 40) } })),
    () => ({ op: 'captured', ok: yes(0.85) }), () => ({ op: 'captured', ok: true }),
  ];
  return [{ op: 'new', e: { self: { id: 'me', name: 'Me', os: pick('mac', 'win', 'linux') }, devices: devices(), selected: id(), consent: consent() }, cfg: cfg() }, ...Array.from({ length: 60 }, () => pick(...all)())];
}

(async () => {
  const whole = Array.from({ length: Number(count) }, (_, k) => script(Number(seed0) + k)).flat();
  const r = require('child_process').spawnSync(program, { input: `${whole.map((o) => JSON.stringify(o)).join('\n')}\n`, encoding: 'utf8', maxBuffer: 1 << 30 });
  if (r.status !== 0) { console.error(`C++ ended with ${r.status} ${r.signal || r.error || ''}\n${(r.stderr || '').slice(-3000)}`); process.exit(1); }
  const a = await today(whole), b = r.stdout.trimEnd().split('\n');
  const k = a.findIndex((l, i) => l !== b[i]);
  if (k >= 0 || a.length !== b.length) { console.error(`FAIL soundmesh: seed ${seed0}, line ${k}\n${a.slice(Math.max(0, k - 5), k).join('\n')}\n  JavaScript: ${a[k]}\n  C++:        ${b[k]}`); process.exit(1); }
  let most = 0;
  for (const l of a) if (l.startsWith('["view"')) most = Math.max(most, JSON.parse(l)[1].edges.filter((x) => x.sending).length);
  console.log(`soundmesh: ${count} random scripts from seed ${seed0}, ${a.length} lines the same; up to ${most} devices with our sound at once`);
})();
