// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/foldershare.js: an upload onto a folder (the shared folder itself, or one inside it) is
// refused before anything is written, so its part file never lands beside the folder, outside it;
// a plain upload still lands, and no .twindesk-part is left behind either way.
// Run: node shared/test/foldershare-put.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const { FolderShare } = require('../foldershare.js');

(async () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-fsput-')));
  const mine = path.join(base, 'Mine');
  fs.mkdirSync(path.join(mine, 'Keep'), { recursive: true });
  const app = { hub: { shareServe: true, shareFolder: mine }, drive: { folders: [] } };
  const hub = { settings: app.hub, getSettings: () => app, phone: { deviceId: 'PHONE', address: '1.2.3.4' }, server: { sendToClient() {} }, save() {} };
  const fsh = new FolderShare(hub, { mounter: {}, defaultFolder: mine, tls: () => null });
  const put = (p, body) => new Promise((resolve) => {
    const req = Readable.from([Buffer.from(body)]);
    Object.assign(req, { method: 'PUT', url: `/${fsh.token}/file?p=${encodeURIComponent(p)}`, headers: {}, socket: { remoteAddress: '1.2.3.4' } });
    const res = { code: 0, writeHead(code) { this.code = code; }, end() { resolve(this.code); }, on() {}, destroy() { resolve(this.code); } };
    fsh._handle(req, res).catch(() => resolve('threw'));
  });

  assert.strictEqual(await put('', 'evil'), 409, 'onto the shared folder itself: refused');
  assert.ok(!fs.existsSync(`${mine}.twindesk-part`), 'nothing written outside the folder');
  assert.strictEqual(await put('Keep', 'evil'), 409, 'onto a folder inside it: refused');
  assert.ok(!fs.existsSync(path.join(mine, 'Keep.twindesk-part')), 'no part file left beside it');
  assert.strictEqual(await put('note.txt', 'hello'), 201, 'a plain upload still lands');
  assert.strictEqual(fs.readFileSync(path.join(mine, 'note.txt'), 'utf8'), 'hello');
  assert.ok(!fs.existsSync(path.join(mine, 'note.txt.twindesk-part')), 'and its part file is gone');

  fsh.stop();
  fs.rmSync(base, { recursive: true, force: true });
  console.log('foldershare-put: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
