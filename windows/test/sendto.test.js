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
let refuse = false; // Windows refuses the shortcut write
const written = new Map(); // shortcut file -> its arguments, as Explorer would keep them
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') {
    return {
      app: { getPath: () => appData, isPackaged: true, getAppPath: () => appData },
      shell: {
        writeShortcutLink: (file, _op, opts) => { if (refuse) return false; written.set(file, opts.args); fs.writeFileSync(file, opts.args); return true; },
        readShortcutLink: (file) => ({ args: fs.readFileSync(file, 'utf8') }),
      },
    };
  }
  return load.call(this, id, ...args);
};
const SendTo = require('../sendto');
Module._load = load;

function fixture(t, opts = {}) {
  appData = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-sendto-'));
  const dir = path.join(appData, 'Microsoft', 'Windows', 'SendTo');
  fs.mkdirSync(dir, { recursive: true });
  written.clear();
  refuse = false;
  t.after(() => fs.rmSync(appData, { recursive: true, force: true }));
  const sendTo = new SendTo({ link: { on() {} }, peerName: () => '', popup() {}, ...opts });
  return { dir, sendTo };
}

// A real file for handle() to accept as a Send to path.
function file(name) {
  const p = path.join(appData, name);
  fs.writeFileSync(p, name);
  return p;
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

test('two Send to batches while disconnected are both sent when the link comes up', (t) => {
  let welcome;
  const sent = [];
  const { sendTo } = fixture(t, {
    link: { on: (_ev, cb) => { welcome = cb; }, status: { state: 'disconnected' } },
    fileDrop: { sendBatch: (paths) => { sent.push(paths); return { items: paths, name: path.basename(paths[0]) }; } },
  });
  const one = file('one.txt'), two = file('two.txt');
  assert.equal(sendTo.handle(['--send-files', one]), true);
  assert.equal(sendTo.handle(['--send-files', two]), true);
  assert.deepEqual(sent, []); // nothing goes out while the link is down
  welcome();
  assert.deepEqual(sent, [[one], [two]]); // the second batch must not overwrite the first
  welcome();
  assert.deepEqual(sent, [[one], [two]]); // and neither is sent twice
});

test('queued batches wait for their own device in Multi-device', (t) => {
  let welcome;
  const sent = [];
  const { sendTo } = fixture(t, {
    bus: { onPeer: (_ev, cb) => { welcome = cb; }, connectedIds: () => [] },
    fileDrop: { unit: (id) => ({ sendBatch: (paths) => { sent.push([id, paths]); return { items: paths, name: path.basename(paths[0]) }; } }) },
    nameOf: (id) => id,
  });
  const forA = file('for-a.txt'), forB = file('for-b.txt');
  assert.equal(sendTo.handle(['--send-files', '--send-to=aaa', forA]), true);
  assert.equal(sendTo.handle(['--send-files', '--send-to=bbb', forB]), true);
  welcome('aaa');
  assert.deepEqual(sent, [['aaa', [forA]]]); // bbb's batch stays queued
  welcome('bbb');
  assert.deepEqual(sent, [['aaa', [forA]], ['bbb', [forB]]]);
});

test('a refused shortcut write is retried on the next sync, not remembered as done', (t) => {
  const { dir, sendTo } = fixture(t);
  refuse = true;
  sendTo.sync([{ id: 'aaa', name: 'MacBook Pro' }]);
  assert.equal(fs.readdirSync(dir).length, 0, 'nothing written while Windows refuses');
  refuse = false;
  sendTo.sync([{ id: 'aaa', name: 'MacBook Pro' }]); // same peers: must retry, not skip
  const files = fs.readdirSync(dir);
  assert.equal(files.length, 2, 'the computer and Share by QR code, written on the retry');
});
