// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows and Linux: a control session must never be built on a null serial. The bridge is
// between serials during the USB-to-Wi-Fi handoff (and _stopAll nulls it on a switch), and a
// Session built on null pushes its jar to "null" and fails: "device 'null' not found".
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-pb-'));
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return { app: { getPath: () => userData }, BrowserWindow: class {}, screen: {}, clipboard: {} };
  return realLoad.call(this, request, parent, isMain);
};
process.on('exit', () => fs.rmSync(userData, { recursive: true, force: true }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(dir, mesh = false) {
  const { PhoneBridge } = require(path.join(__dirname, '..', '..', dir, 'phone-bridge.js'));
  const { Session } = require(path.join(__dirname, '..', '..', dir, ...(mesh ? ['..'] : []), 'scrcpy.js'));
  const server = new EventEmitter();
  server.current = null;
  server.sendToClient = () => {};
  const phone = new EventEmitter();
  phone._reset = () => { phone.adb = null; phone.info = null; };
  const settings = { phone: { input: 'adb', inputPicked: true, mirror: 'adb', soundVia: 'adb', wallpaper: false }, audio: {}, kvm: {} };
  const bridge = new PhoneBridge({ server, phone, getSettings: () => settings, clipboard: null, adb: null });
  bridge.views = new Proxy({ closeAll() {}, list: () => [] }, { get: (t, k) => (k in t ? t[k] : () => {}) });
  bridge.clipWatch = true; // not the clipboard watcher's test: keep the real one out
  const pushes = [];
  let kicked = 0;
  bridge._kick = () => kicked++;
  bridge.adb = {
    server: '/fake/adb', bin: '/fake/adb',
    wake() {},
    async push(serial) { pushes.push(serial); return { code: 0, out: '', err: '' }; },
    async shell() { return { code: 0, out: '', err: '' }; },
    async forward() { return 43999; },
  };

  // waitSerial (the top-level bridges only: nothing builds a Session on a mesh bridge but its
  // own _startControl, which the serial guard below covers).
  if (!mesh) {
    bridge.serial = null;
    const waiting = bridge.waitSerial(2000);
    setTimeout(() => { bridge.serial = 'device-b:5555'; bridge.emit('change'); }, 20);
    assert.strictEqual(await waiting, 'device-b:5555', `${dir}: waitSerial resolves with the next serial`);
    bridge.serial = null;
    assert.strictEqual(await bridge.waitSerial(30), null, `${dir}: waitSerial times out to null`);
    bridge.serial = 'device-b:5555';
    assert.strictEqual(await bridge.waitSerial(30), 'device-b:5555', `${dir}: waitSerial is immediate when set`);
  }

  // No serial, no session: nothing is pushed anywhere, and a fresh poll is asked for.
  bridge.serial = null;
  pushes.length = 0;
  kicked = 0;
  await bridge._startControl();
  assert.strictEqual(pushes.length, 0, `${dir}: no serial, no jar push`);
  assert.ok(!bridge.control, `${dir}: no serial, no control session`);
  await wait(2100);
  assert.ok(kicked >= 1, `${dir}: a fresh poll is asked for`);

  const orig = { start: Session.prototype.start, stop: Session.prototype.stop, mouse: Session.prototype.mouse };
  try {
    // The phone goes away while its session is opening: built on the captured serial, then stopped.
    const serial = 'device-c:5555';
    bridge.serial = serial;
    bridge.control = null;
    let builtWith = null;
    let stopped = 0;
    Session.prototype.start = async function () { builtWith = this.serial; bridge._stopAll(''); };
    Session.prototype.stop = function () { stopped++; };
    await bridge._startControl();
    assert.strictEqual(builtWith, serial, `${dir}: the session was built on the captured serial, not null`);
    assert.strictEqual(stopped, 1, `${dir}: stopped when the phone went away mid-start`);
    assert.ok(!bridge.control, `${dir}: not kept as the control session`);

    // The normal path still becomes the control session.
    bridge.serial = 'device-d:5555';
    let kept = null;
    Session.prototype.start = async function () { kept = this; };
    Session.prototype.mouse = () => {};
    await bridge._startControl();
    assert.strictEqual(bridge.control, kept, `${dir}: a session that opens normally is kept`);
    assert.strictEqual(bridge.state, 'ready', `${dir}: and the bridge is ready`);
  } finally {
    Session.prototype.start = orig.start;
    Session.prototype.stop = orig.stop;
    Session.prototype.mouse = orig.mouse;
  }
  clearTimeout(bridge.kickTimer);
  console.log(`passed: ${dir}`);
}

(async () => {
  for (const d of ['windows', 'linux']) await run(d);
  for (const d of ['windows/mesh', 'linux/mesh', 'mac/mesh']) await run(d, true);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
