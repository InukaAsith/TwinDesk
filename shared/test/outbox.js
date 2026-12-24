// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/outbox.js: files sent while away go to the device last connected when it's back (not to
// another one), paused ones wait for Resume, a cut-off batch's rest goes again with cont, files gone
// meanwhile are skipped, Keep files to send off keeps nothing, old ones are dropped, a restart keeps them.
// Run with: node shared/test/outbox.js
'use strict';

const assert = require('assert');
const { test, mock } = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Outbox } = require('../outbox.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-outbox-'));
const a = path.join(dir, 'a.txt');
const b = path.join(dir, 'b.txt');
fs.writeFileSync(a, 'a');
fs.writeFileSync(b, 'bb');
const file = path.join(dir, 'outbox.json');

let peer = null;
let hours = 24;
let now = 1e12;
const sent = [];
let accept = true;
const make = () => new Outbox({ file, hours: () => hours, peer: () => peer, now: () => now, send: (e) => { if (!accept) return false; sent.push(e); return true; } });

let o = make();
// Never connected: nothing to keep it for.
assert.strictEqual(o.add([a]), null);
// Never connected, but paired: kept for the paired one (just updated).
{
  const o2 = new Outbox({ hours: () => 24, peer: () => null, paired: () => ({ id: 'mac1', name: 'Studio Mac' }), now: () => now, send: () => true });
  assert.strictEqual(o2.add([a]), 'queued');
  assert.strictEqual(o2.view[0].peerName, 'Studio Mac');
}
// Connected: it simply goes.
peer = { id: 'pc1', name: 'Studio' };
o.connected();
assert.strictEqual(o.add([a]), 'sent');
assert.deepStrictEqual(sent.pop().paths, [a]);
// Away: kept for Studio.
peer = null;
assert.strictEqual(o.add([a, b]), 'queued');
assert.deepStrictEqual(o.view.map((e) => [e.state, e.files, e.peerName]), [['waiting', 2, 'Studio']]);
// Another device connects: not for it.
peer = { id: 'phone', name: 'Pixel' };
o.connected();
assert.strictEqual(sent.length, 0);
assert.strictEqual(o.view.length, 1);
// Studio is back: it goes, and a file deleted meanwhile is skipped.
fs.rmSync(b);
peer = { id: 'pc1', name: 'Studio' };
o.connected();
assert.strictEqual(sent.length, 1);
assert.deepStrictEqual(sent.pop().paths, [a]);
assert.strictEqual(o.view.length, 0);
fs.writeFileSync(b, 'bb');

// Paused: waits for Resume even while connected; the rest goes with cont.
const id = o.keep([{ path: a, rel: 'F/a.txt', size: 1 }, { path: b, rel: 'F/b.txt', size: 2 }], { why: 'paused', cont: 'batch1', name: 'F' });
o.flush();
assert.strictEqual(sent.length, 0);
assert.strictEqual(o.view[0].state, 'paused');
assert.ok(o.resume(id));
assert.strictEqual(sent.length, 1);
assert.strictEqual(sent[0].cont, 'batch1');
assert.deepStrictEqual(sent.pop().list.map((f) => f.rel), ['F/a.txt', 'F/b.txt']);

// Cut off: goes again on reconnect; the sender can't right now: it stays.
peer = null;
o.keep([{ path: a, rel: 'G/a.txt', size: 1 }], { why: 'cut', cont: 'batch2', peer: { id: 'pc1', name: 'Studio' } });
peer = { id: 'pc1', name: 'Studio' };
accept = false;
o.connected();
assert.strictEqual(o.view.length, 1);
accept = true;
// A restart keeps it.
o = make();
assert.strictEqual(o.view.length, 1);
assert.strictEqual(o.last.name, 'Studio');
o.connected();
assert.strictEqual(sent.pop().cont, 'batch2');
assert.strictEqual(o.view.length, 0);

// Too old: dropped.
peer = null;
o.add([a]);
now += 25 * 3600 * 1000;
assert.strictEqual(o.view.length, 0);
// Remove.
o.add([a]);
o.remove(o.view[0].id);
assert.strictEqual(o.view.length, 0);
// Keep files to send off: nothing kept (a pause still is: the user asked for it).
hours = 0;
assert.strictEqual(o.add([a]), null);
assert.strictEqual(o.keep([{ path: a, rel: 'a.txt', size: 1 }], { why: 'cut', cont: 'x' }), null);
assert.ok(o.keep([{ path: a, rel: 'a.txt', size: 1 }], { why: 'paused', cont: 'x' }));
assert.strictEqual(o.view.length, 1);
now += 8 * 86400000; // … for a week
assert.strictEqual(o.view.length, 0);

// The queue (File Sharing › Transfers): what goes stays in it, in its place, and over a crash.
{
  hours = 24;
  const file = path.join(dir, 'queue.json');
  const mac = { id: 'mac', name: 'Studio' };
  let n = 0;
  const open = (up) => {
    const q = new Outbox({ file, hours: () => hours, now: () => now, peer: () => (up ? mac : null), send: (e) => { const batch = `b${++n}`; q.began(batch, { list: e.list || [{ path: a, rel: 'a.txt', size: 5 }, { path: a, rel: 'b.txt', size: 7 }], cont: e.cont, name: e.name }); return true; } });
    q.last = mac;
    return q;
  };
  let q = open(false);
  for (const name of ['one', 'two', 'three']) { q.add([a]); q.all[q.all.length - 1].name = name; }
  const names = () => q.all.map((e) => e.name).join();
  assert.ok(q.move(q.all[2].id, 'top'));
  assert.ok(q.move(q.all[1].id, 'down'));
  assert.ok(!q.move(q.all[0].id, 'up'));
  assert.strictEqual(names(), 'three,two,one');
  q = open(true); // a restart
  assert.strictEqual(names(), 'three,two,one');
  const id = q.all[0].id;
  assert.ok(q.hold(q.all[2].id));
  q.connected();
  assert.deepStrictEqual(q.all.map((e) => [e.name, e.state]), [['three', 'active'], ['two', 'active'], ['one', 'paused']]);
  assert.strictEqual(q.all[0].id, id, 'the same line');
  const [batch] = q.going.keys();
  q.arrived(batch, 'a.txt');
  q.arrivals.flush();
  q = open(false); // killed while it went: only what hadn't arrived is left of it
  assert.deepStrictEqual(q.all.map((e) => [e.name, e.state]), [['three', 'waiting'], ['two', 'waiting'], ['one', 'paused']]);
  assert.deepStrictEqual([q.all[0].list.map((f) => f.rel), q.all[0].doneFiles, q.all[0].doneBytes, q.all[0].cont], [['b.txt'], 1, 5, batch]);
  // Failed: waits for Retry, not sent by itself.
  q = open(true);
  q.connected();
  const [again] = q.going.keys();
  q.keep([{ path: a, rel: 'b.txt', size: 7 }], { why: 'failed', cont: batch, batch: again, error: 'no' });
  assert.deepStrictEqual([q.all[0].state, q.all[0].error], ['failed', 'no']);
  assert.strictEqual(q.view.some((e) => e.id === q.all[0].id), false);
  q.connected();
  assert.strictEqual(q.all[0].state, 'failed');
  assert.ok(q.resume(q.all[0].id));
  assert.strictEqual(q.all[0].state, 'active');
}

fs.rmSync(dir, { recursive: true, force: true });
console.log('outbox: ok');

// Hold the real journal's async append callback while advancing its actual timer.
function arrivalScenario(run) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'td-arrivals-'));
  const writes = [];
  const append = mock.method(fs, 'appendFile', (file, data, done) => writes.push({ file, data, done }));
  mock.timers.enable({ apis: ['setTimeout'] });
  const arrivals = new Outbox({ file: path.join(temporary, 'outbox.json'), peer: () => null }).arrivals;
  try { run(arrivals, writes); }
  finally {
    arrivals.clear();
    append.mock.restore();
    mock.timers.reset();
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

test('arrival journal drains acknowledgements whose timer elapsed during an append', () => {
  arrivalScenario((arrivals, writes) => {
    arrivals.add('batch', 'one');
    mock.timers.tick(1000);
    arrivals.add('batch', 'two');
    mock.timers.tick(1000);
    assert.strictEqual(writes.length, 1, 'only one append is in flight');
    writes[0].done(null);
    assert.strictEqual(writes.length, 2, 'the elapsed timer must not strand later acknowledgements');
    assert.deepStrictEqual(writes.map((w) => JSON.parse(w.data.trim())), [['batch', 'one'], ['batch', 'two']]);
    writes[1].done(null);
  });
});

test('arrival journal keeps an unelapsed timer instead of appending early', () => {
  arrivalScenario((arrivals, writes) => {
    arrivals.add('batch', 'one');
    mock.timers.tick(1000);
    arrivals.add('batch', 'two');
    writes[0].done(null);
    assert.strictEqual(writes.length, 1);
    mock.timers.tick(999);
    assert.strictEqual(writes.length, 1);
    mock.timers.tick(1);
    assert.strictEqual(writes.length, 2);
    writes[1].done(null);
  });
});

test('clearing an in-flight arrival journal does not revive cleared acknowledgements', () => {
  arrivalScenario((arrivals, writes) => {
    arrivals.add('batch', 'one');
    mock.timers.tick(1000);
    arrivals.add('batch', 'cleared');
    mock.timers.tick(1000);
    arrivals.clear();
    writes[0].done(null);
    mock.timers.tick(2000);
    assert.strictEqual(writes.length, 1);
    assert.strictEqual(arrivals.lines.length, 0);
  });
});

test('arrival journal drains new acknowledgements after clearing an in-flight write', () => {
  arrivalScenario((arrivals, writes) => {
    arrivals.add('old', 'one');
    mock.timers.tick(1000);
    arrivals.clear();
    arrivals.add('new', 'two');
    mock.timers.tick(1000);
    writes[0].done(null);
    assert.strictEqual(writes.length, 2);
    assert.deepStrictEqual(JSON.parse(writes[1].data.trim()), ['new', 'two']);
    assert.strictEqual(arrivals.gone, false);
    writes[1].done(null);
  });
});

test('a failed append does not strand later acknowledgements or retry old ones', () => {
  arrivalScenario((arrivals, writes) => {
    arrivals.add('batch', 'one');
    mock.timers.tick(1000);
    arrivals.add('batch', 'two');
    mock.timers.tick(1000);
    writes[0].done(new Error('fixture write failed'));
    assert.strictEqual(writes.length, 2);
    assert.deepStrictEqual(JSON.parse(writes[1].data.trim()), ['batch', 'two']);
    writes[1].done(null);
  });
});
