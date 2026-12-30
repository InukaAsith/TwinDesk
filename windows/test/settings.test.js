// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for windows/settings.js: a pair's saved pair.sync values (pairsync.js) survive normalize(),
// so they are still there to restore after a restart.
// Run with: node --test windows/test/settings.test.js
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../settings');

test('saved pair values survive normalize with every feature present', () => {
  // As pairsync.js values() writes it: the 10 features first, values last.
  const feats = {};
  for (const f of ['clipboard', 'notifs', 'apps', 'audio', 'cursor', 'rezume', 'remote', 'mic', 'terminal', 'files']) {
    feats[f] = { out: true, in: false };
  }
  feats.values = { pace: 'smooth', rezume: true, res: 1080, gestures: false, syncPads: true, ble: false, keyboard: true, reverseScroll: true, speed: 1.5 };
  const out = normalize({ pairSync: { dev1: feats } }).pairSync.dev1;
  assert.deepEqual(out.values, feats.values);
  assert.deepEqual(out.clipboard, { out: true, in: false });
});

test('saved pair values are still checked', () => {
  const out = normalize({ pairSync: { dev1: { values: { pace: 'wild', res: 999, syncPads: 'yes', ble: 1 } } } }).pairSync.dev1;
  assert.deepEqual(out.values, {});
});
