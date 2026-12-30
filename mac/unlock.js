// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Unlocking this Mac with a phone (docs/mac-unlock.md). shared/fullkvm/unlock-host.js talks to the phones, the same
// as on Windows and Linux; mac-helper/unlock is the service that checks and unlocks; this puts them together:
//   const u = macUnlock({ link, helper, settings(), save(), push(), name() })  → null in a build without the service
//   u.state()  u.call(op, arg): state, on, phones, add (a phone's id), drop (a key), install, uninstall  u.stop()
// Everything is off until the person turns it on, in settings.phoneUnlock: on, asks, phones, computers.
//
// macOS asks for the phone's yes only when somebody tries to unlock. So after the yes the helper wakes the screen and
// starts an attempt itself (UnlockStart.swift), and only while the service still has a yes waiting. If the helper
// may not (no Accessibility; on macOS 27.3, System & App Protection Override), the person has the same few seconds to press a key and Return. The phone hears
// "unlocked" when the Mac is, not when the service said yes.
'use strict';

const { UnlockSvc } = require('./unlock-svc.js');
const { UnlockSetup } = require('./unlock-setup.js');

const WAKE_MS = 1500; // from waking the screen until the password box takes keys
const AGAIN_MS = 3000; // macOS took no attempt from the first keys: once more
const WAIT_MS = 9500; // the service's 8 s, and the second the unlocking takes
const LOOK_MS = 200;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// unlock-host.js is shared with Windows and Linux, where these name their Full KVM service.
const MAC_WORDS = {
  'Full KVM isn’t running on this computer': 'Phone unlock isn’t running on this Mac',
  'Turn on Full KVM first': 'Phone unlock isn’t running on this Mac',
  'Turn on Biometric unlock first': 'Turn on Phone unlock first',
};

// What unlock-host.js sees as the service: `unlockSign` also makes the attempt, and answers when the Mac is unlocked.
function withAttempt(svc, helper, t = {}, done = () => {}) {
  const wakeMs = t.wake ?? WAKE_MS, againMs = t.again ?? AGAIN_MS, waitMs = t.wait ?? WAIT_MS;
  let running = false;

  async function attempt(woke) {
    const end = Date.now() + waitMs;
    let presses = 0, next = woke + wakeMs, refused = false;
    for (;;) {
      const s = await svc.request('unlockInfo', {}, 3000);
      if (!s.locked) return { ok: true, how: 'next' };
      if (Date.now() > end) break;
      if (s.waiting && presses < 2 && !refused && Date.now() >= next) {
        presses += 1;
        next = Date.now() + againMs;
        try { await helper.request('unlockPress', {}); } catch (e) {
          refused = true;
          console.log('[unlock] can’t start the unlocking: ' + e.message);
        }
        continue;
      }
      await sleep(LOOK_MS);
    }
    throw new Error(refused
      ? 'TwinDesk may not press keys on this Mac: allow it in Privacy & Security (Accessibility, or System & App Protection Override). Tap Unlock again, then press any letter and Return on the Mac'
      : 'The Mac didn’t take it. Tap Unlock again, then press any letter and Return on the Mac');
  }

  return {
    get connected() { return svc.connected; },
    send: (cmd, args) => svc.send(cmd, args),
    on: (...a) => svc.on(...a),
    async request(cmd, args, ms) {
      if (cmd !== 'unlockSign') return svc.request(cmd, args, ms);
      if (running) throw new Error('busy');
      running = true;
      try {
        const woke = Date.now();
        Promise.resolve(helper.request('unlockWake', {})).catch(() => {}); // while the service checks: it takes a moment
        const r = await svc.request(cmd, args, ms);
        const got = r.how === 'next' ? await attempt(woke) : r;
        done('');
        return got;
      } catch (e) {
        done(e.message);
        throw e;
      } finally { running = false; }
    },
  };
}

function macUnlock({ link, helper, settings, save, push, name, setup = new UnlockSetup(), svc = new UnlockSvc(), times }) {
  if (!setup.available()) return null;
  const { unlockHost } = require('../shared/fullkvm/unlock-host.js');
  const set = () => {
    const s = settings();
    if (!s.phoneUnlock || typeof s.phoneUnlock !== 'object') s.phoneUnlock = {};
    return s.phoneUnlock;
  };
  const is = (k) => set()[k] === true;
  let busy = '', error = '', failed = ''; // failed: why the last unlock didn't open the Mac

  const change = async (cmd, args, prompt) => setup.approve((await svc.request(cmd, args)).code, prompt);
  const host = unlockHost({
    helper: { svc: withAttempt(svc, helper, times, (why) => { failed = why; push(); }) },
    words: MAC_WORDS,
    link,
    name,
    push,
    on: () => is('on'),
    asks: () => is('asks'),
    phones: () => is('phones'),
    computers: () => is('computers'),
    enroll: ({ key, kind, pub, name: phone }) => change('unlockEnroll', { key, kind, pub, name: phone }, `TwinDesk wants to let the phone “${String(phone || '').replace(/[^\p{L}\p{N} ._()-]/gu, '').slice(0, 40) || 'Phone'}” unlock this Mac.`),
    remove: (key) => change('unlockForget', { key }, 'TwinDesk wants to remove a phone that can unlock this Mac.'),
  });

  // The service is asked for only while this is on.
  const apply = () => { if (is('on')) svc.start(); else svc.stop(); };
  const state = () => {
    const h = host.state();
    return { ...h, busy: busy || h.busy, error: error || h.error, failed, installed: setup.installed(), left: !!(setup.left && setup.left()) };
  };
  async function turn(key, on) {
    set()[key] = on === true;
    failed = '';
    save();
    apply();
    await host.changed();
  }
  async function admin(what, fn) {
    if (busy || host.state().busy) throw new Error('Busy');
    busy = what;
    error = '';
    push();
    try { await fn(); } catch (e) { error = e.message; } finally { busy = ''; push(); }
  }
  async function call(op, arg) {
    switch (op) {
      case 'on': case 'phones': await turn(op, arg); break;
      case 'add': // unlock-host.js throws what stands in the way before it starts, and keeps what went wrong after
        error = '';
        try { await host.add(String(arg)); } catch (e) { error = e.message; }
        break;
      case 'drop': error = ''; await host.drop(String(arg)); break;
      case 'install': await admin('install', () => setup.install()); break;
      case 'uninstall':
        await admin('uninstall', () => setup.remove());
        if (!error) { await turn('phones', false); await turn('on', false); }
        break;
      case 'state': await host.refresh(); break;
      default: throw new Error('unknown');
    }
    return state();
  }
  apply();
  return { state, call, stop: () => svc.stop() };
}

module.exports = { macUnlock, withAttempt };
