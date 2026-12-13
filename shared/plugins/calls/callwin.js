// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The small window for a phone call (the Calls plugin, ./main.js): who's calling with Answer and Decline, then the
// time, Mute, End and where the sound is. Made when a call starts and closed a moment after it ends; never made
// while Calls is off (the plugin isn't even loaded then).
//   const w = callWin({electron, view() → {call, ended, muted, audio, phone}, act(r), open(tab), corner, language()})
//   w.update()    a call started, changed or ended, or its view changed
//   w.close()     now
//   w.dispose()   closed, and its window messages let go (the plugin turned off)
'use strict';

const path = require('path');

const W = 360;
const H = 124;

function callWin({ electron, view, act, open, corner = 'top', language = () => 'en' }) {
  const { BrowserWindow, ipcMain, screen, nativeTheme } = electron;
  let win = null;
  let closeTimer = null;
  const send = () => { if (win && !win.isDestroyed()) win.webContents.send('callpop:state', view()); };

  // Its window's messages, only while the plugin runs.
  const onAct = (_e, r) => act(r);
  const onOpen = () => open('calls');
  const onClose = () => close();
  ipcMain.on('callpop:act', onAct);
  ipcMain.on('callpop:open', onOpen);
  ipcMain.on('callpop:close', onClose);
  ipcMain.handle('callpop:state', () => view());

  // Where it goes: the corner notifications use (top right on a Mac and Linux, bottom right on Windows).
  function place() {
    const a = screen.getPrimaryDisplay().workArea;
    const m = 12;
    return { x: a.x + a.width - W - m, y: corner === 'bottom' ? a.y + a.height - H - m : a.y + m };
  }

  function make() {
    win = new BrowserWindow({
      ...place(), width: W, height: H, show: false, frame: false, resizable: false, minimizable: false, maximizable: false,
      fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, focusable: true, title: 'Call',
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#2a2a2c' : '#ffffff',
      webPreferences: { preload: path.join(__dirname, 'preload-callpop.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.setAlwaysOnTop(true, 'pop-up-menu');
    if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.loadFile(path.join(__dirname, 'callpop.html'), { query: { language: language() || 'en' } });
    win.once('ready-to-show', () => win && !win.isDestroyed() && win.showInactive()); // never takes the keyboard from what you're typing in
    win.on('closed', () => { win = null; });
  }

  function close() {
    clearTimeout(closeTimer);
    closeTimer = null;
    if (win && !win.isDestroyed()) win.close();
    win = null;
  }

  function update() {
    const v = view();
    if (v.call) {
      clearTimeout(closeTimer);
      closeTimer = null;
      if (!win || win.isDestroyed()) make();
    } else if (win && !win.isDestroyed() && !closeTimer) {
      closeTimer = setTimeout(close, v.ended && v.ended.missed ? 6000 : 2000); // "Missed call" stays a little longer
    } else if (!win) {
      return;
    }
    send();
  }

  function dispose() {
    close();
    ipcMain.removeListener('callpop:act', onAct);
    ipcMain.removeListener('callpop:open', onOpen);
    ipcMain.removeListener('callpop:close', onClose);
    ipcMain.removeHandler('callpop:state');
  }

  return { update, close, dispose, send };
}

module.exports = { callWin };
