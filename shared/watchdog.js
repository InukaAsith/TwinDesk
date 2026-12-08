// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The main thread stuck for good: everything (the mesh, the KVM, the log) runs on it, so a stuck one
// is a TwinDesk that still holds its port and answers nothing until someone ends it by hand. Seen on
// Windows when a driver update (Dell Update, Intel graphics) left Chromium's GPU process unanswering:
// the main thread waited forever on a sync call to it (GpuChannelProxy::DestroyCommandBuffer).
//
// A worker thread watches a counter the main thread bumps every second. Held up WARN_MS or more and
// back again: a line in TwinDesk.log (a near miss, to see what leads up to one). Held up LIMIT_MS: the
// worker writes what it knows to TwinDesk.log and crash.log itself (the console is the main thread's),
// starts TwinDesk again and ends this one. The new one waits for the old one to be gone (the single
// instance lock) and says in its log that it was started again, and why. Stuck MAX_RESTARTS times in
// RESTART_WINDOW_MS: ended, not started again (a loop helps nobody; the log says so).
// A computer asleep (or a debugger's pause) stops the worker too: a gap in its own ticks is not a stall.
// Nothing counts before the first beat: the app's own start (its modules, a slow disk, an antivirus
// scanning a new build) is not a stall to end it for; WARN_MS or more of it is a line of its own, and
// only START_LIMIT_MS without one (a start that never ends) counts as stuck.
//
// start(app) as early as possible, after applog.start(app). Packaged builds only, or TWINDESK_WATCHDOG=1;
// TWINDESK_WATCHDOG=0 turns it off.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');

const BEAT_MS = 1000; // the main thread's counter
const WARN_MS = 5000; // held up this long and back: a line
const LIMIT_MS = 30000; // held up this long: started again
const START_LIMIT = 4; // × the limit, before the first beat
const PAUSE_MS = 3000; // the worker's own tick this late: the whole process was paused (sleep), not stuck
const MAX_RESTARTS = 3;
const RESTART_WINDOW_MS = 10 * 60 * 1000;
const METRICS_MS = 15000; // Electron's child processes, for the report (is the GPU process still there?)
const FROM_ENV = 'TWINDESK_WATCHDOG_FROM'; // the stuck instance -> the one it started: {pid, stuckMs, history}

const stamp = () => new Date().toISOString();
const secs = (ms) => (ms / 1000).toFixed(1) + ' s';

let worker = null;

// Started again by a watchdog: wait for the stuck one to be gone (it holds the single instance lock),
// then say so. The variable goes, so what this TwinDesk starts doesn't carry it.
function cameFrom() {
  const raw = process.env[FROM_ENV];
  if (!raw) return null;
  delete process.env[FROM_ENV];
  let from = null;
  try { from = JSON.parse(raw); } catch (_) { return null; }
  if (!from || typeof from !== 'object') return null;
  const nap = new Int32Array(new SharedArrayBuffer(4));
  const until = Date.now() + 10000;
  while (alive(from.pid) && Date.now() < until) Atomics.wait(nap, 0, 0, 100);
  return from;
}

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e && e.code === 'EPERM'; // there, someone else's
  }
}

// opts (tests): limitMs, warnMs, beatMs, dir (the log folder), dryRun (writes what it would do, ends nothing).
function start(app, opts = {}) {
  if (worker) return worker;
  const env = process.env.TWINDESK_WATCHDOG;
  if (env === '0') return null;
  if (!opts.force && !app.isPackaged && env !== '1') return null;
  const from = cameFrom();
  if (from) console.warn(`[watchdog] started again: the TwinDesk before (pid ${from.pid}) was stuck ${secs(Number(from.stuckMs) || 0)} (see crash.log)`);
  let dir = opts.dir || '';
  if (!dir) {
    try { dir = require('./applog.js').dir(); } catch (_) { dir = ''; }
  }
  const beat = new Int32Array(new SharedArrayBuffer(4));
  const beatMs = opts.beatMs || BEAT_MS;
  try {
    worker = new Worker(__filename, {
      workerData: {
        watchdog: {
          beat,
          dir,
          beatMs,
          warnMs: opts.warnMs || WARN_MS,
          limitMs: opts.limitMs || LIMIT_MS,
          dryRun: !!opts.dryRun,
          pid: process.pid,
          // what app.relaunch() would start: an AppImage's mount goes away with this process (gpufallback.js)
          execPath: process.env.APPIMAGE || process.execPath,
          argv: process.argv.slice(1),
          history: from && Array.isArray(from.history) ? from.history.filter(Number.isFinite) : [],
          startedAt: Date.now(),
        },
      },
    });
  } catch (e) {
    console.warn('[watchdog] not watching: ' + (e && e.message));
    return null;
  }
  worker.unref();
  worker.on('error', (e) => console.warn('[watchdog] the watch ended: ' + (e && e.message)));
  worker.on('message', (m) => {
    if (m && m.t === 'held') console.warn(`[watchdog] the main thread was held up ${secs(m.ms)} (from ${m.since}), and is back`);
    if (m && m.t === 'start') console.warn(`[watchdog] the main thread took ${secs(m.ms)} to start (to its first beat)`);
  });
  const tick = setInterval(() => Atomics.add(beat, 0, 1), beatMs);
  if (tick.unref) tick.unref();
  // The processes Electron runs for us, now and then: at a stall, the report says which are still there.
  const metrics = () => {
    try {
      worker.postMessage({ t: 'procs', procs: app.getAppMetrics().map((p) => ({ pid: p.pid, type: p.type, name: p.name || '', cpu: p.cpu ? Math.round(p.cpu.percentCPUUsage) : null })) });
    } catch (_) { /* not in Electron, or not ready */ }
  };
  if (typeof app.getAppMetrics === 'function') {
    if (typeof app.whenReady === 'function') app.whenReady().then(metrics, () => {});
    const m = setInterval(metrics, METRICS_MS);
    if (m.unref) m.unref();
  }
  if (typeof app.on === 'function') app.on('will-quit', () => { clearInterval(tick); if (worker) worker.terminate(); });
  return worker;
}

// The worker: judge() at every tick, the report and the restart when it says so.
class Judge {
  constructor({ warnMs, limitMs, pauseMs = PAUSE_MS }) {
    this.warnMs = warnMs;
    this.limitMs = limitMs;
    this.pauseMs = pauseMs;
    this.seen = null; // the counter's last value
    this.stuck = 0; // ms the counter hasn't moved, counted in the worker's own normal ticks only
    this.since = 0; // when it stopped moving (Date.now())
    this.fired = false;
    this.boot = 0; // ms before the first beat (the worker's normal ticks)
  }

  // -> null, {t: 'held', ms, since} (it moved again after warnMs or more), {t: 'stuck', ms, since}, or
  // {t: 'start', ms} (the first beat came warnMs or more after the watch began).
  judge(count, dt, now) {
    if (this.seen === null) {
      if (!count) {
        if (dt > this.pauseMs) return null;
        this.boot += dt;
        if (this.boot < this.limitMs * START_LIMIT || this.fired) return null;
        this.fired = true;
        return { t: 'stuck', ms: this.boot, since: new Date(now - this.boot).toISOString(), start: true };
      }
      this.seen = count;
      return this.boot >= this.warnMs ? { t: 'start', ms: this.boot } : null;
    }
    if (count !== this.seen) {
      const held = this.stuck >= this.warnMs ? { t: 'held', ms: this.stuck, since: new Date(this.since).toISOString() } : null;
      this.seen = count;
      this.stuck = 0;
      this.fired = false;
      return held;
    }
    if (dt > this.pauseMs) return null; // asleep, or paused in a debugger: not the main thread's fault
    if (!this.stuck) this.since = now - dt;
    this.stuck += dt;
    if (this.stuck < this.limitMs || this.fired) return null;
    this.fired = true;
    return { t: 'stuck', ms: this.stuck, since: new Date(this.since).toISOString() };
  }
}

function runWorker(w) {
  const judge = new Judge(w);
  let procs = [];
  parentPort.on('message', (m) => { if (m && m.t === 'procs' && Array.isArray(m.procs)) procs = m.procs; });
  const line = (text, crash) => {
    if (!w.dir) return;
    const l = `${stamp()} ${crash ? '[crash] ' : ''}${text}\n`;
    try { fs.appendFileSync(path.join(w.dir, 'TwinDesk.log'), l); } catch (_) { /* no folder */ }
    if (crash) try { fs.appendFileSync(path.join(w.dir, 'crash.log'), l); } catch (_) { /* no folder */ }
  };
  let last = Date.now();
  setInterval(() => {
    const now = Date.now();
    const dt = now - last;
    last = now;
    const r = judge.judge(Atomics.load(w.beat, 0), dt, now);
    if (!r) return;
    if (r.t === 'held' || r.t === 'start') return parentPort.postMessage(r);
    stuck(r);
  }, Math.max(50, Math.round(w.beatMs / 2)));

  function stuck(r) {
    const now = Date.now();
    const kids = procs.map((p) => `${p.type}${p.name ? ' ' + p.name : ''} ${p.pid} ${alive(p.pid) ? 'there' : 'gone'}${p.cpu !== null && p.cpu !== undefined ? ` (cpu ${p.cpu}% before)` : ''}`).join(', ');
    let rss = '';
    try { rss = `, rss ${Math.round(process.memoryUsage.rss() / 1048576)} MB`; } catch (_) { /* old Node */ }
    line(r.start ? `watchdog: the main thread never got going (started ${r.since}, no beat in ${secs(r.ms)})` : `watchdog: the main thread stopped answering at ${r.since} and has been stuck ${secs(r.ms)}`, true);
    line(`[watchdog] pid ${w.pid}, up ${secs(now - w.startedAt)}, computer up ${Math.round(os.uptime() / 60)} min, memory free ${Math.round(os.freemem() / 1048576)} of ${Math.round(os.totalmem() / 1048576)} MB${rss}`);
    if (kids) line(`[watchdog] Electron's processes (as of the last look): ${kids}`);
    const recent = w.history.filter((t) => now - t < RESTART_WINDOW_MS);
    const again = recent.length + 1 < MAX_RESTARTS;
    if (!again) line(`[watchdog] stuck ${recent.length + 1} times in ${RESTART_WINDOW_MS / 60000} min: ended, not started again (start TwinDesk by hand)`, true);
    if (w.dryRun) return line(`[watchdog] test: would ${again ? 'start again and ' : ''}end pid ${w.pid}`);
    if (again) {
      try {
        const env = Object.assign({}, process.env, { [FROM_ENV]: JSON.stringify({ pid: w.pid, stuckMs: r.ms, history: recent.concat(now) }) });
        const child = require('child_process').spawn(w.execPath, w.argv, { detached: true, stdio: 'ignore', env });
        child.unref();
        line(`[watchdog] starting TwinDesk again (pid ${child.pid}), ending this one`);
      } catch (e) {
        line(`[watchdog] could not start TwinDesk again: ${e && e.message}; ending this one`, true);
      }
    }
    try { process.kill(w.pid, 'SIGKILL'); } catch (e) { line(`[watchdog] could not end pid ${w.pid}: ${e && e.message}`, true); }
  }
}

if (!isMainThread && workerData && workerData.watchdog) runWorker(workerData.watchdog);

module.exports = { start, Judge, FROM_ENV };
