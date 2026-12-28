'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { InputMethods } = require('../inputmethod');

test('an input method started after TwinDesk is found without a restart', async () => {
  let fcitx = null; // not running yet
  let now = 0;
  const exec = async (cmd, args) => {
    if (cmd !== 'fcitx5-remote') return null; // no IBus either
    if (!fcitx) return null;
    return args[0] === '-n' ? fcitx : '2';
  };
  const im = new InputMethods(exec, () => now);
  assert.equal(await im.available(), false);
  assert.equal(await im.current(), null);

  fcitx = 'mozc'; // the user starts Fcitx 5 (or logs into a session that does)
  now += 31000;
  assert.equal(await im.available(), true);
  assert.equal(await im.current(), 'ja');
});

test('available and current asked together share the first probe', async () => {
  // wrap's keyLayout asks both at once; the second must not read the
  // recheck throttle as "none running" while the first probe is in flight.
  const exec = async (cmd, args) => {
    if (cmd !== 'fcitx5-remote') return null;
    return args[0] === '-n' ? 'hangul' : '2';
  };
  const im = new InputMethods(exec, () => 0);
  assert.deepEqual(await Promise.all([im.available(), im.current()]), [true, 'ko']);
});

test('switching from Fcitx 5 to IBus is picked up too', async () => {
  let fcitx = 'mozc';
  let ibus = null;
  const exec = async (cmd, args) => {
    if (cmd === 'fcitx5-remote') return fcitx ? (args[0] === '-n' ? fcitx : '2') : null;
    if (cmd === 'ibus' && args[0] === 'engine') return ibus;
    return null;
  };
  const im = new InputMethods(exec, () => 0);
  assert.equal(await im.current(), 'ja');

  fcitx = null; // Fcitx 5 stops, IBus takes over with a Korean engine
  ibus = 'hangul';
  assert.equal(await im.current(), 'ko');
});
