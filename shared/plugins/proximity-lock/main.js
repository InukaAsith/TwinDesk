// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Proximity lock (docs/plugins-proposal.md, 2.1, "Power & presence"): this computer locks when the last paired phone
// disconnects unexpectedly, after a 15-second countdown, switched on and off as a plugin. Not part of Power, which is
// sandboxed and computer to computer: the lock stays the app's (shared/proximity-lock-desktop.js, mac/proximity-lock.js),
// since it watches the phone's session, the pairing and the lock screen the mains hold. It reads the plugin's switch
// (shared/proximity-gate.js): while the plugin is off it's as if General › Security's switch were off (nothing
// watched, a countdown going on ends), and that switch is kept. Turned on, the plugin tells the app (ctx.app
// 'proximityLock' running(v)); General's Security card is there while it runs.
'use strict';

exports.activate = async (ctx) => {
  const lock = await ctx.app.ready('proximityLock');
  ctx.onStop(() => lock.running(false));
  lock.running(true);
};
