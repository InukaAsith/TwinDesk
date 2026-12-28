// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/smb.js: an existing mount is the PC's share only when host and share match whole — Data
// Backup's mount is not Data's, and a share with spaces (printed Data%20Backup) is still found.
// Run: node --test mac/test/smb-mount.test.js
'use strict';

const assert = require('assert');
const { test } = require('node:test');
const Module = require('module');

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { shell: {}, safeStorage: {} };
  return load.call(this, id, ...args);
};
const { existingMount } = require('../smb.js');
Module._load = load;

const OUT = [
  '/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)',
  '//rishabh@192.168.1.10/Data%20Backup on /Volumes/Data Backup (smbfs, nodev, nosuid, mounted by rishabh)',
  '//rishabh@192.168.1.10/Docs2 on /Volumes/Docs2 (smbfs, nodev, nosuid, mounted by rishabh)',
  '//rishabh@PC.local/Docs on /Volumes/Docs (smbfs, nodev, nosuid, mounted by rishabh)',
].join('\n');

test('a longer share with the same start is not this share', () => {
  assert.strictEqual(existingMount('192.168.1.10', 'Data', OUT), null);
  assert.strictEqual(existingMount('192.168.1.10', 'Docs', OUT), null);
});

test('the exact share is found, spaces and case included', () => {
  assert.strictEqual(existingMount('192.168.1.10', 'Data Backup', OUT), '/Volumes/Data Backup');
  assert.strictEqual(existingMount('pc.local', 'docs', OUT), '/Volumes/Docs');
});

test('another host with the same share does not count', () => {
  assert.strictEqual(existingMount('192.168.1.11', 'Docs2', OUT), null);
});
