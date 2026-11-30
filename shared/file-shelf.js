// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Shelf (Mac, Windows and Linux, one-to-one and Multi-device): a small window with the last
// files received, to drag into another app or show in the file manager. Loaded only when opened
// (tray menu or Files › Recent), and not at all while General › Modules › Files is off.
// The window only gets opaque ids, never paths; each drag or reveal checks the file is still the
// one received (realpath, no symlinks, same identity) and that the request is from its own frame.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { BrowserWindow, ipcMain, nativeImage, nativeTheme, screen, shell } = require('electron');
const MAC = process.platform === 'darwin';

const shelves = new Map();
let wired = false;
const LIMIT = 8;

const WIN = process.platform === 'win32';
// The path as given is the real one (no symlink or junction on the way). Windows: case doesn't matter.
const isReal = (file) => { const r = fs.realpathSync.native(file); return WIN ? r.toLowerCase() === file.toLowerCase() : r === file; };

function fileIdentity(file) {
  try {
    if (typeof file !== 'string' || !path.isAbsolute(file) || !isReal(file)) return null;
    const stat = fs.lstatSync(file);
    if (!stat.isFile() && !stat.isDirectory()) return null;
    return { dev: stat.dev, ino: stat.ino, birthtimeMs: stat.birthtimeMs, size: stat.size, mtime: stat.mtimeMs, folder: stat.isDirectory() };
  } catch { return null; }
}

function same(a, b) {
  return !!a && !!b && a.dev === b.dev && a.ino === b.ino && a.birthtimeMs === b.birthtimeMs && a.size === b.size && a.mtime === b.mtime && a.folder === b.folder;
}

function owner(event) {
  const shelf = shelves.get(event.sender.id);
  return shelf && shelf.win && !shelf.win.isDestroyed() && event.sender === shelf.win.webContents &&
    event.senderFrame === shelf.win.webContents.mainFrame ? shelf : null;
}

function wire() {
  if (wired) return;
  wired = true;
  ipcMain.handle('file-shelf:read', (event) => owner(event)?._read() || null);
  ipcMain.on('file-shelf:close', (event) => owner(event)?.win.close());
  ipcMain.on('file-shelf:reveal', (event, id) => {
    const shelf = owner(event), item = shelf?._item(id);
    if (item) shell.showItemInFolder(item.path);
  });
  ipcMain.on('file-shelf:drag', (event, id) => {
    const shelf = owner(event), item = shelf?._item(id);
    if (!item) return;
    const icon = nativeImage.createFromPath(shelf.icon).resize({ width: 48, height: 48 });
    if (icon.isEmpty()) return;
    try { event.sender.startDrag({ file: item.path, icon }); } catch { /* The native drag may already have ended. */ }
  });
}

class FileShelf {
  // recent() → the received files, newest first ({path, ok}); drop: the Mac's Drop (its .recent and
  // 'change'). Without a 'change' event the app calls refresh() when its state changes (cheap while
  // the window is closed). icon: the picture under the pointer while dragging.
  constructor({ drop, recent, icon, t = (key) => key }) {
    this.drop = drop && typeof drop.on === 'function' ? drop : null;
    this.recent = recent || (() => (drop && drop.recent) || []);
    this.icon = icon || path.join(__dirname, '..', MAC ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux', 'assets', 'sidebar-icon@2x.png');
    this.t = t;
    this.win = null;
    this.items = new Map();
    this.onChange = () => this._publish();
    this.closed = false;
    this.lastSent = '';
    wire();
  }

  _candidates() {
    return (this.recent() || []).slice(0, 40).filter(item => item && item.ok && typeof item.path === 'string');
  }

  _identify(source) { return fileIdentity(source.path); }

  _sources() {
    const seen = new Set(), found = [];
    for (const source of this._candidates()) {
      if (found.length >= LIMIT) break;
      if (seen.has(source.path)) continue;
      const identity = this._identify(source);
      if (!identity) continue;
      seen.add(source.path);
      found.push({ path: source.path, name: path.basename(source.path), kind: identity.folder ? 'folder' : 'file', identity });
    }
    return found;
  }

  _snapshot() {
    const previous = this.items;
    this.items = new Map();
    const items = this._sources().map(source => {
      const old = [...previous.values()].find(item => item.path === source.path && item.kind === source.kind && same(item.identity, source.identity));
      const item = { ...source, id: old?.id || randomUUID() };
      this.items.set(item.id, item);
      return { id: item.id, name: item.name, size: item.identity.folder ? null : item.identity.size,
        kind: item.kind,
        ...(item.kind === 'folder' ? { detail: this.t('Folder') } : {}),
        extension: item.identity.folder ? '' : path.extname(item.name).slice(1, 9).toUpperCase() };
    });
    return { title: this.t('File Shelf'), empty: this.t('Nothing received'), drag: this.t('Drag a file into another app'),
      reveal: this.t(MAC ? 'Show in Finder' : WIN ? 'Show in Explorer' : 'Show in folder'), close: this.t('Close'), items };
  }

  _item(id) {
    if (typeof id !== 'string') return null;
    const item = this.items.get(id);
    if (!item || !same(item.identity, fileIdentity(item.path))) { this._publish(); return null; }
    // Recent may have been cleared since the sheet was drawn.
    const current = this._sources().some(source => source.path === item.path && source.kind === item.kind && same(source.identity, item.identity));
    if (!current) this._publish();
    return current ? item : null;
  }

  _read() {
    const state = this._snapshot();
    this.lastSent = JSON.stringify(state);
    return state;
  }

  _publish() {
    if (!this.win || this.win.isDestroyed()) return;
    const state = this._snapshot();
    const key = JSON.stringify(state);
    if (key === this.lastSent) return;
    this.lastSent = key;
    this.win.webContents.send('file-shelf:state', state);
  }

  refresh() { this._publish(); }

  show() {
    if (this.closed) return;
    if (this.win && !this.win.isDestroyed()) {
      this._publish();
      this.win.show();
      return this.win.focus();
    }
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const width = Math.min(420, area.width), height = Math.min(560, area.height);
    const win = new BrowserWindow({
      x: Math.round(area.x + area.width - width - Math.min(16, area.width - width)),
      y: Math.round(area.y + Math.min(16, area.height - height)), width, height,
      show: false, title: this.t('File Shelf'), resizable: false, minimizable: false, maximizable: false,
      fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, autoHideMenuBar: true,
      backgroundColor: nativeTheme?.shouldUseDarkColors === false ? '#f5f5f7' : '#202124', ...(MAC ? { titleBarStyle: 'hiddenInset' } : {}),
      webPreferences: { preload: path.join(__dirname, 'preload-file-shelf.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    this.win = win;
    this.lastSent = '';
    const contentsId = win.webContents.id;
    shelves.set(contentsId, this);
    this.drop?.on('change', this.onChange);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.once('ready-to-show', () => { if (this.win === win && !win.isDestroyed()) win.show(); });
    win.once('closed', () => {
      shelves.delete(contentsId);
      this.drop?.removeListener('change', this.onChange);
      if (this.win === win) this.win = null;
      this.items.clear();
    });
    win.loadFile(path.join(__dirname, 'file-shelf.html')).catch(() => { if (!win.isDestroyed()) win.close(); });
  }

  shutdown() {
    this.closed = true;
    this.items.clear();
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
  }
}

module.exports = { FileShelf };
