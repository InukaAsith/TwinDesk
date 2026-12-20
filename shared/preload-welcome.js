// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The setup window (shared/welcome.html): its own channel (shared/welcome-host.js), and the few of the main
// window's own calls it makes, the same way the main window makes them: the state, the phone pairing QR
// code, Allow or Deny for a device that asks to pair, the language and Multi-device.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// The Mac's main window sends its actions; Windows and Linux invoke them. Their names differ for Allow.
const MAC = process.platform === 'darwin';
const ACTS = ['setLanguage', 'setMulti', 'pairRespond', 'respondPair'];

contextBridge.exposeInMainWorld('welcome', {
  call: (op, more) => ipcRenderer.invoke('welcome', { ...(more || {}), op }),
  state: () => ipcRenderer.invoke('getState'),
  qrPair: () => ipcRenderer.invoke('qrPair'),
  act: (name, arg) => {
    if (!ACTS.includes(name)) return Promise.resolve();
    if (MAC) { ipcRenderer.send(name, arg); return Promise.resolve(); }
    return ipcRenderer.invoke(name, arg);
  },
  allow: (yes) => (MAC ? ipcRenderer.send('pairRespond', yes === true) : ipcRenderer.invoke('respondPair', yes === true)),
});
