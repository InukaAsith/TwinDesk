// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/foldershare.js: renaming a file in the shared folder to the name it already has (the phone's
// rename box saved unchanged, or only its case changed on a Mac or Windows, where the new name "exists"
// because it is the same file) is not a clash with another file. Renaming onto a different file still is.
// Run: node shared/test/foldershare-rename.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const { FolderShare } = require('../foldershare.js');

(async () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-fsrename-')));
  const mine = path.join(base, 'Mine');
  fs.mkdirSync(mine, { recursive: true });
  fs.writeFileSync(path.join(mine, 'note.txt'), 'hi');
  fs.writeFileSync(path.join(mine, 'other.txt'), 'x');
  const app = { hub: { shareServe: true, shareFolder: mine }, drive: { folders: [] } };
  const hub = { settings: app.hub, getSettings: () => app, phone: { deviceId: 'PHONE', address: '1.2.3.4' }, server: { sendToClient() {} }, save() {} };
  const fsh = new FolderShare(hub, { mounter: {}, defaultFolder: mine, tls: () => null });
  const rename = (p, name) => new Promise((resolve) => {
    const req = Readable.from([]);
    Object.assign(req, { method: 'POST', url: `/${fsh.token}/rename?p=${encodeURIComponent(p)}&name=${encodeURIComponent(name)}`, headers: {}, socket: { remoteAddress: '1.2.3.4' } });
    const res = { code: 0, writeHead(code) { this.code = code; }, end() { resolve(this.code); }, on() {}, destroy() { resolve(this.code); } };
    fsh._handle(req, res).catch(() => resolve('threw'));
  });

  assert.strictEqual(await rename('note.txt', 'note.txt'), 200, 'the same name: not a clash');
  assert.strictEqual(fs.readFileSync(path.join(mine, 'note.txt'), 'utf8'), 'hi', 'and the file is untouched');
  assert.strictEqual(await rename('note.txt', 'NOTE.txt'), 200, 'only the case changed');
  assert.ok(fs.readdirSync(mine).includes('NOTE.txt'), 'under its new case');
  assert.strictEqual(await rename('NOTE.txt', 'other.txt'), 412, 'onto a different file: still refused');
  assert.strictEqual(fs.readFileSync(path.join(mine, 'other.txt'), 'utf8'), 'x', 'and that file is untouched');
  // Two files whose names differ only in case (a case-sensitive folder): neither may take the other's.
  fs.writeFileSync(path.join(mine, 'a.txt'), 'a');
  fs.writeFileSync(path.join(mine, 'A.txt'), 'A');
  if (fs.readdirSync(mine).includes('a.txt') && fs.readdirSync(mine).includes('A.txt')) {
    assert.strictEqual(await rename('a.txt', 'A.txt'), 412, 'onto the other case twin: refused');
    assert.strictEqual(fs.readFileSync(path.join(mine, 'A.txt'), 'utf8'), 'A');
  }

  fsh.stop();
  fs.rmSync(base, { recursive: true, force: true });
  console.log('foldershare-rename: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
