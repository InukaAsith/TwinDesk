// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Remote › Real gamepad (shared/phone-remote.js): remote.pad as the feed's 12 bytes; the driver is
// loaded only when it's turned on, installs when it isn't yet, and its feed runs only while the
// phone is connected; what's held is let go (zeros) when the page closes or the phone goes.
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { PhoneRemote, padBytes } = require('../phone-remote.js');

// The bytes.
const b = padBytes({ b: 1 | (1 << 13), lx: -1, ly: 1, rx: 0.5, ry: 2, lt: 1, rt: 0.5 });
assert.strictEqual(b.length, 12);
assert.strictEqual(b.readUInt16LE(0), 0x2001);
assert.strictEqual(b.readInt16LE(2), -32767);
assert.strictEqual(b.readInt16LE(4), 32767);
assert.strictEqual(b.readInt16LE(6), 16384);
assert.strictEqual(b.readInt16LE(8), 32767); // kept in range
assert.deepStrictEqual([b[10], b[11]], [255, 128]);
assert.strictEqual(padBytes({ b: 0xffff }).readUInt16LE(0), 0x3fff); // 14 buttons only
assert.ok(padBytes({ lx: 'x' }).equals(Buffer.alloc(12)));

(async () => {
  const sent = [];
  const server = Object.assign(new EventEmitter(), { current: { os: 'android' }, sendToClient: (m) => sent.push(m) });
  const settings = { remote: { allow: true } };
  const written = [];
  let loads = 0, installs = 0, installed = false, ended = 0;
  const feeds = []; // the controller kind each feed was started with
  const driver = {
    name: 'Xbox 360 controller',
    kinds: ['xbox', 'ds4'],
    check: async () => ({ supported: true, installed }),
    install: async () => { installs++; installed = true; },
    feed: (_onExit, kind) => {
      feeds.push(kind);
      const p = new EventEmitter();
      p.stdin = { write: (buf) => written.push(Buffer.from(buf)), end: () => ended++ };
      p.kill = () => {};
      return p;
    },
  };
  const r = new PhoneRemote({ server, helper: { send: () => {} }, getSettings: () => settings, atHome: () => true, loadPad: () => { loads++; return driver; } });
  const tick = () => new Promise((res) => setImmediate(res));

  server.emit('t:remote.hello', {});
  await tick();
  assert.strictEqual(loads, 0, 'not loaded while off');
  assert.strictEqual(sent.pop().pad, false);

  r.setPad(true);
  await tick(); await tick(); await tick();
  assert.strictEqual(loads, 1);
  assert.strictEqual(installs, 1, 'installed the first time');
  assert.ok(r.padProc, 'feeding');
  assert.strictEqual(sent.pop().pad, true);
  assert.deepStrictEqual(r.view.pad, { on: true, supported: true, live: true, used: false, busy: '', message: '', name: 'Xbox 360 controller', kind: 'xbox', kinds: ['xbox', 'ds4'] });
  // A PlayStation controller instead (#266): plugged in again as one.
  r.setPadKind('ds4');
  assert.strictEqual(settings.remote.padKind, 'ds4');
  await new Promise((res) => setTimeout(res, 350)); await tick(); await tick(); await tick();
  assert.deepStrictEqual(feeds, ['xbox', 'ds4']);
  assert.strictEqual(r.view.pad.name, 'DualShock 4');
  assert.ok(r.padProc, 'feeding again');
  written.length = 0; ended = 0; // the first one's release, before the second

  server.emit('t:remote.pad', { b: 1, lx: 1 });
  assert.strictEqual(written.length, 1);
  assert.strictEqual(written[0].readUInt16LE(0), 1);
  // In use only while it's played: gone when the page closes, though it stays plugged in, and what the page lets go
  // as it closes (all zeros, which may come last) or a stick's drift doesn't bring it back.
  assert.strictEqual(r.view.pad.used, true, 'played');
  server.emit('t:remote.release', {});
  assert.strictEqual(r.view.pad.used, false, 'the page closed');
  assert.strictEqual(r.view.pad.live, true, 'still plugged in');
  server.emit('t:remote.pad', { b: 0, lx: 0.02 });
  assert.strictEqual(r.view.pad.used, false, 'at rest');
  server.emit('t:remote.pad', { b: 1, lx: 1 });
  written.length = 1;

  // Not taken while this computer's mouse is elsewhere.
  r.atHome = () => false;
  server.emit('t:remote.pad', { b: 2 });
  assert.strictEqual(written.length, 1);
  r.atHome = () => true;

  // The page closed: everything let go.
  server.emit('t:remote.release', {});
  assert.ok(written.pop().equals(Buffer.alloc(12)));

  // The phone went: the controller unplugged.
  server.emit('closed');
  assert.strictEqual(r.padProc, null);
  assert.strictEqual(ended, 1);

  // Off: not started again when the phone comes back.
  r.setPad(false);
  server.emit('t:remote.hello', {});
  await tick(); await tick();
  assert.strictEqual(r.padProc, null);
  assert.strictEqual(settings.remote.pad, false);

  // An install that fails: off again, and why.
  installed = false;
  driver.install = async () => { throw new Error('The administrator prompt was declined'); };
  r.setPad(true);
  await tick(); await tick(); await tick();
  assert.strictEqual(settings.remote.pad, false);
  assert.strictEqual(r.view.pad.message, 'The administrator prompt was declined');
  assert.strictEqual(r.padProc, null);

  // A DualShock with its gyro: 28 bytes, only from a driver that has it; the phone may choose the other controller.
  const { motionBytes } = require('../phone-remote.js');
  const m = motionBytes({ b: 0xc001, lx: 1, g: [10, -20, 1e9], a: [0, 0.5, -1], tp: [0, 1] });
  assert.deepStrictEqual([m.length, m.readUInt16LE(0), m.readInt16LE(2)], [28, 0xc001, 32767]);
  assert.deepStrictEqual([0, 1, 2, 3, 4, 5].map((i) => m.readInt16LE(12 + 2 * i)), [160, -320, 32767, 0, 4096, -8192]);
  assert.deepStrictEqual([m.readUInt16LE(24), m.readUInt16LE(26)], [0, 942]);
  const zero = motionBytes({});
  assert.deepStrictEqual([zero.readUInt16LE(24), zero.readInt16LE(20)], [0xffff, 8192], 'no finger, held level');
  assert.ok(motionBytes({ tp: ['x', 0], g: 'x' }).equals(zero));
  installed = true; driver.install = async () => {}; driver.motion = true;
  const given = [];
  const feed = driver.feed;
  driver.feed = (onExit, kind, o) => { given.push([kind, o.motion]); return feed(onExit, kind); };
  r.setPad(true);
  await tick(); await tick(); await tick();
  const st = sent.filter((x) => x.pad).pop();
  assert.deepStrictEqual([st.padKind, st.padKinds, st.gyro], ['ds4', ['xbox', 'ds4'], true]);
  written.length = 0;
  server.emit('t:remote.pad', { b: 1, g: [5, 0, 0] });
  assert.deepStrictEqual([written.length, written[0].length, written[0].readInt16LE(12)], [1, 28, 80]);
  await new Promise((res) => setTimeout(res, 200));
  assert.deepStrictEqual([written.length, written[1].readInt16LE(12), written[1].readUInt16LE(0)], [2, 0, 1], 'nothing more heard: it stopped turning, the button is still held');
  server.emit('t:remote.release', {});
  assert.ok(written.pop().equals(zero));
  server.emit('t:remote.padKind', { kind: 'ds4' });
  server.emit('t:remote.padKind', { kind: 'nes' });
  assert.strictEqual(settings.remote.padKind, 'ds4');
  server.emit('t:remote.padKind', { kind: 'xbox' });
  await new Promise((res) => setTimeout(res, 350)); await tick(); await tick(); await tick();
  assert.deepStrictEqual(given, [['ds4', true], ['xbox', false]]);
  assert.strictEqual(sent.filter((x) => x.pad).pop().gyro, false);
  written.length = 0;
  server.emit('t:remote.pad', { b: 0xffff });
  assert.deepStrictEqual([written[0].length, written[0].readUInt16LE(0)], [12, 0x3fff], 'an Xbox one as before');
  r.setPad(false);
  server.emit('t:remote.padKind', { kind: 'ds4' });
  assert.strictEqual(settings.remote.padKind, 'xbox', 'not while it isn’t a real one here');

  // The Mac: none, and why.
  const mac = new PhoneRemote({ server, helper: { send: () => {} }, getSettings: () => ({}), atHome: () => true, padNote: 'not on a Mac' });
  assert.deepStrictEqual([mac.view.pad.supported, mac.view.pad.message], [false, 'not on a Mac']);

  console.log('phone-remote-pad: passed');
})().catch((e) => { console.error(e); process.exit(1); });
