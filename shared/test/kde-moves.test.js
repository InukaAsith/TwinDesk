// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const vm = require('node:vm');
const Module = require('node:module');
const { T } = require('../protocol');
const { Frames } = require('../../linux/kde/frames');
const { Moves, destination, point } = require('../../linux/kde/moves');

const load = Module._load;
Module._load = function (name) {
  if (name === 'electron') return { screen: { getPrimaryDisplay: () => ({ displayFrequency: 60 }) } };
  return load.apply(this, arguments);
};
const PcApps = require('../../linux/pcapps');
Module._load = load;

const drag = { uuid: 'test-window', pid: 12345, title: 'Demo', side: 'right', offset: 0.4, x: 20, y: 70, width: 420, height: 320 };
function model(t) {
  const settings = { pcApps: { moveWindows: false, allow: false }, pcScreen: { input: true }, keys: {} };
  const link = new EventEmitter(), helper = new EventEmitter(), sender = new EventEmitter();
  const sent = [], commands = [], streams = [], stopped = [];
  const onChange = () => {};
  Object.assign(link, { status: { state: 'connected' }, current: { transport: 'lan' }, send: m => sent.push(m) });
  Object.assign(helper, { running: true, send: (cmd, args) => commands.push({ cmd, ...args }) });
  Object.assign(sender, { start: s => streams.push(s), stop: s => stopped.push(s), inset() {} });
  const kvm = { mode: 'home', cfg: { mouse: true }, map: { zones: () => '0.1000-0.7000' }, crossingSide: 'right',
    _canDrive: () => true, blockEdge: () => false, _onHelper: () => { kvm.mode = 'driving'; } };
  const moves = new Moves({ kvm, settings, helper, onChange, apps: () => pc });
  moves.command = (w, cmd) => commands.push({ cmd, uuid: w.uuid });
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
  const w = { normalWindow: true, moveable: true, minimizable: true, active: true, internalId: 'one',
    frameGeometry: { x: 31, y: 42, width: 512, height: 312 } };
  for (const key of ['interactiveMoveResizeStarted', 'interactiveMoveResizeStepped', 'interactiveMoveResizeFinished',
    'frameGeometryChanged', 'captionChanged', 'activeChanged', 'minimizedChanged']) w[key] = signal();
  const workspace = { stackingOrder: [w], windowAdded: signal(), windowRemoved: signal(),
    cursorPos: { x: 70, y: 80 }, virtualScreenGeometry: { x: -500, y: 0, width: 1700, height: 900 } };
  const events = [];
  let next;
  vm.runInNewContext(fs.readFileSync(require.resolve('../../linux/kde/kwin.js'), 'utf8'), {
    workspace, callDBus(bus, path, iface, method, arg) {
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
  const cmd = cmd => next(JSON.stringify({ uuid: 'one', cmd }));
  cmd('claim');
  cmd('park');
  assert.equal(w.minimized, true);
  w.frameGeometry.x = 999;
  cmd('stop');
  assert.equal(w.minimized, false);
  assert.equal(w.frameGeometry.x, 31);
});

test('disabled, unpaired, out of zone, locked, Bluetooth and declined gestures stay local', t => {
  const { moves, kvm, pc, link, settings, commands } = model(t);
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

test('minimized window must regain focus before click, ignores other IDs and revoked input', t => {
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
  assert.equal(commands.at(-1).cmd, 'focus');
  moves.event({ ...drag, event: 'status', cmd: 'focus', active: true });
  assert.deepEqual(commands.at(-2), { cmd: 'moveTo', ...point(drag, .2, .7) });
  assert.equal(commands.at(-1).cmd, 'inject');
  link.emit('closed');
  assert.ok(commands.some(c => c.cmd === 'releaseAll'));
  assert.equal(moves.windows.size, 0);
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
