// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Camera (docs/plugins-proposal.md, 2.1, Wave 4): Camera turned on and off as a plugin, with Camera sharing merged in
// (one feature, one page): a computer's camera on another, and an iPhone's here (./camshare.js; Multi-device
// ./cam-multi.js, one per device), with its two hidden windows (camera-send, camera-view). Its cam.* messages stay
// as they are.
// What stays the app's: Camera's switch (settings.camera.on, which also stops the phone's camera), the virtual
// camera (shared/vcam.js), a phone's camera (phoneview.js) and the Camera page (shared/ui-camera.js), whose tab is
// there while the plugin runs. While it's off the app treats Camera as if its switch were off (running(false)):
// no virtual camera loaded for it, no phone's camera, the phones told. Its settings stay the app's too
// (settings.camera: on, share, shareTo, device, from), next to the virtual camera's.
// What only the app has, served by each main (ctx.app 'camera'):
//   running(v)  the plugin on or off (Camera as if its switch were)
//   on()        Camera's switch, while the plugin runs (the Camera page; the plugin hears of a change, 'settings' 'camera')
//   link        one-to-one: {on(type, fn), send, connected(), ble(), closed(fn)} (a computer or an iPhone)
//   peerName()  one-to-one: the other device's name
//   hub         Multi-device: the mesh (cam-multi.js reads its bus and sessions)
//   vcam()      loads the virtual camera, which the picture here goes to
// The page sends sharing's actions here ('do': view, close, share, device, shareTo, stop, devices).
'use strict';

const OPS = new Set(['view', 'close', 'share', 'device', 'shareTo', 'stop', 'devices']);

// General › Modules' Camera switched off before it was a plugin: it stays off.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('camera') ? { $enabled: false } : {});

exports.activate = async (ctx, o = {}) => {
  const cam = await ctx.app.ready('camera');
  // Camera itself: the app's while the plugin runs (and off again if the rest of the start fails).
  if (cam.running) { cam.running(true); ctx.onStop(() => cam.running(false)); }
  const S = ctx.appSettings('camera');
  const g = require('../../plugin-gate.js').gate(); // stopped: what it listens to on the app's link and mesh is no longer heard, nor holds it
  let leaving = false; // stopping: its last policy says nothing is shared
  const gate = g.wrap;
  const cfg = () => (leaving ? { ...S.get(), on: false } : S.get());
  let share = null;

  const load = () => {
    if (share || !cam.on()) return share;
    const { CamShare } = o.CamShare ? o : require('./camshare.js');
    if (cam.vcam) cam.vcam(); // the picture here goes to it
    const common = {
      getLanguage: () => ctx.system.language(),
      cfg,
      save: () => S.save(),
      popup: (kind, text, presentation) => { const hud = ctx.app.service('hud'); if (hud) hud.show(kind, presentation || text); },
      onChange: () => ctx.refresh(),
    };
    if (cam.hub) {
      const { CamMulti } = o.CamMulti ? o : require('./cam-multi.js');
      const hub = cam.hub;
      const gated = {
        get sessions() { return hub.sessions; },
        bus: {
          on: (t, fn) => hub.bus.on(t, gate(fn)),
          onPeer: (e, fn) => hub.bus.onPeer(e, gate(fn)),
          send: (to, m) => hub.bus.send(to, m),
          connectedIds: () => (hub.bus.connectedIds ? hub.bus.connectedIds() : []),
        },
      };
      share = new CamMulti({ hub: gated, CamShare, ...common, log: (...a) => ctx.log(a.join(' ')) });
    } else {
      const l = cam.link;
      share = new CamShare({
        link: { on: (t, fn) => l.on(t, gate(fn)), send: (m) => l.send(m), connected: () => l.connected(), ble: () => l.ble(), closed: (fn) => l.closed(gate(fn)) },
        peerName: cam.peerName, ...common,
      });
      share.sendPolicy(); // connected already: the other device hears whether it's shared
    }
    return share;
  };
  // Camera's switch: on loads it; off, what runs stops and nothing is shared (it stays loaded).
  const apply = () => {
    if (cam.on()) load();
    else if (share) { share.closeView(); share.stopSending(); share.sendPolicy(); }
    ctx.refresh();
  };
  apply();
  S.onChange(apply);
  ctx.onStop(() => {
    if (share) {
      share.closeView();
      share.stopSending();
      leaving = true;
      share.sendPolicy();
      share.dispose();
    }
    g.stop();
  });

  ctx.state(() => (share ? share.state : null));
  ctx.handle('do', async (m) => {
    if (!m || typeof m !== 'object' || !OPS.has(m.do) || !share) return;
    if (m.do === 'view') { if (typeof m.id === 'string' && share.setFrom) share.setFrom(m.id); share.view(m.show === true); } // id: the camera picked at the top; show: its window too
    else if (m.do === 'close') share.closeView();
    else if (m.do === 'share') share.setShare(m.on === true, ctx.system.os === 'mac' ? allowed : undefined);
    else if (m.do === 'device') share.setDevice(m.id);
    else if (m.do === 'shareTo' && share.setShareTo) share.setShareTo(m.to); // who may see it: 'all' or [ids]
    else if (m.do === 'stop') share.stopSending(typeof m.id === 'string' && share.setFrom ? m.id : undefined); // Multi-device: one computer viewing it, or all
    else if (m.do === 'devices') share.listDevices();
  });
  // Receive (Multi-device): whose camera shows here, picked at the top of Camera (the app's setCameraFrom
  // asks here first; it keeps settings.camera.from itself while sharing isn't loaded: an Android phone's too).
  ctx.hooks.provide('cameraFrom', (id) => { if (!share || !share.setFrom) return false; share.setFrom(id); return true; });

  // macOS asks for the camera the first time it's shared.
  async function allowed() {
    const { systemPreferences } = ctx.electron;
    const st = systemPreferences.getMediaAccessStatus('camera');
    return st === 'granted' || (st === 'not-determined' && systemPreferences.askForMediaAccess('camera'));
  }
};
