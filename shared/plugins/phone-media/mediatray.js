// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio › Media icon in the tray (settings.audio.mediaTray, Windows and Linux, off at first): a second
// tray icon, beside TwinDesk's own, for what plays on the phone (./nowplaying.js; the Phone media plugin's). It is there
// only while something plays (or was paused a moment ago): its picture says Play or Pause, pointing
// at it names the song, a click plays or pauses, and its menu has Previous, Play/Pause and Next.
//   const m = createMediaTray({ electron: {Tray, Menu, nativeImage, nativeTheme}, nowPlaying, getEnabled, t })
//   m.update()   after a change of the setting or of what plays;  m.destroy();  m.close(): gone, and nativeTheme let go
'use strict';

// A 16 × 16 (scale 1) or 32 × 32 (scale 2) glyph, BGRA as nativeImage.createFromBitmap takes it.
// kind 'play': a triangle; 'pause': two bars. light: white (a dark taskbar), else near black.
function glyph(kind, scale, light) {
  const n = 16 * scale;
  const buf = Buffer.alloc(n * n * 4);
  const c = light ? 255 : 32;
  const put = (x, y) => { const i = (y * n + x) * 4; buf[i] = c; buf[i + 1] = c; buf[i + 2] = c; buf[i + 3] = 255; };
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const fx = (x + 0.5) / scale, fy = (y + 0.5) / scale; // in 16 × 16 units
      if (kind === 'pause') {
        if (fy >= 3 && fy <= 13 && ((fx >= 4 && fx <= 7) || (fx >= 9 && fx <= 12))) put(x, y);
      } else if (fx >= 4 && fx <= 13 && Math.abs(fy - 8) <= (13 - fx) * (5 / 9) + 0.01) {
        put(x, y); // pointing right, its tip at (13, 8)
      }
    }
  }
  return buf;
}

// What the tray shows for the phone's now-playing view, or null for no icon.
function stateOf(view) {
  const now = view && view.now;
  if (!now) return null;
  const title = String(now.title || '').slice(0, 80);
  const artist = String(now.artist || '').slice(0, 60);
  return {
    playing: !!now.playing,
    tip: [title, artist].filter(Boolean).join(' — ') || String(now.appName || now.app || '').slice(0, 60),
    next: now.next !== false,
    prev: now.prev !== false,
  };
}

function createMediaTray({ electron, nowPlaying, getEnabled, t = (s) => s }) {
  const { Tray, Menu, nativeImage, nativeTheme } = electron;
  let tray = null;
  let shown = '';

  const image = (kind) => {
    const light = !nativeTheme || nativeTheme.shouldUseDarkColors !== false;
    const img = nativeImage.createFromBitmap(glyph(kind, 1, light), { width: 16, height: 16, scaleFactor: 1 });
    try { img.addRepresentation({ scaleFactor: 2, width: 32, height: 32, buffer: glyph(kind, 2, light) }); } catch (_) { /* scale 1 only */ }
    return img;
  };
  const ctl = (a) => { try { const np = nowPlaying(); if (np) np.control(a); } catch (_) { /* gone */ } };

  function update() {
    const np = nowPlaying();
    const st = getEnabled() && np ? stateOf(np.view) : null;
    if (!st) return destroy();
    const key = JSON.stringify([st, nativeTheme && nativeTheme.shouldUseDarkColors]);
    if (key === shown && tray) return;
    shown = key;
    const kind = st.playing ? 'pause' : 'play'; // the button it is
    if (!tray) {
      tray = new Tray(image(kind));
      tray.on('click', () => ctl('toggle'));
    } else {
      tray.setImage(image(kind));
    }
    tray.setToolTip(st.tip || t('Phone media'));
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: st.tip || t('Phone media'), enabled: false },
      { type: 'separator' },
      { label: t('Previous'), enabled: st.prev, click: () => ctl('prev') },
      { label: st.playing ? t('Pause') : t('Play'), click: () => ctl('toggle') },
      { label: t('Next'), enabled: st.next, click: () => ctl('next') },
    ]));
  }

  function destroy() {
    shown = '';
    if (!tray) return;
    try { tray.destroy(); } catch (_) { /* gone */ }
    tray = null;
  }

  const themed = () => { shown = ''; update(); };
  if (nativeTheme && typeof nativeTheme.on === 'function') nativeTheme.on('updated', themed);
  // The plugin turned off: nothing of it left on Electron's nativeTheme.
  const close = () => {
    destroy();
    if (nativeTheme && typeof nativeTheme.removeListener === 'function') nativeTheme.removeListener('updated', themed);
  };
  return { update, destroy, close, get shown() { return !!tray; } };
}

module.exports = { createMediaTray, glyph, stateOf };
