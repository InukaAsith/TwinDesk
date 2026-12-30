// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/adbqr.js: pairing by QR code. Stopping (or running out of time) while `adb pair` is
// still in flight must not fire onPaired when the answer finally lands.
// Run with: node shared/test/adbqr.js
'use strict';

const assert = require('assert');
const { startAdbQr } = require('../adbqr.js');

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
async function until(f, what) { for (let i = 0; i < 300; i++) { if (f()) return; await tick(10); } assert.fail('waited for ' + what); }

// A stand-in adb whose pair() answers only when the test lets it.
function rig() {
  const st = { paired: 0, ended: [], release: null, pairing: false };
  const adb = {
    mdns: async () => [{ type: 'pairing', name: st.name, address: '192.0.2.1', port: 37000 }],
    pair: () => { st.pairing = true; return new Promise((r) => { st.release = () => r({ ok: true, text: 'Successfully paired' }); }); },
  };
  const q = startAdbQr({ adb, onPaired: () => { st.paired++; }, onEnd: (why) => st.ended.push(why) });
  st.name = /S:([^;]+);/.exec(q.text)[1];
  return { q, st };
}

(async () => {
  // Stopped while pairing: the late success is dropped.
  const a = rig();
  await until(() => a.st.pairing, 'pairing to start');
  a.q.stop();
  a.st.release();
  await tick(100);
  assert.strictEqual(a.st.paired, 0, 'onPaired after stop');
  assert.deepStrictEqual(a.st.ended, ['stopped']);

  // Out of time while pairing: same, and it ends as a timeout.
  const b = rig();
  await until(() => b.st.pairing, 'pairing to start');
  const now = Date.now;
  Date.now = () => now() + 4 * 60000;
  try { b.st.release(); await tick(100); } finally { Date.now = now; }
  assert.strictEqual(b.st.paired, 0, 'onPaired after the time limit');
  assert.deepStrictEqual(b.st.ended, ['timeout']);

  // Left alone, a success still pairs.
  const c = rig();
  await until(() => c.st.pairing, 'pairing to start');
  c.st.release();
  await tick(100);
  assert.strictEqual(c.st.paired, 1, 'onPaired on success');
  assert.deepStrictEqual(c.st.ended, ['paired']);

  console.log('adbqr: passed');
})().catch((e) => { console.error(e); process.exit(1); });
