// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for windows/sendto.js: every paired computer gets its own Send to shortcut, even when
// two of them share a name (or one is named like the QR entry) — Windows file names don't care
// about case, so one shortcut file must never stand for two devices.
// Run with: node --test windows/test/sendto.test.js
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

let appData;
const written = new Map(); // shortcut file -> its arguments, as Explorer would keep them
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') {
    return {
      app: { getPath: () => appData, isPackaged: true, getAppPath: () => appData },
      shell: {
        writeShortcutLink: (file, _op, opts) => { written.set(file, opts.args); fs.writeFileSync(file, opts.args); return true; },
        readShortcutLink: (file) => ({ args: fs.readFileSync(file, 'utf8') }),
      },
    };
  }
  return load.call(this, id, ...args);
};
const SendTo = require('../sendto');
Module._load = load;

function fixture(t) {
  appData = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-sendto-'));
  const dir = path.join(appData, 'Microsoft', 'Windows', 'SendTo');
  fs.mkdirSync(dir, { recursive: true });
  written.clear();
  t.after(() => fs.rmSync(appData, { recursive: true, force: true }));
  const sendTo = new SendTo({ link: { on() {} }, peerName: () => '', popup() {} });
  return { dir, sendTo };
}

test('two computers with the same name get two shortcuts, one per device', (t) => {
  const { dir, sendTo } = fixture(t);
  sendTo.sync([{ id: 'aaa', name: 'MacBook Pro' }, { id: 'bbb', name: 'MacBook Pro' }]);
  const files = fs.readdirSync(dir).sort();
  assert.equal(files.length, 3); // the two computers and Share by QR code
  const args = files.map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
  assert.ok(args.some((a) => a.includes('--send-to=aaa')), args.join(' | '));
  assert.ok(args.some((a) => a.includes('--send-to=bbb')), args.join(' | '));
  assert.ok(args.some((a) => a.includes('--send-to=qr')), args.join(' | '));
});

test('names differing only in case still get two shortcuts on Windows', (t) => {
  const { dir, sendTo } = fixture(t);
  sendTo.sync([{ id: 'aaa', name: 'Studio PC' }, { id: 'bbb', name: 'studio pc' }]);
  const lower = fs.readdirSync(dir).map((f) => f.toLowerCase());
  assert.equal(new Set(lower).size, 3);
});

test('a computer named like the QR entry keeps its own shortcut', (t) => {
  const { dir, sendTo } = fixture(t);
  sendTo.sync([{ id: 'aaa', name: 'Share by QR code' }]);
  const files = fs.readdirSync(dir);
  assert.equal(files.length, 2);
  const args = files.map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
  assert.ok(args.some((a) => a.includes('--send-to=aaa')), args.join(' | '));
  assert.ok(args.some((a) => a.includes('--send-to=qr')), args.join(' | '));
});
