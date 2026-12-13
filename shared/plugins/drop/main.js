// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Drop (docs/plugins-proposal.md, 2.1, Wave 4): one conversation with every TwinDesk device, as a bundled
// plugin (it was a module: General › Modules › Drop, shared/drop*.js and ui-drop.js, started by each main).
//   ./room.js  the room (messages, files, who's in it), ./host.js its page's actions, ./ui.js its page
// Its messages are drop.* as before (manifest messages), so phones and TwinDesks without plugins are in
// the same room. The devices come from ctx.devices: connected ones, and every one the mesh knows.
// The first time: its folder (drop/) moves from the app's into its own, its switch and blocked devices
// come from settings.drop, and a module switched off in General › Modules leaves it off.
'use strict';

const fs = require('fs');
const path = require('path');
const { dropHost } = require('./host.js');
const { normalize } = require('./room.js');

const isPhone = (os) => os === 'android' || os === 'ios';

exports.migrate = (old, { dataDir, appDir } = {}) => {
  if (dataDir && appDir) {
    const from = path.join(appDir, 'drop');
    const to = path.join(dataDir(), 'drop');
    try { if (fs.existsSync(from) && !fs.existsSync(to)) fs.renameSync(from, to); } catch (_) { /* starts empty */ }
    try { fs.writeFileSync(path.join(dataDir(), 'drop.json'), JSON.stringify(normalize(old && old.drop))); } catch (_) { /* defaults */ }
  }
  return ((old && old.modules && old.modules.off) || []).includes('drop') ? { $enabled: false } : {};
};

exports.activate = (ctx, { host = dropHost } = {}) => {
  const dir = ctx.dataDir();
  const file = path.join(dir, 'drop.json');
  // DropRoom keeps its switch and blocked devices as settings().drop: here, the plugin's own file.
  let cfg = {};
  try { cfg = { drop: normalize(JSON.parse(fs.readFileSync(file, 'utf8'))) }; } catch (_) { cfg = { drop: normalize({}) }; }
  const save = () => { try { fs.writeFileSync(file, JSON.stringify(cfg.drop)); } catch (e) { ctx.log(`drop.json: ${e.message}`); } };
  const { dialog, shell, app, BrowserWindow } = ctx.electron;
  const os = { mac: 'mac', win: 'win', linux: 'linux' }[ctx.system.os];
  const net = {
    neighbors: () => ctx.devices.list().map((d) => d.id),
    send: (id, m) => ctx.wire.send(id, m) > 0,
    isLeaf: (id) => { const d = ctx.devices.list().find((x) => x.id === id); return !!d && isPhone(d.os); },
    members: () => ctx.devices.known(),
    on: (t, fn) => ctx.wire.on(t, fn),
    onUp: (fn) => ctx.devices.onUp(fn),
  };
  const drop = host({
    selfId: ctx.system.id(), name: () => ctx.system.name(), os, dir,
    settings: () => cfg, save, push: () => ctx.refresh(), net,
    downloads: () => app.getPath('downloads'),
    pick: async () => { const r = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] }); return r.canceled ? [] : r.filePaths; },
    open: (p) => shell.openPath(p),
    reveal: (p) => shell.showItemInFolder(p),
    // A new message while no TwinDesk window is in front.
    notify: (title, body) => { if (!BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isVisible() && w.isFocused())) ctx.notify(title, body); },
  });
  ctx.state(() => drop.state());
  ctx.handle('act', (a) => drop.act(a));
  ctx.onStop(() => drop.flush());
};
