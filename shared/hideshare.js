// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General › Privacy › Hide TwinDesk from screen shares: while it's on, every window of TwinDesk (those open
// now and every one made later: phone windows, pop-ups, plugins') is left out of screenshots, recordings
// and screen shares, by Electron's setContentProtection (Windows: WDA_EXCLUDEFROMCAPTURE, the Mac:
// NSWindowSharingNone; Linux has nothing like it, so the switch isn't there). Off: not loaded, no listener.
//   const h = new HideShare(electron);  h.set(on)
//   apply(electron, on)   the app's one, made the first time it's on
// A window that's always protected (the pop-up when switching, the lock warning) stays so when this goes
// off: while it's on, what a window asks for itself is only noted, and given back afterwards.
'use strict';

class HideShare {
  constructor({ app, BrowserWindow }) {
    Object.assign(this, { app, BrowserWindow });
    this.on = false;
    this.own = new Map(); // window → its own wish
    this.onMade = (_e, win) => this._cover(win);
  }

  set(on) {
    if (on === this.on) return;
    this.on = on;
    if (on) {
      this.app.on('browser-window-created', this.onMade);
      for (const w of this.BrowserWindow.getAllWindows()) this._cover(w);
      return;
    }
    this.app.removeListener('browser-window-created', this.onMade);
    for (const [w, own] of this.own) {
      if (w.isDestroyed()) continue;
      delete w.setContentProtection; // the window's own again
      w.setContentProtection(own);
    }
    this.own.clear();
  }

  _cover(win) {
    if (!win || win.isDestroyed() || this.own.has(win)) return;
    let own = false;
    try { own = win.isContentProtected(); } catch (_) {} // not in older Electrons
    this.own.set(win, own);
    win.setContentProtection(true);
    win.setContentProtection = (v) => { this.own.set(win, !!v); };
    win.once('closed', () => this.own.delete(win));
  }
}

let one = null;
function apply(electron, on) {
  if (!one) {
    if (!on) return;
    one = new HideShare(electron);
  }
  one.set(on);
}

module.exports = { HideShare, apply };
