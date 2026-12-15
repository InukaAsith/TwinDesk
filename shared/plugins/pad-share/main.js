// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Controller sharing (docs/plugins-proposal.md, 2.1, Wave 4): Camera & Controller › Controller (./pad-share.js,
// ./ui.js) as a bundled plugin (each main made it). Its pad.* messages stay as they are (ctx.wire), so a
// TwinDesk without plugins still shares with it, one-to-one and Multi-device alike (ctx.devices).
// Its settings, settings.pads before, are its own (pads.json in its folder), taken over once (migrate).
// What only the app has, served by each main (ctx.app 'gamepad'):
//   loadPad?()  the platform's virtual controller driver (windows/gamepad.js: ViGEmBus; linux/gamepad.js:
//               uinput), loaded when a controller first plays here; none on a Mac: it only sends
//   lane?(id)   Multi-device: that computer's UDP input lane (shared/inputlane.js), when it's up
'use strict';

const fs = require('fs');
const path = require('path');
const { PadShare, clean } = require('./pad-share.js');

const FILE = 'pads.json';

exports.migrate = (old, { dataDir } = {}) => {
  if (dataDir && old && old.pads) {
    try { fs.writeFileSync(path.join(dataDir(), FILE), JSON.stringify(clean(old.pads))); } catch (_) { /* defaults */ }
  }
  return {};
};

exports.activate = async (ctx) => {
  const pad = await ctx.app.ready('gamepad');
  const file = path.join(ctx.dataDir(), FILE);
  // PadShare keeps its settings as settings().pads: here, the plugin's own file.
  const cfg = { pads: {} };
  try { cfg.pads = clean(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (_) { cfg.pads = clean({}); }
  const save = () => { try { fs.writeFileSync(file, JSON.stringify(cfg.pads)); } catch (e) { ctx.log(`${FILE}: ${e.message}`); } };
  const share = new PadShare({
    send: (to, m) => ctx.wire.send(to, m) > 0,
    on: (t, fn) => ctx.wire.on(t, fn),
    connected: (to) => ctx.devices.list().some((d) => d.id === to),
    // The computers it can be shared with: every one known (the page lists the ones not there now too).
    devices: () => {
      const up = new Set(ctx.devices.list().map((d) => d.id));
      return ctx.devices.known().map((d) => ({ id: d.id, name: d.name, os: d.os, connected: up.has(d.id) }));
    },
    lane: (to) => (pad.lane ? pad.lane(to) : null),
    getSettings: () => cfg,
    save,
    loadPad: pad.loadPad || null,
    onChange: () => ctx.refresh(),
  });
  ctx.devices.onUp((id) => share.hello(id)); // our controller's offer, if it's shared with it
  ctx.onStop(() => share.stop());

  ctx.state(() => share.view());
  ctx.handle('set', (o) => { if (o && typeof o === 'object') share.set(o); });
  ctx.handle('state', (st) => share.fromWindow(st)); // the controller read in the window, while it's shared
};
