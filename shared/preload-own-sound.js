// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The hidden own-speakers window's API (shared/own-sound.js): which speakers in, the capture's frames in.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ownSound', {
  on: (fn) => ipcRenderer.on('own-sound', (_e, m) => fn(m)),
  ready: () => ipcRenderer.send('own-sound-ready'),
  pcm: (fn) => ipcRenderer.on('pcm', (_e, buf) => fn(buf)), // this computer's sound without TwinDesk's own
});
