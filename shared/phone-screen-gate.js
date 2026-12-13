// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Phone screen plugin's switch (shared/plugins/phone-screen), as the app's phone windows read it. Their engine,
// each system's phoneview.js (PhoneViews), stays the app's: Phone apps, ReZume, notification clicks, Camera's phone
// camera and the phone's sound and microphone open their windows through it too. Only its screen windows read this:
// off, none opens (the phone's own Show, the pages, the tray, a cable or a relay through another computer) and this
// computer serves no phone's screen to the others of the mesh (shared/phone-relay.js ScreenHost). Each main turns it
// off before it makes them (set(false)), and serves Hooks 'phoneScreen' running(v), which sets it and closes the
// screens open when it goes off.
// On by default, so an engine made without a main (the tests) is as it always was.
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
