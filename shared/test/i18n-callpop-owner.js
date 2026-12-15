// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE. Only the window owner (shared/plugins/calls/callwin.js)
// is run; calls and native windows are faked. Its language query (English by default), the sandbox, actions passed on
// unchanged, and dispose(): its window messages let go (the Calls plugin turned off).
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const { callWin } = require('../plugins/calls/callwin.js');

for (const language of [undefined, 'en', 'zh-CN']) {
  const windows = [], acts = [], handlers = {}, handles = {};
  class Window extends EventEmitter {
    constructor(options) { super(); this.options = options; this.webContents = { send() {} }; windows.push(this); }
    isDestroyed() { return false; }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    loadFile(file, options) { this.loaded = { file, ...options }; }
    once() {}
    close() {}
  }
  const electron = {
    BrowserWindow: Window, nativeTheme: {}, screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
    ipcMain: {
      on: (channel, fn) => { handlers[channel] = fn; },
      removeListener: (channel, fn) => { if (handlers[channel] === fn) delete handlers[channel]; },
      handle: (channel, fn) => { handles[channel] = fn; },
      removeHandler: (channel) => { delete handles[channel]; },
    },
  };
  const w = callWin({ electron, view: () => ({ call: { state: 'ringing' } }), act: (r) => acts.push(r), open() {}, corner: 'top', ...(language ? { language: () => language } : {}) });
  w.update();
  assert.equal(windows[0].loaded.query && windows[0].loaded.query.language, language || 'en', 'call popup opts into a language, with English as the Linux-compatible default');
  assert.equal(windows[0].options.webPreferences.sandbox, true);
  const command = { do: 'call', a: 'answer' };
  handlers['callpop:act']({}, command);
  assert.strictEqual(acts[0], command, 'owner forwards the existing action object unchanged');
  w.dispose();
  assert.deepStrictEqual(Object.keys(handlers), [], 'disposed: its window messages let go');
  assert.deepStrictEqual(Object.keys(handles), []);
}
console.log('i18n-callpop-owner: language query/default, sandbox, unchanged actions and dispose passed');
