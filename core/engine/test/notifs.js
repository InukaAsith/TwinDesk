// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// notifs.cpp, notifpop.cpp, notifrules.cpp and notifylinux.cpp against {windows,linux,mac}/notifs.js, {windows,linux,mac}/mesh/notifs.js,
// shared/{notifacts,notifrules,notifpop,notif-guard,notificon,otp,linuxnotify}.js: made-up devices, phones and people, in any order. What's
// sent, shown, listed and copied has to be the same after every step.
// node notifs.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '../../..');
const [bin, count = '120', seed = '1'] = process.argv.slice(2);
if (process.platform !== 'win32') process.env.TZ = ['UTC', 'America/New_York', 'Asia/Colombo', 'Pacific/Auckland', 'America/St_Johns', 'Europe/London'][Number(seed) % 6];

const PLATFORM = process.platform;
const immediate = setImmediate, spawn = cp.spawn;
let now = 0, timerIds = 0, timers = [];
Date.now = () => now;
const RealDate = Date;
global.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(now); } };
global.Date.now = () => now;
global.setTimeout = (fn, ms) => { const t = { at: now + (ms || 0), id: ++timerIds, fn, unref() { return t; } }; timers.push(t); return t; };
global.clearTimeout = (t) => { timers = timers.filter((x) => x !== t); };
const settle = () => new Promise((r) => immediate(r));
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

let s = Number(seed) >>> 0;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const chance = (p) => r() < p;
const yes = () => chance(0.5);

let said = [], env = {}, changed = false, clip = '', sys = 'linux', watching = false;
const say = (...l) => { said.push(l); };
const plain = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);

// ---- the system, made up ----
let notes = [], wins = [], ipc = new Map();
const keepNote = (n, o, waits) => {
  const id = notes.push(n);
  const icon = o.icon && o.icon.url;
  const actions = (o.actions || []).map((a) => (typeof a === 'string' ? a : a.text));
  say('note', id, { title: o.title, ...(o.subtitle !== undefined ? { subtitle: o.subtitle } : {}), ...(o.toastXml ? {} : { body: o.body }), ...(icon ? { icon } : {}), ...(actions.length ? { actions } : {}), ...(o.hasReply ? { reply: true } : {}), ...(o.toastXml ? { toast: o.toastXml } : {}) }, waits);
  return id;
};
class Notification extends EventEmitter {
  static isSupported() { return env.supported; }
  constructor(o) { super(); this.o = o; }
  show() { this.id = keepNote(this, this.o, false); }
  close() { this.over = true; say('unnote', this.id); this.emit('close'); }
}
const linuxnotify = {
  show(o) {
    if (!o.actions.length || !env.buttons) return null;
    const h = { o, close() { h.over = true; say('unnote', h.id); o.onClose(); } };
    h.id = keepNote(h, o, true);
    return h;
  },
};
class BrowserWindow {
  constructor(o) {
    this.id = wins.push(this); this.on_ = {};
    this.j = { id: this.id, capsule: !!o.transparent, size: [o.width, o.height], shown: 0, focus: 0 };
    this.webContents = { send: (c, x) => { if (c === 'notifpop:state') this.j.state = plain(x); }, focus() {} };
  }
  isDestroyed() { return !!this.gone; }
  setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} setFocusable() {}
  loadFile() {}
  on(e, f) { this.on_[e] = f; }
  setBounds(b) { this.j.at = [b.x, b.y, b.width, b.height]; }
  showInactive() { this.j.shown++; }
  focus() { this.j.focus++; }
  close() { if (this.gone) return; this.gone = true; if (this.on_.closed) this.on_.closed(); }
}
const electron = {
  Notification, BrowserWindow,
  nativeImage: { createFromDataURL: (url) => ({ url, isEmpty: () => false }), createEmpty: () => ({ isEmpty: () => true }) },
  clipboard: { writeText: (t) => { clip = t; say('copy', t); }, readText: () => clip },
  nativeTheme: {}, app: { getLocale: () => 'en' },
  screen: { getPrimaryDisplay: () => ({ workArea: { x: env.area[0], y: env.area[1], width: env.area[2], height: env.area[3] } }) },
  ipcMain: { on: (c, f) => ipc.set(c, f), handle: (c, f) => ipc.set(c, f) },
};
const monitor = () => { // dbus-monitor
  const p = new EventEmitter();
  p.stdout = new EventEmitter(); p.stdin = new EventEmitter();
  p.stdin.end = () => { if (watching === p) watching = false; };
  watching = p;
  if (env.readable) immediate(() => p.emit('spawn')); else { watching = false; immediate(() => p.emit('error', new Error('no'))); }
  return p;
};
let progs = null; // the programs' part: linuxnotify.js itself, with programs made up
const load = Module._load;
Module._load = function (id, parent, ...rest) {
  if (id === 'electron') return electron;
  if (id === 'child_process') return progs ? { ...cp, spawn: progs.spawn, execFileSync: progs.exec } : { ...cp, spawn: monitor };
  if (/linuxnotify\.js$/.test(id) && !progs) return linuxnotify;
  return load.call(this, id, parent, ...rest);
};
const S = (f) => require(path.join(ROOT, 'shared', f));
const { Mesh } = S('mesh.js');
const { clean } = S('notifrules.js');
const { otpOf, isQuiet } = S('otp.js');
const CLASSES = {
  solo: { linux: require(path.join(ROOT, 'linux/notifs.js')), windows: require(path.join(ROOT, 'windows/notifs.js')), mac: require(path.join(ROOT, 'mac/notifs.js')).Notifs },
  mesh: { linux: require(path.join(ROOT, 'linux/mesh/notifs.js')), windows: require(path.join(ROOT, 'windows/mesh/notifs.js')), mac: require(path.join(ROOT, 'mac/mesh/notifs.js')).Notifs },
};

const child = spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let rest = '', over = false;
const lines = [], wakes = [], past = [];
child.stdout.setEncoding('utf8').on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const w = wakes.shift(); if (w) w(x); else lines.push(x); } });
child.on('close', (c, sig) => { if (c || sig || !over) console.log(`FAIL notifs: the program ended: ${c} ${sig} (seed ${seed}) at ${JSON.stringify(past[past.length - 1]).slice(0, 900)}`); process.exit(c || sig || !over ? 1 : 0); });
const line = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((w) => wakes.push(w)));

let steps = 0, things = 0, scene = 0, told = '', toldCfg = '', n = null, solo = false, cfg = {}, kind = '';
const kinds = {}, ANSWERS = new Set(['act', 'dismiss', 'reply', 'phone', 'quiet', 'code', 'clean', 'note2']);
async function step(op, fn, how = {}) {
  const m = { op }, e = JSON.stringify(env), c = JSON.stringify(cfg);
  if (e !== told || op[0] === 'new') m.env = env, told = e;
  if (c !== toldCfg || op[0] === 'new') m.settings = plain(cfg), toldCfg = c;
  child.stdin.write(`${JSON.stringify(m)}\n`);
  past.push(m);
  if (past.length > 14) past.shift();
  said = []; changed = false;
  const got = await fn();
  await pass(op[0] === 'pass' ? op[1] : 0);
  await settle(); await settle();
  toldCfg = JSON.stringify(cfg);
  const pops = wins.filter((w) => !w.gone).map((w) => w.j);
  const want = { said, got: ANSWERS.has(op[0]) && got !== undefined ? got : null, windows: pops, ...(n && !how.bare ? { view: typeof n.view === 'function' ? n.view() : n.view, changed, watching: !!watching } : {}) };
  const has = JSON.parse(await line());
  if (how.fix) how.fix(want, has);
  const W = sorted(plain(want)), G = sorted(has);
  for (const x of G.said || []) if (x[0] === 'note' && x[2].toast) delete x[2].body;
  steps++; things += said.length;
  for (const x of said) kinds[x[0]] = (kinds[x[0]] || 0) + 1;
  if (JSON.stringify(G) === JSON.stringify(W)) return got;
  const k = [...Object.keys(W), ...Object.keys(G)].find((x) => JSON.stringify(G[x]) !== JSON.stringify(W[x]));
  const cut = (x) => JSON.stringify(k === 'said' ? x.said.filter((y, i) => JSON.stringify(y) !== JSON.stringify((x === W ? G : W).said[i])) : k === 'view' ? Object.fromEntries(Object.entries(x[k]).filter(([q]) => JSON.stringify(W[k][q]) !== JSON.stringify(G[k][q]))) : x[k]).slice(0, 2200);
  console.log(`FAIL notifs: ${kind}, scene ${scene}, step ${steps}, seed ${seed}: ${JSON.stringify(op).slice(0, 1200)}\n  ${k}\n  js  ${cut(W)}\n  c++ ${cut(G)}\n  env ${JSON.stringify(env).slice(0, 700)}\n  settings ${JSON.stringify(cfg).slice(0, 700)}\n  before:\n${past.slice(0, -1).map((x) => `    ${JSON.stringify(x.op).slice(0, 260)}`).join('\n')}`);
  process.exit(1);
}

// ---- what comes ----
const APPS = ['com.whatsapp', 'com.whatsapp', 'com.mail', 'org.x', '7', '12', 'TwinDesk', 'é.app', '', 'a'.repeat(330)];
const NAMES = ['WhatsApp', 'Mail', 'X & <Y> "z" \'q\'', '', 'my TwinDesk', 'ünal', 'Zoë', 'n'.repeat(130)];
const png = (w, h) => { const b = Buffer.alloc(33); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4); b.writeUInt32BE(13, 8); b.write('IHDR', 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b[24] = int(0, 9); return b; };
const PICS = [
  () => png(64, 64), () => png(64, 64), () => png(1024, 1024), () => png(1025, 1024), () => png(0, 5), () => Buffer.from('short'),
  () => Buffer.from('GIF89a' + '\x40\x00\x40\x00' + ' '.repeat(20), 'latin1'), () => { const b = Buffer.alloc(60); b.write('BM'); b[14] = pick([12, 40]); b.writeInt32LE(pick([5, -5]), 18); b.writeInt32LE(pick([9, -9]), 22); return b; },
  () => { const b = Buffer.alloc(40); b.write('RIFF'); b.write('WEBP', 8); b.write(pick(['VP8 ', 'VP8L', 'VP8X', 'VPxx']), 12); for (let k = 21; k < 31; k++) b[k] = int(0, 3); return b; },
  () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xff, 0xe0, 0, int(0, 9), 1, 2, 3, 4, 5, 6, 7]), Buffer.from([0xff, pick([0xc0, 0xc4, 0xd3, 0xc2]), 0, 11, 8, 0, int(0, 5), 0, 9, 1, 1, 1]), Buffer.alloc(20)]),
];
const big = (n) => { const u = `data:image/png;base64,${png(9, 9).toString('base64')}`; return u + 'A'.repeat(n + int(-1, 1) - u.length); }; // at the most that's taken
const icon = () => (chance(0.06) ? pick([5, big(48000), 'data:image/png;base64,', 'data:image/svg+xml,x', 'http://x', 'data:image/png;base64,!!', `data:image/png;base64,${'A'.repeat(48000)}`, `data:image/gif;base64,${png(9, 9).toString('base64')}`]) : `data:image/png;base64,${pick(PICS)().toString('base64')}`);
const BITS = ['code', 'Code', 'CODE', 'OTP', 'otp', 'one-time', 'one time', 'passcode', 'verification', 'Verify', 'login', 'log-in', 'sign in', '2FA', 'PIN', 'token', 'authentication', 'confirmed', 'ĸ', 'ſecurity', 'toKen', 'код', 'КОДА', 'コード', '验证码', '認証', 'कोड', 'رمز', 'รหัส', 'කේතය', 'zip code', 'promo codes', 'error code', 'QR code', 'colour code',
  'is', 'was', 'your', 'the', 'Google', 'for', 'order', 'card ending in', 'account no.', 'ref', 'room', 'Rs.', '$', '€', 'USD', 'total', 'Straße', '👍', 'ı', 'balance'];
const NUMS = () => pick([() => String(int(1000, 9999)), () => String(int(100000, 999999)), () => `${int(100, 999)} ${int(100, 999)}`, () => `${int(1000, 9999)}-${int(10, 99)}`, () => `G-${int(100000, 999999)}`, () => String(int(1990, 2040)), () => String(int(0, 999999999)), () => `+44 7911 ${int(100000, 999999)}`, () => '2026-10-08', () => '12:3045', () => '12.50', () => '5500'])();
const JOIN = [' ', ' ', ' ', ' ', ': ', ':', '-', ' - ', ' –', ', ', '. ', '\n', '', '：', '  ', '/', '#', '%', '(', ') ', '"', '\u00a0'];
const codeText = () => { let t = ''; for (let k = int(1, 9); k; k--) t += (chance(0.35) ? NUMS() : pick(BITS)) + pick(JOIN); return t; };
const TEXTS = ['Hi', 'See you at 5', 'line one\nline two', '', '<b>&amp;</b>', '👍 ok', 'long '.repeat(160), 'Your code is 482913', 'Code: 1234 56'];
const near = () => `${pick(['Your code', 'OTP', 'card ending in', 'order no. 7 for', '$', 'total'])} ${'x'.repeat(int(8, 26))} ${int(1000, 9999)}`; // around how far is looked
const late = () => `${'filler '.repeat(pick([70, 140, 160]))}Your code is ${int(100000, 999999)}`;
const text = () => (chance(0.06) ? near() : chance(0.04) ? late() : chance(0.25) ? codeText() : pick(TEXTS));
const odd = (v) => (chance(0.03) ? pick([5, null, true, [], {}, undefined]) : v);
const at = () => pick([now, now - int(0, 99999), undefined, `${now - 5}`, 'x', now + 0.6, 0]);
const theirs = (k = {}) => ({
  t: 'notif', id: odd(pick(['1', '2', '3', '0|com.x|7|tag', 'live', 'i'.repeat(230), ''])), app: odd(pick(APPS)), appName: odd(pick(NAMES)), title: odd(text()), subtitle: odd(pick(['', '', 'sub', 's'.repeat(230)])), body: odd(text()), at: at(),
  ...(chance(0.4) ? { reply: pick([true, true, false, 1]) } : {}), ...(chance(0.4) ? { actions: pick([['Mark as read'], ['A', 'B'], ['', ' ', 'x'.repeat(50), 5, 'c', 'd', 'e'], 'x', []]) } : {}),
  ...(chance(0.4) ? { icon: String(icon()) } : {}), ...(chance(0.1) ? { held: pick([true, 1]) } : {}), ...(chance(0.15) ? { dnd: true } : {}),
  ...(chance(0.2) ? { pic: pick([icon(), big(400000), 'data:image/jpeg;base64,AAAA', 'data:image/webp;base64,', 'x']), avatar: pick([icon(), big(60000), `data:image/png;base64,${'A'.repeat(60000)}`]) } : {}),
  ...(chance(0.3) ? { id: pick(['live', 'live2']), live: pick([{ v: int(0, 9), max: 9 }, { v: int(0, 9), max: 9 }, { v: 9, max: 9, done: true }, { ind: true }, { v: '3.5', max: 7.5, done: 1 }, { v: 50, max: -4 }, [], null, 'x']) } : {}),
  ...k,
});
const mine = () => ({ id: odd(String(int(1, 99))), app: odd(pick(APPS)), appName: odd(pick(NAMES)), title: odd(text()), subtitle: pick(['', 'sub', undefined]), body: odd(text()), at: at(), ...(chance(0.5) ? { icon: icon() } : {}) });
const IDS = ['a1', 'b2', 'c3', 'far'];
const minute = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const hhmm = () => pick([minute(), minute(),'22:00', '07:00', '12:30', '00:00', '23:59', '24:00', '7:00', '', `${String(int(0, 23)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}`]);
const change = () => pick([
  () => ({ style: pick(['twindesk', 'twindesk', 'system', '', 'none', 'x', 5]) }), () => ({ look: pick(['card', 'capsule', 'x']), at: pick(['left', 'right', '', 'x']) }),
  () => ({ otpCopy: pick([true, false, 1]), followDnd: yes(), takeAll: yes() }), () => ({ quiet: pick([{ on: yes(), from: hhmm(), to: hhmm() }, { from: hhmm() }, {}, [], 'x']) }),
  () => ({ phoneApp: { app: pick(APPS), mode: pick(['quiet', 'hide', 'show', 'show']), name: pick(NAMES) } }), () => ({ phoneApp: pick([{}, 'x', null]) }),
  () => ({ fromApp: { from: pick([...IDS, 'f'.repeat(70), '']), app: pick(APPS), name: pick(NAMES), hide: pick([true, true, false]) } }), () => ({ fromApp: { from: pick(IDS), all: true } }),
])();

async function main1() {
  kind = `${solo ? 'one device' : 'several'}, ${sys}`;
  Object.defineProperty(process, 'platform', { value: { linux: 'linux', windows: 'win32', mac: 'darwin' }[sys] });
  timers = []; notes = []; wins = []; ipc = new Map(); clip = ''; watching = false;
  now = 1798000000000 + int(0, 86400000 * 300);
  cfg = { send: chance(0.85), receive: chance(0.85), muted: chance(0.06) ? Array.from({ length: int(498, 502) }, (_, k) => `m${k}`) : chance(0.3) ? [pick(APPS)] : [], hideText: chance(0.2), ...S('notifrules.js').saved({ style: pick(['twindesk', 'twindesk', 'system', '']) }) };
  if (chance(0.3)) cfg.fromApps = { [pick(IDS)]: { 'com.whatsapp': 'WhatsApp', 7: 'x', 'org.x': '' } }, cfg.takeAll = yes();
  env = { readable: chance(0.8), supported: chance(0.95), buttons: yes(), session: 's1', area: [0, 25, 1920, 1055], pairs: {}, deaf: [] };
  const consent = !solo && yes(), pairs = () => { for (const id of IDS) env.pairs[id] = { in: chance(0.8), out: chance(0.8) }; };
  pairs();
  const settings = { notifs: cfg, ui: {} };
  const onChange = () => { changed = true; }, onClick = (c) => say('click', c), save = () => say('save', cfg.muted);
  const helper = new EventEmitter();
  helper.running = true;
  helper.request = (_c, q) => { watching = q.on; return Promise.resolve({ readable: env.readable }); };
  let current = null; // one device: it
  const peers = []; // several: {id, name, mesh}
  const send = (id, m) => { say('send', id, plain(m)); return !env.deaf.includes(id); };
  const link = new EventEmitter(), bus = { on: (t, f) => link.on(t, f), onPeer: (e, f) => link.on(`peer:${e}`, f), connectedIds: () => peers.map((p) => p.id), send };
  Object.defineProperty(link, 'status', { get: () => ({ state: current ? 'connected' : 'off' }) });
  link.send = link.sendToClient = (m) => { if (current) send(current.id, m); };
  Object.defineProperty(link, 'current', { get: () => (current ? env.sessions[env.session] || (env.sessions[env.session] = current) : null) });
  Object.defineProperty(env, 'sessions', { value: {}, enumerable: false, writable: true });
  const mesh = new Mesh({ selfId: 'me' });
  const peerName = solo ? () => (current ? current.name : '') : (id) => (id === 'far' ? '' : `Old ${id}`);
  await step(['new', { at: now, os: sys, solo, consent, pops: true }], () => {
    const C = CLASSES[solo ? 'solo' : 'mesh'][sys];
    const get = { get: (id, f, d) => env.pairs[id] ? env.pairs[id][d] : false };
    if (solo) n = sys === 'mac' ? new C({ server: link, helper, getSettings: () => settings, saveSettings: save }) : new C({ link, helper, settings, save, selfIds: [], peerName, onChange, onClick });
    else n = new C({ bus, mesh, consent: consent ? get : null, settings, getSettings: () => settings, save, saveSettings: save, helper, selfIds: [], peerName, onChange, onClick, selfName: 'Me' });
    if (sys === 'mac') { n.on('change', onChange); n.on('click', onClick); }
    n.on('notif', (m) => say('web', m));
  });
  const word = (id, m) => step(['message', id, plain(m)], () => { if (solo) link.emit(sys === 'mac' ? `t:${m.t}` : m.t, plain(m)); else link.emit(m.t, plain(m), id); });
  const join = async (id) => {
    const p = { id, name: pick([`Phone ${id}`, `Phone ${id}`, '']), mesh: chance(0.8) };
    if (solo) { if (current) return; current = p; env.session = `s${int(1, 9999)}`; env.sessions = {}; } else {
      if (peers.some((x) => x.id === id)) return;
      peers.push(p); mesh.addPeer({ ...p, os: 'android', send: (m) => send(id, m) });
    }
    await step(['peers', plain(solo ? [p] : peers)], () => {});
    await step(['welcome', id], () => { if (!solo) link.emit('peer:welcome', id); else link.emit(sys === 'mac' ? 'client' : 'welcome', {}); });
    if (chance(0.85)) await word(id, { t: 'notif.policy', accept: chance(0.9) });
  };
  const leave = async (id) => {
    if (solo) current = null; else { peers.splice(peers.findIndex((x) => x.id === id), 1); mesh.removePeer(id); }
    await step(['peers', plain(peers)], () => {});
    await step(['closed', id], () => { if (!solo) link.emit('peer:closed', id); else link.emit('closed'); });
  };
  await join('a1');
  let num = 5;
  const list = () => n.history || [];
  const someId = () => (list().length && chance(0.9) ? pick(list()).id : pick(['1', '', 'x', 'a1\n1']));
  for (let k = int(60, 160); k; k--) {
    const on = solo ? (current ? [current] : []) : peers;
    const x = r(), who = on.length ? pick(on).id : 'a1';
    if (chance(0.02)) env.deaf = yes() ? [] : [pick(IDS)];
    if (chance(0.02)) env.buttons = yes();
    if (chance(0.01)) env.supported = !env.supported;
    if (chance(0.01)) env.readable = !env.readable;
    if (chance(0.01)) env.area = pick([[0, 0, 1280, 720], [-1920, 40, 1366, 700], [10, 20, 1001, 501]]);
    if (chance(0.02)) pairs();
    if (x < 0.02) await join(pick(IDS));
    else if (x < 0.035) { if (on.length) await leave(who); }
    else if (x < 0.36 && on.length) {
      const m = theirs();
      if (!solo && chance(0.6)) Object.assign(m, { o: chance(0.6) ? who : pick([...IDS, 'zz', 'me']), s: chance(0.1) ? num : ++num, d: pick([[who], IDS, []]), h: pick([0, 1, 8, 9]), on: pick(['Pixel', '', undefined]) });
      await word(who, m);
      if (chance(0.05)) { if (yes()) await step(['pass', pick([14500, 15000, 15500])], () => {}); await word(who, m); }
      if (chance(0.03)) for (let q = 0; q < 55; q++) await word(who, theirs({ id: `n${q}`, app: `app${q + int(0, 9)}`, title: `t${q}`, live: undefined }));
    } else if (x < 0.40 && on.length) await word(who, { t: 'notif.gone', id: odd(chance(0.8) && list().length ? (([h]) => (solo ? h.id : h.key))([pick(list())]) : pick(['1', '', 'x'])) });
    else if (x < 0.42 && on.length) await word(who, { t: 'notif.policy', accept: pick([true, true, false, 1]) });
    else if (x < 0.56) {
      const back = notes.length && chance(0.3) ? notes[notes.length - 1].o : null; // one shown here, read back
      const e = plain({ ...mine(), ...(back ? { title: back.title, body: `x ${String(back.body || '').split('\n').pop()}` } : {}) });
      if (on.length && chance(0.1)) { await step(['local', e], () => n._local(plain(e))); await word(who, { t: 'notif', id: `b${k}`, app: e.app, appName: 'B', title: e.title, body: e.body, at: now }); }
      for (let q = chance(0.05) ? 62 : chance(0.1) ? 2 : 1; q; q--) { const v = q > 2 ? { ...e, app: `local${q}` } : e; await step(['local', v], () => n._local(plain(v))); }
    } else if (x < 0.66 && notes.length) {
      const id = Math.max(1, notes.length - int(0, 4)), h = notes[id - 1], el = typeof h.emit === 'function';
      const w = pick(['closed', 'click', 'action', 'action', 'reply']), i = int(0, 3), t = pick(['ok', ' ', 'z'.repeat(5100)]);
      const acts = h.o.actions || [];
      if (h.over || (w === 'action' && !(i < acts.length)) || (w === 'reply' && !h.o.hasReply)) continue;
      if (!el && w !== 'closed') { // Linux' with buttons: its click ends it
        await step(['noted', id, { what: w, i }], () => { if (w === 'action') h.o.onAction(i); else h.o.onClick(); });
      } else await step(['noted', id, { what: w, i, text: t }], () => { if (el) { if (w === 'closed') h.emit('close'); else if (w === 'click') h.emit('click'); else if (w === 'action') h.emit('action', {}, i); else h.emit('reply', {}, t); } else { h.over = true; h.o.onClose(); } });
      if (w === 'closed') { h.over = true; if (el) h.removeAllListeners(); }
    } else if (x < 0.78) {
      const open = wins.filter((w) => !w.gone);
      if (!open.length) continue;
      const w = pick(open), e = { sender: w.webContents }, d = pick(['get', 'size', 'size', 'hover', 'typing', 'act', 'reply', 'copy', 'open', 'close', 'dismiss', 'shut']);
      if (d === 'shut') { await step(['shut', w.id], () => w.close()); continue; }
      const m = { do: d, h: pick([90, 33, 700, '120.5', 'x', 0]), on: yes(), i: int(0, 3), text: pick(['yes', '  ', 'q'.repeat(5100), '👍']) };
      await step(['pop', w.id, m], () => { const f = ipc.get(`notifpop:${d}`); if (d === 'get') w.j.state = plain(f(e)); else f(e, { size: m.h, hover: m.on, act: m.i, reply: m.text }[d]); });
    } else if (x < 0.84) {
      const d = pick(['act', 'act', 'dismiss', 'reply']), id = someId();
      if (d === 'act') { const i = pick([0, 0, 1, 2, -1, 1.5, '0', null]); await step(['act', id, i], () => n.act(id, i)); }
      else if (d === 'dismiss') await step(['dismiss', id], () => n.dismiss(id));
      else for (let q = chance(0.1) ? 22 : 1; q; q--) { const t = pick(['hello', ' \n', 'w'.repeat(5001)]); await step(['reply', id, t], () => n.reply(id, t)); }
    } else if (x < 0.9) {
      const p = plain(change());
      const o = await step(['clean', p, plain(cfg)], () => clean(p, plain(cfg)));
      if (chance(0.7)) {
        Object.assign(cfg, o);
        if (chance(0.3)) cfg[pick(['send', 'receive'])] = chance(0.8);
        if (cfg.style === 'none' && yes()) cfg.style = 'twindesk';
        if (cfg.quiet.on && chance(0.6)) cfg.quiet.on = false;
        await step(['apply'], () => n.applySettings());
      }
    } else if (x < 0.92) { const p = pick(APPS), m = yes(); await step(['mute', p, m], () => n.setMuted(p, m)); }
    else if (x < 0.93) { const w = yes(); await step(['want', w], () => n.want(w)); }
    else if (x < 0.96) { const m = plain({ ...theirs(), live: undefined, ...(env.supported ? {} : { icon: undefined }) }), f = pick(['Ann’s iPhone', '', 'p'.repeat(120)]); await step(['phone', m, f], () => n.showPhone(plain(m), f)); }
    else if (x < 0.965) await step(['clear'], () => n.clearHistory());
    else if (x < 0.97) { if (sys !== 'linux') await step(['up'], () => { helper.emit('ready'); }); }
    else if (x < 0.975) { const t = pick(['other', '482913']); await step(['clip', t], () => { clip = t; }); }
    else if (x < 0.98 || (clip && chance(0.02))) { const t = pick([clip, ` ${clip} `, 'x']); await step(['quiet', t], () => isQuiet(t)); }
    else await step(['pass', pick([1, 500, 4000, 7000, 15000, 30000, 60000, 121000, 301000, 3600000 * 5])], () => {});
    const c = said.find((e) => e[0] === 'copy');
    if (c && chance(0.3)) { await step(['pass', pick([119000, 121000, 299000, 301000])], () => {}); await step(['quiet', c[1]], () => isQuiet(c[1])); }
    if (chance(0.3)) await step(['pass', int(1, 3000)], () => {});
  }
  n = null;
  // The codes' memory is one for the whole program there.
  await pass(400000);
  isQuiet('');
}

// Linux' two programs. The JavaScript's dbus-monitor is there until it's told to stop; ours is asked for again after a while when it ends.
async function programs() {
  kind = 'programs';
  Object.defineProperty(process, 'platform', { value: 'linux' });
  timers = []; wins = []; n = null; env = {}; cfg = {};
  now = 1798000000000 + int(0, 1e9);
  let next = 0;
  const all = new Map(), can = chance(0.8);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-notif-'));
  progs = {
    exec: () => (can ? 'x --action=y' : 'old'),
    spawn: (c, a) => {
      const p = new EventEmitter(), id = ++next;
      p.id = id; p.stdout = new EventEmitter(); p.stdin = new EventEmitter(); p.stdin.end = () => { all.delete(id); say('off', id); }; p.kill = () => say('kill', id);
      say('run', id, c === 'sh' ? 'watch' : [c, ...a], c === 'sh');
      all.set(id, p);
      return p;
    },
  };
  delete require.cache[path.join(ROOT, 'shared/linuxnotify.js')];
  delete require.cache[path.join(ROOT, 'linux/notifs.js')];
  const L = S('linuxnotify.js'), Lone = require(path.join(ROOT, 'linux/notifs.js'));
  const w = Object.create(Lone.prototype);
  Object.assign(w, { mon: null, webWant: false, settings: { notifs: {} }, link: { status: {} }, readable: null, onChange() {}, _readable: (v) => say('readable', v), _local: (e) => say('said', plain(e)) });
  // An icon is in our own folder there, and TwinDesk's own when there's none.
  const fix = (_w, h) => { for (const l of [_w.said, h.said]) for (const e of l) if (e[0] === 'run' && Array.isArray(e[2])) e[2] = e[2].map((a) => (a.startsWith('--icon=') ? '--icon=' : a)); };
  const opt = { bare: true, fix };
  await step(['programs', { at: now, dir }], () => {}, { bare: true, fix: (_w, h) => { h.said = []; } });
  const notesOf = new Map();
  let ids = 0, asked = false;
  const MSG = () => {
    const str = (t) => `   string "${t}"`;
    const o = [`${pick(['method call', 'method call', 'method call', 'signal', 'error'])} time=1 sender=:1.5 -> destination=:1.6 serial=7 path=/x; interface=org.freedesktop.Notifications; member=${pick(['Notify', 'Notify', 'Notify', 'Notify', 'Close'])}`,
      str(pick(['Mail', 'Mail', 'TwinDesk', 'electron', 'macShare x', '', 'é'])), '   uint32 0', str(''), str(pick(['Title', 'a "quoted" one', 'two\nlines', 'x\n    four', ''])), str(pick(['Body', 'b\n\nc', 'z\n   three', '👍'])), '   array [', '      string "default"', '      string "Open"', '   ]', '   array [', '      dict entry(', '         string "urgency"', '         variant             byte 1', '      )', '   ]', '   int32 -1'];
    if (chance(0.1)) o.length = int(1, o.length);
    return o.join('\n') + '\n';
  };
  let mon = 0;
  const many = chance(0.3); // more than can wait at once
  for (let k = many ? 70 : int(30, 90); k; k--) {
    const x = many ? (chance(0.9) ? 0.6 : 0.95) : r();
    if (x < 0.12) {
      const v = chance(0.75);
      await step(['want2', v], () => { w.webWant = v; const had = w.mon; w._watch(); if (w.mon && w.mon !== had) { mon = w.mon.id; w.mon.emit('spawn'); } if (!v) clearTimeout(w.flush); }, opt);
    } else if (x < 0.5) {
      if (!w.mon) continue;
      let t = Buffer.from(Array.from({ length: int(1, 3) }, MSG).join(''));
      while (t.length) { // in pieces, between letters: today's joins texts
        let c = chance(0.6) ? t.length : int(1, t.length);
        while (c < t.length && (t[c] & 0xc0) === 0x80) c++;
        const b = t.subarray(0, c); t = t.subarray(c);
        await step(['out', mon, b.toString('base64')], () => { w.mon.stdout.emit('data', b.toString()); }, opt);
        if (chance(0.3)) await step(['pass', pick([50, 119, 121])], () => {}, opt);
      }
    } else if (x < 0.54) {
      if (!w.mon) continue;
      const code = pick([127, 0, 1]);
      if (code !== 127) await step(['pass', 60000], () => {}, opt);
      if (code !== 127 && yes()) { const t = MSG(); await step(['out', mon, Buffer.from(t).toString('base64')], () => { w.mon.stdout.emit('data', t); }, opt); }
      await step(['done', mon, code], () => { const p = w.mon; clearTimeout(w.flush); p.emit('exit', code); say('off', mon); }, { bare: true, fix: (a, h) => { for (const l of [a, h]) l.said.sort((p, q) => String(p[0]).localeCompare(q[0])); fix(a, h); } });
      if (code !== 127) await step(['pass', 5000], async () => { await pass(5000); now -= 5000; if (w.mon) { mon = w.mon.id; w.mon.emit('spawn'); } }, { bare: true, fix: (a, h) => { fix(a, h); } });
    } else if (x < 0.72) {
      const id = ++ids, actions = pick([[], ['Mark as read'], ['Copy 1234', 'a\r\nb\n\nc', 'x'.repeat(60)], ['1', '2', '3', '4', '5']]);
      const note = { title: pick(['T', '', 't'.repeat(230)]), body: pick(['B', '', 'b'.repeat(1100), '-x']), actions, ...(yes() ? { icon: `data:image/png;base64,${png(5, 5).toString('base64')}` } : {}) };
      const make = () => {
        const h = L.show({ ...note, icon: note.icon ? { toPNG: () => Buffer.from(note.icon.slice(22), 'base64') } : 'own.png', onAction: (i) => say('noted', id, { what: 'action', i }), onClick: () => say('noted', id, { what: 'click' }), onClose: () => { say('noted', id, { what: 'closed' }); } });
        if (h) notesOf.set(id, { h, p: next }); else say('plain', id, false);
        return !!h;
      };
      if (actions.length && !asked) { // ours finds out first whether it can
        asked = true;
        const n2 = ++next;
        await step(['note2', id, note], () => { say('run', n2, ['notify-send', '--help'], false); return true; }, opt);
        const more = yes() ? id : 0;
        if (more) await step(['out', n2, Buffer.from('x --act').toString('base64')], () => {}, opt);
        await step(['out', n2, Buffer.from(can ? `${more ? '' : 'x --act'}ion=y` : 'old').toString('base64')], () => {}, opt);
        await step(['done', n2, 0], () => { say('off', n2); make(); }, opt);
      } else await step(['note2', id, note], make, opt);
    } else if (x < 0.86) {
      const l = [...notesOf];
      if (!l.length) continue;
      const [id, { p }] = pick(l), t = pick(['a0\n', 'a1\n', 'default\n', '', 'x\na2\n', 'a12\n', '7\n']);
      const q = all.get(p);
      if (t) await step(['out', p, Buffer.from(t).toString('base64')], () => { q.stdout.emit('data', t); }, opt);
      notesOf.delete(id);
      await step(['done', p, 0], () => { q.emit('close', 0); say('off', p); }, { bare: true, fix: (a, h) => { for (const y of [a, h]) y.said = [...y.said.filter((e) => e[0] !== 'off'), ...y.said.filter((e) => e[0] === 'off')]; } });
    } else if (x < 0.9) {
      const l = [...notesOf];
      if (!l.length) { await step(['unnote2', 9999], () => say('unplain', 9999), opt); continue; }
      const [id, { p }] = pick(l);
      notesOf.delete(id);
      await step(['unnote2', id], () => { const q = all.get(p); q.kill = () => {}; notesOf.delete(id); q.emit('close', 0); said = said.filter((e) => e[0] !== 'noted'); say('off', p); }, opt);
    } else await step(['pass', pick([10, 121, 3000, 3600000])], () => {}, opt);
  }
  progs = null;
  fs.rmSync(dir, { recursive: true, force: true });
}

// The same two with real programs, scripts of ours: what they were told, what came of it, and that they ended.
async function real() {
  if (PLATFORM === 'win32') return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-notif-'));
  const script = (name, text) => fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  script('dbus-monitor', `echo "$$ $*" > ${dir}/mon\nprintf 'method call time=1 member=Notify\\n   string "Mail"\\n   uint32 0\\n   string ""\\n   string "Hi"\\n   string "two\\nlines"\\n'\nexec sleep 60`);
  script('notify-send', `if [ "$1" = --help ]; then echo "  -A, --action=x"; exit; fi\nl=$(for a; do printf '%s|' "$a"; done)\nprintf '%s\\n' "$l" >> ${dir}/sent\ncase "$*" in *stays*) echo $$ > ${dir}/stays; exec sleep 60;; esac\necho a1`);
  const got = cp.spawnSync(bin, ['real', dir], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, timeout: 20000 });
  const read = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch (_) { return ''; } };
  const lives = (p) => { try { process.kill(Number(p), 0); return !/^State:\s*Z/m.test(fs.readFileSync(`/proc/${Number(p)}/status`, 'utf8')); } catch (_) { return false; } };
  const icons = fs.readdirSync(path.join(dir, 'icons'));
  const want = [['noted', 1, { what: 'action', i: 1 }], ['noted', 1, { what: 'closed' }], ['readable', true], ['said', 'Mail', 'Hi', 'two\nlines']].map((x) => JSON.stringify(x)).sort().join('\n');
  const bad = got.status !== 0 ? `ended with ${got.status} ${got.stderr}` : got.stdout.trim().split('\n').sort().join('\n') !== want ? `said ${got.stdout}`
    : !read('mon').includes("--session type='method_call',interface='org.freedesktop.Notifications',member='Notify'") ? `dbus-monitor was told ${read('mon')}`
      : !read('sent').split('\n').includes(`--app-name=TwinDesk|--wait|--icon=${dir}/icons/${icons[0]}|--action=a0=One|--action=a1=Two|--action=default=Open|--|-T|B $HOME|`) || fs.readFileSync(path.join(dir, 'icons', icons[0]), 'utf8') !== 'ABC' ? `notify-send was told ${read('sent')}`
        : lives(read('mon').split(' ')[0]) || lives(read('stays')) ? 'a program went on' : '';
  fs.rmSync(dir, { recursive: true, force: true });
  if (!bad) return;
  console.log(`FAIL notifs: real programs: ${bad}`);
  process.exit(1);
}

(async () => {
  for (scene = 1; scene <= Number(count); scene++) {
    past.length = 0;
    if (scene % 7 === 0) { await programs(); continue; }
    solo = scene % 2 === 0; sys = ['linux', 'windows', 'mac'][scene % 3];
    await main1();
    for (let k = 0; k < 40; k++) { const t = codeText(); await step(['code', t], () => { const c = otpOf(t); if (c) kinds.code = (kinds.code || 0) + 1; return c; }, { bare: true, fix: (a, h) => { a.windows = h.windows = []; delete h.view; delete h.changed; delete h.watching; } }); }
  }
  await real();
  over = true;
  console.log(`notifs: ${count} scenes the same, ${steps} steps, ${things} things done (seed ${seed}): ${JSON.stringify(kinds)}`);
  child.stdin.end();
})();
