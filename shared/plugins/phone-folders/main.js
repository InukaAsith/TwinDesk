// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone folders (docs/plugins-proposal.md, 2.1, Wave 4: the Phone hub's third piece): shared folders with a phone,
// both ways (./foldershare.js: the phone's folder opened here, this computer's folder and the folders shared with
// the phone in its Files app), as a bundled plugin; shared/phonehub.js made it. Its share.* messages stay as they
// are, and so do its settings (settings.hub: shareMount, shareServe, shareFolder; the shared folders, settings.drive).
// What only the app has, served by each main (ctx.app 'phoneLink', with Phone internet and Photo backup):
//   link()        the phone's session as Calls and Messages have it
//   adb()         USB debugging, for a phone on the cable (adb forward and reverse)
//   folders()     {mounter (phonedrive.js's), serialOf(id), chooseFolder(), defaultFolder, tls(), wifi(on)}
// The shared folders changing (shared/folders-host.js) is the app's 'settings' event for 'drive': offered again.
'use strict';

const P = require('../../protocol.js');
const { gate } = require('../../plugin-gate.js');

const T = P.T;
const isPhone = (c) => !!c && P.isPhoneOs(c.os);

exports.activate = async (ctx, o = {}) => {
  const app = await ctx.app.ready('phoneLink');
  const S = ctx.appSettings('hub');
  const D = ctx.appSettings('drive');
  const g = gate();
  ctx.onStop(() => g.stop()); // closed even if starting fails part way (its listeners would keep the plugin in memory)
  const link = g.link(app.link());
  // What foldershare.js reads of shared/phonehub.js: its session, its phone, settings.hub and save, and the
  // app's settings for the folders shared with this phone (drive.folders).
  const hub = {
    server: link,
    get phone() { const c = link.current; return isPhone(c) ? c : null; },
    get settings() { return S.get(); },
    getSettings: () => ({ hub: S.get(), drive: D.get() }),
    save: () => S.save(),
  };
  const { FolderShare } = o.FolderShare ? o : require('./foldershare.js');
  const share = new FolderShare(hub, { ...app.folders(), adb: app.adb ? app.adb() : null });
  share.on('change', () => ctx.refresh());

  const on = (t, fn) => link.on(`t:${t}`, (m, c) => isPhone(c) && fn(m));
  link.on('client', (c) => isPhone(c) && share.started()); // a phone's session started, or moved: the offers again
  link.on('closed', (c) => isPhone(c) && share.stopped());
  on(T.SHARE_OFFER, (m) => { share.onOffer(m); share.host(); });
  on(T.SHARE_SET, (m) => share.act('serve', { on: !!m.serve })); // switched on the phone
  D.onChange(() => Promise.resolve(share.host()).catch(() => {})); // a folder shared with the phone, or not any more
  if (hub.phone) share.started();

  ctx.onStop(() => {
    g.stop();
    share.stop(); // the phone's folder ejected, this computer's no longer served
    if (hub.phone) link.sendToClient({ t: T.SHARE_HOST, on: false, serve: false }); // the phone hears it's gone
  });
  ctx.state(() => share.view);
  // Files › settings › Shared folders: {a: 'open'|'mount'|'unmount'|'auto'|'serve'|'choose'|'default', on?}
  ctx.handle('act', (r) => share.act(String((r && r.a) || ''), r || {}));
};
