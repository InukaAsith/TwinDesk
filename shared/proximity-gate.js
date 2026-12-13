// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Proximity lock plugin's switch (shared/plugins/proximity-lock), as the app's proximity lock reads it
// (shared/proximity-lock-desktop.js, mac/proximity-lock.js): it stays the app's, since it watches the phone's session,
// pairing and the lock screen the mains hold. Off, it's as if General › Security's switch were off (nothing watched,
// nothing locks), and that switch is kept. Each main turns it off before it makes the lock (set(false)) and serves
// Hooks 'proximityLock' running(v). On by default, so a lock made without a main (the tests) is as it always was.
'use strict';

let on = true;

module.exports = {
  get on() { return on; },
  // → whether it changed
  set(v) {
    v = !!v;
    if (v === on) return false;
    on = v;
    return true;
  },
};
