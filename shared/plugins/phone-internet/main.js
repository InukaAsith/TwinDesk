// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone internet (docs/plugins-proposal.md, 2.1, Wave 4: the Phone hub's first piece): Internet over USB (./tether.js
// with ./tetherrelay.js: the phone on the cable uses this computer's internet) and the phone's internet here
// (./phonenet.js: this computer's connections through the phone, its system proxy set while it's on), as a bundled
// plugin; both were made by shared/phonehub.js. Their tether.* and phonenet.* messages stay as they are.
// Their switches stay the app's (settings.hub: tether, phoneNet, next to Calls' and Messages'). A phone says it can
// as its session starts (tether.state, phonenet.state {can}): turned on mid-session, they show from its next one.
// What only the app has, served by each main (ctx.app 'phoneLink'):
//   link()            the phone's session as Calls and Messages have it (one-to-one the phone link; Multi-device
//                     the one phone the Phone pages show, shared/phonehub-link.js)
//   adb()             the phone's USB debugging (Internet over USB needs it), or null
//   cableSerial(id)   the phone on this computer's cable, by its id
//   winHelper(m)      Windows: the helper's request, for the user's proxy settings
'use strict';

const path = require('path');
const P = require('../../protocol.js');
const { gate } = require('../../plugin-gate.js');

const isPhone = (c) => !!c && P.isPhoneOs(c.os);

exports.activate = async (ctx, o = {}) => {
  const app = await ctx.app.ready('phoneLink');
  const S = ctx.appSettings('hub');
  const g = gate();
  ctx.onStop(() => g.stop()); // closed even if starting fails part way (its listeners would keep the plugin in memory)
  const link = g.link(app.link());
  // What tether.js and phonenet.js read of shared/phonehub.js: its session, its phone, settings.hub, save.
  const hub = {
    server: link,
    get phone() { const c = link.current; return isPhone(c) ? c : null; },
    get settings() { return S.get(); },
    save: () => S.save(),
  };
  const { Tether } = o.Tether ? o : require('./tether.js');
  const { PhoneNet, systemProxy, runSync } = o.PhoneNet ? o : require('./phonenet.js');
  const adb = app.adb ? app.adb() : null;
  const tether = adb ? new Tether(hub, { adb, cableSerial: (id) => app.cableSerial(id) }) : null; // only with USB debugging here
  // The system proxy: Linux's GNOME settings, Windows' through the helper; the Mac sets it by hand (the card says how).
  const sysProxy = o.sysProxy !== undefined ? o.sysProxy
    : ctx.system.os === 'linux' ? systemProxy({ run: runSync })
      : ctx.system.os === 'win' && app.winHelper ? systemProxy({ winHelper: app.winHelper }) : null;
  const phoneNet = new PhoneNet(hub, { sysProxy, stateFile: path.join(o.dataDir || ctx.electron.app.getPath('userData'), 'phonenet-proxy.json') }); // the proxy as it was, put back after a crash too
  for (const x of [tether, phoneNet]) if (x) x.on('change', () => ctx.refresh());

  // A phone's session: each starts and stops with it, as in the Phone hub.
  const started = () => { if (tether) tether.started(); phoneNet.started(); };
  link.on('client', (c) => isPhone(c) && started());
  link.on('closed', (c) => { if (!isPhone(c)) return; if (tether) tether.stopped(); phoneNet.stopped(); });
  if (hub.phone) started();

  ctx.onStop(() => {
    g.stop();
    if (tether) tether.close(); // the relay down, the phone told it is off
    phoneNet.close(); // this computer's proxy as it was
  });
  ctx.state(() => ({ tether: tether ? tether.view : null, phoneNet: phoneNet.view }));
  ctx.handle('tether', (r) => tether && tether.act(String((r && r.a) || ''), r || {})); // Internet over USB: {a: 'set', on}
  ctx.handle('phonenet', (r) => phoneNet.act(String((r && r.a) || ''), r || {})); // the phone's internet here: {a: 'set', on}
};
