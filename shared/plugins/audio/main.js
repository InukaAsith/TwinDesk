// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio (docs/plugins-proposal.md, 2.1, Wave 4): sound between the devices, the shared microphone and this device's
// extra speakers, switched on and off as a plugin. The engines stay the app's (linux/ and windows/sound.js, the Mac's
// audio.js, Multi-device's sets of them, shared/mic.js, shared/own-sound.js, the mixer's routes), as do their settings
// (settings.audio, which pairs sync) and the Audio page that draws them (linux/, windows/ and mac/ui-audio.js). The
// mains make them off and serve their switch (ctx.app 'audio' on(v), shared/feature-off.js): on while the plugin
// runs; off, nothing is sent, played or captured, every device hears that this one takes no sound or microphone,
// and the page, Overview's rows and the tray's Send Sound are gone. Sound the screen sharing carries is the
// screen's, not this.
'use strict';

// General › Modules' Audio switched off before it was a plugin: it stays off.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('audio') ? { $enabled: false } : {});

exports.activate = async (ctx) => {
  const sound = await ctx.app.ready('audio');
  ctx.onStop(() => sound.on(false));
  sound.on(true);
  ctx.state(() => ({ on: true })); // running: the page and its tab are there (the sound's own state is the app's state.audio)
};
