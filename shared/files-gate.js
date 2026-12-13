// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Files plugin's switch (shared/plugins/files), as the app's file engines read it. The engines stay the app's:
// ReZume, Phone Files, Photos, Photo backup and Camera's phone photos send and take files through them too. Each
// main turns it off before it makes them (set(false)) and serves Hooks 'files' running(v), which sets it and
// applies the engines again. Off:
//   - Send files (the outbox, shared/outbox.js), Monitor 2 drops and drags out across the edge are refused;
//   - files a device sends unasked are refused (a Save the phone was asked for, ReZume's, a paste asked for and
//     Photo backup's still come: they don't read the switches);
//   - the copy/paste-files shortcuts, the File Shelf, the shared folder (offered and connected) and TwinDesk Drive
//     with its shared folders stop.
// The settings stay as they were: view(files) is what the engines read of settings.files (the Mac's too), each
// switch off while the plugin is. Nothing is written through it. The shared folder's own Share switch is never
// turned off by it (that removes the share and its account and needs an administrator to make again): smb.js only
// stops offering it and tells the other device to let go.
// On by default, so an engine made without a main (the tests) is as it always was.
'use strict';

const OFF = {
  dropToMac: false, acceptFromMac: false, edgeDrag: false, shortcuts: false, shelf: false, mountMac: false, // Windows, Linux
  acceptDrops: false, dragEdge: false, // the Mac
};

let on = true;

module.exports = {
  get on() { return on; },
  // → whether it changed
  set(v) {
    v = !!v;
    if (v === on) return false;
    on = v;
    return true;
  },
  view(files) { return on || !files ? files : { ...files, ...OFF }; },
};
