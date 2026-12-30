// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const { test, mock } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { listFolder, zipFolder } = require('../zipstream.js');
const { QrShare } = require('../qrshare.js');

function temporary(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'td-zip-errors-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('a selected folder that disappeared is an error rather than an empty listing', async (t) => {
  const directory = path.join(temporary(t), 'missing');
  await assert.rejects(listFolder(directory), { code: 'ENOENT' });
});

test('a subfolder read failure does not silently omit its contents', async (t) => {
  const root = temporary(t);
  const sub = path.join(root, 'photos');
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, 'photo.txt'), 'fixture');
  const original = fs.promises.readdir;
  const read = mock.method(fs.promises, 'readdir', async function (directory, ...args) {
    if (directory === sub) throw Object.assign(new Error('fixture read failed'), { code: 'EACCES' });
    return original.call(this, directory, ...args);
  });
  t.after(() => read.mock.restore());
  await assert.rejects(listFolder(root), { code: 'EACCES' });
});

test('a file that vanished mid walk is skipped and the rest still archives', async (t) => {
  const root = temporary(t);
  const file = path.join(root, 'photo.txt');
  fs.writeFileSync(file, 'fixture');
  fs.writeFileSync(path.join(root, 'keep.txt'), 'kept');
  const original = fs.promises.lstat;
  const stat = mock.method(fs.promises, 'lstat', async function (item, ...args) {
    if (item === file) throw Object.assign(new Error('fixture file disappeared'), { code: 'ENOENT' });
    return original.call(this, item, ...args);
  });
  t.after(() => stat.mock.restore());
  assert.deepEqual((await listFolder(root)).map((e) => e.rel), ['keep.txt']);
  const chunks = [];
  for await (const chunk of zipFolder(root)) chunks.push(chunk);
  assert.ok(Buffer.concat(chunks).includes('keep.txt'));
});

test('QR folder download reports its existing read error instead of succeeding with an empty ZIP', async (t) => {
  const root = temporary(t);
  const response = new EventEmitter();
  response.writeHead = (code) => { response.status = code; };
  response.write = () => true;
  response.end = () => {};
  const share = new QrShare();
  await share.sendZip({ abs: path.join(root, 'missing'), name: 'Folder' }, {}, response, {}, (code) => { response.status = code; });
  assert.equal(response.status, 404);
  assert.equal(share.downloads, 0);
});

test('an ordinary empty folder is still a valid empty ZIP', async (t) => {
  const root = temporary(t);
  assert.deepEqual(await listFolder(root), []);
  const chunks = [];
  for await (const chunk of zipFolder(root)) chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).length, 22);
});
