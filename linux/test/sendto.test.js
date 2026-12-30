// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for linux/sendto.js: every paired computer gets its own "Send to" entry, even when two
// of them share a name — in Nautilus' and Caja's Scripts menus the file name is the label, so a
// repeated label overwrites the earlier script and sends to the wrong device, and in the other
// file managers two identical labels can't be told apart.
// Run with: node --test linux/test/sendto.test.js
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-sendto-'));
const bin = path.join(root, 'bin');
fs.mkdirSync(bin);
for (const cmd of ['nautilus', 'caja', 'nemo', 'dolphin', 'thunar']) fs.writeFileSync(path.join(bin, cmd), '#!/bin/sh\n', { mode: 0o755 });
process.env.PATH = bin;
process.env.XDG_DATA_HOME = path.join(root, 'data');
process.env.XDG_CONFIG_HOME = path.join(root, 'config');
delete process.env.APPIMAGE;

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { app: { isPackaged: true, getAppPath: () => '/opt/app' } };
  return load.call(this, id, ...args);
};
const SendTo = require('../sendto.js');
Module._load = load;

const scriptsDir = path.join(process.env.XDG_DATA_HOME, 'nautilus', 'scripts');
function sync(peers) {
  const sendTo = new SendTo({ link: { on() {} }, bus: { onPeer() {}, connectedIds: () => [] }, nameOf: () => '', peerName: () => '', popup() {} });
  sendTo.sync(peers);
  return fs.readdirSync(scriptsDir).sort();
}
const sendScripts = (files) => files.filter((f) => f.startsWith('Send to '));
const scriptBodies = (files) => sendScripts(files).map((f) => fs.readFileSync(path.join(scriptsDir, f), 'utf8'));

test('two computers with the same name get two scripts, one per device', () => {
  const files = sync([{ id: 'aaa', name: 'MacBook Pro' }, { id: 'bbb', name: 'MacBook Pro' }]);
  assert.equal(sendScripts(files).length, 2, files.join(' | '));
  const bodies = scriptBodies(files);
  assert.ok(bodies.some((b) => b.includes("--send-to=aaa")), bodies.join(' | '));
  assert.ok(bodies.some((b) => b.includes("--send-to=bbb")), bodies.join(' | '));
  // Dolphin's labels are told apart too, not just the script file names.
  const dolphin = fs.readFileSync(path.join(process.env.XDG_DATA_HOME, 'kio', 'servicemenus', 'twindesk-send.desktop'), 'utf8');
  const names = [...dolphin.matchAll(/^Name=(Send to .*)$/gm)].map((m) => m[1]);
  assert.equal(new Set(names).size, 2, names.join(' | '));
});

test('names that clean up to the same label still get two scripts', () => {
  // The slash and backslash both become _, and a name past the 80 character cut loses its tail.
  const files = sync([{ id: 'aaa', name: 'Studio/PC' }, { id: 'bbb', name: 'Studio\\PC' }]);
  assert.equal(sendScripts(files).length, 2, files.join(' | '));
  const long = 'x'.repeat(80);
  const cut = sync([{ id: 'aaa', name: long + ' one' }, { id: 'bbb', name: long + ' two' }]);
  assert.equal(sendScripts(cut).length, 2, cut.join(' | '));
});

test('names differing only in case get two scripts', () => {
  const files = sync([{ id: 'aaa', name: 'Studio PC' }, { id: 'bbb', name: 'studio pc' }]);
  const lower = sendScripts(files).map((f) => f.toLowerCase());
  assert.equal(new Set(lower).size, 2, files.join(' | '));
});

test('a computer already named with the number keeps its own script', () => {
  const files = sync([{ id: 'aaa', name: 'Mac' }, { id: 'bbb', name: 'Mac' }, { id: 'ccc', name: 'Mac (2)' }]);
  assert.equal(sendScripts(files).length, 3, files.join(' | '));
  const bodies = scriptBodies(files);
  for (const id of ['aaa', 'bbb', 'ccc']) assert.ok(bodies.some((b) => b.includes('--send-to=' + id)), id);
});

test('a % in the launcher path is escaped, the %F field code is not', () => {
  process.env.APPIMAGE = '/opt/100%F/TwinDesk.AppImage';
  try {
    sync([{ id: 'aaa', name: 'MacBook Pro' }]);
    const dolphin = fs.readFileSync(path.join(process.env.XDG_DATA_HOME, 'kio', 'servicemenus', 'twindesk-send.desktop'), 'utf8');
    const execs = [...dolphin.matchAll(/^Exec=(.*)$/gm)].map((m) => m[1]);
    assert.ok(execs.length && execs.every((e) => e.startsWith('/opt/100%%F/TwinDesk.AppImage ')), execs.join(' | '));
    assert.ok(execs.some((e) => e.endsWith(' %F')), execs.join(' | '));
    const nemo = fs.readFileSync(path.join(process.env.XDG_DATA_HOME, 'nemo', 'actions', 'twindesk-send.nemo_action'), 'utf8');
    assert.ok(nemo.includes('Exec=/opt/100%%F/TwinDesk.AppImage '), nemo);
  } finally { delete process.env.APPIMAGE; }
});
