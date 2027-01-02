// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mic.cpp against shared/mic.js and, with several devices, the hub's audio route: what's sent to whom, what the window hears, pactl, and the page's view.
//   node mic.js <program> [computers] [seed]
'use strict';
const path = require('path'), { EventEmitter } = require('events'), ROOT = path.join(__dirname, '../../..');
const count = Number(process.argv[3]) || 300, seed = Number(process.argv[4]) || 1;
const T = require('./pretend.js')(seed), { r, int, many, w, say, quiet } = T, pick = (...l) => T.pick(l);
const J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v)), ipcMain = new EventEmitter();
let x;
class BrowserWindow extends EventEmitter {
  constructor() { super(); say('open'); this.webContents = { send: (_c, m) => say('win', m) }; x.win = this; }
  loadFile() {}
  isDestroyed() { return !!this.gone; }
  destroy() { this.gone = true; say('close'); if (x.win === this) x.win = null; }
}
const execFile = (_f, args, _o, fn) => T.ask('pactl', args).then((v) => fn(null, v), (e) => fn(e, ''));
const undo = T.stand({ electron: { BrowserWindow, ipcMain }, child_process: { ...require('child_process'), execFile }, './oneport.js': { of: () => null } });
const { Mic } = require(path.join(ROOT, 'shared/mic.js')), { Hub } = require(path.join(ROOT, 'linux/mesh/hub.js'));
undo();
// Today's makes the Linux microphone twice when two changes come together; the C++ waits for the one it's making.
const make = Mic.prototype._linuxMic;
Mic.prototype._linuxMic = function (on) { if (!on) return make.call(this, on); this.making = this.making || make.call(this, on).finally(() => { this.making = null; }); return this.making; };
console.log = () => {}; // today's say what the route does

const IDS = ['a', 'b', 'c', 'p'];
class Session { // one device of the hub's
  constructor(id) { Object.assign(this, { id, connected: false, hostUp: true, linkUp: false, peerOs: id === 'p' ? 'android' : 'linux', ctx: { deviceId: id, authed: true, ice: { to: id }, ws: null }, hosting: true }); }
  get status() { return { state: this.connected ? 'connected' : 'off' }; }
  send(m) { say('send', this.id, m); return true; }
  displayName() { return this.id; }
}
const lines = [], want = [], seen = {};
const DO = {
  new(cfg, several, os) {
    T.fresh(); ipcMain.removeAllListeners(); x = { cfg, several, on: null, win: null };
    const all = new Map(IDS.map((id) => [id, new Session(id)]));
    x.sessions = all;
    let link;
    if (several) {
      const h = x.hub = Object.create(Hub.prototype);
      EventEmitter.call(h);
      Object.assign(h, { sessions: { get: (id) => all.get(id) || null, list: () => [...all.values()] }, selectedId: null, _busHandlers: new Map(), _peerHandlers: new Map(), _audioSticky: {}, _audioRoute: null, _inputPeer: null, _audioLink: null, links: { list: () => [] }, server: { setPrimary() {}, get current() { const s = h._audioRoute.targetId; return s ? { ice: { to: s } } : null; } }, _change() {}, _facadeState() {}, _rosterAll() {}, mesh: { addPeer() {}, removePeer() {} } });
      h.bus = h._makeBus();
      link = h.audioLink();
    } else {
      link = x.link = new EventEmitter();
      link.send = (m) => say('send', 'a', m);
      Object.defineProperty(link, 'status', { get: () => ({ state: x.on ? 'connected' : 'off' }) });
      link.hosting = true; link.server = { get current() { return x.on ? { ice: { to: x.on } } : null; } };
    }
    x.mic = new Mic({ link, cfg: () => x.cfg, onChange: () => {}, platform: os, ...(several ? { meshHub: x.hub } : {}) });
  },
  up(id) {
    if (!x.several) { x.on = id; x.link.emit('welcome', {}); return; }
    const s = x.sessions.get(id);
    s.connected = true; s.ctx.ws = { readyState: 1 };
    x.hub._up(s);
  },
  down(id) {
    if (!x.several) { x.on = null; x.link.emit('closed', {}); return; }
    const s = x.sessions.get(id);
    s.connected = false;
    x.hub._down(s);
  },
  select(id) { x.hub._select(id); },
  input(id, follow) { x.hub.setInputPeer(id || null, follow); },
  msg(id, m) { if (x.several) x.hub._fromDevice(x.sessions.get(id), m); else x.link.emit(m.t, m); },
  cfg(c) { Object.assign(x.cfg, c); x.mic.apply(); },
  ready() { ipcMain.emit('mic-ready', { sender: x.win.webContents }); },
  state(s) { ipcMain.emit('mic-state', { sender: x.win.webContents }, s); },
  out(m) { ipcMain.emit('mic-out', { sender: x.win.webContents }, m); },
  answer(k, why, v) { T.answer(k, why, v); },
  end() { x.mic.shutdown(); },
};
async function step(...q) {
  q = J(q); w.log = []; lines.push(JSON.stringify(q));
  DO[q[0]](...q.slice(1)); await quiet();
  const v = x.mic.view();
  for (const l of w.log) seen[l[0] === 'win' || l[0] === 'send' ? `${l[0]} ${l[l.length - 1].t}` : l[0]] = true;
  if (v.sending) seen.sending = true;
  want.push(J({ log: w.log, v, to: x.several ? x.hub._audioRoute.targetId || '' : '' }));
}
const cfg = () => ({ micSend: r() < 0.6, micReceive: r() < 0.5, ...(r() < 0.3 ? { micDevice: pick('', 'm1', 'm2') } : {}), ...(r() < 0.3 ? { micOut: pick('', 'o1') } : {}) });
const MSG = () => pick({ t: 'mic.policy', accept: true }, { t: 'mic.policy', accept: true, ask: true }, { t: 'mic.policy', accept: false }, { t: 'mic.policy', accept: 1 }, { t: 'mic.offer', session: int(1, 3), sdp: pick('S', 'S', 5) },
  { t: 'mic.answer', session: int(1, 3), sdp: pick('S', 'S', null) }, { t: 'mic.ice', session: 1, to: 'recv', candidate: { candidate: 'c' } }, { t: 'mic.stop' });
const STATE = () => ({ sending: r() < 0.5, receiving: r() < 0.5, error: pick('', null, 'broke'), into: pick('', 'CABLE Input'), outError: pick('', 'Output X: no'), inputs: pick(null, [{ id: 'm1', label: 'Mic' }, { label: 5 }]), outputs: many(int(0, 2), (k) => ({ id: 'o' + k, label: 'x'.repeat(pick(3, 210)) })) });
// What has to have come up; some are rare, so it goes on for a while until they have.
const ALL = ['open', 'close', 'win start-send', 'win stop-send', 'win stop-recv', 'win mic.offer', 'win mic.answer', 'win mic.ice', 'win devices', 'send mic.policy', 'send mic.stop', 'send mic.offer', 'ask', 'sending'];
let made = 0;
(async () => {
  for (; made < count || (made < count * 5 && ALL.some((k) => !seen[k])); made++) {
    const several = r() < 0.7, up = new Set();
    await step('new', cfg(), several, pick('linux', 'linux', 'win'));
    for (let n = int(10, 50); n > 0; n--) {
      const open = [...w.asked.keys()];
      if (open.length) { const a = w.asked.get(open[0]).args; await step('answer', open[0], r() < 0.1 ? 'no' : '', a[0] === 'list' ? pick('0\talsa\tx\n', '', '1\ttwindesk_mic\tx') : a[0] === 'load-module' ? String(int(20, 99)) : ''); continue; }
      const c = several ? T.pick(IDS) : 'a', can = [['cfg', cfg()], up.has(c) ? ['msg', c, MSG()] : ['up', c], up.has(c) ? ['msg', c, MSG()] : ['up', c]];
      if (up.has(c) && r() < 0.2) can.push(['down', c]);
      if (several && up.size) can.push(['select', T.pick([...up])], ['input', pick('', 'a', 'b', 'c', 'p'), r() < 0.6], ['input', pick('a', 'b'), true]);
      if (x.win) can.push(...(x.mic.ready ? [['state', STATE()], ['state', { sending: true }], ['out', { t: pick('mic.offer', 'mic.answer', 'mic.ice', 'x'), session: 1 }]] : Array(3).fill(['ready'])));
      const q = T.pick(can);
      if (q[0] === 'up') up.add(c);
      if (q[0] === 'down') up.delete(c);
      await step(...q);
    }
    if (!w.asked.size) { lines.push('["end"]'); w.log = []; x.mic._linuxMic = async () => {}; if (several) x.mic.meshHub = { setAudioSticky() {} }; x.mic.shutdown(); await quiet(); want.push(J({ log: w.log, v: x.mic.view(), to: several ? x.hub._audioRoute.targetId || '' : '' })); }
  }
  T.compare(process.argv[2], lines, want);
  for (const k of ALL) if (!seen[k]) { console.error(`never: ${k}`); process.exit(1); }
  process.stdout.write(`mic: ok, ${made} computers, ${lines.length} steps (seed ${seed})\n`);
})();
