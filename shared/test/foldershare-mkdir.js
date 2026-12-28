// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/foldershare.js: making a folder that's already there (or a file of that name) is a
// clash (409), and renaming one that's gone is not found (404): neither is a server error
// thrown out of the handler, which the phone could only show as a failure to make or rename.
// Run: node shared/test/foldershare-mkdir.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const { FolderShare } = require('../foldershare.js');

(async () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-fsmkdir-')));
  const mine = path.join(base, 'Mine');
  fs.mkdirSync(path.join(mine, 'Keep'), { recursive: true });
  fs.writeFileSync(path.join(mine, 'note.txt'), 'hello');
  const app = { hub: { shareServe: true, shareFolder: mine }, drive: { folders: [] } };
  const hub = { settings: app.hub, getSettings: () => app, phone: { deviceId: 'PHONE', address: '1.2.3.4' }, server: { sendToClient() {} }, save() {} };
  const fsh = new FolderShare(hub, { mounter: {}, defaultFolder: mine, tls: () => null });
  const call = (op, p, name) => new Promise((resolve) => {
    const req = Readable.from([]);
    Object.assign(req, { method: 'POST', url: `/${fsh.token}/${op}?p=${encodeURIComponent(p)}${name ? `&name=${encodeURIComponent(name)}` : ''}`, headers: {}, socket: { remoteAddress: '1.2.3.4' } });
    const res = { code: 0, writeHead(code) { this.code = code; }, end() { resolve(this.code); }, on() {}, destroy() { resolve(this.code); } };
    fsh._handle(req, res).catch(() => resolve('threw'));
  });

  assert.strictEqual(await call('mkdir', 'Keep'), 409, 'a folder already there: a clash, not a server error');
  assert.strictEqual(await call('mkdir', ''), 409, 'the shared folder itself: the same');
  assert.strictEqual(await call('mkdir', 'note.txt'), 409, 'a file of that name: the same');
  assert.strictEqual(await call('mkdir', 'Fresh'), 201, 'a new folder still lands');
  assert.ok(fs.statSync(path.join(mine, 'Fresh')).isDirectory());
  assert.strictEqual(await call('rename', 'gone.txt', 'new.txt'), 404, 'renaming what is gone: not found');
  assert.strictEqual(await call('rename', 'note.txt', 'renamed.txt'), 200, 'a plain rename still lands');
  assert.strictEqual(fs.readFileSync(path.join(mine, 'renamed.txt'), 'utf8'), 'hello');

  fsh.stop();
  fs.rmSync(base, { recursive: true, force: true });
  console.log('foldershare-mkdir: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
