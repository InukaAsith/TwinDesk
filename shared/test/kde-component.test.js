// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Component } = require('../../linux/kde/component');
const { EventEmitter } = require('node:events');

function fixture(run) {
  const moves = { windows: new Map(), onChange() {}, apply() {}, shutdown() {} };
  return new Component(moves, run);
}

test('external plugins are usable and protected', async () => {
  const calls = [];
  const c = fixture(async action => { calls.push(action); return { state: 'external' }; });
  await c.act('check');
  assert.equal(c.ready, true);
  for (const op of ['deps', 'install', 'remove', 'other']) await c.act(op);
  assert.deepEqual(calls, ['check']);
});

test('shared windows and concurrent requests block changes', async () => {
  const calls = [];
  const c = fixture(async action => { calls.push(action); return { state: 'installed', managed: true }; });
  c.info = { state: 'missing' };
  c.moves.windows.set('window', {});
  await c.act('install');
  c.moves.windows.clear();
  const installing = c.act('install');
  assert.equal(c.ready, false);
  await Promise.all([installing, c.act('install'), c.act('check')]);
  assert.deepEqual(calls, ['install']);
  assert.equal(c.ready, true);
});

test('wait for the bridge before uninstalling, keep status on cancellation', async () => {
  const proc = new EventEmitter();
  const c = fixture(async () => { throw new Error('cancelled'); });
  c.moves.proc = proc;
  c.info = { state: 'installed', managed: true };
  const removal = c.act('remove');
  assert.equal(c.view().busy, 'remove');
  proc.emit('close');
  await removal;
  assert.equal(c.ready, true);
  assert.equal(c.view().detail, 'cancelled');
});
