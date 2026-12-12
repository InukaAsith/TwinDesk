// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Receive screen (docs/plugins-proposal.md, 2.1, Wave 4): another computer's screen here in a window (Monitor 2; the
// Mac: the PC's screen window), switched on and off as a plugin. The engines stay the app's (Windows and Linux:
// screen.js; the Mac: pcview.js; Multi-device's viewers), because a Mac's apps here come through Monitor 2's hidden
// window and its file drops through its window. They read the switch (shared/screen-gate.js receive): while the
// plugin is off no screen window opens, not when the other computer starts sharing either, nothing asks the other to
// share, and the open ones close; a Mac's apps still come. Turned on, the plugin tells the app (ctx.app
// 'receiveScreen' running(v)); the Receive screen page is there while it runs.
'use strict';

// General › Modules' Receive screen switched off before it was a plugin: it stays off.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('receive') ? { $enabled: false } : {});

exports.activate = async (ctx) => {
  const receive = await ctx.app.ready('receiveScreen');
  ctx.onStop(() => receive.running(false));
  receive.running(true);
};
