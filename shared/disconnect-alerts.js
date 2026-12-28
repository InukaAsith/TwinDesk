// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notifications › Disconnect alerts (settings.notifs.disconnectAlerts, off at first): a desktop
// notification when a connected phone drops and stays away for DELAY_MS. A short blip (Wi-Fi to the
// cable, a reconnect) says nothing; neither does a session this computer ended on purpose (Disconnect,
// going to sleep, quitting: ctx.expectedClose / released, or reset()). The phone coming back takes the
// notification away. No protocol of its own: the server's client and closed events.
//   const w = createDisconnectWatch({ getEnabled, notify(alert) → handle with close()?, delayMs })
//   w.begin(ctx)   an authenticated phone session (server 'client')
//   w.end(ctx)     its session closed (server 'closed')
//   w.forget(id), w.reset()
'use strict';

const DELAY_MS = 5000;

function createDisconnectWatch({ getEnabled, notify, delayMs = DELAY_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const waiting = new Map(); // deviceId -> timer
  const shown = new Map(); // deviceId -> notification handle
  const live = new Map(); // deviceId -> the session ctx now connected
  const begun = new WeakSet(); // sessions begin() saw, so a replaced one's late close is known
  const ended = new WeakSet(); // sessions end() already took: a second close says nothing again

  const enabled = () => { try { return !!(getEnabled && getEnabled()); } catch (_) { return false; } };
  const cancel = (id) => { const t = waiting.get(id); if (t) clearTimer(t); waiting.delete(id); };
  const unshow = (id) => {
    const n = shown.get(id);
    shown.delete(id);
    try { if (n && typeof n.close === 'function') n.close(); } catch (_) { /* gone */ }
  };

  return {
    begin(ctx) {
      const id = ctx && ctx.deviceId;
      if (!id) return;
      begun.add(ctx);
      live.set(id, ctx);
      cancel(id);
      unshow(id); // back: "disconnected" isn't true any more
    },
    end(ctx) {
      const id = ctx && ctx.deviceId;
      if (!id || ended.has(ctx)) return;
      // A late close of a session a newer one replaced: the phone is back, not disconnected
      // (as in battery-alerts.js). A ctx begin() never saw is taken as the current session's.
      if (begun.has(ctx) && live.get(id) !== ctx) return;
      ended.add(ctx);
      if (live.get(id) === ctx || !begun.has(ctx)) live.delete(id);
      if (!ctx.authed || ctx.expectedClose || ctx.released) return;
      cancel(id);
      if (!enabled()) return;
      const name = typeof ctx.name === 'string' && ctx.name ? ctx.name.slice(0, 80) : '';
      const t = setTimer(() => {
        waiting.delete(id);
        if (!enabled() || live.has(id)) return; // back already: "disconnected" isn't true
        let n = null;
        try { n = notify && notify({ deviceId: id, name }); } catch (_) { n = null; }
        if (n) shown.set(id, n);
      }, delayMs);
      if (t && t.unref) t.unref();
      waiting.set(id, t);
    },
    forget(id) { live.delete(id); cancel(id); unshow(id); },
    reset() {
      live.clear();
      for (const id of [...waiting.keys()]) cancel(id);
      for (const id of [...shown.keys()]) unshow(id);
    },
    get pending() { return waiting.size; },
  };
}

// The notification itself (Electron's Notification). Click: onClick (the main window).
const held = new Set(); // shown notifications stay referenced, or Electron may drop them
function showDisconnectNotification(alert, { Notification, t = (s) => s, onClick } = {}) {
  try {
    if (!Notification || typeof Notification.isSupported !== 'function' || !Notification.isSupported()) return null;
    const name = alert && alert.name ? alert.name : t('Phone');
    const n = new Notification({ title: t('{name} disconnected', { name }), body: t('TwinDesk connects again when it’s back.') });
    held.add(n);
    const drop = () => held.delete(n);
    if (typeof n.on === 'function') {
      n.on('close', drop);
      n.on('failed', drop);
      if (onClick) n.on('click', () => { drop(); try { onClick(alert); } catch (_) { /* no window */ } });
    }
    n.show();
    return { close: () => { drop(); try { n.close(); } catch (_) { /* gone */ } } };
  } catch (_) {
    return null;
  }
}

module.exports = { createDisconnectWatch, showDisconnectNotification, DELAY_MS };
