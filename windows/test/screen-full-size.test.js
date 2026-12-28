'use strict';
// screen.policy's `full` (docs/capabilities.md): in full screen the viewer says its monitor's real pixels,
// once, and takes it back on leaving. Run: node --test windows/test/screen-full-size.test.js
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const P = require('../../shared/protocol');

// 3440 x 1440 at Windows' text size 132%: points that don't multiply back to whole pixels.
const wide = { id: 1, scaleFactor: 1.32, size: { width: 2607, height: 1091 }, bounds: { x: 0, y: 0, width: 2607, height: 1091 } };
const small = { id: 2, scaleFactor: 1, size: { width: 1920, height: 1080 }, bounds: { x: 2607, y: 0, width: 1920, height: 1080 } };
let on = wide;
class BrowserWindow extends EventEmitter {
  constructor() { super(); this.webContents = Object.assign(new EventEmitter(), { send() {} }); this.visible = false; this.full = false; }
  loadFile() { return Promise.resolve(); }
  destroy() { this.destroyed = true; this.emit('closed'); }
  isDestroyed() { return !!this.destroyed; }
  isVisible() { return this.visible; }
  isMinimized() { return false; }
  isFullScreen() { return this.full; }
  getBounds() { return on.bounds; }
  show() { this.visible = true; this.emit('show'); }
  focus() {}
  setTitle() {}
}
const electron = {
  app: { getLocale: () => 'en' }, ipcMain: new EventEmitter(), BrowserWindow,
  screen: Object.assign(new EventEmitter(), { getAllDisplays: () => [wide, small], getPrimaryDisplay: () => wide, getDisplayMatching: () => on }),
};
const load = Module._load;
Module._load = function (id, ...args) { return id === 'electron' ? electron : load.call(this, id, ...args); };
const Screen = require('../screen');

function viewer() {
  on = wide;
  const sent = [];
  const link = Object.assign(new EventEmitter(), { status: { state: 'connected' }, current: { transport: 'ip' }, send: (m) => { sent.push(m); return true; }, snapshot: () => ({ link: {} }) });
  const screen = new Screen({ link, settings: { keys: {}, windows: {}, monitor: {} }, helper: { send() {} }, inputAllowed: () => true, onChange() {}, saveSettings() {}, isQuitting: () => false, clip: {} });
  screen.open(); screen.win.show();
  const policies = () => sent.filter((m) => m.t === P.T.SCREEN_POLICY);
  const setFull = (v) => { screen.win.full = v; screen.win.emit(v ? 'enter-full-screen' : 'leave-full-screen'); };
  return { screen, policies, setFull, last: () => policies().at(-1) };
}

test('in a window nothing new is sent', () => {
  const v = viewer();
  assert.equal(v.last().accept, true);
  assert.equal('full' in v.last(), false);
});
test('full screen sends the monitor in real pixels, leaving it sends the policy without them', () => {
  const v = viewer(), before = v.policies().length;
  v.setFull(true);
  assert.deepEqual(v.last().full, { width: 3440, height: 1440, scale: 1.32 });
  v.setFull(false);
  assert.equal('full' in v.last(), false);
  assert.equal(v.policies().length, before + 2);
});
test('the same size is not sent twice; another monitor is', () => {
  const v = viewer();
  v.setFull(true);
  const n = v.policies().length;
  v.screen.policy(); v.screen.win.emit('moved');
  assert.equal(v.policies().length, n);
  on = small; v.screen.win.emit('moved');
  assert.equal(v.policies().length, n + 1);
  assert.deepEqual(v.last().full, { width: 1920, height: 1080, scale: 1 });
});
