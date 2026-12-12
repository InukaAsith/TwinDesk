// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// AirPlay receiver (docs/plugins-proposal.md, 2.1, Wave 3): Receive AirPlay on a PC or Linux computer, as a
// bundled plugin, on by default (the receiver itself is off until switched on, as before). It was part of
// TwinDesk Web (shared/web/webwire.js, linux/ and windows/web.js); the Mac has its own receiver.
//   ./viewer.js   the receiver (./receiver.js) while it's on, and the window with the picture
//   ./ui.js       what the window draws: the AirPlay card on AirPlay & SMB, the Mac tip on Receive screen,
//                 the music card on Audio and Overview (the app's slots: UI.airplayCard, UI.airplayMacTip,
//                 UI.airplayPlaying), all from its state (ctx.state)
//   airplayTarget (ctx.hooks): an iPhone's Show screen mirrors here instead, the receiver switched on first.
// Its switches come from settings.web.airplay, airplayMusic, airplaySound and airplayFull the first time,
// and the receiver's identity (airplay-identity.json) moves into its folder, so devices know it still.
'use strict';

const fs = require('fs');
const path = require('path');

exports.migrate = (old, { dataDir, appDir } = {}) => {
  if (dataDir && appDir) {
    const from = path.join(appDir, 'airplay-identity.json');
    const to = path.join(dataDir(), 'airplay-identity.json');
    try { if (fs.existsSync(from) && !fs.existsSync(to)) fs.copyFileSync(from, to); } catch (_) { /* a new identity, then */ }
  }
  const w = (old && old.web) || {};
  return { on: w.airplay === true, music: w.airplayMusic !== false, sound: w.airplaySound !== false, full: w.airplayFull === true };
};

exports.activate = (ctx, { make = require('./viewer.js').airplayHost } = {}) => {
  const host = make({
    electron: ctx.electron,
    dir: ctx.dataDir(),
    name: () => ctx.system.name(),
    t: ctx.t,
    pushState: () => ctx.refresh(),
    say: ctx.notify ? (title, body) => ctx.notify(title, body) : null,
    opts: () => { const s = ctx.settings(); return { music: s.music, sound: s.sound, full: s.full }; },
  });
  let was = ctx.settings();
  if (was.on) host.set(true);
  ctx.onSettings((s) => {
    if (s.on !== was.on) host.set(s.on);
    if (s.music !== was.music || s.sound !== was.sound || s.full !== was.full) host.options();
    was = s;
  });
  ctx.onStop(() => host.shutdown());

  ctx.handle('set', ({ on } = {}) => ctx.save({ on: on === true }));
  ctx.handle('opt', (v = {}) => ctx.save(Object.fromEntries(['music', 'sound', 'full'].filter((k) => typeof v[k] === 'boolean').map((k) => [k, v[k]]))));
  ctx.handle('stop', () => host.end());
  // Music from an app: 'toggle' | 'next' | 'prev' (back to the sender) | 'stop'.
  ctx.handle('ctl', ({ a } = {}) => host.ctl(String(a)));

  // What ./ui.js draws.
  ctx.state(() => { const s = ctx.settings(); return { ...host.view(), name: ctx.system.name(), music: s.music, sound: s.sound, full: s.full }; });
  // An iPhone's or iPad's Show screen (shared/nativescreen.js): its Screen Mirroring can come here instead.
  ctx.hooks.provide('airplayTarget', () => {
    if (!ctx.settings().on) ctx.save({ on: true });
    return ctx.system.name();
  });
};
