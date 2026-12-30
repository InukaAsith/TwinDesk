// TwinDesk — Main-process IPC for custom Electron titlebar (shared/titlebar-main.js).
'use strict';

let registered = false;

function registerIpc({ BrowserWindow, ipcMain }) {
  if (registered) return;
  registered = true;
  ipcMain.on('win:minimize', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (win && !win.isDestroyed()) win.minimize();
  });
  ipcMain.on('win:maximize', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win.isDestroyed()) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.on('win:close', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (win && !win.isDestroyed()) win.close();
  });
  ipcMain.handle('win:isMaximized', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    return !!(win && !win.isDestroyed() && win.isMaximized());
  });
}

function attach(win, electron) {
  registerIpc(electron);
  if (win.setMenuBarVisibility) win.setMenuBarVisibility(false);
  const send = () => {
    if (!win.isDestroyed()) win.webContents.send('win:maximized', win.isMaximized());
  };
  win.on('maximize', send);
  win.on('unmaximize', send);
}

module.exports = { attach };
