// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Calls › Pause what plays here (shared/callpause.js): pauses only what plays, plays again only what it paused.
'use strict';
const assert = require('assert');
const { CallPause } = require('../callpause.js');

(async () => {
  const log = [];
  let playing = true;
  const media = { poll: async () => {}, state: () => ({ playing }), do: (c) => { log.push(c); playing = c === 'play'; } };
  let on = true;
  const cp = new CallPause({ media: () => media, on: () => on });
  await cp.onCall({ state: 'ringing' });
  await cp.onCall({ state: 'offhook' });
  assert.deepStrictEqual(log, ['pause']);
  await cp.onCall(null);
  await new Promise((r) => setTimeout(r, 1100));
  assert.deepStrictEqual(log, ['pause', 'play']);
  // Paused already by you: nothing to pause, nothing played after.
  playing = false; log.length = 0;
  await cp.onCall({ state: 'ringing' });
  await cp.onCall(null);
  await new Promise((r) => setTimeout(r, 1100));
  assert.deepStrictEqual(log, []);
  // Off: never touched.
  on = false; playing = true;
  await cp.onCall({ state: 'ringing' });
  assert.deepStrictEqual(log, []);
  // The call ends, or this is switched off, while it's still asking what plays: nothing is paused (#596).
  on = true;
  let answer;
  const slow = { ...media, poll: () => new Promise((r) => { answer = r; }) };
  const late = new CallPause({ media: () => slow, on: () => on });
  for (const end of [() => late.onCall(null), () => { on = false; }]) {
    on = true; playing = true; log.length = 0;
    const asked = late.onCall({ state: 'ringing' });
    await end();
    answer();
    await asked;
    assert.deepStrictEqual(log, []);
    await late.onCall(null);
  }
  // Answered meanwhile: still paused.
  on = true;
  const asked = late.onCall({ state: 'ringing' });
  await late.onCall({ state: 'offhook' });
  answer();
  await asked;
  assert.deepStrictEqual(log, ['pause']);
  // A second call right after the first: no music in it, and it's back after that one.
  await late.onCall(null);
  await late.onCall({ state: 'ringing' });
  await new Promise((r) => setTimeout(r, 1100));
  assert.deepStrictEqual(log, ['pause']);
  await late.onCall(null);
  await new Promise((r) => setTimeout(r, 1100));
  assert.deepStrictEqual(log, ['pause', 'play']);
  console.log('callpause ok');
})().catch((e) => { console.error(e); process.exit(1); });
