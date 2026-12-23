// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const { test, mock } = require('node:test');
const { CallPause } = require('../callpause.js');

function fixture(t, deferred = false) {
  const commands = [];
  let playing = true;
  let enabled = true;
  let finish;
  let polls = 0;
  const media = {
    poll: () => { polls++; return deferred ? new Promise((resolve) => { finish = resolve; }) : Promise.resolve(); },
    state: () => ({ playing }),
    do: (command) => { commands.push(command); playing = command === 'play'; },
  };
  const cp = new CallPause({ media: () => media, on: () => enabled });
  t.after(() => clearTimeout(cp.resumeTimer));
  return { cp, commands, finish: () => finish(), disable: () => { enabled = false; },
    paused: () => { playing = false; }, polls: () => polls };
}

function clock(t) {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
}

test('a media poll completing after the call ends does not pause playback', async (t) => {
  const f = fixture(t, true);
  const pending = f.cp.onCall({ state: 'ringing' });
  await f.cp.onCall(null);
  f.finish();
  await pending;
  assert.deepEqual(f.commands, []);
  assert.equal(f.cp.busy, false);
});

test('turning call-pause off while polling prevents the pending pause', async (t) => {
  const f = fixture(t, true);
  const pending = f.cp.onCall({ state: 'ringing' });
  f.disable();
  f.finish();
  await pending;
  assert.deepEqual(f.commands, []);
  assert.equal(f.cp.busy, false);
});

test('ringing becoming offhook while polling still pauses once', async (t) => {
  const f = fixture(t, true);
  const pending = f.cp.onCall({ state: 'ringing' });
  await f.cp.onCall({ state: 'offhook' });
  f.finish();
  await pending;
  assert.deepEqual(f.commands, ['pause']);
  assert.equal(f.polls(), 1);
});

test('a new call cancels the old resume and plays only after the last call ends', async (t) => {
  clock(t);
  const f = fixture(t);
  await f.cp.onCall({ state: 'ringing' });
  await f.cp.onCall(null);
  mock.timers.tick(500);
  await f.cp.onCall({ state: 'ringing' });
  mock.timers.tick(1000);
  assert.deepEqual(f.commands, ['pause'], 'the first call must not resume playback during the second');
  await f.cp.onCall(null);
  mock.timers.tick(1000);
  assert.deepEqual(f.commands, ['pause', 'play']);
});

test('playback already paused by the user is never resumed', async (t) => {
  clock(t);
  const f = fixture(t);
  f.paused();
  await f.cp.onCall({ state: 'ringing' });
  await f.cp.onCall(null);
  mock.timers.tick(2000);
  assert.deepEqual(f.commands, []);
});
