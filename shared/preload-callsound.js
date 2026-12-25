// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The hidden call sound window's API (shared/callsound.js): the call's sound in, the microphone out.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('callsound', {
  on: (fn) => ipcRenderer.on('callsound', (_e, m) => fn(m)),
  mic: (pcm) => ipcRenderer.send('callsound:mic', pcm),
  state: (s) => ipcRenderer.send('callsound:state', s),
});
