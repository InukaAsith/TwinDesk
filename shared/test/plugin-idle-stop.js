// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { test } = require('node:test');

function fixture() {
  const file = path.join(__dirname, '../plugin-watch.js');
  const moduleObject = { exports: {} };
  let next = 0, seconds = 0;
  const timers = new Map();
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    module: moduleObject, exports: moduleObject.exports, require: createRequire(file), process,
    setTimeout(fn, delay) { const id = ++next; timers.set(id, { fn, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  });
  const S = { el: { powerMonitor: { getSystemIdleTime: () => seconds } } };
  return {
    watch: (fn) => moduleObject.exports.idle(S, 10, fn), timers,
    tick(value) {
      seconds = value;
      const [id, { fn }] = timers.entries().next().value;
      timers.delete(id);
      fn();
    },
  };
}

test('an idle listener can unsubscribe from its own callback without rearming', () => {
  const f = fixture(), events = [];
  const stop = f.watch((event) => { events.push(event.idle); stop(); });
  f.tick(10);
  assert.deepEqual(events, [true]);
  assert.equal(f.timers.size, 0);
  stop(); // repeated disposal is harmless
  assert.equal(f.timers.size, 0);
});

test('stopping one listener from its callback leaves another listener active', () => {
  const f = fixture(), first = [], second = [];
  const stopFirst = f.watch((event) => { first.push(event.idle); stopFirst(); });
  const stopSecond = f.watch((event) => second.push(event.idle));
  f.tick(10);
  f.tick(10);
  assert.deepEqual(first, [true]);
  assert.deepEqual(second, [true]);
  assert.equal(f.timers.size, 1);
  f.tick(0);
  assert.deepEqual(first, [true]);
  assert.deepEqual(second, [true, false]);
  stopSecond();
  assert.equal(f.timers.size, 0);
});

test('active listeners preserve idle/return transitions and polling delays', () => {
  const f = fixture(), events = [];
  const stop = f.watch((event) => events.push(event.idle));
  assert.equal([...f.timers.values()][0].delay, 10000);
  f.tick(10);
  assert.equal([...f.timers.values()][0].delay, 15000);
  f.tick(20);
  assert.deepEqual(events, [true]);
  f.tick(0);
  assert.deepEqual(events, [true, false]);
  assert.equal([...f.timers.values()][0].delay, 10000);
  stop();
});

test('stopping before the idle threshold clears the pending timer', () => {
  const f = fixture();
  const stop = f.watch(() => assert.fail('no idle transition yet'));
  assert.equal(f.timers.size, 1);
  stop();
  assert.equal(f.timers.size, 0);
});
