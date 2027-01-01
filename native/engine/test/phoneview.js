// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phoneview.cpp (with apppanel, phonelock, phonekeys and phoneapps under it) against {linux,windows,mac}/phoneview.js and what's under
// those: made-up windows and sessions, everything that can happen to them in any order. What each window is asked and sent, what each
// session is told, and what the bridge and the phone hear has to be the same.
// node phoneview.js <program> [scenes] [seed] [linux|windows|mac]
'use strict';
const cp = require('child_process');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '../../..');
const [bin, count = '150', seed = '1', only = ''] = process.argv.slice(2);

const immediate = setImmediate;
let now = 1000000, ids = 0, timers = [];
Date.now = () => now;
const timer = (fn, ms, every) => { const t = { at: now + (ms || 0), id: ++ids, fn, every, unref() { return t; } }; timers.push(t); return t; };
global.setTimeout = (fn, ms) => timer(fn, ms);
global.setInterval = (fn, ms) => timer(fn, ms, ms);
global.setImmediate = (fn) => timer(fn, 0);
global.clearTimeout = global.clearInterval = (t) => { if (t) t.every = 0; timers = timers.filter((x) => x !== t); };
const settle = () => new Promise((r) => immediate(r));
const pass = async (ms) => {
  const to = now + ms;
  for (;;) {
    await settle();
    const t = timers.sort((a, b) => a.at - b.at || a.id - b.id)[0];
    if (!t || t.at > to) break;
    timers.shift(); now = t.at;
    const before = t.at;
    t.fn();
    if (t.every) { t.at = before + t.every; t.id = ++ids; timers.push(t); }
  }
  now = to;
};

let s = Number(seed) >>> 0;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const chance = (p) => r() < p;

let said = [];
const say = (...l) => { said.push(l); };
let env = {}, settings = {}, os = 'linux';

// ---- what the JavaScript stands on ----
const wins = [], shows = [];
class BrowserWindow extends EventEmitter {
  constructor(o) {
    super();
    this.o = o; this.n = wins.length; wins.push(this);
    this.at = { x: 100, y: 50, width: o.width, height: o.height + (o.useContentSize ? 28 : 0) };
    this.webContents = Object.assign(new EventEmitter(), { send: (ch, m) => say('win', this.n, 'send', ch.replace('phoneview:', ''), m) });
  }
  loadFile(f, { query: q }) { say('window', this.n, { kind: q.kind, title: this.o.title, titleKey: q.titleKey, titleName: q.titleName, width: this.o.width, height: this.o.height, inside: !!this.o.useContentSize, ...(this.app ? { app: this.app } : {}), ...('sink' in q ? { sink: q.sink } : {}), ...('controls' in q ? { controls: q.controls } : {}) }); }
  isDestroyed() { return !!this.dead; } isMinimized() { return !!this.min; } isVisible() { return !!this.vis; } isFocused() { return !!this.foc; }
  isMaximized() { return !!this.max; } isFullScreen() { return !!this.fil; } isAlwaysOnTop() { return !!this.tp; }
  getBounds() { return { ...this.at }; }
  getContentBounds() { return { x: this.at.x, y: this.at.y + 28, width: this.at.width, height: this.at.height - 28 }; }
  setBounds(b) { this.at = { ...b }; say('win', this.n, 'place', false, b.x, b.y, b.width, b.height); }
  setContentBounds(b) { this.at = { x: b.x, y: b.y - 28, width: b.width, height: b.height + 28 }; say('win', this.n, 'place', true, b.x, b.y, b.width, b.height); }
  setAspectRatio(q, more) { say('win', this.n, 'ratio', q, more ? more.height : 0); }
  show() { this.vis = true; say('win', this.n, 'show'); } hide() { this.vis = false; say('win', this.n, 'hide'); }
  focus() { this.foc = true; say('win', this.n, 'focus'); } restore() { this.min = false; say('win', this.n, 'restore'); }
  close() { say('win', this.n, 'close'); }
  setFullScreen(on) { this.fil = on; say('win', this.n, 'full', on); } setAlwaysOnTop(on) { this.tp = on; say('win', this.n, 'top', on); }
  setIcon() {} setAppDetails() {}
}
class Show extends EventEmitter {
  constructor(kind, opts, more = {}) { super(); Object.assign(this, { kind, opts, closed: false, log: [], n: shows.length, scid: `id${shows.length}`, videoStarted: false }, more); shows.push(this); }
  to(what, ...a) { say('show', this.n, what, ...a); }
  start() {
    const { id, ...o } = this.opts;
    say('start', this.n, this.kind, this.kind === 'adb' ? this.serial : null, plain(this.kind === 'usb' ? o : this.opts), this.relay || null, id || '');
    return new Promise((ok, no) => { this.ok = ok; this.no = no; if (this.closed) this.answer('closed'); });
  }
  answer(why) { const { ok, no } = this; if (!ok) return; this.failed = !!why; // nothing comes from it any more
    this.ok = this.no = null; if (why) no(new Error(why)); else ok(); }
  end(why, key) { if (this.closed) return; this.closed = true; this.emit('closed', why, key ? { messageKey: key } : undefined); this.answer('closed'); }
  stop() { this.end('stopped'); }
  touch(...a) { this.to('touch', ...a); } scroll(...a) { this.to('scroll', ...a); } key(...a) { this.to('key', ...a); } tap(k) { this.to('tap', k); }
  text(t) { this.to('text', t); } backOrScreenOn(a) { this.to('back', a); } simple(k) { this.to('simple', k); } setDisplayPower(on) { this.to('setDisplayPower', on); }
}
class Scrcpy extends Show {
  constructor(adb, serial, opts) { super('adb', { ...opts }, { adb, serial }); }
  get opus() { return !!this.opts.opus; }
  uhidCreate(id, v, p, name, d) { this.to('uhidCreate', id, v, p, name, d.length); } uhidInput(id, b) { this.to('uhidInput', id, [...b]); }
  setClipboard(t, paste) { this.to('setClipboard', t, paste); } setTorch(on) { this.to('setTorch', on); }
  zoomIn() { this.simple(19); } zoomOut() { this.simple(20); } resizeDisplay(w, h) { this.to('resizeDisplay', w, h); } startApp(a) { this.to('startApp', a); }
}
class Native extends Show { constructor(server, opts) { super('native', opts); } setClipboard(t, paste) { this.to('setClipboard', t, paste); } }
class Usb extends Show { constructor(opts) { super('usb', opts); } setClipboard(t, paste) { this.to('setClipboard', t, paste); } keyCode(c, d) { this.to('keyCode', c, d); } }
class Relay extends Show { constructor(relay) { super('relay', {}, { relay, os: relay.os || 'ios' }); } keyCode(c, d) { this.to('keyCode', c, d); } }

class Hevc extends EventEmitter { constructor() { super(); say('h264'); turned.push(this); } push() {} close() { this.gone = true; } }
const turned = [];
const shells = [], serials = [], fingers = [], lists = [];
const adb = { shell: (serial, l, o) => { say('shell', serial, l, (o || {}).timeout); return new Promise((ok) => shells.push({ l, ok })); } };
const electron = {
  app: Object.assign(new EventEmitter(), { getLocale: () => 'en', getPath: () => '/nowhere', getAppPath: () => '/app', isPackaged: true, focus() {} }),
  BrowserWindow, ipcMain: new EventEmitter(),
  screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: env.screen[0], height: env.screen[1] }, scaleFactor: env.screen[2] }), getDisplayMatching: () => ({ bounds: { x: env.display[0], y: env.display[1], width: env.display[2], height: env.display[3] } }) },
  shell: {}, clipboard: {}, nativeImage: {},
};
const real = Object.assign({}, ...['linux', 'windows', 'mac'].map((o) => ({ [o]: require(path.join(ROOT, o, 'scrcpy.js')) })));
const words = { create: () => ({ locale: 'en', t: (x, v) => `<${x}${v && v.name ? `|${v.name}` : ''}>` }), resolveLanguage: () => 'en' };
const fake = {
  electron: () => electron,
  'viewer-close.js': () => ({}), 'i18n.js': () => words, 'hevc-h264.js': () => ({ HevcToH264: Hevc }), 'imgsize.js': () => ({ PIXELS: {}, fromDataURL: () => null }), 'clipimage.js': () => ({}), storepkg: () => ({ launcher: () => 'x' }),
  'nativescreen.js': () => ({ NativeScreen: Native }), 'iosusb.js': () => ({ IosUsbScreen: Usb, list: () => { say('iphones'); return new Promise((ok) => lists.push(ok)); } }),
  dockstub: () => ({ DockStub: class { menu() {} stop() {} }, addToDock() {} }),
  'mirror-save.js': () => ({ MirrorSave: class { handle(id, m) { if (!m || m.t !== 'rail') return false; say('rail', id - base[os], m); return true; } closed(id) { say('gone', id - base[os]); } } }),
  'phonetray.js': () => ({ create: () => ({ handle() {}, close() {}, owns: (p) => p.includes('tray') }) }),
};
// A lock screen that only needs a swipe is opened before an app starts (#894), where the app has a display of its own.
require('./mended.js')('shared/appstart.js', ["  if (/@\\d+$/.test(app || '')) return startUserApp", `  if (adb && serial && displayIdOf(session.log) !== null) {
    const A = require('./devadb.js'), is = await A.lockState(adb, serial);
    if (!live()) return;
    if (is && is.locked && !is.secure) await A.unlock(adb, serial, {});
    if (!live()) return;
  }
  if (/@\\d+$/.test(app || '')) return startUserApp`]);
const load = Module._load;
let inside = false;
Module._load = function (id, parent, ...rest) {
  const from = parent && parent.filename ? parent.filename : '';
  if (/phoneview\.js$/.test(from) && !from.includes('test')) {
    const b = path.basename(id);
    if (b === 'scrcpy') return { ...real[path.basename(path.dirname(from))], Session: Scrcpy };
    if (fake[b]) return fake[b]();
    if (b === 'path' && !/windows.phoneview\.js$/.test(from)) return path.posix; // as on its own system
    inside = true;
  }
  if (id === 'electron') return electron;
  return load.call(this, id, parent, ...rest);
};
// sessionOpts as the bridge has it
const fs = require('fs');
const options = Object.fromEntries(['linux', 'windows', 'mac'].map((o) => {
  const t = fs.readFileSync(path.join(ROOT, o, 'phone-bridge.js'), 'utf8'), at = t.indexOf('  sessionOpts(kind');
  return [o, eval(`(function ${t.slice(at + 2, t.indexOf('\n  }', at) + 4)})`)];
}));
const Views = Object.fromEntries(['linux', 'windows', 'mac'].map((o) => [o, require(path.join(ROOT, o, 'phoneview.js')).PhoneViews]));
const open = BrowserWindow;
const base = { linux: 1, windows: 1, mac: 1 };
void inside; void open;

const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);
const plain = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));

const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let rest = '';
const lines = [], wakes = [];
child.stdout.on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const w = wakes.shift(); if (w) w(x); else lines.push(x); } });
child.on('close', (c, sig) => { if (c || sig || !over) console.log(`FAIL phoneview: the program ended: ${c} ${sig} (seed ${seed}, ${os}) at ${JSON.stringify(past[past.length - 1]).slice(0, 600)}`); process.exit(c || sig || !over ? 1 : 0); });
const line = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((w) => wakes.push(w)));

let steps = 0, things = 0, over = false, scene = 0;
const past = [];
let toldEnv = '', toldSettings = '';
async function step(op, fn) {
  const m = { op }, e = JSON.stringify(env), t = JSON.stringify(settings);
  if (e !== toldEnv || op[0] === 'new') m.env = env, toldEnv = e;
  if (t !== toldSettings || op[0] === 'new') m.settings = settings, toldSettings = t;
  child.stdin.write(`${JSON.stringify(m)}\n`);
  past.push(m);
  if (past.length > 14) past.shift();
  if (op[0] !== 'new') said = [];
  await fn();
  await pass(op[0] === 'pass' ? op[1] : 0);
  toldSettings = JSON.stringify(settings); // its own toggles
  const got = JSON.stringify(sorted(JSON.parse(await line()))), want = JSON.stringify(sorted(plain(said)));
  steps++; things += said.length;
  for (const y of said) if (y[0] === 'win' && y[3] === 'status' && y[4] && y[4].appFrame) wins[y[1]].appFrame = y[4].appFrame;
  if (got === want) return;
  const a = JSON.parse(want), b = JSON.parse(got), k = Math.max(0, a.findIndex((x, i) => JSON.stringify(x) !== JSON.stringify(b[i])));
  console.log(`FAIL phoneview: ${os}, scene ${scene}, step ${steps}, seed ${seed}: ${JSON.stringify(op).slice(0, 600)}\n  from ${k}\n  js  ${JSON.stringify(a.slice(k)).slice(0, 1500)}\n  c++ ${JSON.stringify(b.slice(k)).slice(0, 1500)}\n  env ${JSON.stringify(env).slice(0, 900)}\n  phone ${JSON.stringify(settings).slice(0, 500)}\n  before:\n${past.slice(0, -1).map((x) => `    ${JSON.stringify(x.op).slice(0, 220)}`).join('\n')}`);
  process.exit(1);
}

// ---- scenes ----
const APPS = [{ id: 'com.whatsapp', name: 'WhatsApp' }, { id: 'com.instagram.android', name: 'Instagram' }, { id: 'com.a.b', name: '' }, { id: 'org.x', name: 'X' }];
const KEYS = ['com.whatsapp', 'com.instagram.android', 'com.a.b', 'com.a.b@10', 'org.x', 'com.none', 'com.whatsapp@10', 'nodots'];
const NAMES = ['Pixel', 'My Phone', 'é 漢'];
let socks = 1, controls = 1;
const peer = (o) => ({ id: pick(['p1', 'p1', 'p2']), name: chance(0.9) ? pick(NAMES) : '', os: o || pick(['android', 'android', 'android', 'ios', 'windows']), transport: pick(['wifi', 'wifi', 'ble']), session: ++socks, up: chance(0.95) });
const bridgeOf = (ready) => ({ state: ready ? 'ready' : pick(['connecting', 'off', 'ready']), serial: ready ? pick(['S1', 'S1', 'S2']) : '', via: ready ? pick(['wifi', 'usb', 'wifi']) : '', native: chance(0.15), control: { n: ++controls, serial: 'S1', closed: false } });
const phoneOf = () => ({ info: { maker: pick(['Google', 'Xiaomi', 'POCO']), ...(chance(0.7) ? { display: pick([{ w: 1080, h: 2400 }, { w: 2560, h: 1600 }, { w: 720, h: 720 }]) } : {}), ...(chance(0.1) ? { platform: 'ipados' } : {}) }, apps: APPS.filter(() => chance(0.8)), users: chance(0.5) ? [{ id: 10, name: 'Work', kind: 'work', state: '' }] : [], profiles: [] });
const setting = () => {
  const ph = {};
  for (const k of ['enterSends', 'autoRotate', 'hover', 'panel', 'sound', 'direct', 'lowLatency', 'enterAll', 'arrowSwipe', 'uhid']) if (chance(0.35)) ph[k] = chance(0.5);
  if (chance(0.3)) ph.controls = pick(['side', 'top']);
  if (chance(0.3)) ph.bitrateMbps = pick([0, 4, 20]);
  if (chance(0.3)) ph.maxSize = pick([0, 1280]);
  if (chance(0.3)) ph.appDensity = pick([80, 125, 100, 0]);
  if (os === 'mac' && chance(0.5)) ph.keepPanelOff = chance(0.85);
  return { phone: ph, keys: chance(0.3) ? { swapCtrlCmd: chance(0.5) } : {}, ...(chance(0.2) ? { camera: { on: chance(0.6) } } : {}) };
};
const codes = ['Enter', 'NumpadEnter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyA', 'KeyQ', 'Digit1', 'Digit2', 'Quote', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'MetaLeft', 'AltRight', 'Space', 'Numpad5', 'F5', 'Lang1', 'Nope', 'CapsLock'];
const keyOf = () => ({ t: 'key', code: chance(0.98) ? pick(codes) : 5, down: chance(0.6), ...(chance(0.15) ? { repeat: true } : {}), key: pick(['a', 'A', 'é', '1', '!', '"', '@', 'Dead', 'Enter', 'ArrowUp', ' ', '€', '👍', undefined, 'q']), shift: chance(0.2), ctrl: chance(0.15), meta: chance(0.1), altGr: chance(0.1) });
const box = () => [pick([0, 100, 2, 1500]), pick([0, 50, 1, 700]), int(200, 1200), int(300, 1100)];
const near = (n) => n + pick([0, 0, 1, -2, 3, 30, -200, 5.5]);
function sayOf(w) {
  const x = r();
  if (x < 0.22) return keyOf();
  if (x < 0.32) return { t: 'touch', action: pick([0, 1, 2, 7, 10]), pointer: pick([-1, 0, 1, 12, -9, 1.7]), x: near(200), y: near(300), ...(chance(0.3) ? { actionButton: 1, buttons: 1 } : {}) };
  if (x < 0.35) return { t: 'scroll', x: near(200), y: near(300), hs: pick([0, 1, -0.5]), vs: pick([1, -1, undefined]) };
  if (x < 0.39) return { t: 'text', text: pick(['hi', 'é ɏ', 'ɐ', '한글', '漢', '', 'x'.repeat(1001), '\u00a0', 'a\nb', '👍', '\u007f']) };
  if (x < 0.58) return { t: 'nav', key: pick(['back', 'home', 'recents', 'power', 'volumeUp', 'volumeDown', 'mute', 'notifications', 'settings', 'rotate', 'screenPower', 'screenPower', 'screenPower', 'unlock', 'unlock', 'x']), ...(chance(0.7) ? { pin: pick(['1234', "a'b c", 'é', '%s', '', 'x'.repeat(65)]) } : {}), ...(chance(0.2) ? { finger: true } : {}) };
  if (x < 0.61) return { t: 'lockcheck' };
  if (x < 0.65) return { t: 'swipe', dir: pick(['up', 'down', 'left', 'right', 'x', 5]) };
  if (x < 0.7) return { t: 'resize', w: pick([int(51, 3000), 40]), h: int(45, 3000), ...(chance(0.7) ? { cw: int(100, 900), ch: int(100, 900) } : {}) };
  if (x < 0.76) return { t: 'toggle', what: pick(['enterSends', 'arrowSwipe', 'autoRotate', 'other']) };
  if (x < 0.79) return { t: pick(['pin', 'full', 'panel', 'sidePanel']) };
  if (x < 0.82) return pick([{ t: 'tray', a: 'open' }, { t: 'tray', a: 'list' }, { t: 'rail', x: 1 }]);
  if (x < 0.835) return { t: 'h264' };
  if (x < 0.84) return { t: 'resetVideo' };
  if (x < 0.95) return pick([{ t: 'cameraTorch', on: chance(0.5) }, { t: 'cameraZoomIn' }, { t: 'cameraZoomOut' }, { t: 'cameraSwitch' }, { t: 'camera', what: pick(['torch', 'zoomIn', 'zoomOut', 'flip', 'x']) }]);
  const frame = w.appFrame;
  return { t: 'appFrame', capture: frame && chance(0.9) ? frame : 'id0' };
}
let good = false; // a phone that does as it's told, so what comes after that is seen too
function answerTo(l) {
  const pick = (q) => (good && !chance(0.08) ? q[0] : q[int(0, q.length - 1)]);
  const code = chance(/dismiss-keyguard/.test(l) ? 0.2 : good ? 0.01 : 0.05) ? 1 : 0, lock = env.locked, pk = (l.split(' ').pop() || '').split('@')[0], yes = (x) => (x ? 'true' : 'false');
  let out = '';
  if (/grep -E/.test(l)) out = pick([`  showing=${yes(lock)}\n    secure=true\n`, `    mIsShowing=${yes(lock)}\n`, `showing=${yes(lock)}\n secure=false`, '', 'showingx=true\n']);
  else if (/dumpsys power/.test(l)) out = pick(['  mWakefulness=Awake\n', 'mWakefulness=Awake', 'mWakefulness=Asleep\n', ' mWakefulness=Dozing ', chance(0.8) ? 'mWakefulness=Awake\n' : 'mWakefulness=Awakened']);
  else if (/dumpsys window policy/.test(l)) out = chance(0.95) ? `x\n  KeyguardServiceDelegate\n    showing=${yes(lock)}\n    x` : pick(['', 'KeyguardServiceDelegateshowing=true', 'KeyguardServiceDelegate showing=truex']);
  else if (/dumpsys trust/.test(l)) out = good || chance(0.95) ? `Trust\n User "a" (id=10): deviceLocked=1\n User "b" (id=0, flags=0x4c13) (current): trusted=0, deviceLocked=${chance(good ? 0.97 : 0.85) ? 0 : 1}, strong\n` : pick(['', ' User (current): xdeviceLocked=0', 'User x (current): deviceLocked=0 deviceLocked=12']);
  else if (/dumpsys activity activities/.test(l)) out = pick([`Display #12 (activities)\n  * Hist ActivityRecord{1 u0 ${pk}/.Main t1}\n`, `Display #0 (x)\n ActivityRecord{1 u0 ${pk}/.M}\nDisplay #12 (y)\n none\n`, `Display #0 (x)\n\nDisplay #12 (y)\n ActivityRecord{1 u0 ${pk}/.M}\nDisplay #13 `, '']);
  else if (/sdk/.test(l)) out = pick(['34\n', '30', '', '31']);
  else if (/resolve-activity/.test(l)) out = pick([`${pk}/.Main\n`, `priority=0\n${pk}/.Main\n`, 'No activity found']);
  else if (/user-state/.test(l)) out = pick(['RUNNING_UNLOCKED', 'RUNNING_LOCKED']);
  else out = pick(['', 'Starting: Intent', 'Error type 3']);
  return { code, out, err: chance(good ? 0.01 : 0.05) ? 'Error: x' : '' };
}

async function play(o) {
  os = o;
  timers = []; wins.length = shows.length = shells.length = serials.length = fingers.length = lists.length = turned.length = 0;
  electron.ipcMain.removeAllListeners();
  const has = { gate: chance(0.3), noAdb: chance(0.4), cable: chance(0.6), usbScreen: chance(0.7), wayland: chance(0.3) };
  process.env.XDG_SESSION_TYPE = has.wayland ? 'wayland' : 'x11';
  env = { bridge: bridgeOf(chance(0.85)), peer: chance(0.9) ? peer() : null, phone: phoneOf(), screen: [1920, pick([1040, 700, 1400]), pick([1, 1.5, 2, 3])], display: [0, 0, 1920, 1080], cable: null, gate: true, noAdb: false, vcam: false, files: '2 files', finger: '', locked: false };
  settings = setting();
  good = chance(0.5);
  const ios = good && chance(0.25);
  if (good) {
    Object.assign(env, { bridge: { ...bridgeOf(true), serial: 'S1', native: false }, peer: { ...peer(ios ? 'ios' : 'android'), transport: 'wifi', up: true }, gate: true, locked: chance(0.4), finger: pick(['', 'touchid']) });
    if (ios) has.cable = chance(0.8), env.cable = pick([{ udid: 'u1', control: true }, { relay: { host: 'h1', id: 'p1', os: 'ios' } }, null]);
    if (os === 'mac' && chance(0.8)) settings.phone.keepPanelOff = true;
    if (chance(0.7)) settings.phone.enterSends = true;
  }
  const conns = new Map(), ctls = new Map();
  const bridge = Object.assign(new EventEmitter(), {
    adb, _tellPhone: () => say('tell'), _sound: () => say('sound'), waitSerial: (ms) => { say('waitSerial', ms); return new Promise((ok) => serials.push(ok)); }, getSettings: () => settings,
    sessionOpts: options[os],
  });
  Object.defineProperties(bridge, {
    serial: { get: () => env.bridge.serial || null }, state: { get: () => env.bridge.state }, via: { get: () => env.bridge.via || null }, mirrorVia: { get: () => (env.bridge.native ? 'native' : 'adb') },
    control: { get: () => { const { n } = env.bridge.control; if (!ctls.has(n)) ctls.set(n, { adb, get closed() { if (env.bridge.control.n === n) this.shut = env.bridge.control.closed; return !!this.shut; }, tap: (k) => say('control', n, 'tap', k), setDisplayPower: (on) => say('control', n, 'power', on) }); return Object.assign(ctls.get(n), { n, serial: env.bridge.control.serial }); } },
    finger: { get: () => ({ ready: !!env.finger, state: () => ({ kind: env.finger }), open: () => { say('finger'); return new Promise((ok) => fingers.push(ok)); } }) },
  });
  bridge.on('popup', (w, t) => say('popup', w, t));
  bridge.on('save', () => say('save', plain(settings.phone)));
  const server = Object.assign(new EventEmitter(), { sendToClient: (m) => say('send', m) });
  Object.defineProperty(server, 'current', { get: () => {
    const p = env.peer;
    if (!p) return null;
    if (!conns.has(p.session)) conns.set(p.session, { readyState: 1 });
    return { deviceId: p.id, name: p.name, os: p.os, transport: p.transport, authed: p.up, conn: conns.get(p.session) };
  } });
  const phone = {};
  for (const k of ['info', 'apps', 'users', 'profiles']) Object.defineProperty(phone, k, { get: () => env.phone[k] });
  said = [];
  const views = new Views[os]({ bridge, phone, getSettings: () => settings, server, fileSend: { sendBatch: (l) => { say('files', l); return env.files ? { name: env.files } : null; } } });
  views.on('change', () => say('change'));
  views.on('focus', () => say('focus'));
  views.vcam = { get ready() { return env.vcam; } };
  if (has.gate) views.gate = () => env.gate;
  if (has.noAdb) views.onNoAdb = (v) => { say('noAdb', plain(v)); return env.noAdb; };
  if (has.cable) views.cableFor = () => env.cable;
  if (has.usbScreen) views.onUsbScreen = (u) => say('usbScreen', u);
  views.makeRelay = (x) => new Relay(x);
  const inner = views._open;
  views._open = function (a) { const n = wins.length, load = BrowserWindow.prototype.loadFile; BrowserWindow.prototype.loadFile = function (...x) { if (a.kind === 'app') this.app = a.app; return load.apply(this, x); }; try { return inner.call(this, a); } finally { BrowserWindow.prototype.loadFile = load; void n; } };
  await step(['new', os, has], () => {});
  const id = (n) => base[os] + n;
  const event = async (n, e) => {
    const w = wins[n];
    await step(['event', n, e], () => {
      if (e === 'shown') w.emit('ready-to-show');
      else if (e === 'loaded') w.webContents.emit('did-finish-load');
      else if (e === 'close') { let no = false; w.emit('close', { preventDefault: () => { no = true; } }); if (no) say('prevented'); } else {
        if (e === 'closed') w.dead = true;
        w.emit(e);
      }
    });
  };
  const alive = () => wins.filter((w) => !w.dead);
  const message = (m) => step(['message', m], () => { server.emit(`t:${m.t}`, m); });
  const call = (name, ...a) => step([name, ...a], async () => { const v = views[name](...a); if (name === 'openCable') say(v); });
  const starts = async (x) => { if (x && x.ok) await step(['started', x.n, chance(x.opts.videoSource === 'camera' ? 0.4 : 0.93) ? '' : 'it broke'], () => { x.answer(past[past.length - 1].op[2]); }); };

  if (good && !ios && chance(0.2)) { // the other camera, which the phone doesn't let go of
    await call('openCamera', { show: true });
    const one = () => shows.find((q) => q.ok && q.opts.videoSource === 'camera');
    if (one()) {
      await starts(one());
      await call('openCamera', { facing: 'front' });
      for (let k = 0; k < 3; k++) { await step(['pass', 3300], () => {}); if (one()) await step(['started', one().n, 'Camera error'], () => { one().answer('Camera error'); }); }
      await step(['ask'], () => ask());
    }
  }
  if (good && !ios) await call('openApp', pick(KEYS), '');
  for (let k = 0; k < 130; k++) {
    if (good && chance(0.5)) { // on with it
      const v = shows.find((q) => !q.closed && !q.failed && (q.ok || !q.videoStarted)), f = alive().find((q) => q.appFrame);
      if (shells.length) { if (chance(0.03)) env = { ...env, locked: !env.locked }; const a = answerTo(shells[0].l); await step(['answer', a], () => { shells.shift().ok(a); }); }
      else if (v && v.ok) { if (v.opts.newDisplay && chance(0.95)) await step(['log', v.n, 'New display: 1x1/1 (id=12)'], () => { v.log.push('New display: 1x1/1 (id=12)'); }); await starts(v); }
      else if (v) { await step(['size', v.n, 1080, 2400], () => { v.emit('size', { width: 1080, height: 2400 }); }); await step(['pictured', v.n], () => { v.videoStarted = true; }); }
      else if (f) { const m = { t: 'appFrame', capture: f.appFrame }; f.appFrame = ''; await step(['said', f.n, m], () => { electron.ipcMain.emit('phoneview:in', { sender: f.webContents }, m); }); }
      else await step(['pass', pick([275, 280, 300, 500, 40])], () => {});
      continue;
    }
    const x = r(), l = alive(), w = l.length ? pick(l) : null, live = shows.filter((v) => !v.closed && !v.failed), v = live.length ? pick(live) : null;
    if (x < 0.03) {
      env = { ...env, ...pick([() => ({ bridge: bridgeOf(chance(0.8)) }), () => ({ peer: chance(0.8) ? peer() : null }), () => ({ phone: phoneOf() }), () => ({ gate: !env.gate }), () => ({ noAdb: !env.noAdb }), () => ({ vcam: !env.vcam }), () => ({ finger: pick(['', 'touchid']) }),
        () => ({ files: pick(['', 'a.txt']) }), () => ({ cable: pick([null, { udid: 'u1', control: true }, { udid: 'u2', control: false }, { relay: { host: 'h1', id: 'p1', os: pick(['ios', 'android']) } }]) }), () => ({ bridge: { ...env.bridge, control: { ...env.bridge.control, closed: true } } })])() };
      await step(['ask'], () => ask());
    } else if (x < 0.045) { settings = chance(0.5) ? setting() : { ...settings, phone: { ...settings.phone, ...(os === 'mac' ? { keepPanelOff: !settings.phone.keepPanelOff } : { controls: pick(['side', 'top']) }) } }; await (os === 'windows' ? call('applyControls') : os === 'mac' && chance(0.7) ? step(['panel'], () => views.panelPreferenceChanged()) : call('applyOpts')); }
    else if (x < 0.075) await step(['ask'], () => ask());
    else if (x < 0.09) await step(['bridged'], () => { bridge.emit('change'); });
    else if (x < 0.095) await step(['closed'], () => { server.emit('closed'); });
    else if (x < 0.12) await call('openScreen');
    else if (x < 0.16) await call('openApp', pick(KEYS), chance(0.3) ? 'Named' : '');
    else if (x < 0.185) await call('openCamera', { ...(chance(0.5) ? { facing: pick(['front', 'back', 'x']) } : {}), ...(chance(0.15) ? { quality: pick([1280, 1920, 3840, 5]) } : {}), ...(chance(0.2) ? { size: pick(['1280x720', '1x1', 'x', 5]) } : {}), ...(chance(0.4) ? { show: true } : {}), ...(chance(0.3) ? { do: pick(['torch', 'zoomIn', 'zoomOut', 'x']) } : {}) });
    else if (x < 0.2) await call('openNotified', pick(KEYS), pick(['', 'Chat']));
    else if (x < 0.21) await (os === 'mac' ? call('openIosScreen') : call('openRelay', pick([{ host: 'h1', id: 'p1', os: 'android', name: 'R' }, { host: 'h1', id: 'p2', os: 'ios' }, { id: 'x' }])));
    else if (x < 0.22) await call('openCable', 'p1', pick(['', 'Cabled']));
    else if (x < 0.225) await call('screenAct', pick(['rotate', 'screenPower', 'x']));
    else if (x < 0.255) await (chance(0.5) ? call('sound', chance(0.7)) : call('netSound', chance(0.7)));
    else if (x < 0.28) await call(pick(['mic', 'netMic']), chance(0.7), pick(['', 'cable']));
    else if (x < 0.3) await call(pick(['netAudio', 'netMicAudio']), { codec: pick(['pcm', 'opus', 5]), p: pick([['a', 5, 'b'], 'x', Array(25).fill('z')]) });
    else if (x < 0.34) await message(pick([{ t: 'phone.activeApp', pkg: pick([...KEYS, 5, 'x'.repeat(300)]) }, { t: 'phone.awake', unlocked: chance(0.6), waiting: chance(0.5) }, { t: 'phone.camera', open: pick([true, false]), facing: pick(['front', undefined]) }, { t: 'phone.mirror', open: pick([true, false, undefined]) }]));
    else if (x < 0.345) await call('closeAll');
    else if (x < 0.36 && turned.some((h) => !h.gone)) { const h = pick(turned.filter((y) => !y.gone)), why = pick(['missing', 'ffmpeg ended (1)']); await step(['turned', turned.indexOf(h), why], () => { h.gone = true; h.emit('closed', why); }); }
    else if (x < 0.42) await step(['pass', pick([5, 10, 45, 130, 310, 600, 1200, 2500, 70000])], () => {});
    else if (!w) continue;
    else if (x < 0.43) await step(['close', w.n], () => views.close(id(w.n)));
    else if (x < 0.46) { const q = pick([{ min: chance(0.5) }, { foc: chance(0.7) }, { foc: true }, { max: chance(0.4) }, { fil: chance(0.4) }, { vis: chance(0.5) }]); await step(['state', w.n, q], () => { Object.assign(w, q); }); }
    else if (x < 0.5) { const was = w.at, by = () => int(-6, 6), b = chance(0.5) ? box() : [was.x, was.y, was.width + by(), was.height + by()]; await step(['state', w.n, { box: b }], () => { w.at = { x: b[0], y: b[1], width: b[2], height: b[3] }; }); await event(w.n, os === 'linux' ? 'resize' : 'resized'); }
    else if (x < 0.56) { const e = pick(['shown', 'loaded', 'loaded', 'focus', 'blur', 'moved', 'minimize', 'restore', 'show', 'close', 'closed']); if (!(e === 'loaded' && w.done)) { if (e === 'loaded') w.done = true; await event(w.n, e); } }
    else if (x < 0.57) { const p = pick([['/a', '/tray/x', 'rel', 5, 'C:\\x', '\\\\s\\x'], [], 'x', ['/only']]); await step(['dropped', w.n, p], () => { electron.ipcMain.emit('phoneview:drop', { sender: w.webContents }, p); }); }
    else if (x < 0.77) {
      const m = plain(sayOf(w));
      await step(['said', w.n, m], () => { electron.ipcMain.emit('phoneview:in', { sender: w.webContents }, m); });
    } else if (shells.length && x < 0.86) {
      for (let q = int(1, 5); q > 0 && shells.length; q--) { if (chance(0.1)) env = { ...env, locked: !env.locked }; const { l: asked } = shells[0], a = answerTo(asked); await step(['answer', a], () => { shells.shift().ok(a); }); }
    } else if (serials.length && x < 0.89) { const a = pick(['', 'S1', 'S2']); if (a) env = { ...env, bridge: { ...env.bridge, serial: a } }; await step(['serial', a], () => { serials.shift()(a || null); }); }
    else if (fingers.length && x < 0.9) { const a = chance(0.5), why = pick(['', 'wrong', 'no']); await step(['fingered', a, why], () => { fingers.shift()({ ok: a, why }); }); }
    else if (lists.length && x < 0.9) { const a = pick([[], [{ id: 'u1', name: 'Phone', control: true }]]); await step(['iphones', a], () => { lists.shift()(a); }); }
    else if (!v) continue;
    else if (x < 0.95) {
      if (v.ok) { if (v.kind === 'adb' && v.opts.newDisplay && chance(0.95)) await step(['log', v.n, 'New display: 1x1/1 (id=12)'], () => { v.log.push('New display: 1x1/1 (id=12)'); }); await starts(v); }
      if (v.failed) continue;
      if (!v.closed && chance(0.8)) { const z = pick([[1080, 2400], [2400, 1080], [720, 1280], [500, 500], [1000, 1001]]); await step(['size', v.n, ...z], () => { v.emit('size', { width: z[0], height: z[1] }); }); }
      if (!v.closed && chance(0.6)) await step(['pictured', v.n], () => { v.videoStarted = true; });
    } else if (x < 0.965) await step(['waiting', v.n], () => { v.emit('waiting'); });
    else if (x < 0.97) { if (v.opts.opus) await step(['noOpus', v.n], () => { v.emit('audioCodec', 1); }); }
    else if (x < 0.985) { const why = pick(['the connection closed', 'Camera error', 'stopped']), key2 = chance(0.5) ? 'A key' : ''; await step(['end', v.n, why, key2], () => { v.end(why, key2); }); }
  }
  for (const w of alive()) { if (chance(0.5)) await step(['close', w.n], () => views.close(id(w.n))); await event(w.n, 'closed'); }
  await step(['pass', 200000], () => {});
  await step(['ask'], () => ask());
  base[os] += wins.length;

  function ask() {
    const anyAdb = [...views.views.values()].some((q) => !q.native && !q.net && !q.usb && !q.relay && q.kind !== 'netsound');
    said.push([views.list().map((q) => ({ ...q, id: q.id - base[os] })), views.focused, ['', 'left', 'right', 'top', 'bottom', 'none'].map((side) => views.blocksEdge(side)), views.cameraState(), views.nativeScreenSound, views.screenWithSound, [...views.views.values()].some((q) => q.usb === 'u1' && q.session && !q.session.closed), anyAdb]);
  }
}

(async () => {
  const log = console.log;
  console.log = (...a) => { if (/^(FAIL|phoneview:)/.test(String(a[0]))) log(...a); };
  for (scene = 0; scene < Number(count); scene++) await play(only || ['linux', 'windows', 'mac'][scene % 3]);
  log(`phoneview: ${count} scenes the same, ${steps} steps, ${things} things done (seed ${seed})`);
  over = true;
  child.stdin.end();
})().catch((e) => { process.stdout.write(`FAIL phoneview: ${e.stack}\n`); process.exit(1); });
