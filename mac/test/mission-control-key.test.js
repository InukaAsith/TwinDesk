// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A Mac's Mission Control key (F3, mac-helper KeyCodes "MissionControl") on the phone: its recent
// apps, KEYCODE_APP_SWITCH, as the phone's square button. Same map on every computer the phone is on.
// Run with: node --test mac/test/mission-control-key.test.js
'use strict';

const assert = require('assert');
const path = require('path');
const { test } = require('node:test');

for (const os of ['mac', 'linux', 'windows']) {
  const { KeyState, ANDROID } = require(path.join(__dirname, '..', '..', os, 'android-keys.js'));

  test(`${os}: Mission Control goes to the phone as recent apps`, () => {
    const k = new KeyState();
    assert.deepStrictEqual(k.event('MissionControl', true), { keycode: ANDROID.APP_SWITCH, meta: 0 });
    assert.deepStrictEqual(k.event('MissionControl', false), { keycode: ANDROID.APP_SWITCH, meta: 0 });
  });

  test(`${os}: F3 itself stays F3`, () => {
    assert.strictEqual(new KeyState().event('F3', true).keycode, 133); // KEYCODE_F3
  });
}
