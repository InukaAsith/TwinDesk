// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Regression tests for Windows and Linux phoneview minimized-app handling and Bottom bar controls.
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const Module = require('module');
const path = require('path');
const vm = require('vm');

function runRendererFixture(relPath, kind = 'app', searchExtra = '') {
  const code = fs.readFileSync(path.join(__dirname, '..', '..', relPath), 'utf8');
  const handlers = new Map(), decoders = [], sent = [], painted = [];
  let recording = false;
  const makeEl = () => ({
    hidden: true, disabled: false, style: {}, dataset: {},
    children: [],
    classList: {
      set: new Set(),
      add(c) { this.set.add(c); },
      toggle(c, on) { if (on === undefined) { if (this.set.has(c)) this.set.delete(c); else this.set.add(c); } else if (on) this.set.add(c); else this.set.delete(c); },
      contains(c) { return this.set.has(c); },
    },
    replaceChildren(...kids) { this.children = kids; },
    append(...kids) { this.children.push(...kids); },
    appendChild(kid) { this.children.push(kid); return kid; },
    setAttribute() {},
    addEventListener() {},
    focus() {},
    blur() {},
  });
  const canvas = Object.assign(makeEl(), {
    width: 100, height: 200,
    focus() {},
    toBlob(cb) { cb(null); },
    getContext: () => ({ drawImage: (frame) => painted.push(frame.id) }),
  });
  const nodes = {
    screen: canvas,
    stage: { clientWidth: 400, clientHeight: 800 },
    status: makeEl(),
    title: makeEl(),
    panel: makeEl(),
    tools: makeEl(),
    fullBtn: makeEl(),
    'b-rail': makeEl(),
    'b-pin': Object.assign(makeEl(), { parentNode: { insertBefore() {} } }),
    'panelBtn': makeEl(),
  };
  class Decoder {
    constructor(callbacks) { this.callbacks = callbacks; this.state = 'unconfigured'; this.decodeQueueSize = 0; decoders.push(this); }
    configure() { this.state = 'configured'; }
    decode(chunk) { this.chunks = (this.chunks || []).concat(chunk); }
    close() { this.state = 'closed'; }
  }
  const api = {
    on(name, fn) { if (!handlers.has(name)) handlers.set(name, []); handlers.get(name).push(fn); },
    send: (m) => sent.push(JSON.parse(JSON.stringify(m))),
  };
  const rail = {
    controls: ['shot', 'rec'].map((k) => {
      const el = Object.assign(makeEl(), { onclick() {} });
      return { k, el };
    }),
    mount() { return { btn: makeEl() }; },
    recording: () => recording,
  };
  const body = makeEl();
  const windowObj = {
    phoneview: api,
    PlayerI18n: { translate() {}, text() {}, literal() {}, t: (k) => k, onChange() {} },
    addEventListener() {},
    MirrorRail: () => rail,
  };
  const doc = {
    body,
    getElementById: (id) => nodes[id] || null,
    querySelector: (sel) => (sel === '#bar .tools' ? nodes.tools : makeEl()),
    createElement: (tag) => Object.assign(makeEl(), { tagName: tag.toUpperCase() }),
    addEventListener() {},
  };
  vm.runInNewContext(code, {
    window: windowObj,
    document: doc,
    location: { search: `?kind=${kind}${searchExtra}` },
    URLSearchParams,
    devicePixelRatio: 2,
    VideoDecoder: Decoder,
    EncodedVideoChunk: class { constructor(d) { Object.assign(this, d); } },
    ResizeObserver: class { observe() {} },
    performance: { now: () => 5000 },
    console,
    setTimeout,
    clearTimeout,
  });
  const recv = (name, value) => { for (const fn of handlers.get(name) || []) fn(value); };
  const config = () => recv('video', { config: true, data: Uint8Array.from([0, 0, 1, 0x67, 0x42, 0, 0x1f]) });
  const frame = (id) => ({ id, displayWidth: 300, displayHeight: 600, closed: 0, close() { this.closed++; } });
  return { recv, config, frame, decoders, sent, painted, nodes, body, record(on) { recording = on; }, output(f) { decoders.at(-1).callbacks.output(f); } };
}

function testRendererMinimized(relPath) {
  const f = runRendererFixture(relPath, 'app');
  f.config();
  const visible = f.frame(1);
  f.output(visible);
  f.recv('opts', { minimized: true });
  f.recv('status', { appFrame: 'cap-1' });
  const skipped = f.frame(2);
  const latest = f.frame(3);
  f.output(skipped);
  f.output(latest);

  assert.deepStrictEqual(f.painted, [1], `${relPath}: pauses painting while minimized`);
  assert.strictEqual(visible.closed, 1);
  assert.strictEqual(skipped.closed, 1, `${relPath}: releases superseded frame`);
  assert.strictEqual(latest.closed, 0, `${relPath}: retains latest frame`);
  assert.deepStrictEqual(f.sent, [{ t: 'appFrame', capture: 'cap-1' }], `${relPath}: acknowledges frame readiness`);

  f.recv('opts', { minimized: false });
  assert.deepStrictEqual(f.painted, [1, 3], `${relPath}: repaints held frame upon restore`);
  assert.strictEqual(latest.closed, 1);

  f.recv('opts', { minimized: true });
  f.record(true);
  const recFrame = f.frame(4);
  f.output(recFrame);
  assert.strictEqual(f.painted.at(-1), 4, `${relPath}: continues painting while recording`);
  assert.strictEqual(recFrame.closed, 1);
}

function testWindowsBottomBar() {
  const f = runRendererFixture('windows/phoneview-renderer.js', 'screen', '&controls=bottom');
  assert.strictEqual(f.body.dataset.controls, 'bottom', 'sets data-controls=bottom on body');
  assert.deepStrictEqual(f.nodes.panel.children.map((c) => c.dataset.k), ['back', 'home', 'recents'], 'places nav controls in bottom #panel');
  assert.deepStrictEqual(f.nodes.tools.children.map((c) => c.dataset.k), ['notifications', 'pin'], 'keeps top tools in #bar .tools');

  f.recv('opts', { controls: 'side' });
  assert.strictEqual(f.body.dataset.controls, 'side', 'switches dynamically to side controls');
  f.recv('opts', { controls: 'bottom' });
  assert.strictEqual(f.body.dataset.controls, 'bottom', 'switches back to bottom controls');

  const realLoad = Module._load;
  const fakeWindows = [];
  class FakeBrowserWindow extends EventEmitter {
    constructor(opts) {
      super();
      this.opts = opts;
      this._min = false;
      this.webContents = Object.assign(new EventEmitter(), {
        sent: [],
        send(ch, m) { this.sent.push([ch, m]); },
        setWindowOpenHandler() {},
      });
      fakeWindows.push(this);
    }
    loadFile() {}
    isDestroyed() { return false; }
    isMinimized() { return this._min; }
    restore() { this._min = false; this.emit('restore'); }
    show() { this.emit('show'); }
    focus() {}
    isAlwaysOnTop() { return false; }
    setMenuBarVisibility() {}
    setAlwaysOnTop() {}
  }
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return {
        app: { on() {}, getPath: () => '.', isPackaged: true },
        BrowserWindow: FakeBrowserWindow,
        screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 }, scaleFactor: 1 }) },
        clipboard: {},
        nativeImage: { createFromBuffer: () => ({}) },
        ipcMain: new EventEmitter(),
        shell: {},
      };
    }
    return realLoad.call(this, request, parent, isMain);
  };
  try {
    const { PhoneViews } = require('../../windows/phoneview.js');
    const controls = 'bottom';
    const pv = new PhoneViews({
      server: Object.assign(new EventEmitter(), { current: { name: 'Moto G64' } }),
      phone: Object.assign(new EventEmitter(), { apps: [], info: {} }),
      bridge: Object.assign(new EventEmitter(), { state: 'ready', sessionOpts: (_k, extra) => extra, via: 'wifi', adb: {}, serial: 's' }),
      getSettings: () => ({ phone: { controls } }),
      i18n: () => ({ locale: 'en', t: (k) => k }),
    });
    assert.strictEqual(pv._controls(), 'bottom');
    assert.deepStrictEqual(pv._chrome('bottom'), { w: 0, h: 68 }, 'adds 36px bottom bar height to 32px title bar');
    assert.deepStrictEqual(pv._chrome('top'), { w: 0, h: 32 });
    assert.deepStrictEqual(pv._chrome('side'), { w: 44, h: 32 });

    pv.views.set(1, { kind: 'app', app: 'com.example.app', win: new FakeBrowserWindow({}) });
    pv.views.get(1).win._min = true;
    pv.openApp('com.example.app', 'Example');
    assert.strictEqual(pv.views.get(1).win.isMinimized(), false, 'reopening a minimized app restores the window');
  } finally {
    Module._load = realLoad;
  }
}

testRendererMinimized('windows/phoneview-renderer.js');
testRendererMinimized('linux/phoneview-renderer.js');
testWindowsBottomBar();
console.log('phoneview minimized + bottom bar tests ok');
