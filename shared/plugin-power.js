// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The `power` capability for first-party plugins (docs/plugins.md; the Power plugin, shared/plugins/power):
// keep the display awake, hear when this computer locks, and lock it. Mac, Windows and Linux.
//   awake(holder, on)   the display stays on and the computer awake while any holder wants it
//                       (Electron's powerSaveBlocker 'prevent-display-sleep')
//   onLock(fn(how)) → off   this computer locked. Electron's powerMonitor 'lock-screen' (macOS, Windows);
//                       on Linux, logind's LockedHint of this session too (gdbus monitor on the system bus;
//                       GNOME, KDE, Cinnamon and others set it). One lock told twice (both): once.
//                       Nothing is watched until the first onLock().
//   lock() → Promise    lock now: the Deck's lock (shared/deck-sys.js: the helper's LockWorkStation on
//                       Windows, SACLockScreenImmediate on the Mac, loginctl lock-session on Linux)
// powerService({platform, helper(), log, electron?, spawn?, env?, now?}): electron, spawn, env and now
// are there for tests.
'use strict';

const SAME_MS = 3000; // one lock, told twice (logind and powerMonitor): once

function powerService({ platform, helper = () => null, log = console.log, electron, spawn, env = process.env, now = Date.now, lockNow }) {
  let el = electron;
  if (el === undefined) { try { el = require('electron'); } catch (_) { el = null; } }
  const holders = new Set();
  let blocker = null;
  const fns = new Set();
  let watching = false;
  let proc = null;
  let lockedAt = 0;

  function awake(holder, on) {
    if (on) holders.add(holder);
    else holders.delete(holder);
    const psb = el && el.powerSaveBlocker;
    if (!psb) return;
    if (holders.size && blocker === null) blocker = psb.start('prevent-display-sleep');
    else if (!holders.size && blocker !== null) { psb.stop(blocker); blocker = null; }
  }

  function locked(how) {
    const t = now();
    if (t - lockedAt < SAME_MS) return;
    lockedAt = t;
    for (const fn of [...fns]) { try { fn(how); } catch (e) { log(`[power] ${(e && e.message) || e}`); } }
  }

  function watch() {
    if (watching) return;
    watching = true;
    try { el.powerMonitor.on('lock-screen', () => locked('system')); } catch (_) { /* not in Electron (tests) */ }
    if (platform === 'linux') logind();
  }

  // logind's LockedHint for this session: gdbus monitor prints each PropertiesChanged of its object.
  function logind() {
    const id = String(env.XDG_SESSION_ID || '');
    if (!id) return log('[power] no XDG_SESSION_ID: locks are heard through powerMonitor only here');
    const object = '/org/freedesktop/login1/session/' + escapePath(id);
    let p;
    try {
      p = (spawn || require('child_process').spawn)('gdbus', ['monitor', '--system', '--dest', 'org.freedesktop.login1', '--object-path', object], { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (e) {
      return log(`[power] gdbus monitor: ${e.message}`);
    }
    proc = p;
    p.on('error', (e) => log(`[power] gdbus monitor: ${e.message}`));
    let buf = '';
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (/'LockedHint':\s*<true>/.test(line)) locked('logind');
      }
    });
  }

  return {
    awake,
    get awakeOn() { return blocker !== null; },
    onLock(fn) {
      fns.add(fn);
      watch();
      return () => fns.delete(fn);
    },
    lock: () => Promise.resolve().then(() => (lockNow ? lockNow() : require('./deck-sys.js').sys(platform, { helper: helper(), press: () => {} }).sys('lock'))),
    stop() {
      holders.clear();
      awake(null, false);
      if (proc) { try { proc.kill(); } catch (_) { /* gone */ } }
      proc = null;
    },
  };
}

// logind's object path for a session id: a leading digit and anything not [A-Za-z0-9] as _XX (hex).
function escapePath(id) {
  return [...id].map((c, i) => (/[A-Za-z0-9]/.test(c) && !(i === 0 && /[0-9]/.test(c)) ? c : '_' + c.charCodeAt(0).toString(16).padStart(2, '0'))).join('');
}

module.exports = { powerService, escapePath, SAME_MS };
