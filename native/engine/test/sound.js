// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's linux/sound.js and shared/sound-route.js against sound.cpp and soundroute.cpp: the same random scripts, what they
// say, save and show compared line by line. node sound.js <sound-test> [seed] [scripts]
'use strict';

const { EventEmitter } = require('events');
const Module = require('module');
const path = require('path');
const ROOT = path.join(__dirname, '../../..');
const [program, seed0 = Date.now() % 1e6, count = 300] = process.argv.slice(2);

const ipcMain = new EventEmitter(), load = Module._load;
let mock = null; // the loopback of the script that runs
const loopback = { acquire: () => mock.acquire(), release: () => mock.release(), setMute: (on) => mock.setMute(on) };
Module._load = function (n, ...r) { return n === 'electron' ? { BrowserWindow: class {}, ipcMain } : n === './loopback' ? loopback : load.call(this, n, ...r); };
const Sound = require(path.join(ROOT, 'linux/sound.js'));
Module._load = load;

async function today(script) {
  const out = [], say = (...m) => out.push(JSON.stringify(m)), log = console.log, later = global.setTimeout, never = global.clearTimeout;
  const turn = () => new Promise((ok) => setImmediate(ok));
  let s, link, e, cfg, captures, timer = null;
  console.log = (...a) => say('log', a.map(String).join(' '));
  global.setTimeout = (f) => (timer = { f, unref() {} });
  global.clearTimeout = (t) => { if (t && t === timer) timer = null; };
  try {
    for (const o of script) {
      out.push(JSON.stringify(o));
      if (o.op === 'new') {
        ipcMain.removeAllListeners();
        e = structuredClone(o.e); cfg = structuredClone(o.cfg); captures = []; timer = null;
        mock = { acquire: () => { say('acquire'); return new Promise((ok, no) => captures.push({ ok, no })); }, release: () => say('release'), setMute: (on) => say('mute', on) };
        link = new EventEmitter();
        Object.defineProperties(link, {
          status: { get: () => ({ state: e.connected ? 'connected' : 'off' }) }, current: { get: () => e.current }, id: { get: () => (e.mesh ? e.id : undefined) },
        });
        link.send = (m) => say('send', m);
        const mesh = e.mesh;
        s = new Sound({ link, settings: { audio: cfg }, save: () => say('save', cfg), onChange: () => s && say('change'),
          meshHub: mesh ? { consent: { get: (d, svc, dir) => e.consent[`${d}/${dir}`] === true }, setAudioSticky() {} } : null });
        const on = s._on.bind(s);
        s._on = (key) => !(key === 'send' && e.carried) && on(key); // mac/audio.js: evaluate()'s screenCarries
        s._ice = () => e.ice || null;
        s._create = function () {
          say('open');
          this.ready = false;
          this.win = { webContents: { send: (c, m) => say('win', m) }, isDestroyed: () => false, destroy: () => say('close') };
        };
      } else if (o.op === 'set') Object.assign(e, o.v);
      else if (o.op === 'cfg') { Object.assign(cfg, o.v); s.apply(); }
      else if (o.op === 'welcome') link.emit('welcome', {});
      else if (o.op === 'closed') link.emit('closed', o.name ? { name: o.name } : undefined);
      else if (o.op === 'message') link.emit(o.m.t, o.m);
      else if (o.op === 'out') ipcMain.emit(o.m.t !== undefined ? 'sound-out' : o.m.ready ? 'sound-ready' : 'sound-state', { sender: s.win && s.win.webContents }, o.m);
      else if (o.op === 'captured') { const c = captures.shift(); if (c) { if (o.ok) c.ok(o.said); else c.no(new Error(o.said)); await turn(); } }
      else if (o.op === 'time') { const t = timer; timer = null; if (t) t.f(); }
      else if (o.op === 'speakers') s.setSpeakers(o.list);
      else if (o.op === 'route') say('route', s.setRoute(o.dir, o.outs));
      say('view', s.view());
    }
  } finally {
    console.log = log; global.setTimeout = later; global.clearTimeout = never;
  }
  return out;
}

function script(seed) {
  let x = seed * 2654435761 >>> 0 || 1;
  const r = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  const pick = (...a) => a[Math.floor(r() * a.length)], yes = (p = 0.5) => r() < p;
  const list = (f, most = 4) => Array.from({ length: Math.floor(r() * (most + 1)) }, f);
  const ID = () => pick('spk', 'spk', 'hp', 'hdmi', 'android:8:1', 'android:2:1', 'android:x:1', '', 'ö'.repeat(210), '😀'.repeat(110));
  const NAME = () => pick('Headphones (WH-1000XM5) (Bluetooth)', 'WH-1000XM5', 'wh-1000xm5 Hands-Free AG', 'Headphones (Realtek(R) Audio)', 'Speakers', 'Écouteurs ÄÖ (bluetooth) ', 'écouteurs äö', 'AB (Bluetooth)', 'ab', '', 5);
  const NUM = () => pick(0, 0.5, 1, 0.333, 0.005, 2, -1, '0.25', ' 5 ', '.5', '5.', 'x', '', null, true, [], [7], {}, 1e9, 12.5, '1e2', '007');
  const speaker = () => (yes(0.05) ? pick(null, 5, 'x', { name: 'no id' }) : { id: ID(), ...(yes(0.9) ? { name: NAME() } : {}), ...(yes(0.4) ? { def: pick(true, true, 1, 0) } : {}) });
  const out = () => (yes(0.05) ? pick(null, 5, 'x', []) : { id: yes(0.9) ? ID() : 5, ...(yes(0.9) ? { vol: NUM() } : {}), ...(yes(0.3) ? { delay: NUM() } : {}) });
  const outs = () => (yes(0.1) ? pick('x', {}, 5) : list(out, yes(0.1) ? 12 : 3));
  const speakers = () => (yes(0.05) ? pick('x', {}, null) : list(speaker, yes(0.1) ? 20 : 3));
  const routes = () => (yes(0.2) ? pick(null, 'x', []) : Object.fromEntries(list(() => [pick('dev1', 'dev2', '7', '12', 'x'.repeat(201)), outs()], 4)));
  const cfg = () => ({ send: yes(0.8), receive: yes(0.8), ...(yes(0.9) ? { volume: pick(1, 0.8, 0.333, 0) } : {}), ...(yes() ? { buffer: pick(0, 100, 250, 7) } : {}), muteLocal: yes(0.2), sync: yes(0.3), ...(yes() ? { routes: routes() } : {}) });
  const env = () => ({ connected: yes(0.85), carried: yes(0.1), current: yes(0.85) ? { deviceId: pick('dev1', 'dev1', 'dev2', '7', 'dev1-long-😀-name'), name: pick('Host', 'Höst', '') } : null, ice: pick(null, null, { iceServers: [] }), consent: { 'dev1/out': yes(0.8), 'dev1/in': yes(0.8), 'dev2/out': yes() } });
  const dir = () => pick('m2w', 'm2w', 'w2m', 'w2m', 'x'), session = () => pick(1, 1, 2, 3, 4, '1', null);
  const msg = (t, m) => ({ op: 'message', m: { t, ...m } });
  const state = () => ({ op: 'out', m: { receiving: yes(), sending: yes(), error: pick('', '', 'why', null), ...(yes(0.7) ? { info: { outs: speakers(), lat: pick(0, 20, 22, 40, 41.6, -5, 'x') } } : {}) } });
  const all = [
    () => ({ op: 'set', v: env() }), () => ({ op: 'cfg', v: cfg() }), () => ({ op: 'welcome' }), () => ({ op: 'closed', ...(yes() ? { name: 'Host' } : {}) }), () => ({ op: 'time' }), () => ({ op: 'time' }),
    () => msg('audio.policy', { accept: pick(true, true, true, false, 1) }), () => msg('audio.policy', { accept: true }),
    () => msg('audio.offer', { dir: dir(), session: session(), ...(yes(0.9) ? { sdp: pick('v=0', 'v=0', 5) } : {}) }), () => msg('audio.answer', { dir: dir(), session: session(), sdp: 'v=0' }),
    () => msg('audio.ice', { dir: dir(), session: session(), candidate: { candidate: 'c' } }), () => msg('audio.stop', yes(0.9) ? { dir: dir() } : {}),
    () => msg('audio.route', { ...(yes(0.7) ? { outs: outs() } : {}), ...(yes(0.4) ? { sync: NUM() } : {}), ...(yes(0.2) ? { clear: pick(true, 1) } : {}) }),
    () => msg('audio.outs', { outs: speakers(), ...(yes(0.8) ? { route: outs() } : {}), lat: NUM(), ...(yes() ? { custom: pick(true, false, false, 1) } : {}) }),
    state, state, () => ({ op: 'out', m: { ready: true } }), () => ({ op: 'out', m: { ready: true } }), () => ({ op: 'out', m: { t: pick('audio.offer', 'audio.answer', 'audio.ice', 'audio.stop'), dir: 'w2m', session: 1, sdp: 'v=0' } }),
    () => ({ op: 'captured', ok: yes(0.8), said: 'TwinDesk-Sound' }), () => ({ op: 'captured', ok: true, said: 'TwinDesk-Sound' }),
    () => ({ op: 'speakers', list: speakers() }), () => ({ op: 'route', dir: pick('in', 'out'), outs: yes(0.3) ? null : outs() }),
  ];
  const mesh = yes();
  return [{ op: 'new', e: { ...env(), mesh, id: mesh ? pick('dev1', 'dev2-somewhat-long') : '' }, cfg: cfg() }, { op: 'welcome' }, ...Array.from({ length: 80 }, () => pick(...all)())];
}

// Every pair of names and ids for a headset that both sides may be on (#764): is our sound still sent?
function headsets() {
  const names = ['Headphones (WH-1000XM5) (Bluetooth)', 'WH-1000XM5', 'wh_1000xm5 Hands-Free AG', 'Headset (WH-1000XM5 Handsfree) (BLUETOOTH) ', 'Headphones (Realtek(R) Audio)', 'Écouteurs ÄÖ (bluetooth)', 'écouteurs äö', 'AB (Bluetooth)', 'ab', 'Speakers (Bluetooth)', 'Speakers', '東京 1 (Bluetooth)', '東京 1', 'STRASSE LE (Bluetooth)', 'straße', 'ΑΒΓ (Bluetooth)', 'αβγ stereo a2dp'];
  const some = [...names.map((name) => ({ id: 'x', name })), ...['android:8:q', 'android:2:q', 'android:88:q', 'android::q', 'android:8'].map((id) => ({ id, name: 'WH-1000XM5' }))];
  const out = [];
  for (const a of some) for (const b of some) for (const route of [undefined, [{ id: b.id, vol: 1 }], [{ id: 'gone', vol: 1 }]]) {
    out.push({ op: 'new', e: { connected: true, current: { deviceId: 'dev1', name: 'Host' }, ice: null, consent: {} }, cfg: { send: true, receive: true, volume: 1 } }, { op: 'message', m: { t: 'audio.policy', accept: true } }, { op: 'captured', ok: true, said: 'x' }, { op: 'out', m: { ready: true } },
      { op: 'out', m: { receiving: false, sending: true, info: { outs: [{ ...a, def: true }], lat: 0 } } }, { op: 'message', m: { t: 'audio.outs', outs: [{ ...b, def: true }], route } });
  }
  return JSON.parse(JSON.stringify(out));
}

(async () => {
  const scripts = Array.from({ length: Number(count) }, (_, k) => script(Number(seed0) + k)).concat([headsets()]), whole = scripts.flat();
  const r = require('child_process').spawnSync(program, { input: `${whole.map((o) => JSON.stringify(o)).join('\n')}\n`, encoding: 'utf8', maxBuffer: 1 << 30 });
  if (r.status !== 0) { console.error(`C++ ended with ${r.status} ${r.signal || r.error || ''}\n${(r.stderr || '').slice(-3000)}`); process.exit(1); }
  const a = await today(whole), b = r.stdout.trimEnd().split('\n');
  const k = a.findIndex((l, i) => l !== b[i]);
  if (k >= 0 || a.length !== b.length) { console.error(`FAIL sound: seed ${seed0}, line ${k}\n${a.slice(Math.max(0, k - 5), k).join('\n')}\n  JavaScript: ${a[k]}\n  C++:        ${b[k]}`); process.exit(1); }
  const same = a.filter((l) => /same headset true/.test(l)).length;
  if (same < 50) throw new Error(`only ${same} headsets on both sides: the test tries too few`);
  const kinds = {};
  for (const l of a) { const m = JSON.parse(l); if (Array.isArray(m)) kinds[m[0]] = (kinds[m[0]] || 0) + 1; }
  console.log(`sound: ${count} random scripts from seed ${seed0}, ${a.length} lines the same: ${JSON.stringify(kinds)}`);
})();
