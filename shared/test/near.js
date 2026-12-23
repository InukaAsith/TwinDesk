// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The near beacon (shared/near.js) with a pretend helper and clock: the token the phone makes too, how it
// turns, Bluetooth off, an older helper, and how little it does. Run with: node shared/test/near.js
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const { NearBeacon, token, STEP_MS } = require('../near.js');

// The same vector as android NearTest.
assert.strictEqual(token(Buffer.from(Array.from({ length: 32 }, (_, i) => i)), 5900000).toString('hex'), '1827d5f0822f9d7c46e0bff101052547');

const tick = () => new Promise((r) => setImmediate(r));
function fixture(answer = () => ({ state: 'on' })) {
  const f = { now: 5900000 * STEP_MS + 60000, asked: [], changes: 0, allowed: true, timers: 0 };
  let timer = null;
  f.helper = new EventEmitter();
  f.helper.request = (cmd, args) => { f.asked.push({ cmd, ...args }); return new Promise((r) => r(answer())); };
  f.b = new NearBeacon({
    helper: f.helper, allowed: () => f.allowed, onChange: () => { f.changes++; }, now: () => f.now,
    setTimer: (fn, ms) => { f.timers++; return (timer = { fn, at: f.now + ms }); }, clearTimer: (t) => { if (t === timer) timer = null; },
  });
  f.pending = () => !!timer;
  f.advance = async (ms) => {
    const until = f.now + ms;
    while (timer && timer.at <= until) { const x = timer; timer = null; f.now = x.at; x.fn(); await tick(); }
    f.now = until;
  };
  return f;
}

(async () => {
  { // On, turned every 5 minutes, off: nothing left running.
    const f = fixture();
    assert.deepStrictEqual(f.b.message(), { t: 'near.key', state: 'off' });
    f.b.start();
    assert.strictEqual(f.b.message().state, 'starting');
    await tick();
    const m = f.b.message();
    assert.deepStrictEqual([m.state, m.n, m.left, m.step], ['on', 5900000, STEP_MS - 60000, STEP_MS]);
    const key = Buffer.from(m.key, 'base64');
    assert.strictEqual(key.length, 32);
    assert.deepStrictEqual(f.asked, [{ cmd: 'bleNear', on: true, token: token(key, 5900000).toString('hex') }]);
    f.timers = 0;
    await f.advance(3600000);
    assert.strictEqual(f.asked.length, 13, 'an hour: 12 changes and nothing else');
    assert.ok(f.timers <= 13, `${f.timers} timers in an hour`);
    assert.strictEqual(new Set(f.asked.map((a) => a.token)).size, 13);
    // A phone forgotten: another key at once.
    f.b.newKey();
    assert.notStrictEqual(f.b.message().key, m.key);
    await tick();
    f.b.stop();
    assert.deepStrictEqual(f.asked.at(-1), { cmd: 'bleNear', on: false });
    assert.ok(!f.pending());
    assert.strictEqual(f.helper.listenerCount('event') + f.helper.listenerCount('ready'), 0);
    f.b.start();
    assert.notStrictEqual(f.b.message().key, m.key, 'a new key each time');
    f.b.stop();
  }
  { // Bluetooth off in TwinDesk: nothing announced; back on at once with the switch.
    const f = fixture();
    f.allowed = false;
    f.b.start();
    await tick();
    assert.strictEqual(f.b.state, 'off');
    assert.strictEqual(f.asked.length, 0);
    f.allowed = true;
    f.b.apply();
    await tick();
    assert.strictEqual(f.b.state, 'on');
    f.b.stop();
  }
  { // The radio goes off, and comes back; the helper restarts.
    let state = 'on';
    const f = fixture(() => ({ state }));
    f.b.start();
    await tick();
    state = 'btoff';
    f.helper.emit('event', 'ble.near', { state: 'btoff' });
    assert.strictEqual(f.b.state, 'btoff');
    await f.advance(60000);
    assert.strictEqual(f.asked.length, 2, 'tried again a minute later');
    state = 'on';
    await f.advance(60000);
    assert.strictEqual(f.b.state, 'on');
    const n = f.asked.length;
    f.helper.emit('ready');
    await tick();
    assert.strictEqual(f.asked.length, n + 1);
    f.b.stop();
  }
  { // A helper from before this, and none at all: can't, said, and not asked over and over.
    const f = fixture(() => Promise.reject(new Error('unknown command')));
    f.b.start();
    await tick(); await tick();
    assert.strictEqual(f.b.state, 'cant');
    await f.advance(3600000);
    assert.ok(f.asked.length <= 13);
    f.b.stop();
    const none = new NearBeacon({ helper: null });
    none.start();
    await tick();
    assert.strictEqual(none.state, 'cant');
    none.stop();
  }
  console.log('near ok');
})().catch((e) => { console.error(e); process.exit(1); });
