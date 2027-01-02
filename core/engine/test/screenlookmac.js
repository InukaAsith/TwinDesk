// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// screenlook.cpp, a Mac's, against what a Mac's window says over its picture: mac/pcview.js with mac/pcview-renderer.js in a page
// that only keeps what's put in it. node screenlookmac.js <program> [scripts] [seed]
'use strict';
const path = require('path'), vm = require('vm'), fs = require('fs'), { EventEmitter } = require('events');
const count = Number(process.argv[3]) || 300, seed = Number(process.argv[4]) || 1;
const T = require('./pretend.js')(seed), { r, int, pick, quiet } = T, yes = (p = 0.5) => r() < p, J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
const ROOT = path.join(__dirname, '../../..'), html = fs.readFileSync(path.join(ROOT, 'mac/pcview.html'), 'utf8');
const LANGS = fs.readdirSync(path.join(ROOT, 'shared/lang')).filter((f) => /^[a-zA-Z-]+\.js$/.test(f) && f !== 'pick.js').map((f) => f.slice(0, -3));
const code = {}, script = (f) => code[f] || (code[f] = new vm.Script(fs.readFileSync(path.join(ROOT, f), 'utf8'), { filename: f }));
const lines = [], want = [], seen = {};

const ipcMain = new EventEmitter(), area = { x: 0, y: 0, width: 1440, height: 900 }, display = { id: 1, size: area, workArea: area, bounds: area };
ipcMain.setMaxListeners(0);
let page = null, lang = 'en';
class Win extends EventEmitter {
  constructor() { super(); this.webContents = Object.assign(new EventEmitter(), { send: (ch, m) => ch === 'pcview' && page && page.hear(J(m)) }); this.pin = false; }
  isDestroyed() { return !!this.gone; } destroy() { this.gone = true; page = null; this.emit('closed'); } close() { this.destroy(); }
  isMinimized() { return false; } isFullScreen() { return false; } isFocused() { return true; } isAlwaysOnTop() { return this.pin; } setAlwaysOnTop(v) { this.pin = v; }
  getBounds() { return area; }
  loadFile() { page = new Page(this); }
}
for (const k of ['show', 'focus', 'center', 'setAspectRatio', 'setContentSize', 'setFullScreen', 'setBounds']) Win.prototype[k] = () => {};
const electron = { app: { getLocale: () => lang }, BrowserWindow: Win, ipcMain, screen: Object.assign(new EventEmitter(), { getPrimaryDisplay: () => display, getDisplayMatching: () => display, getAllDisplays: () => [display] }) };
electron.screen.setMaxListeners(0);
T.stand({ electron, './viewer-keys': { attachKeys: () => ({ release() {} }) } });
const { PcView } = require(path.join(ROOT, 'mac/pcview.js'));

class El {
  constructor(id, cls = '', text = '') { Object.assign(this, { id, textContent: text, dataset: {}, hidden: false, disabled: false, style: {}, on: {}, attrs: {}, srcObject: null }); const c = new Set(cls.split(' ').filter(Boolean)); this.cls = c; this.classList = { add: (x) => c.add(x), remove: (x) => c.delete(x), contains: (x) => c.has(x), toggle: (x, v = !c.has(x)) => (v ? c.add(x) : c.delete(x), v) }; }
  addEventListener(t, f) { (this.on[t] = this.on[t] || []).push(f); } say(t, e = {}) { for (const f of this.on[t] || []) f(e); }
  setAttribute(k, v) { this.attrs[k] = v; } removeAttribute(k) { delete this.attrs[k]; } hasAttribute(k) { return k in this.attrs; } getAttribute(k) { return this.attrs[k]; }
  querySelectorAll() { return []; } querySelector() { return new El(''); } play() { return Promise.resolve(); } matches() { return false; } contains() { return false; }
}
class Page {
  constructor(win) {
    const els = (this.els = {}), sender = win.webContents, me = this;
    for (const m of html.matchAll(/<(\w+)([^>]*\bid="([^"]+)"[^>]*)>([^<]*)/g)) { const e = (els[m[3]] = new El(m[3], (/class="([^"]*)"/.exec(m[2]) || [])[1], m[4])), key = /data-i18n="([^"]*)"/.exec(m[2]); if (key) e.attrs['data-i18n'] = key[1]; }
    const all = () => Object.values(els).filter((e) => 'data-i18n' in e.attrs);
    const document = Object.assign(new El('document'), { getElementById: (id) => els[id], documentElement: new El('html'), body: new El('body'), querySelectorAll: all, querySelector: () => new El('title') }), w = new El('window');
    const g = { document, console: { log() {}, warn() {}, error() {} }, location: { search: '?language=' + lang + '&title=x' }, URLSearchParams, Map, Set, Promise, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, performance: { now: () => 0 },
      addEventListener: (t, f) => w.addEventListener(t, f), HTMLVideoElement: class { requestVideoFrameCallback() {} }, FrameGen: class { start() {} stop() {} }, MediaStream: class { addTrack() {} }, RTCRtpReceiver: {},
      RTCPeerConnection: class {
        constructor() { me.pc = this; this.connectionState = 'new'; this.localDescription = { sdp: '' }; }
        setRemoteDescription() { return me.bad ? Promise.reject(new Error(me.bad)) : Promise.resolve(); } getTransceivers() { return []; } createAnswer() { return Promise.resolve({}); } setLocalDescription() { return Promise.resolve(); } addIceCandidate() { return Promise.resolve(); } close() {}
      },
      pcview: { on: (f) => { this.hear = f; }, send: (m) => ipcMain.emit('pcview:out', { sender }, m), state: (s) => ipcMain.emit('pcview:state', { sender }, s), ctl: (m) => ipcMain.emit('pcview:ctl', { sender }, m), ready: () => { this.ready = true; } } };
    g.window = g.self = g.globalThis = g;
    const ctx = vm.createContext(g);
    for (const f of ['shared/lang/en.js', ...(lang === 'en' ? [] : [`shared/lang/${lang}.js`]), 'shared/i18n.js', 'shared/player-i18n.js', 'shared/protocol.js', 'shared/viewer-pen.js', 'mac/pcview-renderer.js']) script(f).runInContext(ctx);
    this.t = (k, v) => g.PlayerI18n.t(k, v);
    this.sender = sender;
  }
}

let view = null, server = null, settings = null, session = 0;
const DO = {
  new(l) {
    lang = l;
    for (const c of ['pcview:out', 'pcview:state', 'pcview:ctl', 'pcview:ready']) ipcMain.removeAllListeners(c);
    page = null; session = 0;
    server = Object.assign(new EventEmitter(), { current: null, sendToClient() {} });
    settings = { ui: { language: l }, receive: { input: true, framegen: false, bar: 'top' }, sharing: { pace: 'fast' }, audio: { volume: 1 } };
    view = new PcView({ server, getSettings: () => settings, saveSettings() {} });
  },
  join(name) { server.current = { name }; server.emit('client'); },
  gone() { server.current = null; server.emit('closed'); session = 0; },
  remote: (x) => server.emit('t:screen.state', x),
  opened() { const had = view.isOpen; view.show(); if (!had) ipcMain.emit('pcview:ready', { sender: page.sender }); },
  offer() { page.bad = ''; server.emit('t:rtc2.offer', { session: ++session, sdp: '', kind: 'screen' }); },
  failed(e) { page.bad = e; server.emit('t:rtc2.offer', { session: ++session, sdp: '', kind: 'screen' }); },
  // Different on purpose: a line that's back after a picture takes "Reconnecting…" away; today's waits for the next `playing`.
  line(s) { page.pc.connectionState = s; page.pc.onconnectionstatechange(); if (s === 'connected' && page.seen === page.pc) page.els.video.say('playing'); },
  picture: () => { page.els.video.say('playing'); page.seen = page.pc; },
  stop: () => { server.emit('t:rtc2.stop', { session }); session = 0; },
  pacing(x) { Object.assign(settings.receive, x); view.applySettings(); },
};
const shown = () => {
  if (!page) return null;
  const e = page.els, t = page.t, wait = e.overlay.cls.has('hidden') ? null : { text: e.overlay.textContent, close: t('Close') }, buttons = [];
  let lines = 0;
  for (const m of html.slice(html.indexOf('<div id="bar"')).matchAll(/<button id="b-(\w+)"[^>]*>([^<]*)|<span class="sep">/g)) {
    if (!m[1]) { buttons.push(null); lines++; continue; }
    const b = e['b-' + m[1]];
    if (!b.hidden) buttons.push({ id: m[1], text: t(m[2]), on: b.cls.has('on'), off: b.disabled });
  }
  if (lines !== 2) throw new Error('the lines of the bar');
  return { wait, bar: { side: e.bar.dataset.side || 'top', buttons, hide: t('Hide bar') }, framegen: e['b-fg'].cls.has('on'), mac: true };
};
let live = false;
async function ask(op, ...a) {
  await DO[op](...a); await quiet();
  if (op === 'offer' || op === 'failed') live = op === 'offer'; else if (['stop', 'gone', 'new'].includes(op)) live = false;
  lines.push(JSON.stringify(['mac', op, ...a])); want.push(J(shown())); seen[op] = (seen[op] || 0) + 1;
}
const NAMES = ['Desk PC', 'PC', 'Jo’s {x} Mac', '{name}'];
(async () => {
  for (let k = 0; k < count; k++) {
    await ask('new', pick(['en', pick(LANGS)]));
    if (yes(0.8)) await ask('join', pick(NAMES));
    if (server.current && yes(0.7)) await ask('remote', { on: yes(), mode: 'mirror', remote: yes(0.7), modes: ['extend', 'mirror'] });
    await ask('opened');
    await ask('pacing', { bar: 'top', framegen: false }); // the page is told with the first offer, else
    for (let n = 0; n < 16; n++) {
      const d = int(0, 11), here = !!server.current;
      if (d < 3 && here) await ask('remote', { on: yes(), mode: pick(['extend', 'mirror', '']), remote: yes(0.7), modes: pick([[], ['mirror'], ['extend', 'mirror'], ['x', 'extend']]), place: '' });
      else if (d < 5 && here) await ask('offer');
      else if (d === 5 && live) await ask('line', pick(['failed', 'disconnected', 'connecting', 'connected']));
      else if (d === 6 && live) await ask('picture');
      else if (d === 7 && here && (session || yes(0.3))) await (!session || yes(0.3) ? ask('failed', 'no {way}') : ask('stop'));
      else if (d === 8) await ask('pacing', { bar: pick(['top', 'bottom', 'left', 'right', 'none']), framegen: yes() });
      else if (d === 9 && here && yes(0.4)) await ask('gone');
      else if (d === 10 && !here) await ask('join', pick(NAMES));
      else if (d === 11) await ask('opened');
    }
  }
  T.compare(path.resolve(process.argv[2]), lines, want);
  console.log(`over the picture on a Mac: ${count} windows, ${lines.length} events the same (seed ${seed}); ${Object.entries(seen).map(([k, v]) => `${v} ${k}`).join(', ')}`);
})().catch((e) => { process.stderr.write(e.stack + '\n'); process.exit(1); });
