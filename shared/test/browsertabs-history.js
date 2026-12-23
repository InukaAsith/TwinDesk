// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { DatabaseSync } = require('node:sqlite');

function fixture(t, wal) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'browsertabs-history-'));
  const tmp = path.join(home, 'tmp');
  const profile = path.join(home, '.config/google-chrome/Default');
  fs.mkdirSync(tmp);
  fs.mkdirSync(profile, { recursive: true });
  const file = path.join(profile, 'History');
  const db = new DatabaseSync(file);
  t.after(() => { db.close(); fs.rmSync(home, { recursive: true, force: true }); });
  if (wal) db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;');
  db.exec('CREATE TABLE urls (url TEXT, title TEXT, last_visit_time INTEGER)');
  const insert = db.prepare('INSERT INTO urls VALUES (?, ?, ?)');
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../browsertabs.js'), 'utf8'), {
    module: mod, exports: mod.exports, Buffer,
    process: { platform: 'linux', env: {}, pid: process.pid },
    require: (id) => id === 'os' ? { homedir: () => home, tmpdir: () => tmp } : require(id),
  });
  const tab = (title) => {
    const result = mod.exports.tabOf('chrome', title + ' - Google Chrome');
    return result && { ...result };
  };
  return { db, insert, file, tab };
}

test('Chromium history cache notices committed WAL changes without a main-file write', (t) => {
  const f = fixture(t, true);
  f.insert.run('https://example.invalid/first', 'First', 1);
  assert.deepEqual(f.tab('First'), { url: 'https://example.invalid/first', title: 'First' });
  const at = fs.statSync(f.file).mtimeMs;
  const size = fs.statSync(f.file + '-wal').size;
  f.insert.run('https://example.invalid/second', 'Second', 2);
  assert.equal(fs.statSync(f.file).mtimeMs, at);
  assert.ok(fs.statSync(f.file + '-wal').size > size);
  assert.deepEqual(f.tab('Second'), { url: 'https://example.invalid/second', title: 'Second' });
  assert.deepEqual(f.tab('First'), { url: 'https://example.invalid/first', title: 'First' });
  assert.equal(f.tab('Missing'), null);
});

test('Chromium history remains readable across a WAL checkpoint and later commit', (t) => {
  const f = fixture(t, true);
  f.insert.run('https://example.invalid/first', 'First', 1);
  assert.ok(f.tab('First'));
  f.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  assert.equal(fs.statSync(f.file + '-wal').size, 0);
  assert.ok(f.tab('First'));
  f.insert.run('https://example.invalid/later', 'Later', 2);
  assert.deepEqual(f.tab('Later'), { url: 'https://example.invalid/later', title: 'Later' });
});

test('Chromium history without a WAL retains ordinary matching behavior', (t) => {
  const f = fixture(t, false);
  f.insert.run('https://example.invalid/ordinary', 'Ordinary', 1);
  assert.equal(fs.existsSync(f.file + '-wal'), false);
  assert.deepEqual(f.tab('Ordinary'), { url: 'https://example.invalid/ordinary', title: 'Ordinary' });
  assert.deepEqual(f.tab('Ordinary'), { url: 'https://example.invalid/ordinary', title: 'Ordinary' });
  assert.equal(f.tab('Missing'), null);
});
