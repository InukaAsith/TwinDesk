// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk iPhone (docs/plugins-proposal.md, 2.1, Wave 3): TwinDesk for iPhone and iPad signed with the
// person's own Apple ID, as a bundled plugin (it was a module: General › Modules › TwinDesk iPhone, and
// shared/iossign*.js). Still opt in: on by default as a plugin, its own switch stays off until turned on.
//   ./sign.js   the signing itself, through the native helper (ios-signer/, where the builds put it)
//   ./host.js   its settings file and the vault for a kept copy, in the plugin's folder
//   ./ui.js     its page (manifest ui), from its state (ctx.state: IosSign's view)
// The iPhone's session, the iPhones nearby over Bluetooth and on a cable are the app's (ctx.app
// 'iphones', shared/app-hooks.js): each main serves them as it handed them to the feature.
// The first time: its files move from the app's folder into its own, and a module switched off in
// General › Modules leaves the plugin off.
'use strict';

const fs = require('fs');
const path = require('path');
const host = require('./host.js');
const { gate } = require('../../plugin-gate.js');

const FILES = ['ios-signing.json', 'ios-signing.bin', 'ios-signing-seed.json'];

exports.migrate = (old, { dataDir, appDir } = {}) => {
  if (dataDir && appDir) {
    for (const f of FILES) {
      const from = path.join(appDir, f);
      const to = path.join(dataDir(), f);
      try { if (fs.existsSync(from) && !fs.existsSync(to)) fs.renameSync(from, to); } catch (_) { /* stays where it was */ }
    }
  }
  const off = ((old && old.modules && old.modules.off) || []).includes('iossign');
  return off ? { $enabled: false } : {};
};

exports.activate = async (ctx, { create = host.create } = {}) => {
  const phones = await ctx.app.ready('iphones'); // the main serves them after the plugins start
  const { dialog, safeStorage } = ctx.electron;
  const g = gate(); // the engine listens on the app's link for good: turned off, those listeners go
  ctx.onStop(() => g.stop()); // closed even if starting fails part way (its listeners would keep the plugin in memory)
  const sign = create({
    app: { getPath: () => ctx.dataDir() }, safeStorage,
    link: g.link(phones.link), near: phones.near, usbSerials: phones.usbSerials,
    onChange: () => ctx.refresh(),
  });
  ctx.onStop(() => sign.close());
  ctx.state(() => sign.view);
  // The page's one action ({a: 'enable'} asks first, in a dialog of its own), and Choose an IPA….
  ctx.handle('act', (o) => host.act(sign, dialog, o));
  ctx.handle('pickIpa', () => host.pickIpa(sign, dialog));
};
