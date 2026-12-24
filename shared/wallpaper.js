// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's desktop picture, small, for Home's This computer card (shared/ui-home.js). Main process
// only: the window asks with ipcRenderer.invoke('wallpaper') and gets a JPEG data: URL, or '' when there's
// no picture to read (a dynamic or aerial wallpaper, a solid colour, a desktop that doesn't say).
//   Mac: System Events' picture of the current desktop; Windows: the registry's Wallpaper (or the
//   transcoded copy Windows keeps); Linux: GNOME's or KDE's picture-uri.
'use strict';

const { ipcMain, nativeImage } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const run = (cmd, args) => new Promise((res) => execFile(cmd, args, { timeout: 4000, windowsHide: true }, (e, out) => res(e ? '' : String(out || '').trim())));

async function where() {
  if (process.platform === 'darwin') return run('osascript', ['-e', 'tell application "System Events" to get picture of current desktop']);
  if (process.platform === 'win32') {
    const out = await run('reg', ['query', 'HKCU\\Control Panel\\Desktop', '/v', 'Wallpaper']);
    const m = /Wallpaper\s+REG_SZ\s+(.+)$/m.exec(out);
    const p = m && m[1].trim();
    if (p && fs.existsSync(p)) return p;
    return path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Themes', 'TranscodedWallpaper');
  }
  for (const key of ['picture-uri-dark', 'picture-uri']) {
    const v = (await run('gsettings', ['get', 'org.gnome.desktop.background', key])).replace(/^'|'$/g, '');
    if (v.startsWith('file://')) return decodeURIComponent(v.slice(7));
  }
  const kde = path.join(os.homedir(), '.config', 'plasma-org.kde.plasma.desktop-appletsrc');
  try { const m = /^Image=(?:file:\/\/)?(.+)$/m.exec(fs.readFileSync(kde, 'utf8')); if (m) return m[1].trim(); } catch (_) { /* not KDE */ }
  return '';
}

let cache = null; // { at, url }: read again after a minute at most
async function thumb() {
  if (cache && Date.now() - cache.at < 60000) return cache.url;
  let url = '';
  try {
    const p = await where();
    if (p && fs.existsSync(p) && fs.statSync(p).isFile()) {
      let img = null;
      try { img = await nativeImage.createThumbnailFromPath(p, { width: 480, height: 300 }); } catch (_) { img = null; } // Mac and Windows: HEIC too
      if (!img || img.isEmpty()) img = nativeImage.createFromPath(p);
      if (img && !img.isEmpty()) {
        const s = img.getSize();
        const small = s.width > 480 ? img.resize({ width: 480, quality: 'good' }) : img;
        url = 'data:image/jpeg;base64,' + small.toJPEG(78).toString('base64');
      }
    }
  } catch (_) { url = ''; }
  cache = { at: Date.now(), url };
  return url;
}

let done = false;
function install() {
  if (done) return;
  done = true;
  ipcMain.handle('wallpaper', () => thumb());
}

module.exports = { install, thumb };
