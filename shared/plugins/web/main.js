// TwinDesk Web (docs/plugins-proposal.md, 2.1, Wave 3): an iPhone, iPad or any browser as a device of this computer,
// with its own pages here. The engine stays the app's (shared/web/: webwire.js, webhub.js and the rest), as each
// system gives it its own screen, sound, input and Extend (linux/web.js, windows/web.js, the Mac mains' setupWeb):
// each main serves only its maker (ctx.app 'web'):
//   make()   TwinDesk Web on this computer (webwire's {view(), actions, shutdown()}), made once
//   stop()   shut down: its server, windows and listeners let go of
// Its switch and what web devices may do stay the app's settings (settings.web). Its window part is the app's
// shared/ui-web.js (the shells place its tiles and pages), which reads this plugin's state (webwire's view) and calls
// its actions (webwire's web*, the page's arguments as {a}). Turned off: shut down, no page, no tile, no web device.
'use strict';

// A module switched off in General › Modules: the plugin stays off. Its settings stay the app's.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('web') ? { $enabled: false } : {});

exports.activate = async (ctx) => {
  const app = await ctx.app.ready('web');
  let stopped = false;
  ctx.onStop(() => { stopped = true; app.stop(); });
  const web = app.make();
  if (!web) throw new Error('TwinDesk Web could not start here');
  ctx.state(() => web.view());
  // The window's actions (webSet, webForget, …): the page's argument as {a}.
  for (const op of Object.keys(web.actions || {})) {
    ctx.handle(op, (r) => (stopped ? false : web.actions[op](r && r.a)));
  }
};
