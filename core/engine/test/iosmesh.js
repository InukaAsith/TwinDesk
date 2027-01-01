// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// iosusb.cpp, phonerelay.cpp, androidrelay.cpp and iosmesh.cpp against shared/{iosusb,phone-relay,android-relay,ios-mesh,ios-links,ios-cable,
// ios-ddi}.js: the same devices on the cable, phones, computers, windows and viewers for both, and what each says, starts, sends and shows has to
// be the same. Then a picture there and back over real connections. node iosmesh.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const F = require('./fakenet.js');
const [bin, count = '200', seed = '1'] = process.argv.slice(2);
const { int, pick, chance, r: rnd } = F.random(seed);
const ROOT = path.join(__dirname, '../../..');
const real = { spawn: cp.spawn, exec: cp.execFileSync, server: https.createServer, bytes: crypto.randomBytes, get: http.get };
const cpp = F.program(bin, 'iosmesh', seed);
F.fakeClock();
const { clock } = F;
const plain = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);
let said = [], env = {}, w = null, secrets = 0;
const say = (...l) => { said.push(plain(l)); };
const log = console.log;
const quiet = () => { console.log = (...a) => { if (!/^\[(relay|ios|iosusb)\]/.test(String(a[0]))) log(...a); }; };
quiet();
crypto.randomBytes = (n) => Buffer.from(String(++secrets).padStart(n * 2, '0'), 'hex');

// ---- what they stand on ----
const base = (b) => (/ios-control/.test(b) ? 'control' : 'capture');
cp.spawn = (b, args) => {
  const p = Object.assign(new EventEmitter(), { id: ++w.runs, stdout: new EventEmitter(), stderr: new EventEmitter(), over: false, shut: false });
  p.stdin = Object.assign(new EventEmitter(), { write: (t) => { if (!p.shut && !p.over) say('in', p.id, t); }, end: () => { if (!p.shut) { p.shut = true; if (!p.over) say('shut', p.id); } } });
  p.kill = () => { if (!p.over) say('kill', p.id); };
  w.procs.set(p.id, p);
  say('run', p.id, base(b), ...args);
  return p;
};
cp.execFile = (b, args, o, done) => { say('list', ++w.lists, base(b), args[0], o.timeout); w.listing.set(w.lists, done); };
class Req extends EventEmitter { // a request of ours, or an answer to one of theirs
  constructor(method) { super(); this.id = ++w.https; this.method = method; this.queued = 0; this.destroyed = false; w.http.set(this.id, this); }
  get writableLength() { return this.queued; }
  write(b) { if (!this.destroyed && !this.gone) say('w', this.id, Buffer.from(b).toString('hex')); return true; }
  end() { if (this.method !== 'GET' && !this.destroyed && !this.gone) { this.gone = true; say('fin', this.id); } }
  writeHead(n) { say('head', this.id, n); if (n !== 200) this.gone = true; }
  flushHeaders() {}
  destroy() { if (!this.destroyed) { this.destroyed = true; if (this.res && !this.res.over) say('cut', this.id); } }
}
https.request = (o, fn) => { const q = new Req(o.method); q.fn = fn; q.key = o.headers['x-twindesk-mirror']; say('http', q.id, o.method, o.host, o.port, o.path, o.headers['x-twindesk-mirror']); return q; };
https.get = (url, o, fn) => {
  const q = Object.assign(new EventEmitter(), { fn });
  w.getting.set(++w.gets, q); say('fetch', w.gets, url);
  return q;
};
const createWriteStream = fs.createWriteStream;
fs.createWriteStream = (to) => {
  if (!w || !w.getting.size || !/\.part-mirror/.test(to)) return createWriteStream(to);
  const q = [...w.getting.values()].pop(), out = new EventEmitter();
  q.to = to; q.out = out;
  return out;
};
class Session extends EventEmitter { // scrcpy's
  constructor(adb, serial, opts) { super(); this.id = ++w.phones; this.closed = false; say('open', this.id, serial); if (!opts.control || opts.audio !== false) say('odd'); w.sessions.set(this.id, this); for (const [k, v] of Object.entries({ touch: 'touch', scroll: 'scroll', key: 'key', tap: 'tap', backOrScreenOn: 'back', setDisplayPower: 'power', simple: 'simple' })) this[k] = (...a) => say('s', this.id, v, a); }
  start() { return new Promise((ok, no) => { this.done = { ok, no }; }); }
  _close(why) { if (!this.closed) { this.closed = true; this.emit('closed', why); } }
  stop() { say('s', this.id, 'stop'); this._close('stopped'); }
}

const load = (name) => { const f = path.join(ROOT, 'shared', name); return require(f); };
const fresh = () => { for (const n of ['iosusb', 'phone-relay', 'android-relay', 'ios-mesh', 'ios-links', 'ios-cable', 'ios-ddi', 'nativescreen']) delete require.cache[path.join(ROOT, 'shared', `${n}.js`)]; };
const dirs = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ios-'));
const platform = process.platform;

function make(o) {
  if (w && w.bus) w.bus.dead = true;
  w = { o, runs: 0, https: 0, phones: 0, asks: 0, lists: 0, gets: 0, procs: new Map(), http: new Map(), sessions: new Map(), listing: new Map(), asking: new Map(), getting: new Map(), windows: new Map() };
  clock.timers = []; clock.now = o.at; secrets = 0;
  fresh();
  Object.defineProperty(process, 'platform', { value: o.mac ? 'darwin' : 'linux' });
  const usb = load('iosusb.js');
  Object.defineProperty(process, 'platform', { value: platform });
  const on = new Map(), peers = { welcome: [], closed: [] }, hub = new EventEmitter();
  const bus = {
    on: (t, fn) => on.set(t, [...(on.get(t) || []), fn]), onPeer: (what, fn) => peers[what].push(fn),
    send: (id, m) => { if (!bus.dead) say('send', id, m); return !env.deaf; }, connectedIds: () => env.sessions.filter((s) => s.connected).map((s) => s.id),
    tell: (m, from) => { for (const fn of on.get(m.t) || []) fn(m, from); }, peer: (what, id) => { for (const fn of peers[what]) fn(id); },
  };
  const session = (s) => ({ id: s.id, connected: s.connected, transport: s.ble ? 'ble' : 'ip', peerOs: s.os, _fxSession: () => (s.way ? { ...s.way, fp: '' } : null) });
  Object.assign(hub, { device: { id: 'me' }, bus, sessions: { get: (id) => { const s = env.sessions.find((x) => x.id === id); return s && session(s); }, list: () => env.sessions.map(session) } });
  Object.assign(w, { hub, bus, usb });
  if (o.ddi) { const { IosDdi } = load('ios-ddi.js'); w.ddi = new IosDdi({ hub, dir: o.dir, xcode: () => (o.xcode && fs.existsSync(path.join(o.xcode, 'BuildManifest.plist')) ? o.xcode : '') }); return; }
  const net = Object.assign(new EventEmitter(), { askLink: (u) => { say('ask', ++w.asks, u); const n = w.asks; return new Promise((ok) => w.asking.set(n, ok)); } });
  Object.defineProperty(net, 'view', { get: () => ({ devices: env.apps.map((serial) => ({ serial, app: true })) }) });
  w.net = net;
  load('ios-ddi.js').IosDdi.xcode = () => ''; // a Mac with Xcode has Apple's image: those are ddi()'s scenes
  w.relay = load('phone-relay.js');
  w.ios = load('ios-mesh.js').iosMesh({
    hub, iosNet: net, store: { get: () => o.links, set: (l) => say('save', l) }, dir: o.dir, onChange: () => say('change'),
    borrow: (udid) => { const x = [...w.windows.values()].find((v) => v.udid === udid && !v.s.closed); return x ? x.s : null; },
  });
  w.android = load('android-relay.js').androidRelay({
    hub, Session, KeyState: require(path.join(ROOT, 'linux/android-keys.js')).KeyState, onChange: () => say('change'),
    phones: () => env.phones.map((p) => { const now = () => env.phones.find((x) => x.id === p.id) || {}; return { id: p.id, name: p.name, hold: (x) => say('hold', p.id, x), ready: () => (now().ready ? { adb: {}, serial: p.id, opts: {} } : null), why: () => now().why || '' }; }),
  });
}
const open = (n, s, udid) => {
  w.windows.set(n, { s, udid });
  s.on('size', (z) => say('win', n, 'size', z.width, z.height));
  s.on('video', (p) => say('win', n, 'video', p.config, p.key, p.pts, Buffer.from(p.data).toString('hex')));
  s.on('closed', (why, m) => say('win', n, 'closed', why, (m && m.messageKey) || ''));
  s.start().then(() => say('started', n), (e) => say('started', n, e.message, e.messageKey || ''));
};
const frame = (f) => ({ config: f.config, key: f.key, pts: f.pts, data: Buffer.from(f.data, 'hex') });

function act(l) {
  const [what, a, b, c] = l;
  if (what === 'msg') w.bus.tell(b, a);
  else if (what === 'welcome' || what === 'closed') w.bus.peer(what, a);
  else if (what === 'removed') w.hub.emit('peerRemoved', a);
  else if (what === 'refresh') w.android.refresh();
  else if (what === 'apps') w.net.emit('change');
  else if (what === 'unlink') w.ios.links.unlink(a);
  else if (what === 'list') w.usb.list().then((r) => say('listed', r));
  else if (what === 'listed') { const fn = w.listing.get(a); w.listing.delete(a); if (fn) fn(b ? null : new Error('x'), c); }
  else if (what === 'asked') { const fn = w.asking.get(a); w.asking.delete(a); if (fn) fn(b.id ? b : null); }
  else if (what === 'ensure') w.ddi.ensure().then((d) => say('ensured', d));
  else if (what === 'fetched') {
    const q = w.getting.get(a); w.getting.delete(a);
    if (q) b ? q.emit('error', new Error(b)) : q.out.emit('finish');
  } else if (what === 'window') { w.ios.onUsbScreen(b); open(a, new w.usb.IosUsbScreen({ id: b, control: c === null ? undefined : c }), b); }
  else if (what === 'relay') open(a, b.os === 'android' ? w.android.makeRelay(b) : w.ios.makeRelay(b));
  else if (what === 'do') {
    const x = w.windows.get(a);
    if (!x) return;
    x.s[{ back: 'backOrScreenOn', power: 'setDisplayPower' }[b] || b](...(c || []));
  } else if (['out', 'err', 'exit', 'never'].includes(what)) {
    const p = w.procs.get(a);
    if (!p || p.over) return;
    if (what === 'out') p.stdout.emit('data', Buffer.from(b, 'hex'));
    else if (what === 'err') p.stderr.emit('data', b);
    else { p.over = true; what === 'exit' ? p.emit('exit', b) : p.emit('error', new Error(b)); }
  } else if (what === 's') {
    const s = w.sessions.get(a);
    if (!s) return;
    if (b === 'size') { if (!s.closed) s.emit('size', { width: c[0], height: c[1] }); }
    else if (b === 'video') { if (!s.closed) s.emit('video', frame(c)); }
    else if (b === 'closed') s._close(c);
    else if (s.done) { const d = s.done; s.done = null; if (c) { s._close(c); d.no(new Error(c)); } else d.ok(); }
  } else if (what === 'get') {
    const res = new Req('ANSWER');
    w.relay.ScreenHost.active.request({ url: '/twindesk/iosscreen', method: b, headers: { 'x-twindesk-mirror': a } }, Object.assign(res, { end: res.constructor.prototype.end }));
  } else {
    const q = w.http.get(a);
    if (!q || q.gone || q.destroyed) return;
    // Different on purpose: a window that's shut lets go of what it asked for. Today's leaves it open, and shows its picture to nobody.
    if (q.method === 'GET' && !q.res && [...w.windows.values()].some((v) => v.s.secret === q.key && v.s.closed)) return;
    if (what === 'queued') q.queued = b;
    else if (what === 'answered') {
      const res = Object.assign(new EventEmitter(), { statusCode: b, resume() {}, over: false, destroy() { if (!q.destroyed) { q.destroyed = true; if (!res.over) say('cut', q.id); process.nextTick(() => res.emit('close')); } } });
      if (b === 200) q.res = res;
      else q.gone = true;
      q.fn(res);
    } else if (what === 'data') q.res.emit('data', Buffer.from(b, 'hex'));
    else if (what === 'ended') { q.res.over = true; q.res.emit('end'); }
    else if (what === 'unreached') { q.gone = true; q.emit('error', new Error(b)); }
    else if (what === 'over') { q.gone = q.destroyed = true; if (b) q.emit('error', new Error('x')); q.emit('close'); }
  }
}

let scene = 0, steps = 0, total = 0, trail = [];
const did = {};
async function step(...l) {
  steps++; trail.push(l); if (trail.length > 30) trail.shift();
  said = [];
  if (l[0] === 'new') { make(l[1]); } else if (l[0] === 'pass') await F.pass(l[1]); else act(l);
  await F.settle(); await F.settle(); await F.settle();
  const mine = said;
  const view = [];
  if (w.ios) {
    view.push(w.ios.links.links);
    for (const p of ['iphone-1a', 'iphone-2b', 'android-1', 'android-2']) view.push(w.ios.cableFor(p), w.android.cableFor(p), w.ios.links.udidOf(p));
    view.push(w.ios.screens(), w.android.screens(), w.usb.IosUsbScreen.ddiDir);
  }
  const got = await cpp.ask({ step: l, env });
  // Within a step the two may say things in another order between threads of talk: each thread's own order counts.
  const key = (x) => { const o = {}; for (const y of x) { const k = y[0] === 'send' ? `send ${y[1]}` : ['in', 'shut', 'kill', 'run'].includes(y[0]) ? `run ${y[1]}` : ['w', 'fin', 'cut', 'http', 'head'].includes(y[0]) ? `http ${y[1]}` : ['win', 'started', 's'].includes(y[0]) ? `${y[0] === 's' ? 's' : 'win'} ${y[1]}` : y[0]; (o[k] = o[k] || []).push(y); } return o; };
  const W = { said: key(mine), view: plain(view) }, G = { said: key(got.said), view: got.view };
  for (const x of mine) { total++; const k = x[0] === 'send' ? x[2].t : x[0]; did[k] = (did[k] || 0) + 1; }
  if (l[0] !== 'new' && JSON.stringify(sorted(W)) !== JSON.stringify(sorted(G))) {
    log(`FAIL iosmesh: scene ${scene}, step ${steps}, seed ${seed}: ${JSON.stringify(l).slice(0, 700)}\n  js  ${JSON.stringify(sorted(W)).slice(0, 2500)}\n  c++ ${JSON.stringify(sorted(G)).slice(0, 2500)}\n  env ${JSON.stringify(env)}\n${trail.slice(0, -1).map((x) => `    ${JSON.stringify(x).slice(0, 260)}`).join('\n')}`);
    process.exit(1);
  }
  return mine;
}

// ---- scenes ----
const UDIDS = ['00008110-0011AA22BB33CC44', 'abcdef0123456789abcdef0123456789abcdef01', '00008120-00FF'];
const PHONES = ['iphone-1a', 'iphone-2b', 'android-1', 'android-2'];
const hexKey = (n) => String(n).padStart(32, 'a');
const packet = (f) => { const h = Buffer.alloc(12); h.writeBigUInt64BE((f.config ? 1n << 62n : BigInt(f.pts)) | (f.key ? 1n << 61n : 0n)); h.writeUInt32BE(f.data.length / 2, 8); return h.toString('hex') + f.data; };
const size = (a, b) => { const h = Buffer.alloc(12); h[0] = 0x80; h.writeUInt32BE(a, 4); h.writeUInt32BE(b, 8); return h.toString('hex'); };
const aFrame = (config = chance(0.15)) => ({ config, key: chance(0.35), pts: int(0, 1e9), data: Buffer.from('f'.repeat(int(config ? 1 : 0, 30))).toString('hex') });
const stream = () => { let s = ''; for (let k = int(1, 4); k--;) s += chance(0.2) ? size(pick([1170, 0, 20000]), 2532) : packet(aFrame()); return s; };
const cable = () => UDIDS.filter(() => chance(0.6)).map((id) => ({ id, name: pick(['Ann’s iPhone', '', undefined]), model: 'iPhone17,1', version: pick(['27.1', '27.0', '28', '26.5', '', undefined]) }));

async function mesh() {
  const dir = path.join(dirs, `k${scene}`);
  if (chance(0.8)) { fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, '.ready'), 'x'); fs.writeFileSync(path.join(dir, 'BuildManifest.plist'), 'x'); }
  const kept = fs.existsSync(dir), mac = chance(0.4);
  const at = 1.75e12 + int(0, 1e6);
  const session = (id, o) => ({ id, os: o, connected: chance(0.85), ble: chance(0.08), way: chance(0.92) ? { host: chance(0.5), address: `10.0.0.${id.length}`, port: 47801 } : null });
  const sessions = () => [session('mac-1', 'mac'), session('winny', 'win'), session('android-1', 'android')];
  const phones = () => ['android-1', 'android-2', 'short'].filter(() => chance(0.7)).map((id) => ({ id, name: pick(['Pixel', 'POCO', '']), ready: chance(0.5), why: pick(['', 'Pair it first']) }));
  env = { sessions: sessions(), apps: [], phones: phones(), deaf: false };
  const links = () => Object.fromEntries(UDIDS.filter(() => chance(0.5)).map((u) => [pick([u, u.toUpperCase().replace('-', '')]), pick([{ phone: pick(['iphone-1a', 'iphone-2b', '']), name: pick(['Ann', 'x'.repeat(90), null]), at: pick([at - 5, at + 1e6, '12', 0]) }, { phone: pick(['iphone-1a', 'iphone-2b']), name: 'B', at: at - int(0, 1000) }, { phone: 'no', at: 1 }, null, { phone: 'iphone-1a' }])]));
  await step('new', { at, mac, dir: kept ? dir : path.join(dirs, 'none', 'x'), links: links() });
  if (!kept) env.sessions = env.sessions.filter((s) => s.os !== 'mac'); // without the image, and a Mac to ask: that's the other scenes
  const keys = [1, 2, 3, 4].map(hexKey);
  let wins = 0;
  const id = () => (chance(0.95) ? pick(PHONES) : pick(['', 'x', null]));
  await step('out', 1, Buffer.from(JSON.stringify(cable()) + '\n').toString('hex'));
  for (let k = int(50, 130); k--;) {
    if (chance(0.05)) env = { ...env, sessions: kept ? sessions() : sessions().slice(1) };
    if (chance(0.05)) env = { ...env, phones: phones() };
    if (chance(0.3)) env = { ...env, deaf: chance(0.05) };
    const runs = [...w.procs.values()].filter((p) => !p.over && p.id > 1), reqs = [...w.http.values()].filter((q) => !q.gone && !q.destroyed), sess = [...w.sessions.values()].filter((s) => !s.closed || s.done), mine = [...w.windows.keys()];
    const p = int(0, 99);
    if (w.asking.size && chance(0.3)) await step('asked', pick([...w.asking.keys()]), pick([{ id: pick(['iphone-1a', 'iphone-2b']), name: 'Ann' }, { id: '', name: '' }, { id: 'bad id', name: 'x' }]));
    else if (w.listing.size && chance(0.5)) await step('listed', pick([...w.listing.keys()]), chance(0.8), pick(['', '[]', '{', JSON.stringify(cable()), JSON.stringify([{ id: 'x', name: 5 }, { id: 5 }, null])]));
    else if (p < 26 && runs.length) {
      const r = pick(runs).id, q = int(0, 99);
      if (q < 35) await step('err', r, pick(['{"event":"started"}\n', '{"event":"started"}\n', 'a line of its own\n{"event":"star', 'ted"}\n', '{"event":"error","message":"Turn on Developer Mode"}\n', '{"event":"ended","why":"unplugged"}\n', '{"event":"ended"}\n', '{"event":"started"}\n{"event":"ended"}\n']));
      else if (q < 85) { const s = stream(), cut = chance(0.3) ? 2 * int(0, s.length / 2) : 0; await step('out', r, s.slice(0, cut || undefined)); if (cut) await step('out', r, s.slice(cut)); }
      else if (q < 87) await step('out', r, `00000000000000000${'9'.repeat(7)}`);
      else await step(...pick([['exit', r, pick([0, 1, null])], ['never', r, 'spawn ENOENT']]));
    } else if (p < 40 && reqs.length) {
      const q = pick(reqs);
      if (chance(0.06)) await step('queued', q.id, pick([0, 5e6, 4194304, 4194305]));
      else if (q.method === 'GET') { if (!q.res) await step(...pick([['answered', q.id, 200], ['answered', q.id, 200], ['answered', q.id, 403], ['unreached', q.id, 'ECONNREFUSED']])); else if (!q.res.over) await step(...(chance(0.92) ? ['data', q.id, chance(0.03) ? `00000000000000000${'9'.repeat(7)}` : stream()] : ['ended', q.id])); }
      else if (chance(0.15)) await step('over', q.id, q.method === 'POST' && chance(0.5));
    } else if (p < 55 && sess.length) {
      const s = pick(sess), q = int(0, 9);
      if (s.done && q < 5) await step('s', s.id, 'done', chance(0.85) ? '' : 'The phone refused'); else if (q < 6) await step('s', s.id, 'size', [1080, pick([2400, 2000])]); else if (q < 9) await step('s', s.id, 'video', aFrame()); else await step('s', s.id, 'closed', pick(['stopped', 'adb went']));
    } else if (p < 60) { const from = pick(env.sessions).id; await step('msg', from, { t: 'ios.screen.want', on: true, id: id(), key: pick([...keys, 'x', null]), pull: chance(0.5) }); }
    else if (p < 63) await step('msg', pick(['mac-1', 'winny']), pick([{ t: 'ios.screen.want', on: false, key: pick(keys) }, { t: 'ios.screen.want', on: true, key: pick(keys), sync: true }]));
    else if (p < 67) await step('get', pick(keys), chance(0.95) ? 'GET' : 'PUT');
    else if (p < 75) {
      const xy = { x: pick([0.5, 0.123456, 1.5, -1, null, undefined]), y: rnd() };
      for (const v of [...w.relay.ScreenHost.active.viewers.values()].slice(0, 2)) await step('msg', chance(0.95) ? v.from : 'other', { t: 'ios.input', id: v.id, key: v.key, ...pick([{ op: 'touch', a: pick([0, 1, 2, 2, 7, '0']), ...xy }, { op: 'scroll', ...xy, hs: pick([0, 1, null]), vs: pick([-1, 2, 0.5]) }, { op: 'key', code: pick(['KeyA', 'ShiftLeft', 'Enter', 'Nope', 5, 'x'.repeat(33)]), down: chance(0.5) }, { op: 'button', b: pick([3, 4, 26, 187, 24, 2.7, null]) }, { op: 'back', a: pick([0, 1, 5]) }, { op: 'power', on: chance(0.5) }, { op: 'simple', type: pick([5, 6, 7, 11, 17, 3]) }, { op: 'what' }]) });
    } else if (p < 78) await step('out', 1, Buffer.from(pick([JSON.stringify(cable()) + '\n', '{}\nx\n' + JSON.stringify(cable()) + '\n'])).toString('hex'));
    else if (p < 79) { if (!w.procs.get(1).over && chance(0.3)) await step('exit', 1, 1); }
    else if (p < 81) { env = { ...env, apps: UDIDS.filter(() => chance(0.6)).map((u) => pick([u, u.toUpperCase()])) }; await step('apps'); }
    else if (p < 83) await step('msg', pick(['mac-1', 'winny']), pick([{ t: 'ios.links', links: links() }, { t: 'ios.links' }, { t: 'ios.cable', phones: pick([null, UDIDS.filter(() => chance(0.5)).map((u) => ({ phone: pick(['iphone-1a', 'iphone-2b', 'x']), udid: u, control: pick([true, true, 0]) }))]) }, { t: 'phone.screens', phones: pick([null, PHONES.slice(2).filter(() => chance(0.6)).map((x) => ({ id: x, name: pick(['P', '', 7]) })), [{ id: 'x' }, null]]) }]));
    else if (p < 84) await step(pick(['welcome', 'closed']), pick(env.sessions).id);
    else if (p < 85) await step(...pick([['removed', 'winny'], ['unlink', 'iphone-1a'], ['list'], ['list']]));
    else if (p < 87) await step('refresh');
    else if (p < 89 && wins < 6) await step('window', ++wins, pick([...UDIDS, '']), pick([true, true, false, null]));
    else if (p < 91 && wins < 6) await step('relay', ++wins, { host: pick(['mac-1', 'winny']), id: pick(PHONES), os: pick(['ios', 'android']) });
    else if (p < 97 && mine.length) {
      const n = pick(mine), s = w.windows.get(n).s;
      if (s.secret && chance(0.3)) await step('msg', s.host, { t: 'ios.screen.state', key: s.secret, on: chance(0.7), error: pick([undefined, undefined, '', 'It’s locked', 5]) });
      else for (let q = int(1, 3); q--;) await step('do', n, ...pick([['touch', [pick([0, 2, 1, 7]), pick([-2, -1, 0, -3]), int(0, 500), int(0, 900), pick([400, 0]), 800]], ['mouse', [pick([0, 1, 2]), 10, 20, 100, 100]], ['scroll', [int(0, 400), int(0, 800), 400, 800, pick([0, 0, 1, -9]), pick([1, -1, 0, 3])]], ['keyCode', [pick(['KeyQ', 'MetaLeft', 'F13', 'Nope']), chance(0.5)]], ['tap', [pick([3, 187, 26, 4, 24, 25, 164])]], ['text', [pick(['Hi, Ann!\n', 'é ~|\\ 😀 a', 'x'.repeat(310)])]], ['back', [pick([0, 1])]], ['power', [true]], ['simple', [pick([17, 5, 11, 9])]]]));
      if (chance(0.05)) await step('do', n, 'stop', []);
    } else await step('pass', pick([12, 30, 120, 500, 500, 1000, 6000, 15000, 30000]));
  }
}

const tree = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).map((e) => (e.isDirectory() ? [e.name, tree(path.join(d, e.name))] : [e.name, e.name === '.ready' ? '' : fs.readFileSync(path.join(d, e.name)).toString('base64').slice(-200)])); } catch (_) { return null; } };
const { swap: swapped } = require('./paths.js');
// Apple's image: the two each have a folder of their own, and what's in them after is the same.
async function ddi() {
  const a = path.join(dirs, `a${scene}`), b = path.join(dirs, `b${scene}`), at = 1.75e12;
  const xcode = chance(0.5) ? path.join(dirs, `x${scene}`) : '';
  if (xcode && chance(0.9)) { fs.mkdirSync(path.join(xcode, 'Firmware/.odd'), { recursive: true }); for (const [n, l] of [['BuildManifest.plist', 100], ['Image.dmg', int(0, 1) ? 1048576 + int(0, 70000) : 65536 * 16], ['.hidden', 5], ['empty', 0], ['Firmware/a.trustcache', int(1, 200000)], ['Firmware/.odd/b', 3]]) fs.writeFileSync(path.join(xcode, n), crypto.createHash('sha256').update(n).digest().subarray(0, 1).toString('hex').repeat(l).slice(0, l)); }
  if (chance(0.2)) for (const d of [a, b]) { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'BuildManifest.plist'), 'x'); if (chance(0.5) || d === b) fs.rmSync(path.join(d, '.ready'), { force: true }); }
  env = { sessions: [{ id: 'mac-1', os: 'mac', connected: true, ble: false }, { id: 'mac-2', os: 'mac', connected: chance(0.6), ble: chance(0.2) }, { id: 'winny', os: 'win', connected: true, ble: false }], apps: [], phones: [], deaf: false };
  // Each names its own folder: the C++ gets b where the other gets a.
  const ask = cpp.ask, swap = (x) => JSON.parse(swapped(JSON.stringify(x), b, a));
  cpp.ask = async (m) => swap(await ask({ ...m, step: m.step[0] === 'new' ? ['new', { ...m.step[1], dir: b }] : m.step }));
  await step('new', { at, dir: a, xcode, ddi: true });
  const same = () => { const x = JSON.stringify([tree(a), tree(`${a}.part-mirror`)]), y = JSON.stringify([tree(b), tree(`${b}.part-mirror`)]); if (x !== y) { log(`FAIL iosmesh: the image's folder, scene ${scene}, step ${steps}, seed ${seed}\n  js  ${x.slice(0, 900)}\n  c++ ${y.slice(0, 900)}\n${trail.map((s) => `    ${JSON.stringify(s).slice(0, 200)}`).join('\n')}`); process.exit(1); } };
  let asked = '', from = '', sent = [];
  const see = (l) => { for (const x of l) if (x[0] === 'send' && x[2].t === 'ios.ddi.want') { asked = x[2].id; from = x[1]; sent = []; } };
  for (let k = int(10, 40); k--;) {
    const p = int(0, 99);
    if (p < 25) see(await step('ensure'));
    else if (p < 60 && asked) {
      const data = Buffer.from('d'.repeat(int(0, 300))), file = pick(['BuildManifest.plist', 'Image.dmg', 'Firmware/a', 'Firmware/b/c']);
      const have = sent.find((f) => f.path === file), off = have ? have.size : 0;
      if (chance(0.04)) see(await step('msg', from, { t: 'ios.ddi.part', id: asked, path: pick(['../x', 'a//b', '', 'a\\b', './a', 5, 'y'.repeat(201)]), off: 0, data: 'AAAA' }));
      else if (chance(0.03)) see(await step('msg', from, { t: 'ios.ddi.part', id: asked, ...pick([{ path: 'new', off: 5, data: 'AAAA' }, { path: 'a', off: -1, data: 'AAAA' }, { path: 'a', off: 0 }, { path: 'a', off: 1.5, data: '' }]) }));
      else { see(await step('msg', chance(0.95) ? from : 'winny', { t: 'ios.ddi.part', id: asked, path: file, off, data: data.toString('base64') })); if (trail[trail.length - 1][1] === from) have ? (have.size += data.length) : sent.push({ path: file, size: data.length }); }
    } else if (p < 72 && asked) see(await step('msg', from, chance(0.7) ? { t: 'ios.ddi.done', id: asked, files: chance(0.85) ? sent : pick([[], null, [{ path: 'Image.dmg', size: 1 }], [{ path: '../b', size: 1 }]]) } : { t: 'ios.ddi.none', id: asked }));
    else if (p < 80) await step('msg', 'winny', { t: 'ios.ddi.want', id: pick(['0123456789abcdef', '0123456789abcdef', 'x']) });
    else if (p < 83) see(await step('pass', 120000));
    else see(await step('pass', 5));
    if (chance(0.1)) env = { ...env, deaf: !env.deaf };
    for (let q = 0; w.getting.size && q < 5; q++) { // the mirror's files
      const n = [...w.getting.keys()].pop(), g = w.getting.get(n);
      const why = chance(0.06) ? 'ECONNRESET' : '';
      if (!why) { const text = `file ${n}`; g.fn({ statusCode: 200, headers: {}, pipe: () => {}, on() {}, resume() {} }); fs.writeFileSync(g.to, text); fs.writeFileSync(g.to.split(a).join(b), text); }
      see(await step('fetched', n, why));
    }
    same();
  }
  cpp.ask = ask;
}

// ---- for real ----
async function reals() {
  Object.assign(crypto, { randomBytes: real.bytes });
  const kp = path.join(dirs, 'k.pem'), cr = path.join(dirs, 'c.pem');
  real.exec('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', kp, '-out', cr, '-days', '2', '-subj', '/CN=t'], { stdio: 'ignore' });
  const cert = fs.readFileSync(cr), fp = new crypto.X509Certificate(cert).fingerprint256.replace(/:/g, '').toLowerCase();
  const end = (child) => new Promise((ok) => { let out = ''; child.stdout.on('data', (d) => { out += d; }); child.on('exit', (c) => ok([c, out])); });
  const bad = (why) => { log(`FAIL iosmesh for real: ${why}`); process.exit(1); };
  // Another computer's pictures: fetched by the C++, sent back by it.
  const parts = [Buffer.from(size(1080, 2400), 'hex')];
  for (let n = 0; n < 200; n++) parts.push(Buffer.from(packet({ key: !(n % 30), pts: n, data: 'ab'.repeat(n * 100) }), 'hex'));
  const all = Buffer.concat(parts);
  let back = [], sent = null, asked = 0;
  const server = real.server({ key: fs.readFileSync(kp), cert }, (req, res) => {
    asked++;
    if (req.headers['x-twindesk-mirror'] !== 'k') { res.writeHead(403); return void res.end(); }
    res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.flushHeaders();
    if (req.method === 'POST') { if (req.url !== '/twindesk/mirror') bad(req.url); req.on('data', (d) => back.push(d)); req.on('end', () => { sent = Buffer.concat(back); res.end(); }); return; }
    if (req.url !== '/twindesk/iosscreen') bad(req.url);
    let k = 0;
    const next = () => { if (k >= all.length) return void res.end(); res.write(all.subarray(k, k + 70001), () => F.realTimeout(next, 1)); k += 70001; };
    next();
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = String(server.address().port);
  const [code, out] = await end(real.spawn(bin, ['k', port, fp], { stdio: ['ignore', 'pipe', 'inherit'] }));
  if (code || out.trim() !== `200 ${199 * 200 / 2 * 100}` || !sent || !sent.equals(all)) bad(`fetched and sent back: ${code}, ${out.trim()}, ${sent && sent.length} of ${all.length}`);
  asked = 0;
  const [c2, o2] = await end(real.spawn(bin, ['k', port, fp.replace(/^../, (x) => (x === '00' ? '11' : '00'))], { stdio: ['ignore', 'pipe', 'inherit'] }));
  if (!c2 || asked) bad(`another certificate: ${c2}, ${o2}, asked ${asked} times`);
  server.close();
  // Ours, for a guest that asks.
  const host = real.spawn(bin, ['serve'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const first = await new Promise((ok) => host.stdout.once('data', (d) => ok(parseInt(String(d), 10))));
  const over = new Promise((ok) => host.on('exit', ok));
  const refused = await new Promise((ok) => real.get({ port: first, host: '127.0.0.1', path: '/twindesk/iosscreen', agent: false, headers: { 'x-twindesk-mirror': 'b'.repeat(32) } }, (res) => { res.resume(); ok(res.statusCode); }));
  const got = await new Promise((ok, no) => real.get({ port: first, host: '127.0.0.1', path: '/twindesk/iosscreen', agent: false, headers: { 'x-twindesk-mirror': 'a'.repeat(32) } }, (res) => { const l = []; res.on('data', (d) => l.push(d)); res.on('end', () => ok(Buffer.concat(l))); res.on('error', no); }).on('error', no));
  const hosted = await over;
  let k = 0, frames = 0, sizes = 0;
  while (k + 12 <= got.length) { if (got[k] & 0x80) { sizes++; k += 12; continue; } const n = got.readUInt32BE(k + 8); if (n !== frames * 100) bad(`picture ${frames}: ${n} bytes`); frames++; k += 12 + n; }
  if (hosted || refused !== 403 || frames !== 300 || !sizes || k !== got.length) bad(`a guest asks: ${hosted}, ${refused}, ${frames} pictures, ${sizes} sizes, ${k} of ${got.length}`);
}

(async () => {
  for (scene = 1; scene <= Number(count); scene++) { trail = []; await (scene % 4 ? mesh() : ddi()); }
  cpp.end();
  await reals();
  fs.rmSync(dirs, { recursive: true, force: true });
  log(`iosmesh: ${count} scenes the same, and for real, ${steps} steps, ${total} things done (seed ${seed}): ${JSON.stringify(did)}`);
  process.exit(0);
})();
