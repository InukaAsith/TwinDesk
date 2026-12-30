// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Exercise the actual window factories without timing-dependent compositor events.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');

for (const mode of ['windows', 'windows/mesh']) {
  const dir = path.resolve(__dirname, '../..', mode);
  const source = fs.readFileSync(path.join(dir, 'main.js'), 'utf8');
  const start = source.indexOf('function createMainWindow(');
  const end = source.indexOf('\nfunction ', start + 1);
  assert(start >= 0 && end > start, 'found the actual window factory');
  const factory = source.slice(start, end);
  assert(factory.includes('new BrowserWindow'));
  {
    for (const order of [['load', 'page'], ['page', 'load']]) {
      for (const destroyed of [false, true]) {
        let win;
        class Window extends EventEmitter {
          constructor() {
            super(); win = this; this.webContents = new EventEmitter();
            this.sent = []; this.shows = 0; this.focuses = 0; this.destroyed = false;
            this.webContents.send = (...args) => this.sent.push(args);
          }
          loadFile() {}
          isDestroyed() { return this.destroyed; }
          show() { this.shows++; }
          focus() { this.focuses++; }
        }
        const ctx = vm.createContext({ BrowserWindow: Window, app: { getVersion: () => '1.0.0' },
          path, __dirname: dir, nativeTheme: { shouldUseDarkColors: false }, i18n: { locale: 'zh-CN', t: (s) => s }, systemPreferences: null, windowIcon: () => '', Look: require('../look.js'), settings: { windows: {}, ui: {} }, Mods: require('../modules.js'), plugins: null, modulesAtStart: [],
          mainWin: null, startHidden: false, quitting: false, saveBounds() {},
        });
        vm.runInContext(factory + '\ncreateMainWindow("general");', ctx);
        win.destroyed = destroyed;
        for (const event of order) {
          if (event === 'load') win.webContents.emit('did-finish-load'); else win.webContents.emit('did-navigate');
          assert.strictEqual(win.shows, destroyed ? 0 : 1, `${mode}: ${event} must show once without waiting for the other event`);
        }
        assert.strictEqual(win.focuses, !destroyed ? 1 : 0);
        if (!destroyed) assert.deepStrictEqual(win.sent, [['go', 'general']]);
        // Closed to the tray: freed, and not a newer window's reference.
        win.emit('closed'); assert.strictEqual(vm.runInContext('mainWin', ctx), null, `${mode}: a closed window is let go`);
        // A settings reload must not reopen a window the user has hidden to the tray.
        win.webContents.emit('did-finish-load'); win.webContents.emit('did-navigate');
        assert.strictEqual(win.shows, destroyed ? 0 : 1);
      }
    }
  }
}
console.log('window-first-load: ordinary/Mesh load/page ordering, single show, freed when closed passed');
