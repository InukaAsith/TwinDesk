// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Mount (docs/plugins-proposal.md, 2.1, Wave 4): an Android phone's storage as a drive here (Finder on a Mac, a drive
// letter in Explorer, the file manager on Linux), through ADB: the cable with USB debugging, or wireless debugging.
// The drive is shared/phonedrive.js with each system's mounter (linux/, windows/, mac/ phonedrive.js), which Phone
// folders and ReZume use too, so it stays the app's: each main serves only its maker. Its switch stays the app's
// setting (settings.mount.on, Mount › its switch). Nothing runs until Mount is pressed: no adb, no server.
// What only the app has, served by each main (ctx.app 'phoneLink'):
//   mount()   {make() → the drive (shared/phonedrive.js PhoneDrive, on this computer's phone), or null: no phone yet}
// Turned off, or its switch off: the drive stops (unmounted).
'use strict';

// A module switched off in General › Modules: the plugin stays off. Its settings stay the app's.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('mount') ? { $enabled: false } : {});

exports.activate = async (ctx) => {
  const app = await ctx.app.ready('phoneLink');
  const S = ctx.appSettings('mount');
  const svc = (app.mount && app.mount()) || {};
  let drive = null;
  let stopped = false;

  // The drive, made the first time it's needed (the phone's part starts with the app, maybe after this).
  const get = () => {
    if (drive || stopped || !svc.make) return drive;
    try { drive = svc.make(); } catch (e) { ctx.log && ctx.log(`mount: ${e.message}`); drive = null; }
    if (drive) drive.on('change', () => ctx.refresh());
    return drive;
  };
  const on = () => !!(S.get() && S.get().on);

  S.onChange(() => { if (!on() && drive) drive.stop(); });
  ctx.onStop(() => {
    stopped = true;
    if (drive) drive.shutdown(); // unmounted now (TwinDesk quitting too)
    drive = null;
  });

  ctx.state(() => ({ ...((get() && get().view) || {}), on: on() }));
  // Mount › its switch: off stops the drive.
  ctx.handle('set', (r) => {
    if (!r || typeof r.on !== 'boolean') return false;
    if (!S.set({ on: r.on })) return false;
    if (!r.on && drive) drive.stop();
    ctx.refresh();
    return true;
  });
  // Mount (or Show, once it is), only while its switch is on.
  ctx.handle('mount', () => {
    const d = on() ? get() : null;
    if (!d) return false;
    d.mount();
    return true;
  });
  ctx.handle('unmount', () => {
    if (!drive) return false;
    drive.unmount();
    return true;
  });
};
