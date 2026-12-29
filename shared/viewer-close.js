// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Close in the middle of a screen window with no picture (shared/viewer-wait.js): the same as its title bar's
// (a page's own window.close() would skip the window's close event, and with it what stops the sharing).
'use strict';

const { ipcMain, BrowserWindow } = require('electron');

if (ipcMain) ipcMain.on('viewer-close', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (win && !win.isDestroyed()) win.close();
});
