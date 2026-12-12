// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone unlock (docs/plugins-proposal.md, 2.1, Wave 4; TwinDesk Professional, Windows and Linux): a phone's fingerprint
// or Face ID unlocks and signs in to this computer, switched on and off as a plugin. The engine stays the app's
// (shared/fullkvm/unlock-host.js, the service's PAM module or credential provider), because it serves the computers
// that unlock this one too (Login & admin's Remote unlock). Only its phones read the switch: the main mirrors whether
// the plugin runs into settings.fullkvm.phonePlugin, which the host here and the login screen's (headless.js, a copy
// of the settings) both read, so while it's off no phone unlocks this computer, here or at the login screen, and the
// phones hear so. Phone unlock's own switches (Allow phones, the lock screen asks) are kept. Turned on, the plugin
// tells the app (ctx.app 'phoneUnlock' running(v)); the Phone unlock page (shared/ui-fullkvm.js) is there while it
// runs.
'use strict';

// General › Modules' Phone unlock switched off before it was a plugin: it stays off.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('phoneunlock') ? { $enabled: false } : {});

exports.activate = async (ctx) => {
  const unlock = await ctx.app.ready('phoneUnlock');
  ctx.onStop(() => unlock.running(false));
  unlock.running(true);
};
