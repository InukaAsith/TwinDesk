// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share by QR code's window (shared/qrshare.html): the one channel, and the view pushed when a
// right-click Send menu starts a share while the window is open.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('qrShare', {
  call: (r) => ipcRenderer.invoke('qrShare', r),
  onView: (fn) => ipcRenderer.on('qrShare-view', (_e, v) => fn(v)),
});
