// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The setup window (shared/welcome.html, shared/welcome-page.js): its own window, like the File Shelf.
// First start: all your devices (the intro, shared/ui-intro.js), the language, what each kind of device
// does, one device or several (Multi-device), connecting one, then the guided tour in the main window
// (shared/ui-tour.js). After an update: the intro only. Mac, Windows and Linux, one-to-one and Multi-device.
//
// A new language or Multi-device restarts TwinDesk: where the setup was is kept in welcome.json (userData)
// and the window opens there again when TwinDesk is back.
//   installWelcome({win: () => main window, icon: '/…/assets/sidebar-icon@4x.png', language: () => saved language, multi: () => bool})
'use strict';

const fs = require('fs');
const path = require('path');

const FILE = 'welcome.json';
const KINDS = ['android', 'ios', 'computer', 'tv', 'web'];
const TABS = ['connection', 'iossign', 'web', 'multi'];

let installed = null;

function installWelcome({ win, icon, language = () => '', multi = () => false }) {
  const { app, ipcMain, BrowserWindow, nativeTheme } = require('electron');
  if (installed) ipcMain.removeHandler('welcome');
  const file = () => path.join(app.getPath('userData'), FILE);
  const read = () => { try { return JSON.parse(fs.readFileSync(file(), 'utf8')) || {}; } catch (_) { return {}; } };
  const write = (o) => { try { fs.writeFileSync(file(), JSON.stringify({ ...read(), ...o })); } catch (_) { /* this time only */ } };
  let w = null;
  let quitting = false;
  app.on('before-quit', () => { quitting = true; }); // a restart for a language or Multi-device: the setup comes back
  const main = () => { const m = win && win(); return m && !m.isDestroyed() ? m : null; };
  const iconUrl = (() => { let u = null; return () => { if (u === null) { try { u = 'data:image/png;base64,' + fs.readFileSync(icon).toString('base64'); } catch (_) { u = ''; } } return u; }; })();
  const resolved = () => require('./i18n.js').resolveLanguage(language(), app.getLocale());

  function open(mode) {
    write({ open: true, mode: mode === 'intro' ? 'intro' : 'setup' });
    if (w && !w.isDestroyed()) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); return w; }
    w = new BrowserWindow({
      width: 980, height: 690, minWidth: 820, minHeight: 600, show: false, title: 'TwinDesk',
      backgroundColor: '#05060a', fullscreenable: false, autoHideMenuBar: true,
      ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 16 } } : {}),
      webPreferences: { preload: path.join(__dirname, 'preload-welcome.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    w.setMenuBarVisibility(false);
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', (e) => e.preventDefault());
    w.loadFile(path.join(__dirname, 'welcome.html'), { query: { language: resolved() } });
    w.once('ready-to-show', () => w && w.show());
    // Closed by its own button or the window's: set up later. Closed by a restart: back after it.
    w.on('closed', () => { w = null; if (!quitting) write({ open: false }); });
    return w;
  }

  ipcMain.handle('welcome', (e, r) => {
    const op = r && typeof r === 'object' ? r.op : '';
    const fromSetup = w && !w.isDestroyed() && e.sender === w.webContents;
    if (op === 'open') { open(r.mode); return true; } // the main window (shared/ui-tour.js)
    if (!fromSetup) return null;
    if (op === 'init') {
      const s = read();
      return { mode: s.mode === 'intro' ? 'intro' : 'setup', step: Number.isInteger(s.step) ? s.step : 0, kind: KINDS.includes(s.kind) ? s.kind : 'android',
        many: typeof s.many === 'boolean' ? s.many : null, later: s.later === true, multi: !!multi(), icon: iconUrl(), platform: process.platform,
        language: resolved(), dark: nativeTheme.shouldUseDarkColors };
    }
    if (op === 'save') { // where it is, for a restart half way
      const v = r.value && typeof r.value === 'object' ? r.value : {};
      write({ step: Number.isInteger(v.step) ? Math.max(0, Math.min(9, v.step)) : 0, kind: KINDS.includes(v.kind) ? v.kind : 'android',
        many: typeof v.many === 'boolean' ? v.many : null, later: v.later === true });
      return true;
    }
    if (op === 'go') { // a page in the main window (the Connection page, TwinDesk iPhone…), the setup stays open beside it
      const m = main();
      if (m && TABS.includes(r.tab)) { if (m.isMinimized()) m.restore(); m.show(); m.webContents.send('go', r.tab); }
      return true;
    }
    if (op === 'language') { // the language changed without a restart: this window reads it again
      if (w) w.loadFile(path.join(__dirname, 'welcome.html'), { query: { language: resolved() } });
      return true;
    }
    if (op === 'done' || op === 'tour') {
      write({ open: false, step: 0, later: false });
      const m = main();
      if (m) {
        if (m.isMinimized()) m.restore();
        m.show(); m.focus();
        if (op === 'tour') m.webContents.executeJavaScript('window.Tour && window.Tour.start()').catch(() => {});
      }
      if (w && !w.isDestroyed()) w.close();
      return true;
    }
    return null;
  });

  // TwinDesk restarted half way through (a new language, Multi-device): the setup again, where it was.
  if (read().open === true) {
    let tries = 0;
    const later = () => { const m = main(); if (m && !m.webContents.isLoading()) open(read().mode); else if (++tries < 60) setTimeout(later, 700); };
    setTimeout(later, 900);
  }
  installed = { open };
  return installed;
}

module.exports = { installWelcome };
