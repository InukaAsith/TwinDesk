// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Login & admin (Login & UAC on Windows; docs/full-kvm.md, TwinDesk Professional): this app's use of the Full KVM
// service, which has the mouse and keyboard on the login and lock screens and in administrator prompts and UAC,
// switched on and off as a plugin, live. The helper (shared/fullkvm/route.js) and the unlock host stay the app's and
// read the switch (shared/fullkvm-gate.js): while the plugin is off the helper lets the service go and ours takes the
// mouse and keyboard back, as when the service goes, and the unlock host answers no one (Phone unlock and Remote
// unlock with it); on again, the service is used. The service stays installed and the login screen's machine node
// runs as it did. Turned on, the plugin tells the app (ctx.app 'fullKvm' running(v)); the Login & admin page (and
// Phone unlock's, which needs it) is there while it runs. In the normal build there's no service: the page offers
// Professional.
'use strict';

// General › Modules' Login & admin switched off before it was a plugin: it stays off.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('fullkvm') ? { $enabled: false } : {});

exports.activate = async (ctx) => {
  const kvm = await ctx.app.ready('fullKvm');
  ctx.onStop(() => kvm.running(false));
  kvm.running(true);
};
