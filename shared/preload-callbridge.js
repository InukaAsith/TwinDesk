// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The hidden call sound window's API (shared/callbridge.js).
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bridge', {
  on: (fn) => ipcRenderer.on('callbridge', (_e, m) => fn(m)),
  state: (s) => ipcRenderer.send('callbridge-state', s),
});
