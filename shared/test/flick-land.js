// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Where flicked files land and what is said of them on the way (shared/flick-land.js, flick-live.js).
// Run with: node shared/test/flick-land.js
'use strict';

const assert = require('assert');
const os = require('os');
const { FlickLand, isFlick, sendFlick } = require('../flick-land.js');
const { watch } = require('../flick-live.js');
const { Transfers } = require('../transfers.js');

const tick = (ms = 10) => new Promise((r) => { setTimeout(r, ms); });

(async () => {
  assert.ok(isFlick('flick-1') && !isFlick('b-1') && !isFlick(undefined) && !isFlick(5));
  let gave = null;
  sendFlick({ sendBatch: (p, how, id) => { gave = [p, how, id]; return id; } }, ['a']);
  assert.ok(gave[1] === 'send' && isFlick(gave[2]), 'its batch says it is a flick');

  let on = true, front = { dir: os.tmpdir() }, asked = 0;
  const into = [], shown = [];
  const land = new FlickLand({ on: () => on, front: () => { asked++; return front; }, into: (p, app) => { into.push([p, app]); }, show: (d, p) => shown.push([d, p]) });
  const m = (batch, more) => ({ drop: 'send', batch, ...more }), expected = new Map();

  // left alone: another batch, one that goes on, one with a folder of its own, and all of them with the switch off
  for (const x of [m('b-1'), m('flick-1', { cont: true }), m('flick-1', { to: 'x' }), { batch: 'flick-1' }]) assert.strictEqual(land.wait(x, expected), null);
  on = false; assert.strictEqual(land.wait(m('flick-1'), expected), null); on = true;
  assert.strictEqual(asked, 0, 'nothing asked for those');

  // a folder in front; asked once for all its files
  const w = land.wait(m('flick-1'), expected);
  assert.strictEqual(land.wait(m('flick-1'), expected), w);
  await w;
  assert.deepStrictEqual([asked, expected.get('flick-1').dir, land.wait(m('flick-1'), expected)], [1, os.tmpdir(), null]);
  land.landed('flick-1', ['f']); land.landed('flick-1', ['f']);
  assert.deepStrictEqual(shown, [[os.tmpdir(), ['f']]], 'shown once');

  // an app in front: saved as ever, and given to it
  front = { app: 'Chat' }; await land.wait(m('flick-2'), expected);
  assert.strictEqual(expected.get('flick-2').dir, '');
  land.landed('flick-2', ['g']); await tick();
  assert.deepStrictEqual(into, [[['g'], 'Chat']]);

  // nothing, a folder that isn't there, a helper that fails or never answers: as any other batch
  for (const f of [null, { dir: '/no/such/folder/here' }]) { front = f; await land.wait(m('flick-3'), expected); assert.ok(!expected.has('flick-3')); land.known.clear(); }
  const bad = new FlickLand({ on: () => true, front: () => { throw new Error('x'); } }); await bad.wait(m('flick-4'), expected); assert.ok(!expected.has('flick-4'));
  const never = new FlickLand({ on: () => true, front: () => new Promise(() => {}) }), t0 = Date.now(); await never.wait(m('flick-5'), expected); assert.ok(Date.now() - t0 < 2500 && !expected.has('flick-5'));

  // live: only a flick, a percentage while it goes, one word at its end, and no clock left running
  const tx = new Transfers({ shown: () => false }), pop = [], notes = [];
  watch(tx, { t: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => (v || {})[k]), popup: (k, w2) => pop.push([k, w2.vars.percent]), note: (a, b) => notes.push([a, b]) });
  const o = (dir, name) => ({ dir, kind: 'files', peer: 'p', peerName: 'Pixel', name, files: 1, bytes: 100 });
  tx.start('b-9', { ...o('in', 'other'), root: 'b-9' }); tx.start('one', { ...o('out', 'a.jpg'), root: 'flick-9' });
  assert.deepStrictEqual(pop, [['away', 0]]);
  tx.finish('b-9', 'done'); await tick(); assert.strictEqual(notes.length, 0);
  tx.finish('one', 'done'); await tick(); assert.deepStrictEqual(notes, [['Sent a.jpg', 'On Pixel']]);
  tx.start('flick-8', { ...o('in', 'b.jpg'), root: 'flick-8' }); tx.finish('flick-8', 'failed'); await tick();
  assert.deepStrictEqual(notes[1], ['Nothing arrived', 'From Pixel']);
  const n = pop.length; await tick(1200); assert.ok(pop.length <= n, 'quiet once they are over');
  console.log('flick-land: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
