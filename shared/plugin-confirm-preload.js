// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The question a plugin asks (shared/plugin-confirm.html) to shared/plugin-windows.js.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('confirmer', {
  ask: () => ipcRenderer.invoke('plugin-confirm'),
  answer: (a) => ipcRenderer.send('plugin-confirm', a),
});
