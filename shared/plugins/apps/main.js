// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Apps (docs/plugins-proposal.md, 2.1, Wave 4): another computer's apps here, this one's there, and Move windows,
// switched on and off as a plugin. The engines stay the app's (Linux and Windows: apps.js, pcapps.js, peerapps.js;
// the Mac: apps.js, appsend.js, pcapps.js; Multi-device's sets of them), because they share the screen's streams and
// input, and ReZume sends windows through them too. They read their switches through a view of the settings
// (shared/feature-off.js gatedSettings): while the plugin is off, letting another open this computer's apps, Move
// windows and Open its apps here read off, so nothing is listed, opened, streamed or moved, and the other side
// hears so; the settings are kept. ReZume's windows still go. Turned on, the plugin tells the app (ctx.app 'apps'
// running(v)); the Apps page (linux/, windows/ and mac/ui-apps.js) is there while it runs.
'use strict';

// General › Modules' Apps switched off before it was a plugin: it stays off.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('apps') ? { $enabled: false } : {});

exports.activate = async (ctx) => {
  const apps = await ctx.app.ready('apps');
  ctx.onStop(() => apps.running(false));
  apps.running(true);
};
