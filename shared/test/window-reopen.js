// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The main window, closed to the tray (or menu bar) and asked for again: made anew, on the page asked for, with
// what was sent waiting for its page. The real functions of each app's main.js, with a stand-in BrowserWindow.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');

const cut = (source, name) => {
  const a = source.indexOf(`\nfunction ${name}(`);
  assert(a >= 0, `found ${name}`);
  return source.slice(a, source.indexOf('\n}\n', a) + 3);
};
const made = [];
let clock = 1e6;
class Window extends EventEmitter {
  constructor() {
    super();
    made.push(this);
    Object.assign(this, { sent: [], shown: false, gone: false, loading: true });
    this.webContents = Object.assign(new EventEmitter(), { send: (...a) => this.sent.push([...a, this.loading ? 'EARLY' : 'ok']), isLoading: () => this.loading });
  }
  loadFile() {} setVibrancy() {} focus() {} restore() {}
  isDestroyed() { return this.gone; }
  isVisible() { return this.shown; }
  isMinimized() { return !!this.minimized; }
  getNormalBounds() { return { x: 1, y: 2, width: 900, height: 700 }; }
  show() { this.shown = true; this.emit('show'); }
  ready() { this.emit('ready-to-show'); this.loading = false; this.webContents.emit('did-finish-load'); }
  destroy() { this.gone = true; this.shown = false; this.emit('closed'); } // no 'close'
  close() { // as Electron: a close handler may refuse
    let kept = false;
    this.emit('close', { preventDefault() { kept = true; } });
    if (kept) return;
    this.gone = true; this.shown = false;
    this.emit('closed');
  }
}

for (const [mode, open, names] of [
  ['windows', 'showMain', ['createMainWindow', 'saveBounds']], ['windows/mesh', 'showMain', ['createMainWindow', 'saveBounds']],
  ['mac', 'showWindow', ['createWindow', 'dockIcon']], ['mac/mesh', 'showWindow', ['createWindow', 'dockIcon']],
]) {
  const mac = mode.startsWith('mac');
  const v = mac ? 'win' : 'mainWin';
  const source = fs.readFileSync(path.resolve(__dirname, '../..', mode, 'main.js'), 'utf8').replace(/\r\n/g, '\n');
  const dock = { on: true, isVisible: () => dock.on, show: () => { dock.on = true; return Promise.resolve(); }, hide: () => { dock.on = false; } };
  const ctx = vm.createContext({
    BrowserWindow: Window, path, __dirname, console, nativeTheme: {}, i18n: { locale: 'en', t: (s) => s }, systemPreferences: null, windowIcon: () => '', Look: require('../look.js'), settings: { windows: {}, ui: {} },
    Mods: { offQuery: () => '' }, plugins: null, modulesAtStart: [], startupSeen: null, mainWin: null, win: null, quitting: false, saveSettings() {}, refreshPermissions() {}, refreshUniversalControl() {},
    app: { dock, focus() {}, getVersion: () => '1.0.0' }, TABS: ['files'], setTimeout, setImmediate: (f) => f(), Date: { now: () => clock }, mainCrashed: 0, svc: {}, sendBatch: [], sendTimer: null,
  });
  vm.runInContext([...names, open, 'goTab', 'showUpdateWindow', 'whenLoaded', ...(mode === 'mac/mesh' ? ['askSend'] : [])].map((n) => cut(source, n)).join('\n'), ctx);
  const run = (code) => vm.runInContext(code, ctx);
  const last = () => made[made.length - 1];
  made.length = 0;

  run(`${open}()`); last().ready();
  assert.strictEqual(made.length, 1); assert(last().shown, `${mode}: shown`);
  run(`${open}()`);
  assert.strictEqual(made.length, 1, `${mode}: an open window is the one shown`);

  last().close();
  assert.strictEqual(run(v), null, `${mode}: closed, it is freed`);
  if (mac) assert.strictEqual(dock.on, false, `${mode}: closed, out of the Dock`);
  if (!mac) assert.strictEqual(run('settings.windows.main.width'), 900, `${mode}: its place is kept`);

  run('goTab("files")'); last().ready();
  assert.strictEqual(made.length, 2, `${mode}: asked for again, made anew`);
  if (mac) assert.strictEqual(run('settings.ui.tab'), 'files'); // the page opens there by itself
  else assert(last().sent.some((m) => m[0] === 'go' && m[1] === 'files'), `${mode}: on the page asked for`);
  run('goTab("files")');
  assert.deepStrictEqual(last().sent.pop(), ['go', 'files', 'ok']);

  last().close();
  run('showUpdateWindow()');
  assert(!last().sent.some((m) => m[0] === 'show-update'), `${mode}: waits for the page`);
  last().ready();
  assert.deepStrictEqual(last().sent.filter((m) => m[0] === 'show-update'), [['show-update', 'ok']], `${mode}: the update shows in a new window`);
  run('showUpdateWindow()');
  assert.strictEqual(last().sent.filter((m) => m[0] === 'show-update').length, 2);

  if (mode === 'mac/mesh') { // Finder › Send with TwinDesk, with the window closed
    last().close();
    run('sendBatch.push("/a", "/b"); askSend()'); last().ready();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(last().sent.filter((m) => m[0] === 'sendPick'))), [['sendPick', ['/a', '/b'], 'ok']]);
  }

  const old = last(); old.close(); // an old window's end doesn't lose the new one
  run(`${open}()`); old.emit('closed');
  assert.strictEqual(run(v), last(), `${mode}: the new window stays`);
  if (!mac) { // its page crashes: never left there dead (#949)
    const crash = () => last().webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    let c = made.length;
    const dead = last(); dead.ready(); run('settings.windows.main = null'); crash();
    assert(dead.gone, `${mode}: the dead window goes`);
    assert.strictEqual(made.length, c + 1, `${mode}: a new one in its place`);
    assert.strictEqual(run(v), last());
    assert.strictEqual(run('settings.windows.main.width'), 900, `${mode}: where it was`);
    clock += 30000; last().ready(); crash();
    assert.strictEqual(made.length, c + 1, `${mode}: crashing again at once, it isn't made over and over`);
    assert.strictEqual(run(v), null);
    run(`${open}()`); last().ready();
    assert.strictEqual(made.length, c + 2, `${mode}: asked for, it is`);
    clock += 61000; last().minimized = true; crash();
    assert.strictEqual(made.length, c + 2, `${mode}: minimized, it doesn't come up by itself`);
    assert.strictEqual(run(v), null);
    run(`${open}()`); last().ready();
    clock += 61000; c = made.length;
    run('quitting = true'); crash(); run('quitting = false');
    assert.strictEqual(made.length, c, `${mode}: not while quitting`);
  }
  const n = made.length;
  last().close(); run(`quitting = true; ${open}()`);
  if (mode !== 'windows') assert.strictEqual(made.length, n, `${mode}: no new window while quitting`);
}

// The speakers last listed are known at the next start, with no window open (shared/speakers-last.js).
const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'twindesk-speakers-'));
const { speakersLast } = require('../speakers-last.js');
const told = [];
const sound = { setSpeakers: (l) => told.push(l) };
const a = speakersLast(dir, sound);
assert.deepStrictEqual(told, []);
a.set([{ id: 'x', name: 'Headphones' }]);
setTimeout(() => {
  speakersLast(dir, sound);
  assert.deepStrictEqual(told, [[{ id: 'x', name: 'Headphones' }], [{ id: 'x', name: 'Headphones' }]]);
  fs.writeFileSync(path.join(dir, 'speakers.json'), '{broken');
  speakersLast(dir, sound);
  assert.strictEqual(told.length, 2);
  fs.rmSync(dir, { recursive: true });
  console.log('window-reopen: closed windows freed, made again on the page asked for, and speakers remembered');
}, 200);
