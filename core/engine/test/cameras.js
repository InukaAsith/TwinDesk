// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// vcam.cpp, camshare.cpp and phonephoto.cpp against shared/{vcam,camshare,cam-multi,phonephoto}.js: the same made-up windows, devices, messages,
// answers and times to both. node cameras.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process');
const Module = require('module');
const path = require('path');
const { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '../../..');
const [bin, count = '200', seed = '1'] = process.argv.slice(2);

const immediate = setImmediate;
let now = 0, timerIds = 0, timers = [];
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
    now = t.at; timers.shift(); t.fn();
  }
  now = to;
};
let s = Number(seed) >>> 0;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = (l) => l[int(0, l.length - 1)], chance = (p) => r() < p;
const plain = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().filter((k) => x[k] !== null).map((k) => [k, sorted(x[k])])) : x);

let said = [], env = {}, cfg = {}, kind = '', js = null, waits = [], windows = new Map(), feeds = new Map(), senders = new Map(), ipcMain = new EventEmitter();
const say = (...l) => { said.push(plain(l)); };
class BrowserWindow extends EventEmitter {
  constructor(o) {
    super();
    this.id = windows.size + 1; windows.set(this.id, this); this.over = false; this.o = o; this.shown = false;
    this.webContents = { send: (_c, m) => say('in', this.id, m) };
  }
  loadFile(f, o) { this.sends = /camera-send/.test(f); this.query = o.query; said.push(['window', this.id, this.sends ? 'send' : 'view', false]); }
  once(e, fn) { if (e === 'ready-to-show') { said.filter((x) => x[0] === 'window' && x[1] === this.id)[0][3] = true; this.shown = true; return this; } return super.once(e, fn); }
  isDestroyed() { return this.over; }
  isVisible() { return this.shown; }
  show() { say('show', this.id); this.shown = true; }
  focus() {}
  hide() { say('hide', this.id); this.shown = false; }
  close() { say('close', this.id); }
}
const electron = { app: new EventEmitter(), BrowserWindow, get ipcMain() { return ipcMain; } };
ipcMain.setMaxListeners(0); electron.app.setMaxListeners(0);
const load = Module._load;
const realFs = require('fs'), os = require('os'), fwd = (p) => String(p).replace(/\\/g, '/'), top = fwd(realFs.mkdtempSync(path.join(os.tmpdir(), 'td-cam-')));
process.env.SystemRoot = 'C:\\Windows'; process.env.ProgramData = 'C:\\ProgramData';
let root = '', sys = 'linux';
const APP = { linux: `${fwd(ROOT)}/linux-helper/bin`, windows: `${fwd(ROOT)}/windows-helper/bin` };
// Where today's looks, in the folder made for a scene.
const place = (p) => { p = fwd(p); for (const [a, b] of [[APP.linux, '/tools'], [APP.windows, '/tools'], ['C:/ProgramData', ''], [fwd(os.homedir()), '/home'], ['/sys', '/sys'], ['/Applications', '/Applications'], [contents(), '/Contents']].sort((x, y) => y[0].length - x[0].length)) if (p.startsWith(a)) return root + b + p.slice(a.length); return p; };
const contents = () => fwd(path.join(ROOT, '../..')); // from mac/
const fakeFs = { existsSync: (p) => realFs.existsSync(place(p)), readdirSync: (p) => realFs.readdirSync(place(p)), readFileSync: (p, o) => realFs.readFileSync(place(p), o), unlinkSync: (p) => realFs.unlinkSync(place(p)) };
const inScene = (x) => JSON.parse(JSON.stringify(x).replace(/\\\\/g, '/').split(`${fwd(ROOT)}/windows/scripts`).join('@scripts').split(APP.linux).join('@tools').split(APP.windows).join('@tools').split(contents()).join('@contents').split('C:/Windows').join('@win').split(root).join('@'));
const run = (cmd, args, o, done) => {
  say('run', inScene([cmd, ...args]), o.timeout);
  const stdout = new EventEmitter();
  waits.push((a) => {
    const text = (a.out || '').replace('@want@', path.join('C:\\ProgramData', 'TwinDesk', 'vcam', env.dll).toUpperCase());
    if (a.out) for (const c of a.out.match(/[^]{1,40}/g)) stdout.emit('data', c);
    if (a.log !== undefined) realFs.writeFileSync(`${root}/data/vcam-result.txt`, a.log);
    const err = a.code || a.late ? Object.assign(new Error(`Command failed: ${[cmd, ...args].join(' ')}\n${a.err || ''}`), { code: a.late ? null : a.code, killed: !!a.late }) : null;
    done(err, text, a.err || '');
  });
  return { stdout };
};
const fakeCp = { execFile: run, spawn: (cmd, args) => { say('spawn', inScene([cmd, ...args])); const p = new EventEmitter(); p.stderr = new EventEmitter(); p.stdin = new EventEmitter(); return p; } };
const DRIVER = /[/\\](linux|windows|mac)[/\\](vcam|ps|fetchfile|portable)\.js$|shared[/\\]pkexec\.js$/;
Module._load = function (name, from, ...rest) {
  if (name === 'electron') return electron;
  if (from && DRIVER.test(from.filename)) {
    if (name === 'fs') return fakeFs;
    if (name === 'child_process') return fakeCp;
    if (name === 'os') return { release: () => `10.0.${env.build}`, homedir: os.homedir };
    if (name.endsWith('/portable')) return { refuse: () => '' };
    if (name.endsWith('/pkexec.js')) return { command: (c, a) => [c, a] };
  }
  return load.call(this, name, from, ...rest);
};
electron.app.getPath = () => `${root}/data`;
process.env.PROCESSOR_ARCHITECTURE = 'AMD64';
const drivers = {};
const plug = () => { waits = []; js = drivers[sys] = drivers[sys] || require(path.join(ROOT, sys, 'vcam.js')); };
const driverDo = (w, t) => {
  const done = (p) => p.then((v) => say('done', v === undefined ? null : v), (e) => say('done', /^ENOENT/.test(e.message) ? 'The virtual camera’s file can’t be read' : inScene(e.message)) /* ours says it in words */);
  if (w === 'check') done(js.check(t).then((v) => ({ message: '', installed: false, ...v })));
  else if (w === 'install') done(js.install((x) => say('say', x), t)); else if (w === 'removeIt') done(js.remove(t)); else if (w === 'feed') js.feed(() => {}, t);
};
const { VirtualCam } = require(path.join(ROOT, 'shared/vcam.js'));
const { CamShare } = require(path.join(ROOT, 'shared/camshare.js'));
const { CamMulti } = require(path.join(ROOT, 'shared/cam-multi.js'));
const { PhonePhoto, canCapture } = require(path.join(ROOT, 'shared/phonephoto.js'));

const popup = (k, text, o) => say('popup', k, o.key, o.vars || null);
const save = () => say('save', cfg), onChange = () => say('change');
const asked = (fn) => new Promise((ok, no) => waits.push((a) => fn(a, ok, (e) => no(new Error(e)))));
const make = () => {
  waits = []; windows = new Map(); feeds = new Map(); senders = new Map(); ipcMain = new EventEmitter(); ipcMain.setMaxListeners(0);
  if (kind === 'vcam') {
    const driver = env.none ? null : {
      name: 'TwinDesk Camera', always: env.always,
      ...(env.targets ? { targets: [{ value: 'obs', label: 'OBS' }, { value: 'twindesk', label: 'TwinDesk Camera' }], nameOf: (t) => (t === 'obs' ? 'OBS' : 'TwinDesk Camera'), removable: (t) => t !== 'obs' } : {}),
      check: (t) => { say('check', t || ''); return asked((a, ok, no) => (a.error ? no(a.error) : ok({ ...a }))); },
      install: (tell, t) => { say('install', t || ''); return asked((a, ok, no) => { if (a.say) tell(a.say); if (a.error) no(a.error); else ok(); }); },
      remove: (t) => { say('remove', t || ''); return asked((a, ok, no) => (a.error ? no(a.error) : ok())); },
      feed: (exit, t) => {
        const n = feeds.size + 1, p = { stdin: new EventEmitter(), exit: () => { if (!p.over) { p.over = true; say('over', n); } exit(); }, kill: () => { if (!p.over) { p.over = true; say('over', n); } } };
        p.stdin.write = (b) => { say('write', n, b.length); return false; };
        p.stdin.end = () => say('letGo', n);
        feeds.set(n, p); say('feed', n, t || '');
        return p;
      },
    };
    js = new VirtualCam({ driver, cfg: () => cfg, save, onChange, onReady: (x) => say('ready', x), ui: () => ({ isDestroyed: () => false, isVisible: () => true, webContents: { send: (_c, b) => say('page', b.length) } }) });
  } else if (kind === 'photo') {
    js = new PhonePhoto({ send: (m) => say('send', m), phoneOn: () => !!env.phone, popup: (t, v) => say('popup', t, v && v.name && /^Photo copied/.test(t) ? v : v || null), copy: (f) => { say('copy', f); return asked((a, ok, no) => (a.error ? no(a.error) : ok())); }, now: () => now });
  } else if (kind === 'one') {
    const e = new EventEmitter(); e.setMaxListeners(0);
    js = new CamShare({ link: { on: (t, fn) => e.on(t, fn), send: (m) => say('send', m), connected: () => !!env.connected, ble: () => !!env.ble, closed: (fn) => e.on('closed', fn), get current() { return { oneIce: env.ice }; } }, cfg: () => cfg, save, popup, peerName: () => env.name, onChange });
    js.e = e;
  } else {
    const bus = new EventEmitter(), peers = new EventEmitter();
    const session = (id) => { const p = env.peers.find((x) => x.id === id); return p && { id, peerOs: p.os, connected: p.up, transport: p.ble ? 'ble' : 'ip', displayName: () => p.name, status: {}, linkUp: true, link: { oneIce: env.ice } }; };
    const hub = { sessions: { get: session }, bus: { on: (t, fn) => bus.on(t, fn), onPeer: (t, fn) => peers.on(t, fn), connectedIds: () => env.peers.filter((p) => p.up).map((p) => p.id), send: (id, m) => { say('send', id, m); return true; } } };
    js = new CamMulti({ hub, CamShare, cfg: () => cfg, save, popup, onChange });
    js.peers = peers; js.said = bus;
  }
};
const ask = () => (env.ask ? () => { say('ask'); return asked((a, ok) => ok(a)); } : undefined);
const act = (l) => {
  const [w, a, b] = l;
  if (kind === 'driver' && w !== 'answer') return void driverDo(w, a);
  if (w === 'answer') return void waits.shift()(a);
  if (kind === 'vcam') {
    if (w === 'check') js.check(); else if (w === 'setOn') js.setOn(a); else if (w === 'removeIt') js.remove(); else if (w === 'turn') js.turn(); else if (w === 'setMirror') js.setMirror(a);
    else if (w === 'setTarget') js.setTarget(a); else if (w === 'frame') ipcMain.emit('vcam:frame', null, new Uint8Array(a)); else if (w === 'preview') ipcMain.emit('vcam:preview', null, new Uint8Array(a));
    else if (w === 'hello') { const wc = new EventEmitter(); wc.isDestroyed = () => false; wc.send = (_c, m) => say('tell', a, m); senders.set(a, wc); ipcMain.emit('vcam:hello', { sender: wc }); }
    else if (w === 'gone') senders.get(a).emit('destroyed'); else if (w === 'exit') feeds.get(a).exit(); else if (w === 'drain') feeds.get(a).stdin.emit('drain'); else if (w === 'stop') js.stop();
    return null;
  }
  if (kind === 'photo') return w === 'take' ? js.take() : w === 'scan' ? js.scan() : w === 'ended' ? void js.ended() : w === 'can' ? canCapture({ os: a }, b) : js.arrived(a);
  const one = kind === 'one', win = () => windows.get(a);
  if (w === 'message') one ? js.e.emit(a.t, a) : js.said.emit(b.t, b, a);
  else if (w === 'welcome' || w === 'closed') one ? js.e.emit(w) : js.peers.emit(w, a);
  else if (w === 'share') js.setShare(a, a ? ask() : undefined); else if (w === 'shareTo') js.setShareTo(a); else if (w === 'device') js.setDevice(a); else if (w === 'devices') js.listDevices();
  else if (w === 'stop') one ? js.stopSending() : js.stopSending(a); else if (w === 'policy') js.sendPolicy(); else if (w === 'view') js.view(a); else if (w === 'closeView') js.closeView(); else if (w === 'from') js.setFrom(a);
  else if (w === 'out') ipcMain.emit('cam:out', { sender: win().webContents }, b);
  else if (w === 'press') { let held = false; win().emit('close', { preventDefault: () => { held = true; } }); if (!held) say('goes', a); }
  else if (w === 'gone') { win().over = true; win().emit('closed'); } else if (w === 'on') cfg.on = a;
  return null;
};

const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let buf = '', waiting = null, last = null;
child.stdout.setEncoding('utf8');
child.stdout.on('data', (d) => { buf += d; const at = buf.indexOf('\n'); if (at >= 0 && waiting) { const w = waiting, l = buf.slice(0, at); buf = buf.slice(at + 1); waiting = null; w(l); } });
child.on('exit', (code) => { if (waiting) { console.log(`FAIL cameras: the program ended with ${code}, seed ${seed}`, JSON.stringify(last).slice(0, 2000)); process.exit(1); } });
child.stdin.on('error', () => {});

let scene = 0, steps = 0, total = 0, log = [];
const did = {};
async function step(...l) {
  steps++; last = l; log.push(l); if (log.length > 14) log.shift();
  said = [];
  const answer = new Promise((ok) => { waiting = ok; });
  child.stdin.write(`${JSON.stringify({ step: l, env })}\n`);
  let value = null;
  if (l[0] === 'pass') await pass(l[1]); else if (l[0] === 'new' && kind === 'driver') plug(); else if (l[0] === 'new') { make(); } else value = act(l);
  await settle(); await settle();
  const G = sorted(JSON.parse(await answer)), W = sorted(plain({ said, value: value === undefined ? null : value, view: kind === 'driver' ? null : kind === 'vcam' || kind === 'photo' ? js.view() : js.state }));
  for (const x of W.said) { total++; const k = x[0] === 'send' ? (x[2] || x[1]).t : x[0]; did[k] = (did[k] || 0) + 1; }
  if (JSON.stringify(W) === JSON.stringify(G)) return;
  console.log(`FAIL cameras: ${kind}, scene ${scene}, step ${steps}, seed ${seed}: ${JSON.stringify(l).slice(0, 1000)}`);
  for (const k of ['said', 'value', 'view']) if (JSON.stringify(W[k]) !== JSON.stringify(G[k])) console.log(`  ${k}\n    js   ${JSON.stringify(W[k]).slice(0, 2500)}\n    c++  ${JSON.stringify(G[k]).slice(0, 2500)}`);
  console.log(`  env ${JSON.stringify(env)}\n  before:\n${log.slice(0, -1).map((x) => `    ${JSON.stringify(x).slice(0, 300)}`).join('\n')}`);
  process.exit(1);
}

const FRAME = 1280 * 720 * 3 / 2;
async function vcam() {
  let hellos = 0;
  const here = [];
  const answer = () => step('answer', chance(0.15) ? { error: pick(['no', 'The password prompt was closed']) } : { supported: !chance(0.1), installed: chance(0.7), message: pick(['', '', 'Needs Windows 11']), ...(chance(0.2) ? { say: 'Allow it' } : {}) });
  await step('check');
  for (let k = int(20, 50); k--;) {
    const x = r();
    if (waits.length && x < 0.35) await answer();
    else if (x < 0.42) await step('setOn', !chance(0.3));
    else if (x < 0.45) await step('removeIt');
    else if (x < 0.48) await step('check');
    else if (x < 0.51) await step('turn');
    else if (x < 0.54) await step('setMirror', chance(0.5));
    else if (x < 0.57) await step('setTarget', pick(['obs', 'twindesk', 'x']));
    else if (x < 0.72) await step('frame', chance(0.1) ? 100 : FRAME);
    else if (x < 0.77) await step('preview', pick([0, 900, 2000000, 2000001]));
    else if (x < 0.8) { here.push(++hellos); await step('hello', hellos); }
    else if (x < 0.82 && here.length) await step('gone', here.shift());
    else if (x < 0.86 && feeds.size) { const n = int(Math.max(1, feeds.size - 1), feeds.size); if (!feeds.get(n).over) await step('exit', n); }
    else if (x < 0.92 && feeds.size) { const n = feeds.size; if (!feeds.get(n).over) await step('drain', n); } // an older one's lets another frame into today's new one
    else if (x < 0.93) await step('stop');
    else await step('pass', pick([50, 500, 1000, 1999, 2000, 2100, 5000, 9000]));
  }
}
async function photo() {
  for (const os of ['android', 'ios', 'windows']) await step('can', os, pick([{ caps: ['capture'] }, { caps: ['x'] }, {}, null]));
  for (let k = int(10, 30); k--;) {
    const x = r();
    if (chance(0.1)) env = { ...env, phone: chance(0.8) };
    if (waits.length && x < 0.3) await step('answer', chance(0.3) ? { error: 'not a picture this computer reads' } : {});
    else if (x < 0.5) await step(pick(['take', 'scan']));
    else if (x < 0.85) await step('arrived', Array.from({ length: int(0, 3) }, () => pick(['/d/a.jpg', '/d/b.JPEG', '/d/c c.png', '/d/x.pdf', '/d/Y.PDF', '/d/z.txt', '/d/pdf', '/d/é.heic', '/d/q.pdf.zip', '/d.jpg/x'])));
    else if (x < 0.9) await step('ended');
    else await step('pass', pick([1000, 299000, 300000]));
  }
}
const MSG = () => pick([{ t: 'cam.policy', share: chance(0.7) }, { t: 'cam.open' }, { t: 'cam.open' }, { t: 'cam.open' }, { t: 'cam.close' }, { t: 'cam.answer', sdp: 'A' }, { t: 'cam.answer', sdp: 5 }, { t: 'cam.offer', sdp: 'O' }, { t: 'cam.offer' },
  { t: 'cam.ice', from: 'view', candidate: { c: 1 } }, { t: 'cam.ice', from: 'send', candidate: { c: 2 } }, { t: 'cam.ice', from: 'x', candidate: 'c' }, { t: 'cam.ice', from: 'send' }, { t: 'cam.state', status: pick(['starting', 'live', 'failed', 'refused', 5]), error: pick(['', 'why', undefined]) }]);
const OUT = () => pick([{ t: 'ready' }, { t: 'ready' }, { t: 'ready' }, { t: 'offer', sdp: 'o' }, { t: 'ice', candidate: { a: 1 } }, { t: 'ice' }, { t: 'answer', sdp: 'a' }, { t: 'live' }, { t: 'again' }, { t: 'status', status: 'live' }, { t: 'status', status: 'failed', error: 'x'.repeat(int(0, 300)) }, { t: 'status', status: 'odd' },
  { t: 'devices', list: [{ id: 'cam1', label: 'Front 😀'.repeat(int(1, 30)) }, { id: 'c'.repeat(300) }, {}] }, { t: 'devices', list: Array.from({ length: 25 }, (_, i) => ({ id: i, label: '' })) }, { t: 'devices' }, { t: 'zzz' }]);
async function share() {
  const many = kind === 'many', id = () => pick(env.peers).id;
  if (chance(0.7)) { // one that comes up
    const who = many ? pick(env.peers.filter((p) => p.up && p.os !== 'android').concat({ id: 'a' })).id : '';
    const msg = (m) => (many ? step('message', who, m) : step('message', m));
    if (chance(0.5)) { if (many) await step('from', who); await step('view', chance(0.3)); if (windows.size) { await step('out', 1, { t: 'ready' }); await msg({ t: 'cam.offer', sdp: 'O' }); await step('out', 1, { t: 'answer', sdp: 'a' }); await step('out', 1, { t: 'live' }); } } else { await msg({ t: 'cam.open' }); if (windows.size) { await step('out', 1, { t: 'ready' }); await step('out', 1, { t: 'offer', sdp: 'o' }); await msg({ t: 'cam.answer', sdp: 'A' }); await step('out', 1, { t: 'status', status: 'live' }); } }
  }
  for (let k = int(20, 60); k--;) {
    const x = r(), open = [...windows.values()].filter((w) => !w.over);
    if (chance(0.06)) env = { ...env, ...(many ? { peers: env.peers.map((p) => ({ ...p, ble: chance(0.1), name: chance(0.1) ? 'New' : p.name })) } : { ble: chance(0.2), name: pick(['Studio', 'Büro']) }), ice: chance(0.3) ? { iceServers: [] } : null };
    if (waits.length && x < 0.5) await step('answer', chance(0.7));
    else if (x < 0.3) many ? await step('message', id(), chance(0.05) ? { t: 'phone.info', caps: pick([['tv'], ['x'], undefined]) } : MSG()) : await step('message', MSG());
    else if (x < 0.55 && open.length) await step('out', pick(open).id, OUT());
    else if (x < 0.6 && open.length) { const w = pick(open); await step(pick(['press', 'gone']), w.id); }
    else if (x < 0.66) await step('share', !chance(0.3));
    else if (x < 0.7) await step('shareTo', pick(['all', 5, ['a'], ['b', 'c', 7, 'b'], [], ['t', 'a'], Array.from({ length: 30 }, (_, i) => `${i}${'x'.repeat(100)}`)]));
    else if (x < 0.72) await step('device', pick(['cam1', 'c'.repeat(300), 5]));
    else if (x < 0.74) await step('devices');
    else if (x < 0.77) many && chance(0.5) ? await step('stop', id()) : await step('stop');
    else if (x < 0.78) await step('policy');
    else if (x < 0.86) await step('view', chance(0.3));
    else if (x < 0.89) await step('closeView');
    else if (x < 0.91) await step('on', chance(0.8));
    else if (many && x < 0.95) await step('from', pick([id(), id(), id(), '', 'gone1234567', 5]));
    else if (many) { const p = pick(env.peers), up = !p.up; env = { ...env, peers: env.peers.map((q) => (q === p ? { ...q, up } : q)) }; await step(up ? 'welcome' : 'closed', p.id); }
    else { env = { ...env, connected: !env.connected }; await step(env.connected ? 'welcome' : 'closed'); }
  }
}

// The three systems' own: what they run, with answers of every kind, and what's on the disk.
async function driver() {
  sys = pick(['linux', 'windows', 'mac']); root = `${top}/s${scene}`;
  const at = (p, text = 'x') => { const f = `${root}/${p}`; realFs.mkdirSync(path.dirname(f), { recursive: true }); realFs.writeFileSync(f, text); };
  for (const d of ['data', 'own', 'tools', 'Contents', 'home']) realFs.mkdirSync(`${root}/${d}`, { recursive: true });
  env = { sys, root, build: pick([19045, 22000, 26100, 26100]), contents: chance(0.8) };
  const dll = `twindesk-vcam-x64-${require('crypto').createHash('sha256').update('dll').digest('hex').slice(0, 12)}.dll`, want = '@want@'; // each its own path of it
  env.dll = dll;
  if (chance(0.9)) { at('tools/twindesk-vcam'); at('tools/twindesk-vcam.exe'); at('Contents/MacOS/twindesk-vcam'); }
  if (chance(0.9)) { at('tools/twindesk-vcam-x64.dll', 'dll'); at('Contents/Library/SystemExtensions/org.macshare.mac.camera.systemextension'); }
  if (chance(0.5)) at(`TwinDesk/vcam/${dll}`);
  if (chance(0.5)) at('Applications/OBS.app');
  const dev = () => { if (chance(0.5)) at('sys/class/video4linux/video7/name', 'TwinDesk Camera\n'); else realFs.rmSync(`${root}/sys/class/video4linux/video7`, { recursive: true, force: true }); };
  at('sys/class/video4linux/video0/name', 'Webcam\n'); dev();
  await step('new', 'driver', {}, now);
  const J = (l) => l.map((x) => `${JSON.stringify(x)}\n`).join('');
  for (let k = int(2, 8); k--;) {
    await step(pick(['check', 'check', 'install', 'install', 'install', 'removeIt', 'feed']), sys === 'mac' ? pick(['obs', 'twindesk', 'twindesk']) : '');
    for (let n = 0; n < 80 && (waits.length || timers.length); n++) {
      if (!waits.length) { if (sys === 'linux' && chance(0.2)) dev(); await step('pass', 200); continue; }
      const bad = chance(0.12), a = bad ? { code: pick([1, 126, 5]), err: pick(['', 'first\nlast\n', 'The operation was canceled by the user.']) } : chance(0.03) ? { late: true, code: -1 } : { code: 0 };
      if (sys === 'windows') { a.out = pick([`\r\nHKEY\r\n    (Default)    REG_SZ    ${chance(0.7) ? want : 'C:\\old.dll'}\r\n\r\n`, J([{ camera: chance(0.5), ok: true }]), J([{ camera: chance(0.5) }, { ok: chance(0.7), camera: chance(0.5), ...(chance(0.2) ? { error: 'it said no' } : {}) }]), 'rubbish\n', '']); if (chance(0.9)) a.log = pick(['ok\r\n', '\ufeffok\r\n', 'error: bad name\r\n', 'odd']); }
      if (sys === 'mac') a.out = pick([J([{ camera: chance(0.5), ok: true }]), J([{ approval: true }, { ok: true, reboot: chance(0.2) }]), J([{ approval: true }, { ok: false, error: 'not allowed' }]), 'x\n{"camera":true}\nrubbish', '']);
      await step('answer', a);
    }
    if (waits.length || timers.length) break;
  }
}

(async () => {
  for (scene = 1; scene <= Number(count); scene++) {
    log = []; timers = []; now = 1.75e12 + int(0, 1e9); kind = ['vcam', 'one', 'many', 'photo', 'driver'][scene % 5];
    if (kind === 'driver') { await driver(); continue; }
    env = kind === 'vcam' ? { none: chance(0.04), always: chance(0.4), targets: chance(0.4) } : kind === 'photo' ? { phone: !chance(0.1) } : kind === 'one' ? { connected: chance(0.9), ble: chance(0.1), name: 'Studio', ice: null, ask: chance(0.3) }
      : { ask: chance(0.3), ice: null, peers: [['a', 'windows'], ['b', 'mac'], ['c', 'ios'], ['d', 'android'], ['t', 'android']].map(([i, os]) => ({ id: i, os, name: `N${i}`, up: chance(0.8), ble: false })) };
    const start = kind === 'vcam' ? { virtual: chance(0.6), rotate: pick([0, 90, 270, 45, '90']), ...(chance(0.3) ? { mirror: true } : {}) } : kind === 'photo' ? {} : { on: true, share: chance(0.7), device: pick(['', 'cam9']), ...(chance(0.3) ? { shareTo: ['a', 'c', 't'] } : {}), ...(kind === 'many' ? { from: pick(['', 'a', 'b', 'c']) } : {}) };
    cfg = plain(start);
    await step('new', kind, start, now);
    await (kind === 'vcam' ? vcam() : kind === 'photo' ? photo() : share());
  }
  child.stdin.end();
  realFs.rmSync(top, { recursive: true, force: true });
  console.log(`cameras: ${count} scenes the same, ${steps} steps, ${total} things done (seed ${seed}): ${JSON.stringify(did)}`);
  process.exit(0);
})();
