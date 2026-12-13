// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone media (docs/plugins-proposal.md, 2.1, Wave 4): what plays on the phone, with its controls on the
// Phone page (./nowplaying.js), and this computer as the phone's Bluetooth speaker (./btaudio.js: Windows
// and Linux), as a bundled plugin (both were made by each main). Each only while its switch is on, as before.
// Audio › Media icon in the tray (./mediatray.js: Windows and Linux): Play/Pause for what plays, beside TwinDesk's icon.
// Their switches stay the app's (settings.audio: phoneMedia, phoneBt, mediaTray; ctx.appSettings), set on the Audio
// and General pages; the plugin hears of a change (shared/app-hooks.js 'settings').
// What only the app has, served by each main (ctx.app):
//   phones  {link() → the phone's session (one-to-one; Multi-device: its first phone, for the speaker),
//            set?() → Multi-device's PhoneSet (null until made), a2dp?() → the platform's Bluetooth speaker backend
//            {list, open, close, on} (Windows and Linux)}; a new phone of the set comes as the 'phoneUnit' event
'use strict';

const Hooks = require('../../app-hooks.js');

exports.activate = async (ctx, o = {}) => {
  const phones = await ctx.app.ready('phones');
  const audio = ctx.appSettings('audio');
  let np = null;
  let bt = null;
  // The tray icon (not on the Mac: its menu bar). Off with the plugin: gone, and nativeTheme let go.
  const electron = o.electron || ctx.electron || null;
  const tray = electron && electron.Tray && (o.platform || process.platform) !== 'darwin'
    ? require('./mediatray.js').createMediaTray({
      electron, nowPlaying: () => np, t: ctx.t || ((s) => s),
      getEnabled: () => !!(audio.get().mediaTray && audio.get().phoneMedia !== false),
    })
    : null;
  if (tray) ctx.onStop(() => tray.close());
  const changed = () => { ctx.refresh(); if (tray) tray.update(); };

  // Now playing: one per phone (Multi-device: shared/perphone.js), the active one's on the pages.
  const loadNp = () => {
    if (np) return np.apply();
    if (audio.get().phoneMedia === false) return undefined;
    const { NowPlaying } = o.NowPlaying ? o : require('./nowplaying.js');
    if (phones.set) { // Multi-device: the phones there now are asked by apply, a new one by unit ('phoneUnit')
      np = require('../../perphone.js').phoneMedia({ NowPlaying, cfg: () => audio.get(), onChange: changed, phones: () => phones.set() });
    } else {
      const link = phones.link();
      if (!link) return undefined;
      np = new NowPlaying({ server: link, cfg: () => audio.get() });
      np.on('change', changed);
    }
    return np.apply();
  };
  // The phone's sound here over Bluetooth: a computer is one phone's speaker at a time (Multi-device: the first).
  const loadBt = () => {
    if (bt) return bt.apply();
    const link = phones.link();
    if (!phones.a2dp || !link || !audio.get().phoneBt) return undefined;
    const backend = phones.a2dp();
    const { BtAudio } = o.BtAudio ? o : require('./btaudio.js');
    bt = new BtAudio({ server: link, backend, cfg: () => audio.get(), save: () => audio.save() });
    bt.on('change', () => ctx.refresh());
    return bt.apply();
  };
  const apply = () => { loadNp(); loadBt(); changed(); };
  apply();
  audio.onChange(apply); // its switches changed (the Audio or General page)
  ctx.onStop(Hooks.on('phoneUnit', (u) => { if (np && np.unit) np.unit(u); if (!bt) loadBt(); })); // Multi-device: a new phone
  ctx.onStop(() => { if (bt) bt.stop(); });

  ctx.state(() => ({
    phoneMedia: np ? np.view : null,
    // null where it can't be (the Mac); not made yet: off, so the switch can turn it on
    btAudio: phones.a2dp ? (bt ? bt.view : { on: false }) : null,
  }));
  ctx.handle('control', (m) => { if (m && np) np.control(String(m.a || ''), m.pos); });
  ctx.handle('btPick', ({ id } = {}) => typeof id === 'string' && id && bt && bt.pick(id));
};
