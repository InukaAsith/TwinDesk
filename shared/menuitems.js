// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What File Explorer's right-click menu has of TwinDesk (Windows, General › Right-click menu): kept as
// settings.app.menu, each entry on unless it's switched off, and `on` for all of it at once.
//   send             Send to <device> (Windows 11, windows/shellmenu.js), Send to phone (the classic menu)
//   qr               Share by QR code (Windows 11)
//   import, capture  Import / Capture from phone, on a folder
//   share            Share folder
//   sendto           the shortcuts under Windows' own Send to (windows/sendto.js)
'use strict';

const ITEMS = ['send', 'qr', 'import', 'capture', 'share', 'sendto'];

// An untrusted value made whole: only false switches something off.
function clean(m) {
  const s = m && typeof m === 'object' && !Array.isArray(m) ? m : {};
  const out = { on: s.on !== false };
  for (const k of ITEMS) out[k] = s[k] !== false;
  return out;
}

// The entries that show: none with the menu off.
function names(m) {
  const c = clean(m);
  return c.on ? ITEMS.filter((k) => c[k]) : [];
}

module.exports = { ITEMS, clean, names };
