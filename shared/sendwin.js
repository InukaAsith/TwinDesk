// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Send window (Apps › Move windows, Multi-device): a shortcut sends the window in front to another computer
// without dragging it past an edge. It opens a menu at the pointer, a native one (the keyboard and a screen
// reader use it as any menu): Move to {device} (what a drag past the edge does: it opens there and leaves this
// screen) or Show on {device} (a live copy there, the window left where it is), for every connected computer.
// One that doesn't take windows (Move windows off there) is listed, greyed, saying so. The window is told
// before the menu opens: the menu takes the focus.
//   const sw = sendWin({ front, devices, accepts, send, say, t })
//   front(): Promise<{wid, pid?, x?, y?, title}> | null, or {error} when it can't be told (Wayland)
//   devices(): [{id, name}], the connected computers; accepts(id): that one takes windows
//   send(id, win, {show}): Promise<boolean>; say(text): a notification when it didn't go
//   sw.sync(on): the shortcut held (Move windows on and a computer connected) or let go; sw.error: why it isn't
'use strict';

const KEY = 'Control+Alt+M';
const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m));
const short = (s, n = 48) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// The menu's items (data, so the tests read it): [{label, enabled?, type?, id?, show?}].
function items(win, devices, accepts, t = fill) {
  if (!win || win.error) return [{ label: win && win.error ? win.error : t('No window in front to send'), enabled: false }];
  const out = [{ label: t('Send “{window}”', { window: short(win.title || t('this window')) }), enabled: false }, { type: 'separator' }];
  if (!devices.length) out.push({ label: t('No other computer is connected'), enabled: false });
  devices.forEach((d, i) => {
    if (i) out.push({ type: 'separator' });
    if (!accepts(d.id)) { out.push({ label: t('{device}: turn on Move windows there', { device: d.name }), enabled: false }); return; }
    out.push({ label: t('Move to {device}', { device: d.name }), id: d.id, show: false });
    out.push({ label: t('Show on {device}', { device: d.name }), id: d.id, show: true });
  });
  return out;
}

function sendWin({ front, devices, accepts, send, say, t = fill, electron = require('electron') }) {
  const { globalShortcut, BrowserWindow, Menu, screen, app } = electron;
  let held = false;
  let open = false;
  const api = { error: '', key: KEY };

  async function pop() {
    if (open) return;
    open = true;
    let win = null;
    try { win = await front(); } catch (_) { win = null; }
    const list = items(win, devices(), accepts, t);
    const menu = Menu.buildFromTemplate(list.map((x) => (x.type ? { type: x.type } : {
      label: x.label, enabled: x.enabled !== false,
      click: x.id ? () => Promise.resolve(send(x.id, win, { show: x.show })).then((ok) => { if (!ok) say(t('“{window}” didn’t go: it may be closed, or the link is over Bluetooth', { window: short(win.title || t('this window')) })); }, () => {}) : undefined,
    })));
    // A menu opens on a window: a 1-pixel one at the pointer, gone with the menu.
    const p = screen.getCursorScreenPoint();
    const host = new BrowserWindow({ x: p.x, y: p.y, width: 1, height: 1, frame: false, transparent: true, skipTaskbar: true, alwaysOnTop: true, resizable: false, show: false, webPreferences: { sandbox: true } });
    host.loadURL('about:blank');
    host.once('ready-to-show', () => {
      host.show();
      host.focus();
      menu.popup({ window: host, x: 0, y: 0, callback: () => {
        open = false;
        if (!host.isDestroyed()) host.destroy();
        // The Mac: the app the window belongs to in front again (TwinDesk came forward for the menu).
        if (process.platform === 'darwin' && app && !BrowserWindow.getAllWindows().some((w) => w.isVisible())) app.hide();
      } });
    });
    host.on('closed', () => { open = false; });
  }

  api.pop = pop;
  api.sync = (on) => {
    if (!!on === held) return;
    held = !!on;
    if (!held) { try { globalShortcut.unregister(KEY); } catch (_) { /* gone */ } api.error = ''; return; }
    let ok = false;
    try { ok = globalShortcut.register(KEY, () => { pop().catch(() => { open = false; }); }); } catch (_) { ok = false; }
    api.error = ok ? '' : t('{key} is taken by another app', { key: KEY });
    if (!ok) held = false;
  };
  return api;
}

module.exports = { sendWin, items, KEY };
