// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A hidden helper window (the popup, sound, the screen sender) is a renderer process of its own, tens of
// MB while it does nothing. It goes IDLE_MS after its last use and is made again by the next one, as on
// the Mac (mac/hud.js, mac/audio.js).
'use strict';

const IDLE_MS = 30000;
const timers = new WeakMap(); // owner -> timer

const Idle = {
  IDLE_MS,
  // False: hidden windows stay. Linux without a tray says so: there the last window closing quits the app.
  allowed: () => true,

  // Used now: it stays.
  cancel(owner) {
    clearTimeout(timers.get(owner));
    timers.delete(owner);
  },

  // Not used any more. `owner` keeps its window in .win; busy() says, when the time is up, if it is in use again;
  // gone() forgets what belonged to the window, before it goes.
  soon(owner, busy, gone = () => {}) {
    Idle.cancel(owner);
    if (!owner.win) return;
    const timer = setTimeout(() => {
      timers.delete(owner);
      const win = owner.win;
      if (!win || win.isDestroyed() || busy() || !Idle.allowed()) return;
      owner.win = null; // first: its 'closed' is then no news
      gone();
      win.destroy();
    }, Idle.IDLE_MS);
    if (timer.unref) timer.unref();
    timers.set(owner, timer);
  },
};

module.exports = Idle;
