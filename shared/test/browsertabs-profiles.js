// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { DatabaseSync } = require('node:sqlite');

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'browsertabs-profiles-'));
  const tmp = path.join(home, 'tmp'); fs.mkdirSync(tmp);
  const databases = [];
  t.after(() => { for (const db of databases) db.close(); fs.rmSync(home, { recursive: true, force: true }); });
  const addProfile = (name, at, rows) => {
    const folder = path.join(home, '.config/google-chrome', name); fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, 'History');
    const db = new DatabaseSync(file); databases.push(db);
    db.exec('CREATE TABLE urls (url TEXT, title TEXT, last_visit_time INTEGER)');
    const insert = db.prepare('INSERT INTO urls VALUES (?, ?, ?)');
    for (const row of rows) insert.run(...row);
    fs.utimesSync(file, at, at);
    return { file, insert };
  };
  let copies = 0;
  const realCopy = fs.copyFileSync;
  const observedFS = { ...fs, copyFileSync(from, to) { if (path.basename(from) === 'History') copies++; return realCopy(from, to); } };
  const m = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../browsertabs.js'), 'utf8'), {
    module: m, exports: m.exports, Buffer, process: { platform: 'linux', env: {}, pid: process.pid },
    require: (id) => id === 'os' ? { homedir: () => home, tmpdir: () => tmp } : id === 'fs' ? observedFS : require(id),
  });
  const tab = (title) => { const r = m.exports.tabOf('chrome', title + ' - Google Chrome'); return r && { ...r }; };
  return { addProfile, tab, copies: () => copies };
}

test('a title in an older Chromium profile remains available for handoff', (t) => {
  const f = fixture(t);
  f.addProfile('Default', 1000000000, [['https://example.invalid/work', 'Work document', 1]]);
  f.addProfile('Profile 1', 1100000000, [['https://example.invalid/personal', 'Personal page', 2]]);
  assert.deepEqual(f.tab('Personal page'), { url: 'https://example.invalid/personal', title: 'Personal page' });
  assert.deepEqual(f.tab('Work document'), { url: 'https://example.invalid/work', title: 'Work document' });
});

test('the newest profile retains precedence when more than one title matches', (t) => {
  const f = fixture(t);
  f.addProfile('Default', 1000000000, [['https://example.invalid/older', 'Shared title', 999]]);
  f.addProfile('Profile 1', 1100000000, [['https://example.invalid/newer', 'Shared title', 1]]);
  assert.deepEqual(f.tab('Shared title'), { url: 'https://example.invalid/newer', title: 'Shared title' });
});

test('profile fallback reuses unchanged rows and refreshes the changed profile', (t) => {
  const f = fixture(t);
  const older = f.addProfile('Default', 1000000000, [['https://example.invalid/work', 'Work document', 1]]);
  f.addProfile('Profile 1', 1100000000, [['https://example.invalid/personal', 'Personal page', 2]]);
  assert.ok(f.tab('Work document'));
  assert.equal(f.copies(), 2);
  assert.ok(f.tab('Personal page'));
  assert.ok(f.tab('Work document'));
  assert.equal(f.copies(), 2);
  older.insert.run('https://example.invalid/updated', 'Updated work', 3);
  fs.utimesSync(older.file, 1000000001, 1000000001);
  assert.deepEqual(f.tab('Updated work'), { url: 'https://example.invalid/updated', title: 'Updated work' });
  assert.equal(f.copies(), 3);
});

test('a title absent from all profiles is not guessed from another page', (t) => {
  const f = fixture(t);
  f.addProfile('Default', 1000000000, [['https://example.invalid/work', 'Work document', 1]]);
  f.addProfile('Profile 1', 1100000000, [['https://example.invalid/personal', 'Personal page', 2]]);
  assert.equal(f.tab('Absent title'), null);
});
