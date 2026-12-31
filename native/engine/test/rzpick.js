// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const { spawnSync } = require('child_process');
const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');
const [, , exe, count = 200, seed = 1] = process.argv;
let n = +seed, events, area, win, last;
const rand = max => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) >>> 8) % max;
const ipcMain = new EventEmitter();
ipcMain.handle = (_, fn) => { ipcMain.ask = fn; };
class BrowserWindow extends EventEmitter {
  constructor({ x, y, width, height }) {
    super(); last = win; win = this;
    this.webContents = {};
    this.box = { x, y, width, height };
  }
  setAlwaysOnTop() {}
  setVisibleOnAllWorkspaces() {}
  loadFile(_, { query }) { events.push({ ...this.box, ...query }); }
  isDestroyed() { return false; }
  close() { events.push('close'); this.emit('closed'); }
}
const load = Module._load;
Module._load = function (name, ...args) {
  if (name === 'electron') return { ipcMain, BrowserWindow, nativeTheme: {}, screen: { getDisplayNearestPoint: () => ({ workArea: area }), getCursorScreenPoint: () => ({}) } };
  return load.call(this, name, ...args);
};
const chooser = require('../../../shared/rzpick.js');
Module._load = load;
async function scene() {
  area = { x: rand(2000) - 1500, y: -rand(500), width: 700 + rand(2000), height: 500 + rand(500) };
  events = [];
  const steps = [];
  for (let j = 0; j < 10; j++) {
    const o = { ways: ['copy', 'live', 'window'].slice(0, 1 + rand(3)), peer: 'peer', title: 'Résumé', name: rand(2) ? 'a.pdf' : '',
      language: rand(2) ? 'de' : '', icon: 'i', appName: 'Edit', skip: !rand(3), answer: [null, 'copy', 'live', 'window', 'wrong'][rand(5)] };
    steps.push(o);
    chooser.pick(o, o.ways, o).then(v => events.push(['answer', v]));
    const sender = win.webContents, stale = { sender: last && last.webContents };
    events.push(ipcMain.ask({ sender }), ipcMain.ask(stale));
    ipcMain.emit('rzpick:answer', stale, 'copy');
    if (!o.skip) {
      if (o.answer === null) win.emit('blur');
      else ipcMain.emit('rzpick:answer', { sender }, o.answer);
    }
    await Promise.resolve();
  }
  win.emit('blur');
  await Promise.resolve();
  return [{ area, steps }, events];
}
async function run() {
  const cases = [];
  for (let i = 0; i < +count; i++) cases.push(await scene());
  const r = spawnSync(exe, [], { input: cases.map(([x]) => JSON.stringify(x)).join('\n') + '\n', encoding: 'utf8', maxBuffer: 64 << 20 });
  assert.strictEqual(r.status, 0, r.stderr || String(r.error));
  const lines = r.stdout.trim().split('\n');
  assert.strictEqual(lines.length, cases.length);
  cases.forEach(([, expected], i) => assert.strictEqual(lines[i], JSON.stringify(expected)));
  console.log('Document chooser: ' + count + ' scenes the same, seed ' + seed);
}
run().catch(e => { console.error(e); process.exitCode = 1; });
