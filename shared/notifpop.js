// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's notification in TwinDesk's own small window (Notifications › Style: TwinDesk), instead
// of the system's: its app, title and text, a picture when it has one, a progress bar that fills in
// place (a download, a timer), a one-time code's Copy, the phone's own buttons (Mark as read…) and
// Reply, typed right there. What the system's notifications can't do on Windows and Linux.
// One window per notification, stacked in the corner the system's use (top right on a Mac and
// Linux, bottom right on Windows), at most MAX; they never take the keyboard until Reply is clicked.
// look() 'capsule' (#355): a pill at the top centre (icon, title, a line of text) that opens into the
// whole card while the pointer is on it; the same window, transparent around the pill. at() 'left' or
// 'right' puts it at that end of the top instead (#692).
//
//   const pop = new NotifPop({ corner, getLanguage, act(id, i), reply(id, text), dismiss(id), open(item), copy(code) })
//   pop.show(item, { icon, from, code })   new, or the same id again: changed in place
//   pop.gone(id)                           gone from the phone: its window goes
//   pop.closeAll()
// item: {id, app, appName, title, subtitle, body, at, reply, actions, pic?, avatar?, live?}
//   live: {v, max, ind?, done?} a progress bar (ind: no known end; done: it finished)
// Main process only (Electron). richOf(m) checks what the phone sent; used without Electron too.
'use strict';

const path = require('path');

const W = 380;
const CW = 360; // a capsule's width
const GAP = 8;
const MAX = 3;
const SHOW_MS = 7000; // as long as a system notification stays
const DONE_MS = 4000; // a finished progress bar, then it goes

const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const PIC = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

// The extras a phone's notif may carry, checked: a picture (big picture style), a person's or a
// chat's picture (avatar), and a live progress bar.
function richOf(m) {
  const out = {};
  if (typeof m.pic === 'string' && m.pic.length < 400000 && PIC.test(m.pic)) out.pic = m.pic;
  if (typeof m.avatar === 'string' && m.avatar.length < 60000 && PIC.test(m.avatar)) out.avatar = m.avatar;
  const l = m.live;
  if (l && typeof l === 'object') {
    const max = Math.max(0, Math.round(Number(l.max) || 0));
    const v = Math.max(0, Math.min(max, Math.round(Number(l.v) || 0)));
    out.live = { v, max, ind: l.ind === true, done: l.done === true };
  }
  return out;
}

class NotifPop {
  constructor(opts) {
    this.opts = opts || {};
    this.wins = []; // newest first: {id, win, item, extra, timer, hover, typing, h}
    this.closed = new Set(); // live ones closed here: their next updates don't bring them back
    this._wired = false;
  }

  _wire() {
    if (this._wired) return;
    this._wired = true;
    const { ipcMain } = require('electron');
    const of = (e) => this.wins.find((w) => w.win && !w.win.isDestroyed() && w.win.webContents === e.sender);
    ipcMain.handle('notifpop:get', (e) => { const w = of(e); return w ? this._view(w) : null; });
    ipcMain.on('notifpop:size', (e, h) => {
      const w = of(e);
      if (!w) return;
      w.h = Math.max(w.capsule ? 40 : 60, Math.min(560, Math.round(Number(h) || 0)));
      this._place();
      if (!w.shown && w.win && !w.win.isDestroyed()) { w.shown = true; w.win.showInactive(); }
    });
    ipcMain.on('notifpop:hover', (e, on) => { const w = of(e); if (w) { w.hover = !!on; this._arm(w); } });
    ipcMain.on('notifpop:typing', (e) => {
      const w = of(e);
      if (!w) return;
      w.typing = true;
      this._arm(w);
      try { w.win.setFocusable(true); w.win.focus(); w.win.webContents.focus(); } catch (_) { /* typed after a click */ }
    });
    // A button, a Reply or a dismiss that reached nobody (the phone went away) keeps its
    // window: closing it would throw the typed reply away as if it had been sent.
    ipcMain.on('notifpop:act', (e, i) => { const w = of(e); if (w && (!this.opts.act || this.opts.act(w.id, Number(i)) !== false)) this._close(w); });
    ipcMain.on('notifpop:reply', (e, text) => {
      const w = of(e);
      if (!w || !this.opts.reply || typeof text !== 'string' || !text.trim()) return;
      if (this.opts.reply(w.id, text.slice(0, 5000)) !== false) this._close(w);
    });
    ipcMain.on('notifpop:copy', (e) => {
      const w = of(e);
      if (!w || !w.extra.code) return;
      if (this.opts.copy) this.opts.copy(w.extra.code);
      else require('electron').clipboard.writeText(w.extra.code);
    });
    ipcMain.on('notifpop:open', (e) => { const w = of(e); if (w) { if (this.opts.open) this.opts.open(w.item); this._close(w); } });
    ipcMain.on('notifpop:close', (e) => { const w = of(e); if (w) this._close(w); });
    ipcMain.on('notifpop:dismiss', (e) => { const w = of(e); if (w && (!this.opts.dismiss || this.opts.dismiss(w.id) !== false)) this._close(w); });
  }

  _view(w) {
    const it = w.item;
    return {
      app: it.appName || it.app || '', from: w.extra.from || '', title: it.title || '', subtitle: it.subtitle || '', body: it.body || '',
      at: it.at || Date.now(), icon: w.extra.icon || '', pic: it.pic || '', avatar: it.avatar || '', live: it.live || null,
      code: w.extra.code || '', actions: it.actions || [], reply: !!(it.reply && this.opts.reply), dismiss: !!this.opts.dismiss,
    };
  }

  show(item, extra = {}) {
    if (!item || !item.id) return;
    this._wire();
    if (item.live && this.closed.has(item.id)) return; // closed while it was filling
    const had = this.wins.find((w) => w.id === item.id);
    if (had) {
      had.item = item;
      had.extra = { ...had.extra, ...extra };
      if (had.win && !had.win.isDestroyed()) had.win.webContents.send('notifpop:state', this._view(had));
      this._arm(had);
      return;
    }
    // A finished progress bar never seen start: nothing to show it filling, a plain one is enough.
    const w = { id: item.id, item, extra, h: 120 };
    this.wins.unshift(w);
    while (this.wins.length > MAX) this._close(this.wins[this.wins.length - 1]);
    this._open(w);
    this._arm(w);
  }

  gone(id) {
    const w = this.wins.find((x) => x.id === id);
    if (w) this._close(w);
  }

  closeAll() {
    for (const w of [...this.wins]) this._close(w);
  }

  // Closes by itself: SHOW_MS after it last changed, never while the pointer is on it or Reply is
  // open; a progress bar stays until it's done.
  _arm(w) {
    clearTimeout(w.timer);
    if (w.hover || w.typing) return;
    const l = w.item.live;
    if (l && !l.done) return;
    w.timer = setTimeout(() => this._close(w), l && l.done ? DONE_MS : SHOW_MS);
  }

  _capsule() {
    return !!(this.opts.look && this.opts.look() === 'capsule');
  }

  _open(w) {
    const { BrowserWindow, nativeTheme } = require('electron');
    w.capsule = this._capsule();
    const win = new BrowserWindow({
      width: w.capsule ? CW : W, height: w.h, show: false, frame: false, resizable: false, minimizable: false, maximizable: false,
      fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, focusable: false, title: 'TwinDesk', hasShadow: !w.capsule,
      ...(w.capsule ? { transparent: true, backgroundColor: '#00000000' } : { backgroundColor: nativeTheme.shouldUseDarkColors ? '#2a2a2c' : '#ffffff' }),
      webPreferences: { preload: path.join(__dirname, 'preload-notifpop.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    w.win = win;
    win.setAlwaysOnTop(true, 'pop-up-menu');
    if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.loadFile(path.join(__dirname, 'notifpop.html'), { query: { language: this.opts.getLanguage ? this.opts.getLanguage() : 'en', ...(w.capsule ? { look: 'capsule' } : {}) } });
    win.on('closed', () => {
      clearTimeout(w.timer);
      w.win = null;
      this.wins = this.wins.filter((x) => x !== w);
      this._place();
    });
    this._place();
  }

  _close(w) {
    clearTimeout(w.timer);
    if (w.item.live && !w.item.live.done) {
      this.closed.add(w.id);
      if (this.closed.size > 50) this.closed.delete(this.closed.values().next().value);
    }
    this.wins = this.wins.filter((x) => x !== w);
    if (w.win && !w.win.isDestroyed()) w.win.close();
    w.win = null;
    this._place();
  }

  // Where a capsule starts across the work area: the centre, or the left or right end (#692).
  _capsuleX(a) {
    const at = this.opts.at ? this.opts.at() : '';
    return Math.round(at === 'left' ? a.x + 12 : at === 'right' ? a.x + a.width - CW - 12 : a.x + (a.width - CW) / 2);
  }

  // The newest nearest the corner, the others stacked away from it. Capsules: along the top, downwards.
  _place() {
    const { screen } = require('electron');
    const a = screen.getPrimaryDisplay().workArea;
    const bottom = this.opts.corner === 'bottom';
    let off = 12;
    let coff = 10;
    for (const w of this.wins) {
      if (!w.win || w.win.isDestroyed()) continue;
      try {
        if (w.capsule) {
          w.win.setBounds({ x: this._capsuleX(a), y: Math.round(a.y + coff), width: CW, height: w.h });
          coff += w.h + GAP;
          continue;
        }
        const y = bottom ? a.y + a.height - off - w.h : a.y + off;
        w.win.setBounds({ x: a.x + a.width - W - 12, y: Math.round(y), width: W, height: w.h });
      } catch (_) { /* closing */ }
      off += w.h + GAP;
    }
  }
}

// Notifications › Pop-ups: 'twindesk' (this window, as a card or a capsule) or 'system'. Unset: the system's, the lightest
// (no window, and the phone sends no pictures or progress: notifs.js's policy, rich).
function popupOn(cfg) {
  return !!cfg && cfg.style === 'twindesk';
}

module.exports = { NotifPop, richOf, popupOn, str };
