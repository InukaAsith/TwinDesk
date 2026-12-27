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
  const w = { output, normalWindow: true, moveable: true, minimizable: true, active: true, internalId: 'one', pid: 42,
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
    internalId: id, transientFor: owner, pid: w.pid, popupWindow: true, hidden: true, hiddenChanged: signal(), frameGeometryChanged: signal(),
    frameGeometry: { x: w.frameGeometry.x + dx, y: w.frameGeometry.y + dy, width: 160, height: 250 },
  });
  const menu = popup('menu', w, 200, 0);
  const child = popup('child', menu, -50, 0);
  workspace.windowAdded.fire(menu);
  workspace.windowAdded.fire(child);
  assert.deepEqual(events.at(-1).capture, { width: 458, height: 250 });
  assert.deepEqual(events.at(-1).menus.map(m => [m.uuid, m.x]), [['menu', 200], ['child', -50]]);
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
  const transient = (id, pid) => {
    const window = { ...w, internalId: id, transientFor: w, pid, minimized: false, dialog: false };
    for (const key of Object.keys(w)) if (w[key]?.connect) window[key] = signal();
    workspace.windowAdded.fire(window);
    return window;
  };
  const foreign = transient('other-process', 99);
  assert.equal(foreign.minimized, false);
  const props = transient('props', 42);
  assert.equal(props.minimized, true);
  assert.equal(events.at(-1).event, 'child');
  assert.equal(events.at(-1).owner, 'one');
  next(JSON.stringify({ uuid: 'props', cmd: 'return' }));
  assert.equal(props.minimized, false);
  w.minimized = false;
  w.minimizedChanged.fire();
  assert.equal(transient('local-dialog', 42).minimized, false);
  const localMenu = popup('local-menu', w, 0, -80);
  localMenu.hidden = false;
  workspace.windowAdded.fire(localMenu);
  assert.equal(events.at(-1).menus[0].local, true);
  assert.equal(events.at(-1).capture.height, 300);
  workspace.windowRemoved.fire(localMenu);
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

test('remote child toplevel has its own input and stream, and closing it preserves the owner', t => {
  const { start, pc, moves, sender, link, streams, stopped, commands, sent } = model(t);
  start();
  sender.emit('state', 1, { status: 'live' });
  moves.event({ ...drag, event: 'change', minimized: true });
  const child = { ...drag, event: 'child', uuid: 'properties', minimized: true, owner: drag.uuid, title: 'Details' };
  moves.event(child);
  assert.equal(commands.at(-1).cmd, 'return');
  const click = { t: T.IN_DOWN, b: 0, x: .2, y: .4, wid: 1 };
  link.emit(click.t, click);
  moves.event({ ...child, pid: drag.pid + 1 });
  assert.equal(commands.at(-1).cmd, 'return');
  assert.equal(streams.length, 1);
  moves.event(child);
  assert.equal(streams[1].kdeWindow, child.uuid);
  assert.equal(streams[1].kdeParent, undefined);
  assert.equal(sent.at(-1).windows[1].moved, true);
  assert.equal(sent.at(-1).windows[1].title, child.title);
  sender.emit('state', 2, { status: 'live' });
  link.emit(click.t, { ...click, wid: 2 });
  link.emit(T.IN_UP, { ...click, t: T.IN_UP, wid: 2 });
  assert.equal(commands.at(-1).uuid, child.uuid);
  assert.equal(commands.at(-1).input.click, true);
  moves.event({ event: 'gone', uuid: child.uuid });
  assert.deepEqual(stopped, [2]);
  assert.equal(pc.streams.get(1), 1);
  link.emit(click.t, click);
  moves.event(child);
  link.emit(T.PAPP_RETURN, { wid: 1 });
  assert.equal(pc.moved.size, 0);
  assert.equal(moves.windows.size, 0);
  assert.deepEqual(stopped, [2, 1, 3]);
  assert.deepEqual(commands.filter(m => m.cmd === 'return').slice(-2).map(m => m.uuid), [drag.uuid, child.uuid]);
});

test('local popups keep their own proxy, clipping and click target without parking the owner', t => {
  const { start, moves, sender, link, streams, commands, stopped } = model(t);
  const { Layers } = require('../../linux/kde/layers');
  const layers = new Layers();
  sender.windowGeometry = (_, g) => layers.geometry(g);
  start();
  sender.emit('state', 1, { status: 'live' });
  link.emit(T.IN_DOWN, { t: T.IN_DOWN, b: 1, x: .2, y: .4, wid: 1 });
  moves.event({ ...drag, event: 'change', minimized: true });
  const root = { ...drag, width: 4, height: 4, scale: 1, event: 'change', minimized: false };
  layers.push({ width: 4, height: 4, data: Buffer.alloc(24, 11) });
  const menu = { uuid: 'local', x: -4, y: -4, width: 6, height: 6, local: true };
  moves.event({ ...root, capture: { width: 8, height: 8 }, menus: [menu] });
  assert.equal(streams.length, 2);
  assert.equal(streams[1].kdeParent, 1);
  const local = layers.popup(menu.uuid);
  const data = Buffer.alloc(96, 22);
  data.fill(33, 0, 32);
  layers.push({ width: 8, height: 8, data });
  let frame;
  layers.main.pull(f => { frame = f; });
  assert.deepEqual([frame.width, frame.height], [4, 4]);
  assert.deepEqual([...frame.data.subarray(0, 4)], [11, 11, 22, 22]);
  local.pull(f => { frame = f; });
  assert.deepEqual([frame.width, frame.height, frame.data[0]], [6, 6, 33]);
  const event = { wid: 2, b: 0, x: .5, y: .8 };
  const before = commands.length;
  link.emit(T.IN_DOWN, { t: T.IN_DOWN, ...event });
  assert.equal(commands.length, before);
  link.emit(T.IN_UP, { t: T.IN_UP, ...event });
  assert.deepEqual(commands.at(-1).input, { t: T.IN_DOWN, x: .5, y: .8, b: 0, popup: menu.uuid, click: true, local: true });
  assert.ok(!moves.receiver);
  link.emit(T.IN_DOWN, { t: T.IN_DOWN, ...event });
  moves.modeChanged();
  link.emit(T.IN_UP, { t: T.IN_UP, ...event });
  assert.equal(commands.length, before + 1);
  moves.event({ ...root, capture: { width: 4, height: 4 }, menus: [], minimized: false });
  assert.deepEqual(stopped, [2]);
  link.emit(T.IN_UP, { t: T.IN_UP, ...event });
  assert.equal(commands.length, before + 1);
  layers.push({ width: 4, height: 4, data: Buffer.alloc(24, 44) });
  layers.main.pull(f => { frame = f; });
  assert.equal(frame.data[0], 44);
});

test('KDE announces independent owned menus and routes only their live pointer packets', t => {
  const { start, pc, moves, sender, link, streams, stopped, commands, sent, kvm } = model(t);
  kvm.map.theirs = [{ primary: true, w: 1536, h: 864, scale: 1.25 }];
  start();
  sender.emit('state', 1, { status: 'live' });
  const change = menus => moves.event({ ...drag, event: 'change', minimized: true, menus });
  change([]);
  const click = { t: T.IN_DOWN, x: .25, y: .4, b: 1, wid: 1 };
  link.emit(click.t, click);
  const menu = { uuid: 'first-menu', x: -80, y: 100, width: 240, height: 500 };
  const child = { uuid: 'child-menu', x: 160, y: 110, width: 120, height: 100 };
  change([menu, child]);
  const list = sent.at(-1).windows;
  assert.deepEqual(list.map(w => w.wid), [1, 2, 3]);
  assert.deepEqual(list[1], { wid: 2, owner: 1, popup: true, id: 'moved', x: -100, y: 125, w: 300, h: 625, scale: 1.25 });
  assert.equal(list[2].owner, 1);
  assert.ok(!JSON.stringify(list).includes(menu.uuid));
  assert.equal(streams[2].kdeParent, 1);
  assert.equal(streams[2].kdeWindow, child.uuid);
  assert.equal(pc.moved.size, 1);
  link.emit(click.t, { ...click, wid: 3, popup: 'untrusted' });
  assert.deepEqual(commands.at(-1), { cmd: 'input', uuid: drag.uuid,
    input: { t: click.t, x: .25, y: .4, b: 1, popup: child.uuid } });
  const count = commands.length;
  change([{ ...menu, x: 24 }]);
  assert.deepEqual(stopped, [3]);
  assert.equal(sent.at(-1).windows[1].wid, 2);
  link.emit(click.t, { ...click, wid: 3 });
  link.emit(T.PAPP_SIZE, { wid: 2, w: 200, h: 300 });
  link.emit(T.PAPP_CLOSE, { wid: 2 });
  assert.equal(commands.length, count);
  sender.emit('state', 2, { status: 'failed' });
  assert.deepEqual(stopped, [3, 2]);
  assert.equal(pc.streams.get(4), 4);
  sender.emit('state', 2, { status: 'closed' });
  assert.equal(pc.streams.get(4), 4);
  change([menu]);
  sender.emit('state', 4, { status: 'failed' });
  assert.deepEqual(stopped, [3, 2, 4]);
  assert.equal(pc.streams.get(1), 1);
  assert.equal(pc.moved.get(1).live, true);
});

test('KWin union is split into live I420 layers even when video arrives before geometry', () => {
  const { Layers } = require('../../linux/kde/layers');
  const layers = new Layers();
  const frame = (w, h, n) => ({ width: w, height: h, data: Buffer.alloc(w * h + 2 * Math.ceil(w / 2) * Math.ceil(h / 2), n) });
  const root = { width: 5, height: 3, scale: 1, capture: { width: 5, height: 3 } };
  const menu = { uuid: 'menu', x: -3, y: -2, width: 5, height: 7 };
  const read = layer => { let data; layer.pull(f => { data = f; }); return data; };
  layers.geometry(root);
  layers.push(frame(5, 3, 11));
  assert.equal(read(layers.main).data.length, 27);
  const popup = layers.popup(menu.uuid);
  layers.push(frame(8, 7, 42));
  assert.equal(layers.main.pending, false);
  layers.geometry({ ...root, capture: { width: 8, height: 7 }, menus: [menu] });
  const main = read(layers.main), first = read(popup);
  assert.deepEqual([...main.data.subarray(0, 5)], [11, 11, 42, 42, 42]);
  assert.equal(main.data[15], 11);
  assert.equal(main.data[21], 11);
  assert.deepEqual(first, frame(5, 7, 42));
  const sub = layers.popup('nested');
  layers.geometry({ ...root, capture: { width: 8, height: 7 }, menus: [menu,
    { uuid: 'nested', x: -3, y: -2, width: 3, height: 3 }] });
  layers.push(frame(8, 7, 73));
  assert.deepEqual(read(sub), frame(3, 3, 73));
  assert.deepEqual([...read(popup).data.subarray(0, 5)], [42, 42, 42, 73, 73]);
  assert.deepEqual([...read(layers.main).data.subarray(0, 5)], [11, 11, 73, 73, 73]);
  sub.stop();
  popup.stop();
  layers.geometry(root);
  layers.push(frame(8, 7, 88));
  assert.equal(layers.main.pending, false);
  layers.push(frame(5, 3, 90));
  assert.deepEqual(read(layers.main), frame(5, 3, 90));
});

function popupCapture(t, y) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sources = [];
  const feed = capture('owner', 30, assert.fail, (id, fps, fail, frames) => {
    sources.push(frames);
    return () => {};
  });
  t.after(() => feed.stop());
  const root = { width: 4, height: 4, scale: 1, capture: { width: 4, height: 4 }, menus: [] };
  function packet(height, value) {
    const data = Buffer.alloc(8 + 6 * height, value);
    data.writeUInt32LE(4, 0);
    data.writeUInt32LE(height, 4);
    return data;
  }
  feed.geometry(root);
  sources[0].push(packet(4, 11));
  feed.pull(f => assert.equal(f.data[0], 11));
  const popup = feed.popup('menu', assert.fail);
  const menu = { uuid: 'menu', x: 0, y, width: 4, height: 2 };
  feed.geometry({ ...root, menus: [menu], capture: { width: 4, height: 4 - y } });
  sources[0].push(packet(4 - y, 11));
  return { feed, popup, root, packet, sources };
}

test('a static toplevel replays its only frame when the viewer connects late', t => {
  const { feed, popup } = popupCapture(t, 0);
  popup.stop();
  const received = [];
  feed.pull(f => received.push(f.data[0]));
  assert.deepEqual(received, []);
  feed.refresh();
  assert.deepEqual(received, [11]);
  feed.pull(f => received.push(f.data[0]));
  t.mock.timers.tick(500);
  assert.deepEqual(received, [11]);
});

test('closing a menu above the owner keeps delivering the owner even if the new node keeps union bounds', t => {
  const { feed, popup, root, packet, sources } = popupCapture(t, -6);
  popup.stop();
  feed.geometry(root);
  const received = [];
  const pull = () => feed.pull(f => received.push([f.width, f.height, f.data[0], f.data[16], f.data[20]]));
  pull();
  sources[0].push(packet(10, 15));
  t.mock.timers.tick(250);
  assert.equal(sources.length, 2);
  sources[0].push(packet(4, 17));
  assert.equal(received.length, 0);
  const stale = packet(10, 21);
  stale.fill(22, 8 + 6 * 4, 8 + 40);
  stale.fill(23, 8 + 40 + 3 * 2, 8 + 50);
  stale.fill(24, 8 + 50 + 3 * 2);
  sources[1].push(stale);
  pull();
  sources[1].push(packet(10, 31));
  t.mock.timers.tick(1000);
  assert.equal(sources.length, 2);
  pull();
  sources[1].push(packet(4, 41));
  assert.deepEqual(received, [[4, 4, 22, 23, 24], [4, 4, 31, 31, 31], [4, 4, 41, 41, 41]]);
});

test('a static popup resends on connect and a silent same-size dismissal resumes the pending owner pull', t => {
  const { feed, popup, root, packet, sources } = popupCapture(t, 0);
  const received = [];
  popup.pull(f => received.push(f.data[0]));
  popup.pull(f => received.push(f.data[0]));
  assert.deepEqual(received, [11]);
  popup.refresh();
  assert.deepEqual(received, [11, 11]);
  popup.stop();
  feed.geometry(root);
  feed.pull(f => received.push(f.data[0]));
  t.mock.timers.tick(250);
  assert.equal(sources.length, 2);
  sources[1].push(packet(4, 33));
  assert.deepEqual(received, [11, 11, 33]);
  t.mock.timers.tick(3000);
  assert.equal(sources.length, 2);
});

test('a fresh owner frame cancels recovery and only an unpainted active popup times out', t => {
  const { feed, popup, root, packet, sources } = popupCapture(t, 0);
  popup.stop();
  feed.geometry(root);
  sources[0].push(packet(4, 29));
  const errors = [];
  feed.popup('closed', assert.fail).stop();
  feed.popup('missing', error => errors.push(error));
  t.mock.timers.tick(3000);
  assert.equal(sources.length, 1);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /popup frame/);
  feed.pull(f => assert.equal(f.data[0], 29));
});

test('a stalled popup retries from its own cached frame and a sent frame clears the deadline', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { Layers } = require('../../linux/kde/layers');
  const layers = new Layers(), failures = [];
  const root = { width: 4, height: 4, scale: 1, capture: { width: 4, height: 4 } };
  const menu = { uuid: 'menu', x: 0, y: 0, width: 4, height: 2 };
  const open = () => layers.popup(menu.uuid, reason => failures.push(reason));
  layers.geometry({ ...root, menus: [menu] });
  const stalled = open();
  layers.push({ width: 4, height: 4, data: Buffer.alloc(24, 52) });
  t.mock.timers.tick(3000);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /handshake/);
  stalled.stop();
  const active = open(), received = [];
  const read = () => active.pull(frame => received.push(frame.data[0]));
  read();
  active.refresh();
  read();
  read();
  active.sent();
  t.mock.timers.tick(4000);
  assert.deepEqual(received, [52, 52, 52]);
  assert.equal(failures.length, 1);
  active.stop();
  const silent = open();
  silent.refresh();
  t.mock.timers.tick(4000);
  assert.equal(failures.length, 2);
  assert.match(failures[1], /sending/);
  silent.stop();
  layers.geometry(root);
  assert.equal(layers.cached.size, 0);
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
