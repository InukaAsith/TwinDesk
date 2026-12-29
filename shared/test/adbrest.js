// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Keep ADB connected (shared/adbrest.js): kept, nothing changes; off, ADB rests when unused and comes back.
'use strict';
const assert = require('assert');
const { AdbRest } = require('../adbrest.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const calls = [];
  const adb = {
    run: async (a) => { calls.push(a.join(' ')); return { code: 0, out: '5', err: '' }; },
    async connect(h, p) { await this.run(['connect', `${h}:${p}`]); return { ok: true }; },
    disconnect(s) { return this.run(['disconnect', s]); },
  };
  const phone = {};
  let stopped = 0;
  const control = () => ({ closed: false, stop() { stopped++; this.closed = true; } });
  const b = { adb, serial: '10.0.0.2:5555', via: 'wifi', state: 'ready', misses: 0, kvm: null, control: control(), views: { views: new Map() }, getSettings: () => ({ phone }), _kick() {}, _hover() {} };
  const r = new AdbRest(b, { restMs: 20 });

  await wait(30);
  assert.strictEqual(await r.poll(), false, 'kept by default');
  assert.ok(!stopped && !calls.length);

  phone.adbHold = false;
  await wait(30);
  await adb.run(['-s', b.serial, 'forward', 'tcp:0', 'x']);
  await wait(30);
  assert.strictEqual(await r.poll(), true, 'rests');
  assert.strictEqual(stopped, 1);
  assert.ok(!calls.some((c) => c.startsWith('disconnect')), 'not while a forward is up');
  await adb.run(['-s', b.serial, 'forward', '--remove', 'tcp:5']);
  await wait(30);
  await r.poll();
  assert.ok(calls.includes('disconnect 10.0.0.2:5555'));

  calls.length = 0;
  await Promise.all([adb.run(['-s', b.serial, 'shell', 'a']), adb.run(['-s', b.serial, 'shell', 'b'])]);
  assert.strictEqual(calls[0], 'connect 10.0.0.2:5555', 'a command connects first');
  assert.strictEqual(calls.filter((c) => c.startsWith('connect')).length, 1, 'once');

  b.kvm = {};
  assert.strictEqual(await r.poll(), false, 'the cursor brings it back');
  assert.ok(!r.resting);
  b.kvm = null; b.control = control(); b.via = 'usb';
  await wait(30);
  assert.strictEqual(await r.poll(), false, 'a cable never rests');
  console.log('adbrest ok');
})().catch((e) => { console.error(e); process.exit(1); });
