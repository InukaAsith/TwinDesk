// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone screen (docs/plugins-proposal.md, 2.1, Wave 4): a phone's screen in a window here, and this computer's phones'
// screens for the other computers of the mesh, switched on and off as a plugin. The engine stays the app's (each
// system's phoneview.js PhoneViews, scrcpy, NativeScreen, the iPhone's cable, shared/phone-relay.js), because Phone
// apps, ReZume, notification clicks, Camera's phone camera and the phone's sound and microphone open their windows
// through it too. Only its screen windows read the switch (shared/phone-screen-gate.js): while the plugin is off none
// opens, whatever asks (the phone's own Show, a page, the tray, a cable, a relay), and this computer serves no phone's
// screen to the others. Turned on, the plugin tells the app (ctx.app 'phoneScreen' running(v)); the Mirroring pages
// (shared/ui-mirror.js, ui-ios-screen.js) and the Show screen buttons are there while it runs.
'use strict';

// General › Modules' Phone screen switched off before it was a plugin: it stays off.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('mirror') ? { $enabled: false } : {});

exports.activate = async (ctx) => {
  const screen = await ctx.app.ready('phoneScreen');
  ctx.onStop(() => screen.running(false));
  screen.running(true);
};
