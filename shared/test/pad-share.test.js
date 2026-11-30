// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/pad-share.js: states go only to the chosen device; the receiver plugs in its driver on the first one,
// writes 12-byte states, and unplugs on pad.off; nothing is plugged in while Receive is off.
// Run: node shared/test/pad-share.test.js
'use strict';
const assert = require('assert');
const { PadShare } = require('../pad-share.js');

(async () => {
  const handlers = {};
  const sent = [];
  const settingsA = {};
  const settingsB = { pads: { receive: true } };
  const writes = [];
  let plugged = 0;
  const driver = { check: async () => ({ supported: true, installed: true }), install: async () => {}, feed: () => { plugged++; return { stdin: { write: (b) => writes.push(b.length), end: () => { plugged--; } } }; } };
  const A = new PadShare({ send: (id, m) => sent.push([id, m]), on: () => {}, connected: (id) => id === 'B', getSettings: () => settingsA });
  const B = new PadShare({ send: () => {}, on: (t, fn) => { handlers[t] = fn; }, connected: () => true, getSettings: () => settingsB, loadPad: () => driver });

  A.fromWindow({ b: 1, lx: 0.5 });
  assert.strictEqual(sent.length, 0, 'no device chosen: nothing sent');
  A.set({ to: 'B' });
  A.fromWindow({ b: 1, lx: 0.5 });
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0][0], 'B');
  A.fromWindow({ b: 1, lx: 0.5 });
  assert.strictEqual(sent.length, 1, 'unchanged: not sent again at once');

  await handlers['pad.state'](sent[0][1], 'A');
  assert.strictEqual(plugged, 1);
  assert.deepStrictEqual(writes, [12]);
  assert.strictEqual(B.view().playing, 'A');
  handlers['pad.off']({}, 'A');
  assert.strictEqual(plugged, 0);

  B.set({ receive: false });
  await handlers['pad.state'](sent[0][1], 'A');
  assert.strictEqual(plugged, 0, 'Receive off: nothing plugged in');

  // The input lane: the sender's copy goes there too; the receiver keeps the newest, whichever path it came by.
  const { EventEmitter } = require('events');
  const laneOut = [];
  const laneA = { sendPad: (n, b) => { laneOut.push([n, b.length]); return true; } };
  const laneB = new EventEmitter();
  const settingsC = { pads: { to: 'B' } };
  const C = new PadShare({ send: (id, m) => sent.push([id, m]), on: () => {}, connected: () => true, lane: () => laneA, getSettings: () => settingsC });
  C.fromWindow({ b: 2 });
  assert.deepStrictEqual(laneOut, [[1, 12]]);
  const B2 = new PadShare({ send: () => {}, on: (t, fn) => { handlers[t] = fn; }, connected: () => true, lane: () => laneB, getSettings: () => ({ pads: { receive: true } }), loadPad: () => driver });
  writes.length = 0;
  await handlers['pad.state']({ n: 5, b: 1 }, 'C'); // the session's copy first: listens on C's lane from now
  laneB.emit('pad', 7, Buffer.alloc(12));
  await new Promise((r) => setImmediate(r));
  await handlers['pad.state']({ n: 6, b: 1 }, 'C'); // late: the lane's 7 came first
  assert.deepStrictEqual(writes, [12, 12]);
  B2.stop();

  console.log('pad-share: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
