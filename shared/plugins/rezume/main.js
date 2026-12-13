// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume (docs/plugins-proposal.md, 2.1, Wave 4): what's in use on one device, to go on with on the other,
// as a bundled plugin (it was built into the six mains). Off until turned on, as before: nothing is looked
// at before that.
//   ./engine.js  ReZume itself; ./shelf.js where an offer shows (a notification, the taskbar, the Dock);
//   ./rzlive.js documents opened in place; ./rzpick.js the chooser; ./ui.js its page.
// Its settings stay the app's (settings.rezume, ctx.appSettings: pairs sync them, shared/rezume-settings.js).
// What only the app has is served once by each main (ctx.app 'rezume', shared/app-hooks.js):
//   link {on, send, peer(), welcome, closed}   the device ReZume is with (Multi-device: rezume-solo.js)
//   activity() → {detect(), appIcon(app), stop()}   the platform's activity.js, made when ReZume starts
//   watch?() → {start, stop}                    the Mac's frontWatch
//   openPhoneApp(pkg, name), phone() → {bridge, apps} | null
//   files {send(path, batch) → bool, expect(batch, dir)}
//   live? {tls(), mounter, wifi(kind) → Promise<bool>}   documents opened in place
//   window? {canSend(), send(app), accept(on), stop(app)}   app windows between two computers
//   peerName(), shelf {appIcon?, appId?, badge?, dock?}, solo? {blocked(), view(), choose(id)} (Multi-device)
// The HUD is the app's too (ctx.app 'hud'); a document ReZume took is kept from the receivers' offer
// (ctx.hooks fileReceived); its tray items go in TwinDesk's tray (ctx.tray).
'use strict';

const path = require('path');
const P = require('../../protocol.js');
const { gate } = require('../../plugin-gate.js');

// The phone through wireless debugging: its app in front, and a tab opened there at once.
function phoneAdb(b) {
  if (!b || b.state !== 'ready' || !b.serial) return null;
  return {
    ready: true,
    front: async () => {
      const r = await b.adb.shell(b.serial, 'dumpsys activity activities | grep -m 1 -E "topResumedActivity|mResumedActivity"', { timeout: 4000 });
      const m = /\s([\w.]+)\/[\w.$]+/.exec(r.out || '');
      return m ? m[1] : '';
    },
    openUrl: (u) => b.adb.shell(b.serial, `am start -a android.intent.action.VIEW -d '${String(u).replace(/'/g, "'\\''")}'`, { timeout: 6000 }),
  };
}

// Documents opened in place: shared with the session's certificate, mounted as the phone drive is.
function liveDocs(live) {
  const { LiveShare } = require('./rzlive.js');
  const ls = new LiveShare({ tls: live.tls, mounter: live.mounter });
  return {
    share: (p) => ls.share(p),
    mount: async (info) => {
      if (live.wifi && !(await live.wifi('folder'))) throw new Error('The other computer could not be reached over Wi-Fi');
      return ls.mount(info);
    },
    stop: () => ls.stop(),
    shutdown: () => ls.shutdown(),
  };
}

const OFF = { t: P.T.RZ_POLICY, on: false, web: false, docs: false, apps: false, push: false };

// A module switched off in General › Modules: the plugin stays off. Its settings stay the app's.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('rezume') ? { $enabled: false } : {});

exports.activate = async (ctx, o = {}) => {
  const app = await ctx.app.ready('rezume'); // each main serves it after the plugins start
  const S = ctx.appSettings('rezume');
  const { shell, app: eapp } = ctx.electron;
  let rz = null;
  let shelf = null;
  let act = null;
  let stopped = false;

  // The app's link outlives this: what it hears goes through a gate, closed (and let go of) when this stops.
  const g = gate();
  ctx.onStop(() => g.stop());
  const link = g.link(app.link);
  // Off here (not loaded): the other side's policy is still answered, so it shows ReZume as off here,
  // not missing, and offers nothing.
  link.on(P.T.RZ_POLICY, () => { if (!rz && app.link.peer()) app.link.send(OFF); });

  // Loaded only once it's turned on: until then nothing of ReZume is (shared/test/lazy-features.js).
  function loadNow() {
    const Engine = o.engine || require('./engine.js').ReZume;
    const Shelf = o.shelf || require('./shelf.js').ReZumeShelf;
    act = app.activity();
    rz = new Engine({
      link,
      cfg: () => S.get(),
      save: () => S.save(),
      detect: () => act.detect(),
      appIcon: (a) => act.appIcon(a),
      ...(app.watch ? { watch: app.watch() } : {}),
      open: { url: (u) => shell.openExternal(u), file: (f) => shell.openPath(f), phoneApp: (pkg, n) => app.openPhoneApp(pkg, n) },
      sendFile: (f, batch) => !!app.files.send(f, batch),
      expectFile: (batch, dir) => app.files.expect(batch, dir),
      cacheDir: path.join(eapp.getPath('temp'), 'TwinDesk ReZume'),
      live: app.live ? liveDocs(app.live) : null,
      pick: (x, ways) => require('./rzpick.js').pick(x, ways, { peer: app.peerName(), language: ctx.system.language() }),
      adb: () => { const ph = app.phone(); return phoneAdb(ph && ph.bridge); },
      phoneApps: () => { const ph = app.phone(); return (ph && ph.apps) || []; },
      window: app.window || null,
    });
    rz.on('change', () => ctx.refresh());
    rz.on('opened', (x) => {
      const hud = ctx.app.service('hud');
      if (hud) hud.show('home', { key: x.how === 'sent' ? 'Sent to {name}: {title}' : 'From {name}: {title}', vars: { name: app.peerName(), title: x.title } });
    });
    shelf = new Shelf({ rezume: rz, cfg: () => S.get(), peerName: () => app.peerName(), ...(app.shelf || {}) });
    rz.apply();
  }
  // Loaded the first time it's turned on.
  const load = () => {
    if (rz || stopped || !S.get().on) return;
    try { loadNow(); } catch (e) { ctx.log(`couldn’t start: ${(e && e.stack) || e}`); rz = null; }
  };
  const apply = () => (rz ? rz.apply() : load());
  load();
  S.onChange(apply); // a pair's sync, a pair switch
  ctx.onStop(() => {
    stopped = true;
    if (shelf) shelf.shutdown();
    if (rz) rz.shutdown();
    if (act && act.stop) act.stop();
  });

  // Its page.
  ctx.state(() => ({
    ...(rz ? rz.view : { ...S.get(), connected: false }),
    ...(app.solo ? { mesh: app.solo.blocked(), meshWith: app.solo.view() } : {}),
  }));
  ctx.handle('set', (m) => {
    if (!m || typeof m !== 'object') return false;
    S.set(require('../../rezume-settings.js').normalize({ ...S.get(), ...m }));
    apply();
    return true;
  });
  ctx.handle('do', (m) => {
    if (!m || typeof m !== 'object') return;
    if (m.a === 'with' && app.solo) return void app.solo.choose(typeof m.id === 'string' ? m.id.slice(0, 64) : ''); // Multi-device: the device ReZume is with
    if (!rz) return;
    if (m.a === 'take') rz.take();
    else if (m.a === 'dismiss') rz.dismiss();
    else if (m.a === 'push') rz.push();
    // ReZume › Allowed apps: one app let through or not, or forgotten (no app: the whole list).
    else if (m.a === 'allow' && typeof m.app === 'string') rz.allow(m.list, m.app, m.on === true);
    else if (m.a === 'forget') rz.forget(m.list, typeof m.app === 'string' ? m.app : '');
  });

  // A document taken here: it opens, not offered to the receivers.
  ctx.hooks.provide('fileReceived', (b) => !!(rz && rz.received(b)));

  // The tray's items: Continue the other side's, Send ours there.
  ctx.tray.items(() => {
    const h = rz && S.get().tray ? rz.view : null;
    if (!h || !h.connected) return [];
    const cut = (t) => (t.length > 48 ? t.slice(0, 47) + '…' : t);
    const name = app.peerName();
    const items = [];
    if (h.incoming) items.push({ label: ctx.t('Continue {title} from {name}', { title: cut(h.incoming.title || h.incoming.name || h.incoming.appName), name }), click: () => rz.take() });
    if (h.last && h.send) items.push({ label: ctx.t('Send {title} to {name}', { title: cut(h.last.title), name }), click: () => rz.push() });
    return items;
  });
};

exports.phoneAdb = phoneAdb;
