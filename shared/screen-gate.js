// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Share screen and Receive screen plugins' switches (shared/plugins/share-screen, receive-screen), as the app's
// screen engines read them. The engines stay the app's: Apps' windows, ReZume's and Monitor 2's file drops go through
// the same senders and windows, and TwinDesk Web's Extend uses the same virtual monitor.
//   share    this computer's screen to another device (Windows and Linux: pcscreen.js setMode/extend, every way it
//            starts: the page, the tray, the Overview, a viewer's or phone's screen.ctl; the Mac: setSharing and
//            onScreenCtl). Off: none starts and what's shared stops. Apps' windows and ReZume's still go (they're
//            sent by Apps, not by Share screen; the Mac shares itself for them with by 'apps').
//   receive  another device's screen shown here (Windows and Linux: Monitor 2, screen.js open/control; the Mac:
//            pcview.js show/control). Off: none opens, not when the other starts sharing either, and the open ones
//            close. A Mac's apps here still come through Monitor 2's hidden window (ensureHidden).
// The virtual monitor's driver is never removed by them. Each main turns both off before it makes the engines
// (set(…, false)) and serves Hooks 'shareScreen' / 'receiveScreen' running(v).
// On by default, so an engine made without a main (the tests) is as it always was.
'use strict';

const on = { share: true, receive: true };

module.exports = {
  get share() { return on.share; },
  get receive() { return on.receive; },
  // which: 'share' | 'receive' → whether it changed
  set(which, v) {
    v = !!v;
    if (!(which in on) || v === on[which]) return false;
    on[which] = v;
    return true;
  },
};
