// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share by QR code in the app (shared/qrshare.js): its own small window (shared/qrshare.html), opened
// from File Sharing's Share by QR code… and from the right-click Send menus (Finder, Explorer, the Linux
// file managers, the Multi-device "Send … to" picker) with what was picked there already shared. One
// ipc channel, 'qrShare', the same on Mac, Windows and Linux, one-to-one and Multi-device.
//   const qr = installQrShare({win: () => main window, saveDir, addresses: () => ['192.168.1.4'], name: () => 'My PC'});
//   qr.open(paths?)   // the window, sharing paths (files and folders) when given
'use strict';

const fs = require('fs');
const path = require('path');
const { QrShare } = require('./qrshare.js');
const P = require('./protocol.js');

let installed = null;

function installQrShare({ win, saveDir, addresses, name, onReceived = () => {} }) {
  const { ipcMain, dialog, shell, BrowserWindow } = require('electron');
  if (installed) { installed.q.stop(true); ipcMain.removeHandler('qrShare'); }
  let qrWin = null;
  const push = () => { if (qrWin && !qrWin.isDestroyed()) qrWin.webContents.send('qrShare-view', q.view()); };
  const q = new QrShare({ saveDir, onReceived, onChange: push, port: P.QR_SHARE_PORT });
  const parent = () => (qrWin && !qrWin.isDestroyed() ? qrWin : (() => { const w = win && win(); return w && !w.isDestroyed() ? w : undefined; })());

  function window() {
    if (qrWin && !qrWin.isDestroyed()) { if (qrWin.isMinimized()) qrWin.restore(); qrWin.show(); qrWin.focus(); return qrWin; }
    qrWin = new BrowserWindow({
      width: 380, height: 560, minWidth: 340, minHeight: 460, show: false, title: 'Share by QR code',
      fullscreenable: false, maximizable: false, autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'preload-qrshare.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    qrWin.setMenuBarVisibility(false);
    qrWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    qrWin.webContents.on('will-navigate', (e) => e.preventDefault());
    qrWin.loadFile(path.join(__dirname, 'qrshare.html'));
    qrWin.once('ready-to-show', () => qrWin && qrWin.show());
    qrWin.on('closed', () => { qrWin = null; });
    return qrWin;
  }

  // paths: files and folders from a right-click menu: the files, or one folder as a ZIP (a folder with
  // files beside it: its files go one by one, the folder's own items too would make a second ZIP).
  async function open(paths) {
    const list = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && path.isAbsolute(p));
    if (list.length) {
      const dirs = list.filter((p) => { try { return fs.lstatSync(p).isDirectory(); } catch (_) { return false; } });
      const files = list.filter((p) => !dirs.includes(p));
      await q.start({ files, folder: dirs[0] || '', addresses: addresses(), from: name() });
    }
    window();
    push();
  }

  ipcMain.handle('qrShare', async (_e, r) => {
    const op = r && typeof r === 'object' ? r.op : '';
    if (op === 'window') { await open(Array.isArray(r.files) ? r.files : []); return q.view(); }
    if (op === 'pickFiles') {
      const res = await dialog.showOpenDialog(parent(), { properties: ['openFile', 'multiSelections'] });
      return { files: res.canceled ? [] : res.filePaths };
    }
    if (op === 'pickFolder') {
      const res = await dialog.showOpenDialog(parent(), { properties: ['openDirectory'] });
      return { folder: res.canceled ? '' : res.filePaths[0] || '' };
    }
    if (op === 'start') {
      const files = Array.isArray(r.files) ? r.files.filter((f) => typeof f === 'string' && path.isAbsolute(f)) : [];
      return q.start({ files, folder: typeof r.folder === 'string' ? r.folder : '', text: typeof r.text === 'string' ? r.text : '', upload: !!r.upload, addresses: addresses(), from: name() });
    }
    if (op === 'stop') { q.stop(); return q.view(); }
    if (op === 'openReceived') { const d = saveDir(); if (d) shell.openPath(d); return q.view(); }
    return q.view();
  });
  installed = { q, open };
  if (waiting.length) flush();
  return installed;
}

// A right-click menu's paths, one call per item (Finder's Quick Action opens a link for each): those that
// come together are shared together; before the app has installed it, they wait for it.
let waiting = [];
let timer = null;
function flush() {
  timer = null;
  if (!installed) return;
  const paths = waiting.splice(0);
  if (paths.length) installed.open(paths);
}
function queue(paths) {
  for (const p of [].concat(paths)) if (typeof p === 'string' && path.isAbsolute(p) && waiting.length < 1000) waiting.push(p);
  clearTimeout(timer);
  timer = setTimeout(flush, 400);
}

module.exports = { installQrShare, queue };
