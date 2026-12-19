// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Trackpad gestures from the other computer on macOS 27 (#529).
// Run with: node --test mac/test/gesture-mode.test.js
'use strict';

const assert = require('assert');
const { test } = require('node:test');
const { nativeDockSwipes, missionControl } = require('../gesture-mode.js');

test('native system swipes before Darwin 27, keys from Darwin 27', () => {
  assert.strictEqual(nativeDockSwipes({}, '25.4.0'), true);
  assert.strictEqual(nativeDockSwipes({}, '26.1.0'), true);
  assert.strictEqual(nativeDockSwipes({}, '27.2.0'), false);
  assert.strictEqual(nativeDockSwipes({}, '28.0.0'), false);
});

test('MACSHARE_GESTURE_KEYS picks keys on any version', () => {
  assert.strictEqual(nativeDockSwipes({ MACSHARE_GESTURE_KEYS: '1' }, '25.4.0'), false);
});

test('Mission Control opens through LaunchServices', () => {
  const calls = [];
  const run = (file, args) => calls.push([file, args]);
  missionControl(undefined, run);
  missionControl('2', run);
  assert.deepStrictEqual(calls, [
    ['/usr/bin/open', ['-a', 'Mission Control']],
    ['/usr/bin/open', ['-a', 'Mission Control', '--args', '2']],
  ]);
});

test('one action per swipe: repeats of the same meaning within 2 s are dropped', () => {
  const { dockOnce } = require('../gesture-mode.js');
  const s = {};
  // The ends macOS 27 reported for one swipe to the right (#529), in ms.
  const ends = [27433, 28689, 29523, 30177, 30656, 31173];
  assert.deepStrictEqual(ends.map((t) => dockOnce(s, 'spaceRight', t)), [true, false, false, false, false, false]);
  assert.strictEqual(dockOnce(s, 'spaceRight', 33500), true); // a new swipe after a pause
  assert.strictEqual(dockOnce(s, 'overview', 33600), true); // another meaning at once
});

test('a Mac turns the horizontal swipes around', () => {
  const { MAC_SPACE_KEY } = require('../gesture-mode.js');
  assert.deepStrictEqual(MAC_SPACE_KEY, { spaceLeft: 'ArrowRight', spaceRight: 'ArrowLeft' });
});
