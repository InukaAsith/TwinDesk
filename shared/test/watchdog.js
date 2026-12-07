// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for shared/watchdog.js: when a stall counts (and a computer asleep doesn't), and a real
// worker that writes the report to the log folder while the main thread is held, then the near miss.
// Run with: node shared/test/watchdog.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { Judge, start } = require('../watchdog.js');

// The judge: ticks of 500 ms, warn at 2 s, stuck at 5 s.
{
  const j = new Judge({ warnMs: 2000, limitMs: 5000, pauseMs: 1500 });
  let now = 1000000;
  const tick = (count, dt = 500) => { now += dt; return j.judge(count, dt, now); };
  assert.strictEqual(tick(0), null, 'the first look');
  assert.strictEqual(tick(1), null, 'moving');
  for (let i = 0; i < 3; i++) assert.strictEqual(tick(1), null, 'held 1.5 s: nothing yet');
  assert.strictEqual(tick(2), null, 'back before warnMs: no line');

  for (let i = 0; i < 5; i++) tick(2); // held 2.5 s
  const held = tick(3);
  assert.ok(held && held.t === 'held' && held.ms === 2500, 'back after warnMs: a near miss');
  assert.ok(/T/.test(held.since), 'since: an ISO time');

  // Asleep: one late tick of the worker's own is not a stall, however long.
  assert.strictEqual(tick(3, 60 * 60 * 1000), null, 'an hour asleep');
  assert.strictEqual(tick(4), null, 'awake, moving');

  let r = null;
  for (let i = 0; i < 10 && !r; i++) r = tick(4);
  assert.ok(r && r.t === 'stuck' && r.ms === 5000, 'stuck at limitMs');
  for (let i = 0; i < 10; i++) assert.strictEqual(tick(4), null, 'reported once');
  const back = tick(5);
  assert.ok(back && back.t === 'held', 'back after all (a dry run): the near miss line too');
}

// The start: nothing counts before the first beat, a slow one is a line of its own, and one that
// never comes is stuck at 4× the limit.
{
  const j = new Judge({ warnMs: 2000, limitMs: 5000, pauseMs: 1500 });
  let now = 0;
  const tick = (count, dt = 500) => { now += dt; return j.judge(count, dt, now); };
  for (let i = 0; i < 12; i++) assert.strictEqual(tick(0), null, 'starting: 6 s, past the limit, not stuck');
  assert.strictEqual(tick(0, 60 * 60 * 1000), null, 'asleep while starting: not counted');
  const slow = tick(1);
  assert.ok(slow && slow.t === 'start' && slow.ms === 6000, 'a slow start, said once it beats: ' + JSON.stringify(slow));
  assert.strictEqual(tick(2), null, 'then as usual');

  const quick = new Judge({ warnMs: 2000, limitMs: 5000, pauseMs: 1500 });
  assert.strictEqual(quick.judge(0, 500, 500), null);
  assert.strictEqual(quick.judge(1, 500, 1000), null, 'a quick start: no line');

  const never = new Judge({ warnMs: 2000, limitMs: 5000, pauseMs: 1500 });
  let r = null;
  let t = 0;
  for (let i = 0; i < 50 && !r; i++) { t += 500; r = never.judge(0, 500, t); }
  assert.ok(r && r.t === 'stuck' && r.start && r.ms === 20000, 'no beat in 4× the limit: stuck');
  assert.strictEqual(never.judge(0, 500, t + 500), null, 'reported once');
}

// A real worker: the main thread held 1.6 s (Atomics.wait), the limit 1 s.
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-watchdog-'));
  const app = Object.assign(new EventEmitter(), { isPackaged: false, getAppMetrics: () => [{ pid: process.pid, type: 'Browser', cpu: { percentCPUUsage: 3 } }, { pid: 999999, type: 'GPU', cpu: { percentCPUUsage: 0 } }] });
  const warned = [];
  const realWarn = console.warn;
  console.warn = (s) => warned.push(String(s));
  try {
    const w = start(app, { force: true, dir, beatMs: 100, warnMs: 300, limitMs: 1000, dryRun: true });
    assert.ok(w, 'watching');
    // the metrics go out at whenReady (none here) and every 15 s: send them now
    w.postMessage({ t: 'procs', procs: app.getAppMetrics().map((p) => ({ pid: p.pid, type: p.type, name: '', cpu: p.cpu.percentCPUUsage })) });
    await new Promise((r) => setTimeout(r, 400));
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1600); // stuck
    await new Promise((r) => setTimeout(r, 400)); // the near-miss message arrives
    const log = fs.readFileSync(path.join(dir, 'TwinDesk.log'), 'utf8');
    const crash = fs.readFileSync(path.join(dir, 'crash.log'), 'utf8');
    assert.ok(/\[crash\] watchdog: the main thread stopped answering at \S+ and has been stuck 1\.\d s/.test(crash), 'crash.log: ' + crash);
    assert.ok(/stopped answering/.test(log), 'TwinDesk.log has it too');
    assert.ok(new RegExp(`\\[watchdog\\] pid ${process.pid}, up `).test(log), 'the process line');
    assert.ok(/Browser \d+ there \(cpu 3% before\), GPU 999999 gone/.test(log), 'which processes are still there: ' + log);
    assert.ok(/test: would start again and end pid/.test(log), 'a dry run ends nothing');
    assert.ok(warned.some((s) => /held up 1\.\d s \(from .*\), and is back/.test(s)), 'the near miss, through the console: ' + warned.join(' | '));
    await w.terminate();
  } finally {
    console.warn = realWarn;
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('watchdog: ok');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
