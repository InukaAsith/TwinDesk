// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Send window (Apps › Move windows, Multi-device): a shortcut sends the window in front to another computer
// without dragging it past an edge. It opens a menu at the pointer (shared/sendwin.html: a small window of ours,
// not the system's menu, which on Windows holds the main process up while it's open and drops the mesh): Move to
// {device} (what a drag past the edge does: it opens there and leaves this screen) or Show on {device} (a live
// copy there, the window left where it is), for every connected computer. One that doesn't take windows (Move
// windows off there) is listed, greyed, saying so. The window is told before the menu opens: the menu takes the
// focus. Arrow keys, Enter and Esc; it closes when another window is clicked.
//   const sw = sendWin({ front, devices, accepts, send, say, t })
//   front(): Promise<{wid, pid?, x?, y?, title}> | null, or {error} when it can't be told (Wayland)
//   devices(): [{id, name}], the connected computers; accepts(id): that one takes windows
//   send(id, win, {show}): Promise<boolean>; say(text): a notification when it didn't go
//   raise(w)?: the menu brought in front past the system's focus rule (Windows: the helper's winRaise; by the time
//     the window in front is known, Windows no longer lets the shortcut's app take the focus)
//   sw.sync(on): the shortcut held (Move windows on and a computer connected) or let go; sw.error: why it isn't
'use strict';

const KEY = 'Control+Alt+M';
const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m));
const short = (s, n = 48) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// The menu's items (data, so the tests read it): [{label, head?, enabled?, type?, id?, show?}].
function items(win, devices, accepts, t = fill) {
  if (!win || win.error) return [{ label: win && win.error ? win.error : t('No window in front to send'), head: true, enabled: false }];
  const out = [{ label: t('Send “{window}”', { window: short(win.title || t('this window')) }), head: true, enabled: false }, { type: 'separator' }];
  if (!devices.length) out.push({ label: t('No other computer is connected'), enabled: false });
  devices.forEach((d, i) => {
    if (i) out.push({ type: 'separator' });
    if (!accepts(d.id)) { out.push({ label: t('{device}: turn on Move windows there', { device: d.name }), enabled: false }); return; }
    out.push({ label: t('Move to {device}', { device: d.name }), id: d.id, show: false });
    out.push({ label: t('Show on {device}', { device: d.name }), id: d.id, show: true });
  });
  return out;
}

const OPEN_MS = 20000; // a menu that never got the focus (so no click elsewhere closes it) goes by itself

function sendWin({ front, devices, accepts, send, say, raise, t = fill, rtl = () => false, log = (m) => console.log('[sendwin] ' + m), electron = require('electron') }) {
  const { globalShortcut, BrowserWindow, screen, app } = electron;
  let held = false;
  let menu = null; // the menu's window while it's open
  const api = { error: '', key: KEY };

  function close(w, why) {
    if (menu !== w) return; // gone already (picked, then blurred as it went)
    menu = null;
    clearTimeout(w.sendTimer);
    log('menu closed: ' + why);
    if (!w.isDestroyed()) w.destroy();
    // The Mac: the app the window belongs to in front again (TwinDesk came forward for the menu).
    if (process.platform === 'darwin' && app && !BrowserWindow.getAllWindows().some((x) => x !== w && x.isVisible())) app.hide();
  }

  async function pop() {
    if (menu && menu !== true) return close(menu, 'the shortcut again');
    if (menu) return;
    menu = true; // asked: one at a time
    let win = null;
    try { win = await front(); } catch (_) { win = null; }
    const list = items(win, devices(), accepts, t);
    let n = 0;
    const shown = list.map((x) => (x.id ? { ...x, pick: n++ } : x));
    const picks = shown.filter((x) => x.pick !== undefined);
    // Its size from its items, at the pointer, kept on that display.
    const width = 300;
    const height = Math.min(480, 12 + shown.reduce((h, x) => h + (x.type ? 9 : x.head ? 27 : 29), 0));
    const p = screen.getCursorScreenPoint();
    const wa = screen.getDisplayNearestPoint(p).workArea;
    const x = Math.max(wa.x, Math.min(p.x, wa.x + wa.width - width));
    const y = Math.max(wa.y, Math.min(p.y, wa.y + wa.height - height));
    const w = new BrowserWindow({ x, y, width, height, frame: false, transparent: true, skipTaskbar: true, alwaysOnTop: true, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, show: false, title: 'TwinDesk', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    menu = w;
    w.setMenu && w.setMenu(null);
    // It answers through its address (#pick-N, #close); it may go nowhere else.
    w.webContents.on('will-navigate', (e) => e.preventDefault());
    w.webContents.setWindowOpenHandler && w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('did-navigate-in-page', (_e, url) => {
      const m = /#pick-(\d+)$/.exec(url);
      const it = m && picks[Number(m[1])];
      if (menu !== w || (!m && !/#close$/.test(url))) return; // closed already, or an address it doesn't use
      close(w, it ? (it.show ? 'show' : 'move') : 'Esc');
      if (!it) return;
      Promise.resolve(send(it.id, win, { show: it.show })).then((ok) => {
        if (!ok) say(t('“{window}” didn’t go: it may be closed, or the link is over Bluetooth', { window: short(win.title || t('this window')) }));
      }, () => {});
    });
    // Another window clicked: closed, once it had the focus (a menu Windows kept in the back loses it at once).
    let had = false;
    w.on('focus', () => { had = true; });
    w.on('blur', () => { if (had) close(w, 'another window'); });
    w.on('closed', () => { if (menu === w) { menu = null; clearTimeout(w.sendTimer); } });
    w.once('ready-to-show', () => {
      if (menu !== w) return;
      w.show();
      w.focus();
      if (raise) { try { raise(w); } catch (_) { /* it stays where it is */ } }
      w.sendTimer = setTimeout(() => close(w, 'not used'), OPEN_MS);
      log('menu open: ' + picks.length / 2 + ' computer(s) take windows, ' + (win && !win.error ? 'a window in front' : 'no window to send'));
    });
    w.loadFile(require('path').join(__dirname, 'sendwin.html'), { query: { items: JSON.stringify(shown), dir: rtl() ? 'rtl' : 'ltr' } });
  }

  api.pop = pop;
  api.sync = (on) => {
    if (!!on === held) return;
    held = !!on;
    if (!held) { try { globalShortcut.unregister(KEY); } catch (_) { /* gone */ } api.error = ''; return; }
    let ok = false;
    try { ok = globalShortcut.register(KEY, () => { pop().catch(() => { menu = null; }); }); } catch (_) { ok = false; }
    api.error = ok ? '' : t('{key} is taken by another app', { key: KEY });
    if (!ok) held = false;
  };
  return api;
}

module.exports = { sendWin, items, KEY };
