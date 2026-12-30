// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Hidden helper windows go when unused and come back (shared/idlewindow.js), on Linux and Windows:
// node shared/test/idlewindow.js
'use strict';

const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');

const made = [];
class BrowserWindow extends EventEmitter {
  constructor() {
    super();
    this.sent = [];
    this.visible = false;
    this.gone = false;
    this.webContents = Object.assign(new EventEmitter(), { send: (ch, m) => this.sent.push(m), mainFrame: {} });
    for (const k of ['setIgnoreMouseEvents', 'setAlwaysOnTop', 'setVisibleOnAllWorkspaces', 'setContentProtection', 'setBounds', 'moveTop']) this[k] = () => {};
    made.push(this);
  }
  loadFile() { return Promise.resolve(); }
  showInactive() { this.visible = true; }
  hide() { this.visible = false; }
  isVisible() { return this.visible; }
  isDestroyed() { return this.gone; }
  destroy() { this.gone = true; setImmediate(() => this.emit('closed')); } // late, as an old window's event can come
}
const ipcMain = new EventEmitter();
const electron = {
  BrowserWindow, ipcMain, app: { getLocale: () => 'en', getPath: () => '/tmp', on() {} },
  screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
  session: { defaultSession: { setDisplayMediaRequestHandler() {} } }, desktopCapturer: { getSources: async () => [] },
};
const load = Module._load;
Module._load = function (id, ...a) {
  if (id === 'electron') return electron;
  if (id === './loopback') return { acquire: async () => 'mic', release() {}, setMute() {} };
  if (id === './syscapture') return { acquire: async () => true, release() {}, setMute() {} };
  return load.call(this, id, ...a);
};

// Time by hand: only the timers set while a test runs.
let now = 0, timers = [];
const real = { setTimeout, clearTimeout };
global.setTimeout = (fn, ms = 0) => { const t = { fn, at: now + ms, unref() {} }; timers.push(t); return t; };
global.clearTimeout = (t) => { timers = timers.filter((x) => x !== t); };
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
async function pass(ms) {
  const end = now + ms;
  for (;;) {
    const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
    if (!next) break;
    now = next.at;
    timers = timers.filter((t) => t !== next);
    next.fn();
    await flush();
  }
  now = end;
}

const Idle = require('../idlewindow.js');
const P = require('../protocol.js');
const alive = () => made.filter((w) => !w.gone);
function mkLink(state = 'connected') {
  const link = Object.assign(new EventEmitter(), { status: { state }, current: { deviceId: 'd', name: 'D' }, out: [], hosting: false });
  link.send = (m) => { link.out.push(m); return true; };
  link.close = () => { link.status.state = 'idle'; link.emit('closed', {}); };
  link.open = () => { link.status.state = 'connected'; link.emit('welcome', {}); };
  return link;
}
const ready = (what, w) => ipcMain.emit(what, { sender: w.webContents });

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

for (const os of ['linux', 'windows']) {
  test(os + ' popup: stays during a session, goes after it, is made again at the next', async () => {
    const Hud = require(`../../${os}/hud.js`);
    let on = true;
    const hud = new Hud(() => ({ app: { hud: true }, ui: {} }));
    hud.keep = () => on;
    hud.warm();
    assert.equal(alive().length, 0, 'never used: warm() makes none');
    await hud.show('home', 'x'); await flush();
    await pass(120000);
    assert.equal(alive().length, 1, 'the session is on');
    assert.equal(hud.win.isVisible(), false);
    on = false; hud.idle();
    await pass(29000);
    assert.equal(alive().length, 1);
    await pass(2000);
    assert.equal(alive().length, 0);
    assert.equal(hud.win, null);
    on = true; hud.warm();
    assert.equal(alive().length, 1, 'ready before the first popup');
    await hud.show('home', 'y');
    assert.deepEqual(hud.win.sent.at(-1), { kind: 'home', text: 'y', sub: '' });
  });

  test(os + ' popup: one shown as the time runs out is not cut off', async () => {
    const Hud = require(`../../${os}/hud.js`);
    const hud = new Hud(() => ({ app: {}, ui: {} }));
    hud.keep = () => false;
    await hud.show('home', 'x');
    await pass(1800 + 29500);
    await hud.show('home', 'y');
    await pass(1000);
    assert.equal(hud.win.isVisible(), true);
    await pass(40000);
    assert.equal(hud.win, null);
  });

  test(os + ' popup: without permission (Linux with no tray) it stays', async () => {
    const Hud = require(`../../${os}/hud.js`);
    const hud = new Hud(() => ({ app: {}, ui: {} }));
    hud.keep = () => false;
    Idle.allowed = () => false;
    try {
      await hud.show('home', 'x');
      await pass(120000);
      assert.equal(alive().length, 1);
    } finally { Idle.allowed = () => true; }
  });

  test(os + ' sender: kept while a session runs, goes after the last, and a new one works', async () => {
    const Sender = require(`../../${os}/sender.js`);
    const link = mkLink();
    const s = new Sender(link);
    const a = s.start({ offer: { kind: 'screen' } }), b = s.start({ offer: { kind: 'window' } });
    ready('sender-ready', s.win);
    s.stop(a);
    await pass(60000);
    assert.equal(alive().length, 1, 'b still runs');
    s.stop(b);
    await pass(20000);
    const c = s.start({ offer: { kind: 'screen' } }); // back in time: the same window
    await pass(60000);
    assert.equal(made.length, 1);
    s.stop(c);
    await pass(30001);
    assert.equal(alive().length, 0);
    const states = [];
    s.on('state', (...x) => states.push(x));
    const old = made[0], d = s.start({ offer: { kind: 'screen' } });
    old.emit('closed'); // late
    await flush();
    assert.equal(s.win, made[1], 'the old window’s end leaves the new one');
    ready('sender-ready', s.win);
    assert.deepEqual(s.win.sent.map((m) => [m.t, m.session]), [['start', d]]);
    assert.deepEqual(states, []);
  });

  test(os + ' sound: stays with the session, goes after it, plays again at the next', async () => {
    const Sound = require(`../../${os}/sound.js`);
    const link = mkLink();
    const s = new Sound({ link, settings: { audio: { send: true, receive: true, volume: 1, routes: {} } }, onChange() {} });
    link.emit(P.T.AUDIO_POLICY, { accept: true }); await flush();
    assert.equal(alive().length, 1);
    ready('sound-ready', s.win);
    link.emit(P.T.AUDIO_POLICY, { accept: false });
    await pass(120000);
    assert.equal(alive().length, 1, 'connected');
    link.close();
    await pass(20000);
    link.open(); // a short loss of the network
    await pass(60000);
    assert.equal(alive().length, 1);
    link.close();
    await pass(30001);
    assert.equal(alive().length, 0);
    link.open();
    assert.equal(alive().length, 0, 'nothing to play yet');
    link.emit(P.T.AUDIO_POLICY, { accept: true }); await flush();
    assert.equal(s.win, made[1]);
    ready('sound-ready', s.win);
    assert.ok(s.win.sent.some((m) => m.t === 'start-send'));
  });
}

(async () => {
  let bad = 0;
  for (const [name, fn] of tests) {
    made.length = 0; timers = []; ipcMain.removeAllListeners();
    try { await fn(); console.log('ok   ' + name); }
    catch (e) { bad++; console.log('FAIL ' + name + '\n' + e.stack); }
  }
  Object.assign(global, real);
  console.log(bad ? bad + ' failed' : 'All idle window tests pass');
  process.exit(bad ? 1 : 0);
})();
