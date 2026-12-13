// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/plugins/phone-folders/foldershare.js: the automatic mount of a phone's shared folder (shareMount, at every connect)
// maps it without opening the file manager; Open does open it (#415: Explorer on Z:\ at each connect,
// "Location is not available" when the phone's server wasn't answering yet).
// Run: node shared/test/foldershare-quiet.js
'use strict';

const assert = require('assert');
const { FolderShare } = require('../plugins/phone-folders/foldershare.js');

(async () => {
  const revealed = [];
  const mounter = { mount: async () => 'Z:', mountedAt: async () => 'Z:', unmount: async () => {}, reveal: (at) => revealed.push(at) };
  const app = { hub: { shareMount: true, shareServe: false }, drive: { folders: [] } };
  const hub = { settings: app.hub, getSettings: () => app, phone: { deviceId: 'PHONE', address: '127.0.0.2', transport: 'wifi' }, server: { sendToClient() {} }, save() {} };
  const fsh = new FolderShare(hub, { mounter, defaultFolder: '/tmp', tls: () => null });
  fsh._proxy = async (to) => (to ? 50000 : 0);
  fsh.onOffer({ on: true, port: 4000, secret: 'a'.repeat(32), name: 'POCO', cert: 'A'.repeat(120) });
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(fsh.mountPath, 'Z:', 'mounted by itself');
  assert.deepStrictEqual(revealed, [], 'no file manager for the automatic mount');
  await fsh.act('open');
  assert.deepStrictEqual(revealed, ['Z:'], 'Open shows it');
  console.log('foldershare-quiet: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
