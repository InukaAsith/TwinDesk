// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Deck (docs/plugins-proposal.md, 2.1, Wave 4): tiles on a phone or a TwinDesk Web device that run shortcuts,
// media, sound, windows and more on this computer, and its page here (./ui.js, the editor). The engine stays the
// app's (shared/deck.js, deck-model.js, deck-sys.js: TwinDesk Web, the sound and the Power plugin use their parts),
// made through each main and loaded only when this asks; its layout stays the app's setting (settings.deck). The Deck
// plugins (OBS Studio, Spotify, Coding agents and builds) add to it through ctx.deck (shared/deck-ext.js), which is
// the host's, so they're there whether or not this runs.
// What only the app has, served by each main (ctx.app 'deck'):
//   make(onChange)   the engine (shared/deck.js startDeck) on this computer: its helper, settings, clipboard
//   phones()         the phones' sessions there now (one-to-one: the phone's; Multi-device: each phone's)
//   web()            TwinDesk Web's Deck bus, once it has started (null before)
// And the events: 'deckPhone' (the phone's session made, one-to-one), 'phoneUnit' (Multi-device: a new phone),
// 'deckWeb' (TwinDesk Web started). Each session gets a Deck of its own, which offers itself to a phone there now.
// Turned off: every Deck lets go of its session, and the page goes.
'use strict';

const Hooks = require('../../app-hooks.js');

// A module switched off in General › Modules: the plugin stays off. Its layout stays the app's.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('deck') ? { $enabled: false } : {});

exports.activate = async (ctx, o = {}) => {
  const app = await ctx.app.ready('deck');
  let alive = true;
  const deck = app.make(() => ctx.refresh());
  const joined = new Set(); // the sessions with a Deck
  // A Deck of its own on each session; it takes its listeners off again when this stops (deck.stop()).
  const join = (server, web = false) => {
    if (!server || joined.has(server) || !alive) return;
    joined.add(server);
    if (web) deck.web(server);
    else deck.add(server);
  };
  for (const s of (app.phones && app.phones()) || []) join(s);
  if (app.web && app.web()) join(app.web(), true);
  ctx.onStop(Hooks.on('deckPhone', (s) => join(s)));
  ctx.onStop(Hooks.on('phoneUnit', (u) => join(u && u.link)));
  ctx.onStop(Hooks.on('deckWeb', (bus) => join(bus, true)));
  ctx.onStop(() => { alive = false; deck.stop(); joined.clear(); });

  // The page: shown while a device with a Deck is connected (view().surface).
  ctx.state(() => deck.view());
  // Its editor: the layout, Try (runs a tile here), the app picker, a tile's file, the live state its widgets show.
  ctx.handle('save', (r) => { if (!r.layout || typeof r.layout !== 'object') return false; deck.save(r.layout); return true; });
  ctx.handle('run', (r) => (r.action && typeof r.action === 'object' ? deck.exec(r.action).then(() => ({ ok: true }), (e) => ({ ok: false, why: e.message })) : { ok: false }));
  ctx.handle('apps', () => deck.apps().catch(() => []));
  ctx.handle('state', (r) => deck.state(r.obs === true, r.obs === 'mix').catch(() => ({}))); // sound devices, Bluetooth devices, displays (OBS's: obs; each app's volume: 'mix')
  ctx.handle('pick', async (r) => { // a file, folder or script for a tile (its path stays here)
    const electron = o.electron || ctx.electron;
    if (!electron || !electron.dialog) return '';
    const kind = r.kind;
    const w = electron.BrowserWindow && electron.BrowserWindow.getFocusedWindow();
    const res = await electron.dialog.showOpenDialog(w || undefined, {
      properties: kind === 'folder' ? ['openDirectory'] : kind === 'any' ? ['openFile', 'openDirectory'] : ['openFile'],
      ...(kind === 'script' ? { title: 'Choose a script', buttonLabel: 'Choose' } : {}),
    });
    return res.canceled || !res.filePaths.length ? '' : res.filePaths[0];
  });
};
