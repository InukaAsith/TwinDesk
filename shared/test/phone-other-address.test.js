// TwinDesk — GPL-3.0, see LICENSE.
// Linux, one-to-one and Multi-device: a phone whose session comes from another address than its own
// (through another phone's USB tethering, a phone bridge, a relay) is still found at its own address
// for wireless debugging, and a phone on this computer's cable without TwinDesk (the one sharing its
// internet) is never taken for it (Internet over USB, the cable's serial).
// Run: node shared/test/phone-other-address.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-oa-'));
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return { app: { getPath: () => userData }, BrowserWindow: class {}, screen: {}, clipboard: {} };
  return realLoad.call(this, request, parent, isMain);
};
process.on('exit', () => fs.rmSync(userData, { recursive: true, force: true }));

const OPPO = 'YPJNYLPNQ4SOOFV8'; // on the cable, sharing its internet, no TwinDesk
const TECNO = '10.195.124.88:5555'; // the phone in the session, wireless debugging at its own address

async function findDevice(dir) {
  const { PhoneBridge } = require(path.join(__dirname, '..', '..', dir, 'phone-bridge.js'));
  const server = new EventEmitter();
  server.current = { deviceId: 'tecno', name: 'TECNO', os: 'android', address: '10.66.9.60', transport: 'ip' };
  server.sendToClient = () => {};
  const phone = new EventEmitter();
  phone._reset = () => {};
  const settings = { phone: { input: 'adb', inputPicked: true, mirror: 'adb', soundVia: 'adb', wallpaper: false }, audio: {}, kvm: {} };
  const bridge = new PhoneBridge({ server, phone, getSettings: () => settings, clipboard: null, adb: null });
  bridge.views = new Proxy({ closeAll() {}, list: () => [] }, { get: (t, k) => (k in t ? t[k] : () => {}) });
  bridge.clipWatch = true;
  bridge._kick = () => {};
  bridge.adb = {
    async devices() { return [{ serial: OPPO, state: 'device' }, { serial: TECNO, state: 'device' }]; },
    async shell() { return { code: 0, out: '', err: '' }; }, // the OPPO's wlan0 isn't the session's address
  };
  phone.adb = { address: '10.195.124.88', wifi: true };
  assert.strictEqual(bridge.adbAddress(), '10.66.9.60', `${dir}: the session's address first, as before`);
  assert.strictEqual(await bridge._findDevice(bridge.adbAddress()), TECNO, `${dir}: found at the phone's own address`);
  // Its own address unknown (an older app): nothing else is taken for it.
  phone.adb = { wifi: true };
  assert.strictEqual(await bridge._findDevice(bridge.adbAddress()), null, `${dir}: no own address, no guess`);
  // Reached at its own address: unchanged.
  phone.adb = { address: '10.195.124.88', wifi: true };
  server.current.address = '10.195.124.88';
  assert.strictEqual(await bridge._findDevice(bridge.adbAddress()), TECNO, `${dir}: the session's own address`);
}

function serialFor(dir) {
  const { Wired } = require(path.join(__dirname, '..', '..', dir, 'wired.js'));
  const peer = new EventEmitter();
  peer.all = () => [];
  peer.ctxOf = () => null;
  const w = new Wired({ adb: {}, raw: {}, peer, getId: () => 'me', getName: () => 'PC' });
  w.plugged.set(OPPO, { nonce: '', at: Date.now(), linked: false });
  assert.strictEqual(w.cableSerial('tecno'), OPPO, `${dir}: the only phone on a cable, not known to be another (as before)`);
  w._noApp(OPPO);
  assert.strictEqual(w.cableSerial('tecno'), null, `${dir}: a phone without TwinDesk is never this one`);
  assert.strictEqual(w.plugged.get(OPPO).noApp, true);
}

(async () => {
  for (const dir of ['linux', 'linux/mesh']) {
    await findDevice(dir);
    serialFor(dir);
  }
  console.log('phone-other-address ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
