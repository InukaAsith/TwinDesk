// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Unlock other computers (docs/full-kvm.md): this Mac's Touch ID or this PC's Windows Hello unlocks another computer
// running Full KVM, as a phone does, where that computer allows it; switched on and off as a plugin (the Mac and
// Windows: Linux has no signer). The unlocker stays the app's (shared/unlock-client.js, with the helper's signer), and
// reads the plugin through its plugin() option: while the plugin is off it's as if its switch were off (the switch
// and the keys are kept), and the other computers hear so at once. Turned on, the plugin tells the app (ctx.app
// 'unlocker' running(v)); Overview's Biometric unlock card, the mesh manager's Unlock buttons and a computer's page's
// Unlock are there while it runs.
'use strict';

exports.activate = async (ctx) => {
  const unlocker = await ctx.app.ready('unlocker');
  ctx.onStop(() => unlocker.running(false));
  unlocker.running(true);
};
