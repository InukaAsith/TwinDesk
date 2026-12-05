'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('../store');

let dir;

test.beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-settings-'));
  store.init(dir);
});

test.afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

test('connection mode defaults to legacy on a fresh store', () => {
  assert.equal(store.loadSettings().connection.mode, 'legacy');
});

test('an invalid connection mode falls back to legacy', () => {
  store.write('settings.json', { connection: { mode: 'invalid' } });
  assert.equal(store.loadSettings().connection.mode, 'legacy');
});

test('client connection mode survives reload', () => {
  const settings = store.loadSettings();
  settings.connection.mode = 'client';
  store.saveSettings(settings);
  assert.equal(store.loadSettings().connection.mode, 'client');
});
