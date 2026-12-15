// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Clipboard (docs/plugins-proposal.md, 2.1, Wave 4): clipboard sync between the devices, switched on and off as a
// plugin. The engine stays the app's (each system's clip.js / clipboard.js: reading and writing the system's
// clipboard, pictures, the history, the queue for when they're apart, Multi-device's pool), as do its settings
// (settings.clipboard, which pairs sync) and the Clipboard page that draws them (linux/, windows/ and
// mac/ui-clipboard.js). The mains make it off and serve its switch (ctx.app 'clipboard' on(v),
// shared/feature-off.js): on while the plugin runs; off, nothing is read, sent or taken, every device hears that
// this one takes none, and the page, Overview's rows and the tray's item are gone.
'use strict';

// General › Modules' Clipboard switched off before it was a plugin: it stays off.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('clipboard') ? { $enabled: false } : {});

exports.activate = async (ctx) => {
  const sync = await ctx.app.ready('clipboard');
  ctx.onStop(() => sync.on(false));
  sync.on(true);
  ctx.state(() => ({ on: true })); // running: the page and its tab are there (the sync's own state is the app's state.clipboard)
};
