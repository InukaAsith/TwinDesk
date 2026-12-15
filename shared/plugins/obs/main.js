// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// OBS Studio (docs/plugins-proposal.md, 2.1, Wave 2): the Deck's OBS tiles, as a bundled plugin, on by
// default. It runs the Deck's obs actions and fills deck.state's obs, the same as before the move, so the
// phones' OBS tiles and pickers don't change (ctx.deck, shared/deck-ext.js).
//   On demand, as before (./obs.js): connected at a tile's tap, when a device's tiles or its editor
//   ask for OBS's state, or Connect on this page; nothing tries by itself.
// Its port and password come from settings.deckObs the first time (migrate; the password stays sealed).
'use strict';

const { Obs, DEFAULT_PORT } = require('./obs.js');

exports.migrate = (old, { unseal } = {}) => {
  const c = (old && old.deckObs) || {};
  return { port: Number(c.port) || DEFAULT_PORT, pass: unseal && c.pass ? unseal(c.pass) : '' };
};

exports.activate = (ctx, { make = (o) => new Obs(o) } = {}) => {
  let obs = null; // made on first use
  let last = null; // its state, the last time it was asked: {on, why?, scenes, inputs, …}
  const get = () => obs || (obs = make({ config: () => { const s = ctx.settings(); return { port: s.port, pass: s.pass }; } }));
  const state = async () => { last = await get().state(); ctx.refresh(); return last; };

  ctx.deck.kind('obs', { run: (a) => get().run(a.what, a.name), after: 400 }); // OBS takes a moment to start or stop
  ctx.deck.state('obs', { want: ({ uses, req }) => !!(req.obs || uses('obs')), get: state });
  // New port or password: the next request connects with them.
  ctx.onSettings(() => {
    if (obs) obs.close();
    obs = null;
    last = null;
    ctx.refresh();
    ctx.deck.refresh();
  });
  ctx.handle('check', () => state());
  ctx.onStop(() => { if (obs) obs.close(); });

  ctx.page(() => [{
    title: 'OBS Studio',
    rows: [
      { label: last ? (last.on ? 'Connected to OBS Studio' : last.why || 'OBS isn’t running') : 'Not connected now', button: { label: 'Connect', op: 'check', primary: !last || !last.on } },
      { setting: 'port' },
      { setting: 'pass' },
    ],
  }]);
};
