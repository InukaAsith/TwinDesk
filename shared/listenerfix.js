// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's notification access is on, but Android isn't running TwinDesk's listener: HyperOS after each
// restart (#759). The phone asks Android for it a few times first (Notifs.kt); still not there WAIT_MS after it
// said so, and wireless debugging ready, the access is given again here, as switching it off and on in Settings
// does. Only an access the person has on: one they turned off isn't 'unbound'.
'use strict';

const WAIT_MS = 20000;
const AGAIN_MS = 10 * 60 * 1000; // a phone that keeps losing it isn't asked all day

function watch(bridge, phone, component, { waitMs = WAIT_MS, againMs = AGAIN_MS } = {}) {
  let timer = null;
  const done = new Map(); // serial -> when
  const unbound = () => !!(phone.info && phone.info.unbound);
  const look = () => {
    if (timer || !unbound()) return;
    timer = setTimeout(async () => {
      timer = null;
      const { serial } = bridge;
      if (!unbound() || !serial || bridge.state !== 'ready') return; // a later 'info' or 'change' looks again
      if (Date.now() - (done.get(serial) || -Infinity) < againMs) return;
      done.set(serial, Date.now());
      console.log('[phone] notification access is on but not running: giving it again');
      // One command on the phone: never left off by a connection that drops in between.
      try { await bridge.adb.shell(serial, `cmd notification disallow_listener ${component}; cmd notification allow_listener ${component}`, { timeout: 8000 }); } catch (_) { /* the phone went */ }
    }, waitMs);
    if (timer.unref) timer.unref();
  };
  phone.on('info', look);
  bridge.on('change', look); // wireless debugging came up later
}

module.exports = { watch };
