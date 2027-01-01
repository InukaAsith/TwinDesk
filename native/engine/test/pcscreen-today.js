// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's pcscreen.js and screen.js behind pcscreen.cpp's words. node pcscreen-today.js <x11|wayland>, a script on stdin.
'use strict';

const { EventEmitter } = require('events');
const path = require('path');
const Module = require('module');
const ROOT = path.join(__dirname, '../../..');
const wayland = process.argv[2] === 'wayland', windows = process.argv[2] === 'windows';
process.env.XDG_SESSION_TYPE = wayland ? 'wayland' : 'x11';
const real = { setImmediate };
const out = [];
const say = (...m) => out.push(JSON.stringify(m));

// The clock.
let now = 0, ids = 0;
const timers = new Map();
global.setTimeout = (fn, ms) => { timers.set(++ids, { at: now + (ms || 0), id: ids, fn }); return ids; };
global.clearTimeout = (id) => { timers.delete(id); };
const settle = () => new Promise((ok) => { let n = 0; const go = () => (++n > 30 ? ok() : real.setImmediate(go)); go(); });
async function pass(ms) {
  const end = now + ms;
  for (;;) {
    const t = [...timers.values()].sort((a, b) => a.at - b.at || a.id - b.id)[0];
    if (!t || t.at > end) break;
    now = t.at; timers.delete(t.id); t.fn(); await settle();
  }
  now = end;
}

// What's around them, as the script set it.
const e = { connected: false, transport: 'ip', os: 'win', allowed: true, slow: false, sources: [], sound: 'loop', extendFree: true, addMode: false, monitor: null, virtual: { installed: false, checked: true, kind: '' }, displays: [], channel: -1, size: [0, 0], apps: false,
  config: { monitor: '', extendSize: 'mac', mbps: 20, fps: 0, maxHeight: 0, sound: false, remote: true, input: true, steady: false } };
const waiting = [];
const later = (name, value) => { say('ask', name); return new Promise((ok) => (e.slow ? waiting.push(ok) : ok())).then(value); };
const screenApi = Object.assign(new EventEmitter(), {
  getAllDisplays: () => e.displays.map((d) => ({ id: d.id, label: d.label, internal: d.internal, bounds: { x: d.x, y: d.y, width: d.w, height: d.h, scale: d.scale }, size: { width: e.size[0], height: e.size[1] }, scaleFactor: d.scale, displayFrequency: d.hz })),
  getPrimaryDisplay() { return this.getAllDisplays()[e.displays.findIndex((d) => d.primary)]; },
  dipToScreenRect(_, b) { const k = b.scale || 1; return { x: Math.round(b.x * k), y: Math.round(b.y * k), width: Math.round(b.width * k), height: Math.round(b.height * k) }; },
  getDisplayMatching() { return { size: { width: e.size[0], height: e.size[1] } }; },
});
// Two parts hear of a new monitor, on their own: the sharer from its start, the viewer once it told its size.
const sizes = new Set(), on = screenApi.on;
screenApi.on = function (n, fn) { return sc ? sizes.add(fn) : on.call(this, n, fn); };
const power = new EventEmitter();
class BrowserWindow extends EventEmitter {
  // Its bounds are the window's own business (screen/linux/view.cpp): here it's as if maximized.
  setAspectRatio() { say('shape', this.streamSize.width, this.streamSize.height); }
  constructor() { super(); this.webContents = Object.assign(new EventEmitter(), { send() {} }); this.shown = false; this.min = false; say('window', 'made'); }
  loadFile() {} getBounds() { return {}; } getNormalBounds() { return {}; } isDestroyed() { return false; } isFullScreen() { return false; } isMaximized() { return true; }
  isVisible() { return this.shown; } isMinimized() { return this.min; } focus() {} setTitle(t) { say('title', t); }
  once(n, fn) { if (n === 'ready-to-show') this.first = fn; else super.once(n, fn); return this; }
  show() { this.shown = true; this.emit('show'); } hide() { this.shown = false; this.min = false; say('window', 'hidden'); this.emit('hide'); }
  restore() { this.min = false; this.emit('restore'); }
  close() { this.emit('close', { preventDefault() {} }); }
}
const electron = { app: { getLocale: () => 'en' }, ipcMain: new EventEmitter(), BrowserWindow, powerMonitor: power, screen: screenApi, desktopCapturer: { getSources: () => later('sources', () => e.sources.map((s) => ({ id: s.id, name: s.name, display_id: s.displayId }))) } };
const load = Module._load;
Module._load = function (n, ...r) {
  if (n === 'electron') return electron;
  if (n === './loopback') return { acquire: () => later('sound', () => { if (e.sound[0] === '!') throw new Error(e.sound.slice(1)); return e.sound; }), release: () => say('sound off') };
  if (n === './remote-input') return Input;
  if (windows && n === './encoder') return { StallWatch: class { feed() { return false; } }, fallBack: () => false };
  if (windows && n === './native-screen') return { mode: () => 'chromium' };
  if (n === '../shared/screen-place.js') return { set: (k, w, p) => say('place', p), drop() {} };
  return load.call(this, n, ...r);
};
class Input {
  constructor(o) { this.o = o; }
  get allowed() { return this.o.settings.pcScreen.input && this.o.inputAllowed(); }
  release() { say('release'); }
  handle(m) { const r = pc.sending.rect; say('input', m, [r.x, r.y, r.width, r.height]); }
}
Input.TYPES = ['in.move'];
console.log = (s) => { const x = /^\[pcscreen\] (\S+) for .*?: (not sending, .*)$/.exec(s); if (x) say('log', `${x[1]}: ${x[2]}`); };

const link = Object.assign(new EventEmitter(), { id: 'x', status: { get state() { return e.connected ? 'connected' : 'off'; } }, send: (m) => say('send', m), snapshot: () => ({ link: { macName: 'P' } }) });
Object.defineProperties(link, { current: { get: () => ({ transport: e.transport, name: 'P' }) }, peerOs: { get: () => e.os } });
const sender = Object.assign(new EventEmitter(), {
  n: 0,
  start(o) { say('start', o.sourceId, o.audioLabel || '', o.width, o.height, o.detailSource ? [o.detailSource.width, o.detailSource.height] : [0, 0], o.fps, o.mbps, o.steady); return ++this.n; },
  stop(s, tell) { say('stop', s, !!tell); },
});
const vdd = {
  get state() { return e.virtual; }, addMode(w, h) { say('addMode', w, h); return e.addMode; }, view: () => ({}),
  get mon() { return e.monitor; }, setOn: (on) => later(on ? 'on' : 'off', () => (on ? e.monitor : null)), setMode: (m, w, h) => { say('size', m.name, w, h); return later('sized', () => 0); }, find: () => later('find', () => e.monitor),
};
const settings = { get pcScreen() { return e.config; }, get monitor() { return { pacing: e.config.steady ? 'steady' : 'fast', volume: 1 }; }, windows: {}, ui: { language: 'en' } };
let pc, sc;
function make() {
  if (e.channel >= 0) link.ch = e.channel;
  const PcScreen = require(path.join(ROOT, windows ? 'windows/pcscreen.js' : 'linux/pcscreen.js'));
  pc = new PcScreen({ link, sender, settings, vdd, helper: { send() {} }, popup: (k, t) => say('popup', t), inputAllowed: () => e.allowed, needDriver: () => say('needDriver'), extendFree: () => e.extendFree, onChange: () => pc && pc.sendState() });
  const Screen = require(path.join(ROOT, 'linux/screen.js'));
  sc = new Screen({ link: watch, clip: { sendIfChanged() {}, request() {} }, settings, saveSettings() {}, onChange() {}, isQuitting: () => false, inputAllowed: () => true, selfId: e.self || '', multi: !!e.multi });
  sc.apps = { windows: { get length() { return e.apps ? 1 : 0; } }, opening: { size: 0 }, attach() {}, resend() {} };
}
// The two stand on links of their own: the same device, but what one hears isn't the other's.
const watch = Object.assign(new EventEmitter(), { status: link.status, send: (m) => say('send', m), snapshot: () => ({ link: { macName: 'P' } }) });
const ops = {
  set(o) { Object.assign(e, o.v); }, config(o) { Object.assign(e.config, o.v); },
  answer() { const f = waiting.shift(); if (f) f(); },
  pass: (o) => pass(o.ms),
  welcome() { e.connected = true; link.emit('welcome'); }, closed() { e.connected = false; link.emit('closed'); },
  transport: () => link.emit('transport'), displays: () => screenApi.emit('display-added'), watchDisplays: () => { for (const fn of sizes) fn(); }, awake: () => power.emit('resume'),
  mode: (o) => pc.setMode(o.mode), apply: () => pc.apply(), sizeExtend: () => pc.sizeExtend(), shutdown: () => pc.shutdown(), applyInput: () => pc.applyInput(), state: () => pc.sendState(),
  place(o) { pc.monitorId = o.monitor; pc.place = o.place; },
  message: (o) => link.emit(o.m.t, o.m),
  sender: (o) => { const s = pc.sending ? pc.sending.session + (o.other || 0) : 0; sender.emit('state', s, { status: o.status, error: o.error }); },
  stats: (o) => { if (pc.sending) sender.emit('stats', pc.sending.session + (o.other || 0), { fps: o.fps }); },
  watchWelcome() { e.connected = true; watch.emit('welcome'); }, watchClosed() { e.connected = false; watch.emit('closed'); }, watchMessage: (o) => watch.emit(o.m.t, o.m),
  open: () => sc.open(false), close: () => sc.close(), control: (o) => sc.control({ share: o.share, mode: o.mode }), policy: () => sc.policy(),
  watchStats: (o) => { if (sc.win) electron.ipcMain.emit('monitor-stats', { sender: sc.win.webContents }, o.st); },
  minimize() { if (sc.win && sc.win.shown && !sc.win.min) { sc.win.min = true; sc.win.emit('minimize'); } }, restore() { if (sc.win && sc.win.min) sc.win.restore(); },
};
(async () => {
  const lines = require('fs').readFileSync(0, 'utf8').split('\n').filter(Boolean);
  for (const l of lines) {
    const o = JSON.parse(l);
    if (!pc && o.op !== 'set' && o.op !== 'config') make();
    out.push(l);
    const r = ops[o.op](o);
    if (o.op === 'pass') await r;
    await settle();
    if (sc && sc.win && sc.win.first) { const f = sc.win.first; sc.win.first = null; f(); }
    await settle();
    if (!pc) continue;
    const v = pc.view(), w = sc.remote;
    say('view', { mode: v.mode, busy: v.busy, mac: v.mac, status: v.status, error: v.error, name: v.name, width: v.width, height: v.height, extendPx: v.extendPx, sending: v.sending, stats: v.stats, monitors: v.monitors },
      { state: sc.state.state, name: sc.state.name, width: sc.state.width, height: sc.state.height, audio: !!sc.state.audio, stats: sc.state.stats || null, remote: w, startedByUs: sc.startedByUs, wantStart: sc.wantStart, input: sc.macInput });
  }
  process.stdout.write(`${out.join('\n')}\n`, () => process.exit(0));
})();
