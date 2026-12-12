// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Login & admin plugin's switch (shared/plugins/full-kvm): whether this app uses the Full KVM service (the Full
// KVM build only, shared/edition.js). Outside shared/fullkvm/, which the normal builds leave out. The helper
// (shared/fullkvm/route.js) connects to the service only while it's on, and lets it go when it turns off (ours takes
// the mouse and keyboard back, as when the service goes); the unlock host (fullkvm/manager.js) answers no one while
// it's off. The service stays installed, and the login screen's machine node runs as before. Each main turns it off
// before it makes the helper (set(false)) and serves Hooks 'fullKvm' running(v). On by default, so a helper made
// without a main (the tests) is as it always was.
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
