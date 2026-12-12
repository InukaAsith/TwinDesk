// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share screen (docs/plugins-proposal.md, 2.1, Wave 4): this computer's screen on another device (a computer, a phone,
// a TV), mirrored or as an extra monitor, switched on and off as a plugin. The engines stay the app's (Windows and
// Linux: pcscreen.js, the sender, the virtual monitor; the Mac: its stream and virtual display), because Apps' and
// ReZume's windows go through the same sender, and TwinDesk Web's Extend uses the same virtual monitor. They read the
// switch (shared/screen-gate.js share): while the plugin is off no share starts, whatever asks (the page, the tray,
// the Overview, another device or a phone), and what was shared stops; Apps' windows still go (the Mac shares itself
// for them with by 'apps'). The virtual monitor's driver is never removed. Turned on, the plugin tells the app
// (ctx.app 'shareScreen' running(v)); the Share screen page is there while it runs.
'use strict';

// General › Modules' Share screen switched off before it was a plugin: it stays off.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('share') ? { $enabled: false } : {});

exports.activate = async (ctx) => {
  const share = await ctx.app.ready('shareScreen');
  ctx.onStop(() => share.running(false));
  share.running(true);
};
