// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Photo backup (docs/plugins-proposal.md, 2.1, Wave 4: the Phone hub's second piece): the albums picked on a phone
// copied into a folder here (./photo-backup.js), as a bundled plugin; shared/phonehub.js made it. Its media.index,
// media.has, media.backup and media.changed messages stay as they are, and so does photo-backup.json (where it was).
// Photos' switch stays the app's (settings.hub.media): backup runs under it. Light, as before: ./photo-backup.js is
// required only once backup is on for a phone (the file says so when a phone connects) or its settings are opened.
// What only the app has, served by each main (ctx.app 'phoneLink', with Phone internet):
//   link()        the phone's session as Calls and Messages have it
//   receiver()    the file receiver: expectBackup(batch, dir), its 'backup' event (onBackup), busy()
//   hubState()    what the phone said it can (hub.state media.backup), once the Phone hub is loaded
//   policy()      hub.policy again: the phone watches its library only while backup wants it (the hubBackup hook)
'use strict';

const fs = require('fs');
const path = require('path');
const P = require('../../protocol.js');
const { gate } = require('../../plugin-gate.js');

const T = P.T;
const isPhone = (c) => !!c && P.isPhoneOs(c.os);

exports.activate = async (ctx, o = {}) => {
  const app = await ctx.app.ready('phoneLink');
  const S = ctx.appSettings('hub');
  const g = gate();
  ctx.onStop(() => g.stop()); // closed even if starting fails part way (its listeners would keep the plugin in memory)
  const link = g.link(app.link());
  const E = o.electron || ctx.electron;
  const file = path.join(o.dataDir || E.app.getPath('userData'), 'photo-backup.json');
  let said = null; // the phone's hub.state, as this plugin heard it (null: ask the hub)
  // What photo-backup.js reads of shared/phonehub.js: its session, its phone, what the phone can, settings.hub, policy.
  const hub = {
    server: link,
    get phone() { const c = link.current; return isPhone(c) ? c : null; },
    get state() { return said || (app.hubState && app.hubState()) || null; },
    get settings() { return S.get(); },
    policy: () => app.policy && app.policy(),
  };
  const win = () => (E.BrowserWindow && E.BrowserWindow.getFocusedWindow()) || undefined;
  const opts = {
    file, pictures: o.pictures || E.app.getPath('pictures'), receiver: () => app.receiver && app.receiver(),
    trash: (p) => E.shell.trashItem(p), reveal: (d) => E.shell.openPath(d),
    chooseFolder: () => E.dialog.showOpenDialog(win(), { properties: ['openDirectory', 'createDirectory'] }).then((r) => (r.canceled ? '' : r.filePaths[0])),
  };

  let backup = null;
  let stopped = false;
  // Made now if `open` (its settings), or when it's on for a phone (one small file read, at a connection).
  const load = (open) => {
    if (backup || stopped) return backup;
    if (!open) {
      let text = '';
      try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return null; }
      if (!/"on":true/.test(text)) return null;
    }
    const { PhotoBackup } = o.PhotoBackup ? o : require('./photo-backup.js');
    backup = new PhotoBackup(hub, opts);
    backup.on('change', () => ctx.refresh());
    return backup;
  };

  // hub.policy, as a phone's session starts and when backup changes: whether the phone watches its library.
  ctx.hooks.provide('hubBackup', () => { const b = load(false); return !!(b && b.wanted); });
  link.on('client', (c) => { if (!isPhone(c)) return; said = null; load(false); });
  link.on('closed', (c) => { if (!isPhone(c)) return; said = null; if (backup) backup.stop(); });
  const on = (t, fn) => link.on(`t:${t}`, (m, c) => isPhone(c) && fn(m));
  on(T.HUB_STATE, (m) => {
    said = { media: { backup: !!(m.media && m.media.backup) } };
    if (backup) backup.kick(true); // the phone says what it can: a pass, if backup is on
  });
  // Its answers: for it only, never the window's.
  for (const t of [T.MEDIA_INDEX, T.MEDIA_HAS, T.MEDIA_BACKUP, T.MEDIA_CHANGED]) on(t, (m) => backup && S.get().media && backup.onAnswer(m));
  if (hub.phone && load(false)) backup.kick(true); // turned on with a phone there

  ctx.onStop(() => {
    stopped = true;
    g.stop();
    if (backup) backup.shutdown(); // whatever waits gives up, the list saved
    backup = null;
    hub.policy(); // the hook's gone: the phone stops watching its library
  });
  // Photos › settings: loaded false until they're opened or it's on; view null with no phone.
  ctx.state(() => ({ loaded: !!backup, view: backup ? backup.view : null }));
  // {a: 'load'} when they open, then photo-backup.js's act: {a: 'set', on?, videos?, deletes?, albums?} | folder | default | show | now
  ctx.handle('act', (r) => {
    const b = load(true);
    if (!b) return;
    if (!r || r.a === 'load') return ctx.refresh();
    return b.act(r);
  });
};
