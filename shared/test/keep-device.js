// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Connection › Keep the connected device (one-to-one, Windows, Linux and Mac): on, a phone that says
// hello by itself is refused while another device is connected; one asked for here still takes over.
// And a phone that takes over doesn't show the last phone's wallpaper.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-keep-'));
let userData = root;
const realLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === 'electron') return { app: { getPath: () => userData, isPackaged: false } };
  return realLoad.apply(this, arguments);
};
const P = require('../protocol');
const TOKEN = 'test-token';
const WALL = 'data:image/jpeg;base64,AAAA';

function run(d) {
  userData = path.join(root, d);
  fs.mkdirSync(userData, { recursive: true });
  const store = require(`../../${d}/store`);
  if (store.init) store.init(userData); // the Mac's
  const { Pairing } = require(`../../${d}/${d === 'mac' ? 'pairing' : 'hostpair'}`);
  const { Phone } = require(`../../${d}/phone`);
  store.write('paired.json', [['xpad', P.OS.ANDROID], ['ipad', P.OS.IOS]].map(([id, o]) => ({ id, name: id, os: o, tokenHash: P.sha256Hex(TOKEN) })));

  const server = Object.assign(new EventEmitter(), {
    current: null, phoneGrace: null, port: 1, failed: null,
    fail(ctx, code, message) { this.failed = { code, message }; },
    endPhoneGrace() { this.phoneGrace = null; },
    phoneHolds() { return !!this.current; },
    sendToClient() {},
    authenticate(ctx, who) { this.current = Object.assign(ctx, who, { authed: true }); this.emit('client', ctx); },
  });
  let keep = false, busy = false, yielded = 0;
  const pairing = new Pairing(server, { id: 'pc', name: 'PC', macId: 'pc', macName: 'PC', fp: 'ab'.repeat(32) }, { busy: () => busy, yieldTo: () => { yielded++; busy = false; }, keep: () => keep });
  const phone = new Phone({ server, raw: server, pairing, discovery: { get: (id) => ({ id, name: id, os: P.OS.IOS, address: 'x' }), near: () => null, list: () => [], invite() {} } });
  const hello = (id) => {
    server.failed = null;
    pairing._hello({}, { t: 'hello', v: P.PROTOCOL_VERSION, id, name: id, os: id === 'ipad' ? P.OS.IOS : P.OS.ANDROID, token: TOKEN });
    return server.failed ? server.failed.code : server.current.deviceId;
  };

  assert.strictEqual(hello('xpad'), 'xpad');
  server.emit(`t:${P.T.PHONE_INFO}`, { model: 'X', wallpaper: WALL }, server.current);
  assert.strictEqual(phone.assetsView().wallpaper, WALL);
  assert.strictEqual(hello('xpad'), 'xpad');
  assert.strictEqual(phone.assetsView().wallpaper, WALL, d + ': the same phone keeps its own');
  const assets = phone.assets;
  assert.strictEqual(hello('ipad'), 'ipad', d + ': off, a phone takes over as before');
  server.emit(`t:${P.T.PHONE_INFO}`, { model: 'iPad' }, server.current);
  assert.strictEqual(phone.assetsView().wallpaper, '', d + ': not the last phone’s wallpaper');
  assert.ok(phone.assets > assets, d + ': the window fetches again');

  keep = true;
  assert.strictEqual(hello('xpad'), P.E.BUSY, d + ': on, refused');
  assert.match(server.failed.message, /ipad/);
  assert.strictEqual(server.current.deviceId, 'ipad');
  assert.strictEqual(hello('ipad'), 'ipad', d + ': the connected one may come again');
  assert.strictEqual(hello('xpad'), P.E.BUSY);
  pairing.expect('xpad');
  assert.strictEqual(hello('xpad'), 'xpad', d + ': asked for here');
  phone.connect('ipad'); // its tile was clicked
  clearTimeout(phone.connecting && phone.connecting.timer);
  assert.strictEqual(hello('ipad'), 'ipad', d + ': its tile was clicked');

  server.current = null;
  server.phoneGrace = { id: 'ipad', until: Date.now() + 9999 };
  assert.strictEqual(hello('xpad'), P.E.BUSY, d + ': one that just dropped may come back');
  server.phoneGrace = null;
  busy = true;
  assert.strictEqual(hello('xpad'), P.E.BUSY, d + ': a guest of another computer');
  assert.strictEqual(yielded, 0);
  busy = false;
  assert.strictEqual(hello('xpad'), 'xpad', d + ': free');
  console.log(`keep-device: ${d} ok`);
}
try { run('windows'); run('linux'); run('mac'); } finally { fs.rmSync(root, { recursive: true, force: true }); }
process.exit(0);
