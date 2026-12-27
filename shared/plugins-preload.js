// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Plugins window (shared/plugins-window.html) to shared/plugins-app.js.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('plugins', {
  act: (a) => ipcRenderer.invoke('plugins', a),
  onShow: (fn) => ipcRenderer.on('plugins-show', (_e, id) => fn(id)),
  onView: (fn) => ipcRenderer.on('plugins', (_e, v) => fn(v)),
});
