// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notifications (docs/plugins-proposal.md, 2.1, Wave 4): notification sync between the devices, and the phones'
// battery and disconnect alerts (Phone battery alerts was merged in: one feature on one page).
// - Sync: the engine stays the app's (each system's notifs.js reads its own notifications, Multi-device's pool,
//   the history, Reply), as do its settings (settings.notifs, which pairs sync) and the Notifications page that
//   draws them (linux/, windows/ and mac/ui-notifs.js). The mains make it off and serve its switch (ctx.app
//   'notifs' on(v)): on while the plugin runs; off, nothing is read, sent or shown, and every device hears that
//   this one takes none.
// - Battery alerts (./battery.js): a desktop alert when a connected phone's battery falls to 15% or reaches 100%
//   while charging. Its switch is settings.notifs.batteryAlerts (./ui.js puts it on the page). The mains hear the
//   phones and tell it through the phoneBattery hook: ('begin', ctx) a phone's session started, ('end', ctx) it
//   closed, ('info', msg, ctx) its phone.info, ('reset') a computer connected instead, ('forget', id) a phone
//   forgotten. A click on an alert shows TwinDesk's window (ctx.app 'hud' window()).
// - Disconnect alerts (./disconnect.js): a desktop alert when a connected phone drops and stays away for 5 seconds;
//   it goes when the phone is back. Its switch is settings.notifs.disconnectAlerts, beside the battery's. The same
//   hook: 'begin' and 'end' (with true as its last argument while TwinDesk quits, or a phone's session only moved: no
//   alert), 'forget'.
// Turned off: sync off, no hook, nothing remembered, no alert.
'use strict';

const W = require('./battery.js');
const D = require('./disconnect.js');

// General › Modules' Notifications switched off before it was a plugin: it stays off.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('notifications') ? { $enabled: false } : {});

exports.activate = async (ctx, o = {}) => {
  const S = ctx.appSettings('notifs');
  const electron = o.electron || ctx.electron || null;
  const [sync, hud] = await Promise.all([ctx.app.ready('notifs'), ctx.app.ready('hud')]);
  let stopped = false;
  // Sync off when turned off, or if the rest of the start fails: nothing goes on without the plugin.
  ctx.onStop(() => { stopped = true; sync.on(false); });
  sync.on(true);

  const on = () => !stopped && !!S.get() && S.get().batteryAlerts === true;
  const watch = W.createPhoneBatteryWatch({
    getEnabled: on,
    notify: (alert) => W.showDesktopNotification(alert, { Notification: electron && electron.Notification, t: ctx.t, onClick: () => hud.window && hud.window() }),
  });
  const dropOn = () => !stopped && !!S.get() && S.get().disconnectAlerts === true;
  const drops = D.createDisconnectWatch({
    getEnabled: dropOn,
    notify: (alert) => D.showDisconnectNotification(alert, { Notification: electron && electron.Notification, t: ctx.t, onClick: () => hud.window && hud.window() }),
    delayMs: o.disconnectMs, // its test's; else 5 seconds
  });
  // Switched off elsewhere (the app's page, a pair's sync): nothing remembered, no alert waiting or shown.
  S.onChange(() => { watch.setting(on()); if (!dropOn()) drops.reset(); });
  ctx.onStop(() => { watch.reset(); drops.reset(); });

  const str = (v) => (typeof v === 'string' && v.length <= 200 ? v : '');
  ctx.hooks.provide('phoneBattery', (what, a, b) => {
    if (stopped) return false;
    switch (what) {
      case 'begin': watch.begin(a); drops.begin(a); return true;
      case 'end': watch.end(a); if (b !== true) drops.end(a); return true;
      case 'info': return watch.info(a, b).length > 0;
      case 'reset': watch.reset(); return true;
      case 'forget': if (!str(a)) return false; watch.forget(a); drops.forget(a); return true;
      default: return false;
    }
  });

  // Running: the page and its tab are there (the sync's own state is the app's state.notifs).
  ctx.state(() => ({ battery: on(), disconnect: dropOn() }));
  // The battery and disconnect alerts' switches on the page: through the app's settings (pairs sync them).
  ctx.handle('battery', (r) => {
    if (stopped || !r || typeof r.on !== 'boolean' || !S.set({ batteryAlerts: r.on })) return false;
    watch.setting(on());
    return true;
  });
  ctx.handle('disconnect', (r) => {
    if (stopped || !r || typeof r.on !== 'boolean' || !S.set({ disconnectAlerts: r.on })) return false;
    if (!r.on) drops.reset();
    return true;
  });
};
