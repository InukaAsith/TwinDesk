// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for windows/adb.js: findAdb() picking a usable adb.exe.
// Bug: an older adb already installed on the machine (e.g. an Android SDK's platform-tools) was
// always preferred over TwinDesk's own correctly-pinned bundled copy. adb's wireless debugging
// pairing/connect protocol changed in platform-tools 37.0.0 (Android 15+'s "ADB Wi-Fi 2.0"); an
// older client talking to a newer phone fails pairing with an opaque "protocol fault (couldn't
// read status message): No error" instead of a clear version mismatch. findAdb() must skip a
// developer's own adb when it's too old for that protocol and fall back to the bundled one.
// Run with: node --test windows/test/adb-select.test.js
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

let versions = {}; // path -> version string reported by `adb version`, or undefined to make it fail

const mockChildProcess = {
  execFileSync: (bin) => {
    const v = versions[bin];
    if (v === undefined) throw new Error('not found');
    return Buffer.from(`Android Debug Bridge version 1.0.41\nVersion ${v}\nInstalled as ${bin}\n`);
  },
  // adb.js also destructures execFile/spawn from child_process; stub them so the require works.
  execFile: () => {},
  spawn: () => {},
};

let tempDir;
let savedEnv;
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'child_process') return mockChildProcess;
  return load.call(this, id, ...args);
};
const { findAdb } = require('../adb.js');
Module._load = load;

function touch(p) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, '');
}

function fixture(t) {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-adb-select-'));
  versions = {};
  savedEnv = { ADB: process.env.ADB, ANDROID_HOME: process.env.ANDROID_HOME, ANDROID_SDK_ROOT: process.env.ANDROID_SDK_ROOT, LOCALAPPDATA: process.env.LOCALAPPDATA, PATH: process.env.PATH };
  delete process.env.ADB;
  delete process.env.ANDROID_HOME;
  delete process.env.ANDROID_SDK_ROOT;
  process.env.LOCALAPPDATA = path.join(tempDir, 'local');
  process.env.PATH = '';
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
    for (const k of Object.keys(savedEnv)) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });
  return { dir: tempDir };
}

test('findAdb prefers a developer SDK adb when it is new enough for wireless debugging pairing', (t) => {
  const f = fixture(t);
  const sdkAdb = path.join(f.dir, 'local', 'Android', 'Sdk', 'platform-tools', 'adb.exe');
  const vendorAdb = path.join(__dirname, '..', 'vendor', 'adb', 'adb.exe');
  touch(sdkAdb);
  touch(vendorAdb);
  versions[sdkAdb] = '37.0.1-15733141';
  versions[vendorAdb] = '37.0.1-15733141';
  t.after(() => fs.rmSync(vendorAdb, { force: true }));

  assert.equal(findAdb(), sdkAdb);
});

test('findAdb skips a developer SDK adb older than 37.0.0 and falls back to the bundled one', (t) => {
  const f = fixture(t);
  const sdkAdb = path.join(f.dir, 'local', 'Android', 'Sdk', 'platform-tools', 'adb.exe');
  const vendorAdb = path.join(__dirname, '..', 'vendor', 'adb', 'adb.exe');
  touch(sdkAdb);
  touch(vendorAdb);
  versions[sdkAdb] = '36.0.0-13206524'; // predates Android 15+'s ADB Wi-Fi 2.0 pairing protocol
  versions[vendorAdb] = '37.0.1-15733141';
  t.after(() => fs.rmSync(vendorAdb, { force: true }));

  assert.equal(findAdb(), vendorAdb);
});

test('findAdb falls back to the old SDK adb when no bundled copy is present either', (t) => {
  const f = fixture(t);
  const sdkAdb = path.join(f.dir, 'local', 'Android', 'Sdk', 'platform-tools', 'adb.exe');
  touch(sdkAdb);
  versions[sdkAdb] = '34.0.5-10900879';

  assert.equal(findAdb(), sdkAdb);
});

test('findAdb honors an explicit ADB env var even when it is an older version', (t) => {
  const f = fixture(t);
  const explicitAdb = path.join(f.dir, 'explicit', 'adb.exe');
  const vendorAdb = path.join(__dirname, '..', 'vendor', 'adb', 'adb.exe');
  touch(explicitAdb);
  touch(vendorAdb);
  process.env.ADB = explicitAdb;
  versions[explicitAdb] = '28.0.0-1234567';
  versions[vendorAdb] = '37.0.1-15733141';
  t.after(() => fs.rmSync(vendorAdb, { force: true }));

  assert.equal(findAdb(), explicitAdb);
});
