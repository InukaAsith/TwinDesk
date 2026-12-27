// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The cursor gets to an Android phone (shared/phonewake.js): it wakes, a locked one gets its PIN pad, Enter
// then only confirms, a wrong PIN is asked again; off, open, left meanwhile or without adb: nothing of it.
'use strict';
const assert = require('assert');
const { PhoneWake } = require('../phonewake.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function bridge({ locked = true, secure = true, phone = {}, adb = true } = {}) {
  const b = { lines: [], taps: [], said: [], sent: [], locked, kvm: { route: 1 }, serial: 'DEV', getSettings: () => ({ phone }),
    emit: (_e, _k, m) => b.said.push(m), server: { current: { os: 'android', name: 'Pixel' }, sendToClient: (m) => b.sent.push(m) } };
  b.adb = { shell: async (_s, line) => {
    b.lines.push(line);
    if (line.startsWith('dumpsys')) return { code: 0, out: `  showing=${b.locked}\n  secure=${secure}\n` };
    return { code: 0, out: line.startsWith('getprop') ? '34\n' : '' };
  } };
  b.input = {};
  b.control = adb ? { tap: (k) => b.taps.push(k) } : null;
  b.ctl = b.control || b.input;
  b.wake = new PhoneWake(b, { wait: 0, check: 20, settle: 4 });
  return b;
}
const pads = (b) => b.lines.filter((l) => l === 'wm dismiss-keyguard').length;

(async () => {
  let b = bridge();
  b.wake.take(); await wait(20);
  assert.deepStrictEqual([b.taps, pads(b), b.said.length, b.said[0].vars.phone], [[224], 1, 1, 'Pixel']);
  assert.strictEqual(b.wake.key('Digit1', true), true);
  assert.strictEqual(b.wake.key('Enter', true), true, 'Enter only confirms');
  await wait(150);
  assert.deepStrictEqual([pads(b), b.said.length], [2, 2], 'a wrong PIN: asked again');
  b.locked = false; b.wake.key('Enter', true); await wait(150);
  assert.strictEqual(b.wake.key('Enter', true), false, 'open: Enter is the chat app’s again');

  b = bridge({ locked: false }); b.wake.take(); await wait(20);
  assert.deepStrictEqual([b.taps, pads(b), b.said.length], [[224], 0, 0]);
  const n = b.lines.length; b.wake.take(); await wait(20);
  assert.strictEqual(b.lines.length, n, 'just seen open: not asked again');

  b = bridge({ secure: false }); b.wake.take(); await wait(20);
  assert.deepStrictEqual([pads(b), b.said.length, b.wake.key('Enter', true)], [1, 0, false], 'only a swipe');

  b = bridge({ phone: { hopWake: false } }); b.wake.take(); await wait(20);
  assert.deepStrictEqual([b.taps, b.lines], [[], []], 'off');

  b = bridge(); b.wake.take(); b.kvm = null; await wait(20);
  assert.deepStrictEqual([pads(b), b.said.length], [0, 0], 'the cursor left meanwhile');

  b = bridge({ adb: false }); b.wake.take(); await wait(20);
  assert.deepStrictEqual([b.sent, b.lines], [[{ t: 'phone.wake' }], []], 'without adb the phone asks itself');
  // Its lock saved for this computer's fingerprint: that first, and nothing else when it worked.
  const finger = (r) => ({ ready: true, asked: [], open(o) { this.asked.push(o); return Promise.resolve(r); } });
  b = bridge(); b.finger = finger({ ok: true }); b.wake.take(); await wait(20);
  assert.deepStrictEqual([b.finger.asked, b.taps, b.lines], [[{ auto: true }], [], []]);
  b = bridge(); b.finger = finger({ ok: false, why: 'cancelled' }); b.wake.take(); await wait(20);
  assert.deepStrictEqual([b.taps, pads(b), b.said.length], [[224], 1, 1], 'cancelled: the PIN pad as without it');
  b = bridge(); b.finger = finger({ ok: false }); b.wake.take(); b.kvm = null; await wait(20);
  assert.deepStrictEqual([b.taps, pads(b)], [[], 0], 'the cursor left during the fingerprint');
  b = bridge({ phone: { hopWake: false } }); b.finger = finger({ ok: true }); b.wake.take(); await wait(20);
  assert.deepStrictEqual(b.finger.asked, [], 'off');
  b = bridge(); b.finger = { ready: false }; b.wake.take(); await wait(20);
  assert.strictEqual(pads(b), 1, 'not set up');
  console.log('phonewake: ok');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
