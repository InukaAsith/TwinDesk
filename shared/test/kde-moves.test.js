// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const vm = require('node:vm');
const Module = require('node:module');
const { T } = require('../protocol');
const { Frames, capture } = require('../../linux/kde/frames');
const { target, fit, describe } = require('../../linux/kde/geometry');
const { Moves, destination } = require('../../linux/kde/moves');

const display = { displayFrequency: 60, workArea: { x: 0, y: 0, width: 1536, height: 864 } };
class TestWindow extends EventEmitter {
  constructor({ width, height }) {
    super();
    this.bounds = [width, height];
    this.webContents = new EventEmitter();
  }
  getContentSize() { return this.bounds; }
  getSize() { return this.bounds; }
  getBounds() { return display.workArea; }
  isDestroyed() { return false; }
  setMenu() {}
  setMaximumSize() {}
  loadFile() {}
}
const load = Module._load;
Module._load = function (name) {
  if (name === 'electron') return {
    BrowserWindow: TestWindow, app: { getLocale: () => 'en' },
    screen: { getPrimaryDisplay: () => display, getDisplayMatching: () => display,
      getDisplayNearestPoint: () => display, getCursorScreenPoint: () => ({ x: 5, y: 20 }) },
  };
  return load.apply(this, arguments);
};
const PcApps = require('../../linux/pcapps');
const PeerApps = require('../../windows/peerapps');
Module._load = load;

const drag = { uuid: 'test-window', pid: 12345, title: 'Demo', side: 'right', offset: 0.4, x: 20, y: 70, width: 420, height: 320 };
function model(t) {
  const settings = { pcApps: { moveWindows: false, allow: false }, pcScreen: { input: true }, keys: {} };
  const link = new EventEmitter(), helper = new EventEmitter(), sender = new EventEmitter();
  const sent = [], commands = [], streams = [], stopped = [];
  const onChange = () => {};
  Object.assign(link, { status: { state: 'connected' }, current: { transport: 'lan' }, send: m => sent.push(m) });
  Object.assign(helper, { running: true, send: (cmd, args) => commands.push({ cmd, ...args }) });
  Object.assign(sender, { start: s => streams.push(s), stop: s => stopped.push(s), inset() {}, windowGeometry() {} });
  const kvm = { mode: 'home', cfg: { mouse: true, keyboard: true }, map: { mine: [], theirs: [] }, crossingSide: 'right',
    _canDrive: () => true, blockEdge: () => false, _onHelper: () => { kvm.mode = 'driving'; } };
  const moves = new Moves({ kvm, settings, helper, onChange, apps: () => pc });
  moves.command = (w, cmd, args) => commands.push({ cmd, uuid: w.uuid, ...args });
  const pc = new PcApps({ link, settings, helper, sender, kdeMoves: moves, onChange, inputAllowed: () => false });
  settings.pcApps.moveWindows = true;
  link.emit(T.PAPP_POLICY, { accept: true });
  t.after(() => moves.shutdown());
  function start() {
    moves.drag(drag);
    moves.event({ ...drag, event: 'status', cmd: 'claim', active: true });
  }
  return { pc, moves, settings, commands, link, kvm, streams, stopped, sent, sender, start };
}

test('KWin only nominates normal moves at the outer boundary, and restores the original rectangle on exit', () => {
  const signal = () => ({ connect(fn) { this.fire = fn; } });
  const output = { name: 'panel', devicePixelRatio: 1.5, geometry: { x: 0, y: 0, width: 1200, height: 900 } };
  const w = { output, normalWindow: true, moveable: true, minimizable: true, active: true, internalId: 'one',
    frameGeometry: { x: 31, y: 42, width: 512, height: 312 } };
  for (const key of ['outputChanged', 'interactiveMoveResizeStarted', 'interactiveMoveResizeStepped', 'interactiveMoveResizeFinished',
    'frameGeometryChanged', 'captionChanged', 'activeChanged', 'minimizedChanged']) w[key] = signal();
  const workspace = { clientArea: () => output.geometry, screens: [output], stackingOrder: [w], windowAdded: signal(), windowRemoved: signal(),
    cursorPos: { x: 70, y: 80 }, virtualScreenGeometry: { x: -500, y: 0, width: 1700, height: 900 } };
  const events = [], routed = [];
  let next;
  vm.runInNewContext(fs.readFileSync(require.resolve('../../linux/kde/kwin.js'), 'utf8'), {
    workspace, KWin: { MaximizeArea: 1 }, callDBus(bus, path, iface, method, arg, payload, callback) {
      if (method === 'Send') {
        assert.equal(bus, 'org.kde.KWin');
        assert.equal(arg, 'one');
        routed.push(JSON.parse(payload));
        callback?.(true);
        return;
      }
      if (method === 'Next') next = arg;
      else events.push(JSON.parse(arg));
    },
  });
  function gesture(move, x) {
    w.move = move;
    workspace.cursorPos.x = x;
    w.interactiveMoveResizeStarted.fire();
    w.interactiveMoveResizeStepped.fire();
    w.move = false;
    w.interactiveMoveResizeFinished.fire();
  }
  gesture(true, 120);
  gesture(false, 1199);
  assert.deepEqual(events.map(e => e.event), ['ready']);
  gesture(true, 1199);
  assert.equal(events.at(-1).side, 'right');
  const cmd = cmd => next(JSON.stringify({ uuid: 'one', cmd, width: 512, height: 312 }));
  cmd('claim');
  cmd('park');
  assert.equal(w.minimized, true);
  const input = { t: T.IN_DOWN, b: 0, x: .3, y: .7 };
  next(JSON.stringify({ uuid: 'one', cmd: 'input', input }));
  assert.deepEqual(routed, [{ t: 'prepare' }, input]);
  assert.equal(w.minimized, true);
  next(JSON.stringify({ uuid: 'one', cmd: 'resize', width: 408, height: 220 }));
  assert.equal(w.frameGeometry.width, 408);
  assert.equal(w.minimized, true);
  const popup = (id, owner, dx, dy) => ({
    internalId: id, transientFor: owner, popupWindow: true, frameGeometryChanged: signal(),
    frameGeometry: { x: w.frameGeometry.x + dx, y: w.frameGeometry.y + dy, width: 160, height: 250 },
  });
  const menu = popup('menu', w, 200, 0);
  const child = popup('child', menu, -50, 0);
  workspace.windowAdded.fire(menu);
  workspace.windowAdded.fire(child);
  assert.deepEqual(events.at(-1).capture, { width: 458, height: 250 });
  assert.equal(events.at(-1).width, 408);
  child.frameGeometry.x += 50;
  child.frameGeometryChanged.fire();
  assert.deepEqual(events.at(-1).capture, { width: 408, height: 250 });
  const count = events.length;
  workspace.windowAdded.fire(popup('foreign', { internalId: 'other' }, 500, 500));
  assert.equal(events.length, count);
  workspace.windowRemoved.fire(child);
  workspace.windowRemoved.fire(menu);
  assert.deepEqual(events.at(-1).capture, { width: 408, height: 220 });
  assert.equal(workspace.activeWindow, undefined);
  w.minimized = false;
  w.minimizedChanged.fire();
  for (const t of [T.IN_MOVE, T.IN_UP, T.IN_WHEEL, T.IN_KEY_DOWN, 'release']) {
    next(JSON.stringify({ uuid: 'one', cmd: 'input', input: { t } }));
  }
  cmd('resize');
  assert.equal(w.minimized, false);
  assert.deepEqual(routed.slice(2), [{ t: 'release' }]);
  next(JSON.stringify({ uuid: 'one', cmd: 'input', input }));
  assert.equal(w.minimized, true);
  assert.deepEqual(routed.at(-1), input);
  w.frameGeometry.x = 999;
  cmd('stop');
  assert.equal(w.minimized, false);
  assert.equal(w.frameGeometry.x, 31);
});

test('disabled, unpaired, out of zone, locked, Bluetooth and declined gestures stay local', t => {
  const { moves, kvm, pc, link, settings, commands } = model(t);
  Object.assign(kvm.map, {
    mine: [{ id: 1, x: 0, y: 0, w: 1600, h: 1000 }],
    theirs: [{ id: 2, x: 0, y: 0, w: 800, h: 600 }],
    arrange: { side: 'right', along: 100 },
  });
  assert.equal(destination(kvm, pc, drag), pc);
  moves.drag({ ...drag, offset: .8 });
  moves.drag({ ...drag, side: 'left' });
  kvm.locked = true;
  moves.drag(drag);
  kvm.locked = false;
  link.current.transport = 'ble';
  moves.drag(drag);
  link.current.transport = 'lan';
  settings.pcApps.moveWindows = false;
  moves.drag(drag);
  settings.pcApps.moveWindows = true;
  link.status.state = 'closed';
  moves.drag(drag);
  link.status.state = 'connected';
  pc.macAccepts = false;
  moves.drag(drag);
  assert.equal(pc.moved.size, 0);
  assert.deepEqual(commands, []);
});

test('mesh resolves the intersected peer and refuses an unlinked edge', t => {
  const { kvm, pc } = model(t);
  kvm.layoutSync = { cross: () => ({ to: 'B' }) };
  kvm._canDriveTo = id => id === 'B';
  const apps = { unit: id => id === 'B' ? pc : null };
  assert.equal(destination(kvm, apps, drag), pc);
  kvm._canDriveTo = () => false;
  assert.equal(destination(kvm, apps, drag), undefined);
});

test('only the claimed UUID streams, only after connection is it parked, and policy revocation returns it', t => {
  const { start, pc, commands, streams, stopped, sent, sender, link } = model(t);
  start();
  assert.equal(streams.length, 1);
  assert.equal(streams[0].kdeWindow, drag.uuid);
  assert.equal(streams[0].sourceId, undefined);
  assert.equal(pc.allowed, false);
  assert.equal(sent.at(-1).windows[0].moved, true);
  assert.ok(!JSON.stringify(sent).includes(drag.uuid));
  assert.ok(!commands.some(c => c.cmd === 'park'));
  sender.emit('state', 1, { status: 'live' });
  assert.equal(commands.at(-1).cmd, 'park');
  link.emit(T.PAPP_POLICY, { accept: false });
  assert.deepEqual(stopped, [1]);
  assert.equal(pc.moved.size, 0);
  assert.equal(commands.at(-1).cmd, 'return');
  assert.equal(sent.at(-1).windows.length, 0);
});

test('only authorized minimized windows get direct plugin input without a local focus or cursor command', t => {
  const { start, moves, sender, link, commands, settings } = model(t);
  start();
  sender.emit('state', 1, { status: 'live' });
  moves.event({ ...drag, event: 'status', cmd: 'park', active: false, minimized: true });
  const msg = { t: T.IN_DOWN, x: .2, y: .7, b: 0, wid: 1 };
  link.emit(msg.t, { ...msg, wid: 12 });
  settings.pcScreen.input = false;
  link.emit(msg.t, msg);
  assert.equal(commands.at(-1).cmd, 'park');
  settings.pcScreen.input = true;
  link.emit(msg.t, msg);
  assert.deepEqual(commands.at(-1), { cmd: 'input', uuid: drag.uuid, input: { t: T.IN_DOWN, b: 0, x: .2, y: .7 } });
  link.emit(T.IN_KEY_DOWN, { t: T.IN_KEY_DOWN, wid: 1, code: 'KeyS' });
  assert.equal(commands.at(-1).input.code, 'KeyS');
  link.emit('closed');
  assert.ok(commands.some(c => c.input?.t === 'release'));
  assert.ok(!commands.some(c => ['moveTo', 'inject', 'focus'].includes(c.cmd)));
  assert.equal(moves.windows.size, 0);
});

test('app visibility changes and helper events preserve a KWin move, disabling moves returns it', t => {
  const { pc, moves, settings, start, streams, stopped } = model(t);
  start();
  moves.apply = () => {};
  let changed = 0;
  pc.offer.changed = () => changed++;
  settings.pcApps.hidden = ['org.kde.dolphin'];
  pc.apply();
  assert.equal(changed, 1);
  assert.deepEqual(pc.view().hidden, settings.pcApps.hidden);
  pc.helper.emit('event', 'winShown');
  assert.equal(pc.timer, null);
  assert.equal(streams.length, 1);
  assert.deepEqual(stopped, []);
  settings.pcApps.moveWindows = false;
  pc.apply();
  assert.deepEqual(stopped, [1]);
});

test('capture failure and late claims do not retain or restart a session', t => {
  const { moves, start, sender, streams, stopped, pc } = model(t);
  start();
  sender.emit('state', 1, { status: 'failed', error: 'test failure' });
  moves.event({ ...drag, cmd: 'claim' });
  assert.equal(pc.moved.size, 0);
  assert.equal(streams.length, 1);
  assert.deepEqual(stopped, [1]);
});

test('I420 framing handles odd dimensions, split headers, backpressure and invalid sizes', () => {
  const frames = new Frames();
  function packet(n) {
    const header = Buffer.alloc(8);
    header.writeUInt32LE(5, 0);
    header.writeUInt32LE(3, 4);
    return Buffer.concat([header, Buffer.alloc(27, n)]);
  }
  const received = [];
  frames.pull(f => received.push(f.data[0]));
  for (const b of packet(1)) frames.push(Buffer.of(b));
  frames.push(Buffer.concat([packet(2), packet(3)]));
  frames.pull(f => received.push(f.data[0]));
  assert.deepEqual(received, [1, 3]);
  assert.throws(() => frames.push(Buffer.alloc(8, 255)), /dimensions/);
});

test('popup capture bounds never resize the proxy or end the WebRTC session', t => {
  const { pc, moves, start, sender, stopped, sent, streams } = model(t);
  const sizes = [];
  sender.windowGeometry = (session, info) => sizes.push([session, info.capture]);
  start();
  sender.emit('state', 1, { status: 'live' });
  const count = sent.length;
  const size = pc.moved.get(1).size;
  const large = { width: 420, height: 680 }, normal = { width: 420, height: 320 };
  for (const capture of [large, normal]) moves.event({ ...drag, event: 'change', minimized: true, capture });
  assert.deepEqual(sizes.slice(-2), [[1, large], [1, normal]]);
  assert.equal(pc.moved.get(1).size, size);
  assert.equal(sent.length, count);
  assert.equal(streams.length, 1);
  assert.deepEqual(stopped, []);
});

test('a delayed popup frame after dismissal triggers only one capture recovery', async t => {
  const sources = [];
  const feed = capture('test-window', 30, assert.fail, (id, fps, fail, frames) => {
    sources.push(frames);
    return () => {};
  });
  t.after(() => feed.stop());
  function packet(height) {
    const data = Buffer.alloc(8 + 6 * height);
    data.writeUInt32LE(4, 0);
    data.writeUInt32LE(height, 4);
    return data;
  }
  sources[0].push(packet(4));
  feed.geometry({ width: 4, height: 4, scale: 1, capture: { width: 4, height: 10 } });
  sources[0].push(packet(10));
  await new Promise(resolve => setTimeout(resolve, 450));
  assert.equal(sources.length, 1);
  sources[0].push(packet(4));
  feed.geometry({ width: 4, height: 4, scale: 1 });
  sources[0].push(packet(10));
  await new Promise(resolve => setTimeout(resolve, 450));
  assert.equal(sources.length, 2);
  sources[1].push(packet(10));
  await new Promise(resolve => setTimeout(resolve, 450));
  assert.equal(sources.length, 2);
});

test('only a persistent capture size mismatch reopens the source and keeps the pending pull', async t => {
  const sources = [];
  let closed = 0;
  const feed = capture('test-window', 30, assert.fail, (id, fps, fail, frames) => {
    sources.push(frames);
    return () => { closed++; };
  });
  t.after(() => feed.stop());
  const wait = () => new Promise(resolve => setTimeout(resolve, 430));
  const frame = Buffer.alloc(8 + 24);
  frame.writeUInt32LE(4, 0);
  frame.writeUInt32LE(4, 4);
  sources[0].push(frame);
  const received = [];
  const pull = () => feed.pull(f => received.push(f.width));
  pull();
  pull();
  feed.geometry({ width: 800, height: 600, scale: 1 });
  feed.geometry({ width: 2, height: 2, scale: 2 });
  await wait();
  assert.equal(sources.length, 1);
  feed.geometry({ width: 800, height: 600, scale: 1 });
  await wait();
  assert.equal(closed, 1);
  assert.equal(sources.length, 2);
  sources[1].push(frame);
  assert.deepEqual(received, [4, 4]);
});

test('returning home releases the plugin and requires a fresh click from the viewer', t => {
  const { moves, kvm, start, sender, commands, link } = model(t);
  start();
  sender.emit('state', 1, { status: 'live' });
  moves.event({ ...drag, event: 'status', cmd: 'park', minimized: true });
  link.emit(T.IN_DOWN, { t: T.IN_DOWN, wid: 1, x: .3, y: .5, b: 0 });
  assert.equal(commands.at(-1).cmd, 'input');
  kvm.mode = 'home';
  moves.modeChanged();
  assert.equal(commands.at(-1).input.t, 'release');
  const before = commands.length;
  for (const type of [T.IN_MOVE, T.IN_UP, T.IN_KEY_DOWN, T.IN_WHEEL]) {
    link.emit(type, { t: type, wid: 1, x: .1, y: .1, code: 'KeyA', b: 0 });
  }
  assert.equal(commands.length, before);
  assert.equal(moves.receiver, null);
  const click = () => link.emit(T.IN_DOWN, { t: T.IN_DOWN, wid: 1, x: .1, y: .1, b: 0 });
  kvm.mode = 'driven';
  click();
  kvm.mode = 'driving';
  kvm.partner = 'another-pc';
  click();
  assert.equal(commands.length, before);
  kvm.mode = 'home';
  click();
  link.emit(T.IN_UP, { t: T.IN_UP, wid: 1, x: .1, y: .1, b: 0 });
  assert.deepEqual(commands.slice(before).map(c => c.input.t), [T.IN_DOWN, T.IN_UP]);
});

test('plugin rejects malformed, unselected and locked input and allows a fresh click after release', t => {
  const { moves, kvm, start, sender, commands, link } = model(t);
  start();
  sender.emit('state', 1, { status: 'live' });
  moves.event({ ...drag, event: 'status', cmd: 'park', minimized: true });
  const down = { t: T.IN_DOWN, wid: 1, x: .4, y: .5, b: 0 };
  link.emit(T.IN_DOWN, { ...down, x: NaN });
  link.emit(T.IN_DOWN, { ...down, b: -1 });
  kvm.locked = true;
  link.emit(T.IN_DOWN, down);
  kvm.locked = false;
  assert.equal(commands.at(-1).cmd, 'park');
  link.emit(T.IN_DOWN, down);
  moves.event({ event: 'blocked', uuid: drag.uuid });
  link.emit(T.IN_KEY_DOWN, { t: T.IN_KEY_DOWN, wid: 1, code: 'KeyA' });
  assert.equal(commands.at(-1).input.t, 'release');
  link.emit(T.IN_DOWN, down);
  link.emit(T.IN_KEY_DOWN, { t: T.IN_KEY_DOWN, wid: 1, code: 'X'.repeat(1024) });
  assert.equal(commands.at(-1).input.t, T.IN_DOWN);
});

test('hover, wheel, typing and a locally restored window never initiate focus', t => {
  const { moves, start, sender, commands, link } = model(t);
  start();
  sender.emit('state', 1, { status: 'live' });
  moves.event({ ...drag, event: 'status', cmd: 'park', minimized: true });
  for (const type of [T.IN_MOVE, T.IN_KEY_DOWN, T.IN_WHEEL, T.IN_UP]) {
    link.emit(type, { t: type, wid: 1, x: .1, y: .1, code: 'KeyA', b: 0 });
  }
  assert.equal(commands.at(-1).cmd, 'park');
  const w = moves.windows.get(drag.uuid);
  const session = w.pc.streams.get(1);
  link.emit(T.IN_DOWN, { t: T.IN_DOWN, wid: 1, x: .3, y: .4, b: 0 });
  moves.event({ ...drag, event: 'change', active: true, minimized: false });
  assert.equal(commands.at(-1).input.t, 'release');
  assert.equal(w.pc.moved.get(1), w);
  assert.ok(session);
  assert.equal(w.pc.streams.get(1), session);
  link.emit(T.IN_DOWN, { t: T.IN_DOWN, wid: 1, x: 0, y: 0, b: 0 });
  assert.equal(commands.at(-1).input.t, T.IN_DOWN);
  assert.ok(!commands.some(c => ['inject', 'moveTo', 'focus'].includes(c.cmd)));
});

test('Windows sizes round trip in DIP at fractional scales, including a resize before video is live', t => {
  const { pc, moves, start, kvm, link, sent } = model(t);
  kvm.map.theirs = [{ w: 1536, h: 864, primary: true, scale: 1.25 }];
  start();
  const initial = sent.at(-1).windows[0];
  assert.deepEqual([initial.scale, initial.w, initial.h], [1.25, 525, 400]);
  link.emit(T.PAPP_SIZE, { wid: 1, w: 556, h: 268 });
  const w = pc.moved.get(1);
  assert.deepEqual(w.size, { width: 445, height: 214 });
  link.emit(T.PAPP_SIZE, { wid: 1, w: 2500, h: 1250 });
  assert.deepEqual(w.size, { width: 1536, height: 768 });
  link.emit(T.PAPP_SIZE, { wid: 1, w: 556, h: 268 });
  for (const scale of [1, 1.25, 1.5, 1.75, 2]) {
    w.target.scale = scale;
    const wire = describe(w);
    moves.resize(w, wire.w, wire.h);
    assert.deepEqual(w.size, { width: 445, height: 214 });
  }
});

test('uses DPI of the arrival display and fits an oversized window proportionally', () => {
  const map = { theirs: [
    { x: 0, y: 0, w: 1920, h: 1080, primary: true, scale: 1 },
    { x: 0, y: 1080, w: 1440, h: 960, scale: 1.5 },
  ], toPeer: () => 0.8 };
  const display = target({ map }, { link: {} }, drag);
  assert.deepEqual(display, { width: 2160, height: 1440, scale: 1.5 });
  const fitted = fit(2400, 1200, display);
  assert.equal(fitted.width, fitted.height * 2);
  assert.ok(fitted.width < 1440 && fitted.height < 960);
});

test('stock Windows receiver sends drag, maximize and restore sizes to the same KWin session', async t => {
  const { start, kvm, pc, link, sent, streams, stopped } = model(t);
  kvm.map.theirs = [{ w: 1536, h: 864, primary: true, scale: 1.25 }];
  start();
  const peer = Object.assign(Object.create(PeerApps.prototype), {
    settings: {}, wins: new Map(), list: [], peerName: () => 'Linux', onChange() {},
    link: { peerOs: 'linux', status: link.status, send: m => link.emit(m.t, m) },
  });
  const received = [];
  link.on(T.PAPP_SIZE, m => received.push(m));
  peer._sync(sent.at(-1).windows);
  const { win } = peer.wins.get(1);
  assert.deepEqual(win.getContentSize(), [420, 320]);
  const resize = async (width, height) => {
    win.bounds = [width, height];
    win.emit('resize');
    await new Promise(resolve => setTimeout(resolve, 145));
  };
  await resize(420, 320);
  assert.equal(received.length, 0);
  await resize(445, 214);
  assert.deepEqual(received[0], { t: T.PAPP_SIZE, wid: 1, w: 556, h: 268 });
  await resize(1536, 824);
  assert.deepEqual(pc.moved.get(1).size, { width: 1536, height: 824 });
  win.bounds = [540, 330];
  win.emit('resize');
  win.emit('resized');
  assert.deepEqual(pc.moved.get(1).size, { width: 540, height: 330 });
  assert.equal(streams.length, 1);
  assert.deepEqual(stopped, []);
  win.emit('closed');
});

test('initial geometry comes from the drag origin, then reflects constrained application sizes', async t => {
  const { moves, sender, link, sent, pc, kvm } = model(t);
  kvm.map.theirs = [{ w: 1536, h: 864, scale: 1.25 }];
  moves.drag({ ...drag, width: 860, height: 800, home: drag });
  moves.event({ ...drag, cmd: 'claim', event: 'status' });
  assert.equal(sent.at(-1).windows[0].w, 525);
  sender.emit('state', 1, { status: 'live' });
  link.emit(T.PAPP_SIZE, { wid: 1, w: 556, h: 268 });
  moves.event({ ...drag, event: 'change', minimized: true, width: 441, height: 210 });
  assert.equal(pc.windows[0].w, 556);
  await new Promise(resolve => setTimeout(resolve, 1700));
  assert.equal(pc.windows[0].w, 551);
  assert.equal(pc.windows[0].h, 263);
});
