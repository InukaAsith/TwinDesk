// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Remote (docs/plugins-proposal.md, 2.1, Wave 4): the phone's Remote page driving this computer (a touchpad, a
// keyboard, a gamepad, Real gamepad), switched on and off as a plugin. The engine stays the app's
// (shared/phone-remote.js, one per phone in Multi-device: shared/perphone.js), as do its settings (settings.remote)
// and the Remote page (shared/ui-remote.js), because Keyboard's voice typing uses the same engine. Turned on, the
// plugin tells the app Remote runs (ctx.app 'remote' running(v)); while it's off Remote and its gamepad are as if
// switched off (the phone hears so; what it held is let go), the settings kept, and voice typing goes on.
'use strict';

// General › Modules' Remote switched off before it was a plugin: it stays off.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('remote') ? { $enabled: false } : {});

exports.activate = async (ctx) => {
  const remote = await ctx.app.ready('remote');
  ctx.onStop(() => remote.running(false));
  remote.running(true);
};
