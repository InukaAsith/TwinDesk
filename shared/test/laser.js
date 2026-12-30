// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/laser.js: the presentation remote's laser dot. Its window can go away while the laser
// is on (a display unplugged, the window closed under it); turning it on again must make a new
// window, and no timer may be left running with nothing to move.
// Run with: node shared/test/laser.js
'use strict';

const assert = require('assert');
const Module = require('module');

let made = 0;
class Win {
  constructor() {
    made++;
    this.handlers = {};
    this.webContents = { executeJavaScript: async () => {} };
  }
  setIgnoreMouseEvents() {}
  setAlwaysOnTop() {}
  setVisibleOnAllWorkspaces() {}
  loadURL() {}
  once(name, fn) { this.handlers[name] = fn; }
  on(name, fn) { this.handlers[name] = fn; }
  isDestroyed() { return !!this.dead; }
  showInactive() {}
  setBounds() {}
  destroy() {
    this.dead = true;
    if (this.handlers.closed) this.handlers.closed();
  }
}
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') {
    return {
      BrowserWindow: Win,
      screen: {
        getCursorScreenPoint: () => ({ x: 1, y: 1 }),
        getDisplayNearestPoint: () => ({ id: 1, bounds: { x: 0, y: 0, width: 100, height: 100 } }),
      },
    };
  }
  return load.call(this, id, ...args);
};
const { Laser } = require('../laser.js');

const laser = new Laser();
laser.set(true);
assert.strictEqual(made, 1, 'the laser window is made');
laser.win.destroy(); // closed under it while still on
laser.set(true);
assert.strictEqual(made, 2, 'turning it on again makes a new window');
laser.win.destroy();
laser._tick();
assert.strictEqual(laser.timer, null, 'no timer left running with no window');
laser.set(true);
assert.strictEqual(made, 3, 'and it can still come back after that');
laser.set(false);
assert.strictEqual(laser.win, null);
assert.strictEqual(laser.timer, null);
Module._load = load;
console.log('laser: ok');
