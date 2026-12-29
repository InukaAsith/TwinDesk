// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The windows plugins have (docs/plugins.md), all in one sandbox: only files of the plugin's own folder load, nothing
// from the network but what its plugin streams to it (shared/plugin-stream.js), no permissions but full screen, a session of its own, and only plugin-page-preload.js between it and its plugin.
//   openPage(id)               manifest page.html, in a window of its own
//   view(id, page, rect)       a contributed page's html inside the main window's page, at rect (null: hidden)
//   open(id, o)                ctx.window.open() → {send, on, close, show, hide, place, clickThrough, drag}
//   displays(helper)           ctx.window.displays(): the displays, a Mac's with its notch
//   confirm(name, o)           ctx.confirm(): TwinDesk's own question, one at a time, → 'once' | 'always' | 'deny'
//   allow(id, name, cap, o)    the question before a capability that has to be allowed, → those or 'hour'
//   stop(id)                   the plugin stopped: everything of it closed
// Required by shared/plugins-app.js once one of them is wanted.
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');
const { insidePath } = require('./plugin-model.js');
const Stream = require('./plugin-stream.js');

const MAX_WINDOWS = 6; // per plugin
const EDGES = ['top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right'];
const ASK_MS = 60000;
const MAX_ASKS = 5; // waiting at once: more are denied
const dark = () => require('electron').nativeTheme.shouldUseDarkColors;
const num = (v, lo, hi, d) => (Number.isFinite(v) ? Math.round(Math.min(hi, Math.max(lo, v))) : d);
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

class PluginWindows {
  // host(): the running PluginHost; mainWin(); language(); accent(); log
  constructor(o) {
    Object.assign(this, o);
    this.all = new Map(); // webContents id → {id: plugin, wc, close, on?}
    this.pages = new Map(); // plugin id → its page's window
    this.views = new Map(); // 'plugin/page' → {view, win, shown}
    this.asks = [];
    const { ipcMain } = require('electron');
    ipcMain.handle('plugin-page', (e, a) => this._call(e, a));
    ipcMain.on('plugin-page', (e, m) => { // TwinDesk.send(), TwinDesk.close()
      const x = this._of(e);
      if (!x || !m || typeof m !== 'object') return;
      if (m.close === true && x.closable) return x.close();
      if ('msg' in m && x.on) x.on('message', m.msg);
      const files = Array.isArray(m.drop) && x.files ? m.drop.filter((p) => typeof p === 'string' && path.isAbsolute(p)).slice(0, 200) : []; // the preload's: only what the person dropped
      if (files.length && x.on) x.on('drop', files);
    });
  }

  _of(e) { const x = this.all.get(e.sender.id); return x && x.wc === e.sender && e.senderFrame === e.sender.mainFrame ? x : null; }

  async _call(e, a) {
    const x = this._of(e);
    const host = this.host();
    if (!x || !host) return null;
    return a && a.op ? host.callFrom(x.id, String(a.op), a.args) : { ok: true, value: host.stateOf(x.id) };
  }

  // The sandbox: webPreferences for a plugin's page.
  _prefs(id, dir) {
    const { session } = require('electron');
    const ses = session.fromPartition(`plugin-${id}`); // in memory
    const own = pathToFileURL(dir + path.sep).href;
    ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !(d.url.startsWith(own) || d.url.startsWith('data:') || d.url.startsWith('blob:') || d.url.startsWith('devtools:') || d.url.startsWith(`${Stream.SCHEME}://${id}/`)) }));
    Stream.serve(this.host, id, ses); // what its plugin streams to it (ctx.stream)
    // No permissions, but for one: a window with a frame of its own may fill the screen (a film). Esc and F11 leave it, as ever.
    ses.setPermissionRequestHandler((wc, p, cb) => cb(p === 'fullscreen' && !!wc && (this.all.get(wc.id) || {}).full === true));
    ses.setPermissionCheckHandler(() => false);
    return { session: ses, preload: path.join(__dirname, 'plugin-page-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false };
  }

  // Its page can't open windows, leave its file, or outlive the plugin.
  _own(id, wc, extra = {}) {
    const { shell } = require('electron');
    wc.setWindowOpenHandler(({ url }) => { if (/^https:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
    wc.on('will-navigate', (e) => e.preventDefault());
    const key = wc.id;
    const x = { id, wc, ...extra };
    this.all.set(key, x);
    const host = this.host();
    const off = host.onState(id, (s) => { if (!wc.isDestroyed()) wc.send('plugin-state', s); });
    wc.once('destroyed', () => { off(); this.all.delete(key); });
    return x;
  }

  _query() { return { query: { language: this.language(), accent: this.accent() } }; }
  _live(id) { const h = this.host(); return h && h.live.get(id); }

  openPage(id) {
    const had = this.pages.get(id);
    if (had && !had.isDestroyed()) { had.show(); had.focus(); return true; }
    const live = this._live(id);
    if (!live || !live.m.page || !live.m.page.html) return false;
    const { BrowserWindow } = require('electron');
    const w = new BrowserWindow({
      width: 940, height: 680, minWidth: 420, minHeight: 360, title: live.m.page.title, autoHideMenuBar: true,
      backgroundColor: dark() ? '#1e1e1f' : '#f2f2f5', webPreferences: this._prefs(id, live.dir),
    });
    w.setMenuBarVisibility(false);
    this._own(id, w.webContents, { close: () => w.destroy(), closable: true });
    this.pages.set(id, w);
    w.on('closed', () => { if (this.pages.get(id) === w) this.pages.delete(id); });
    w.loadFile(path.join(live.dir, ...live.m.page.html.split('/')), this._query());
    return true;
  }

  // ---- a contributed page's html, over the main window's page ----

  // rect: {x, y, w, h} in the window's CSS pixels, null: not showing now. → is it there
  view(id, page, rect) {
    const key = `${id}/${page}`;
    let v = this.views.get(key);
    const win = this.mainWin();
    if (v && (v.win !== win || v.win.isDestroyed())) { this._dropView(key); v = null; }
    if (!rect) { if (v && v.shown) { v.shown = false; v.view.setVisible(false); } return !!v; }
    const live = this._live(id);
    const p = live && live.m.contributes && live.m.contributes.pages.find((x) => x.id === page && x.html);
    if (!p || !win || win.isDestroyed()) return false;
    if (!v) {
      const { WebContentsView } = require('electron');
      const view = new WebContentsView({ webPreferences: this._prefs(id, live.dir) });
      view.setBackgroundColor(dark() ? '#1e1e1f' : '#f2f2f5');
      v = { view, win, shown: false, id };
      this.views.set(key, v);
      win.contentView.addChildView(view);
      this._own(id, view.webContents, { close: () => this._dropView(key) });
      const wc = view.webContents; // the view lets go of it as the window closes
      win.once('closed', () => { if (this.views.get(key) === v) this.views.delete(key); if (!wc.isDestroyed()) wc.close(); });
      view.webContents.loadFile(path.join(live.dir, ...p.html.split('/')), this._query());
    }
    const z = win.webContents.getZoomFactor() || 1;
    const n = (x) => num(Number(x) * z, 0, 20000, 0);
    v.view.setBounds({ x: n(rect.x), y: n(rect.y), width: n(rect.w), height: n(rect.h) });
    if (!v.shown) { v.shown = true; v.view.setVisible(true); }
    return true;
  }

  _dropView(key) {
    const v = this.views.get(key);
    if (!v) return;
    this.views.delete(key);
    try { if (!v.win.isDestroyed()) v.win.contentView.removeChildView(v.view); } catch (_) { /* the window went first */ }
    if (!v.view.webContents.isDestroyed()) v.view.webContents.close();
  }

  // ---- ctx.flick ----

  // A plugin's scene for Flick's own window (shared/flick-window.js): what it loads, in the plugin's sandbox. null: it's off.
  scene(id, html) {
    const live = this._live(id);
    return live && insidePath(html, /\.html$/) ? { webPreferences: this._prefs(id, live.dir), file: path.join(live.dir, ...html.split('/')) } : null;
  }

  // ---- ctx.window ----

  // [{id, name, x, y, width, height, work, scale, primary, notch}]; notch: {width, height} at the middle of its top, or null.
  async displays(helper) {
    const { screen } = require('electron');
    let notches = [];
    if (helper) try { notches = (await helper.request('notch', {}, 1500)).notch || []; } catch (_) { /* an older helper: none */ }
    const main = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((d) => {
      const n = notches.find((x) => String(x.id) === String(d.id));
      return { id: String(d.id), name: d.label || '', ...d.bounds, work: { ...d.workArea }, scale: d.scaleFactor, primary: d.id === main, notch: n ? { width: n.w, height: n.h } : null };
    });
  }

  // Where a window with `at` goes: the middle of an edge of a display, a corner of it, or {x, y}.
  _at(at, display, width, height) {
    const { screen } = require('electron');
    if (!EDGES.includes(at)) return { x: num(at.x, -100000, 100000, 0), y: num(at.y, -100000, 100000, 0), width, height };
    const b = (screen.getAllDisplays().find((d) => String(d.id) === String(display)) || screen.getDisplayNearestPoint(screen.getCursorScreenPoint())).bounds;
    const x = at.endsWith('left') ? b.x : at.endsWith('right') ? b.x + b.width - width : b.x + Math.round((b.width - width) / 2);
    const y = at.startsWith('top') ? b.y : at.startsWith('bottom') ? b.y + b.height - height : b.y + Math.round((b.height - height) / 2);
    return { x, y, width, height };
  }

  // safe(fn, ...args): how the plugin's own functions are called.
  open(id, o, safe) {
    const live = this._live(id);
    if (!live) throw new Error('off');
    o = o && typeof o === 'object' ? o : {};
    if (!insidePath(o.html, /\.html$/)) throw new Error('html: an .html file inside the plugin');
    if ([...this.all.values()].filter((x) => x.id === id && x.extra).length >= MAX_WINDOWS) throw new Error('Too many windows open');
    const { BrowserWindow, screen } = require('electron');
    // One that floats over other apps: placed, see-through, over the menu bar or not catching clicks. Never over
    // TwinDesk's own question (_ask): nothing can be drawn on it to win a yes.
    const placed = EDGES.includes(o.at) || (!!o.at && typeof o.at === 'object');
    const floats = placed || o.over === true || o.transparent === true || o.clickThrough === true;
    if (floats) o = { ...o, frame: false };
    const least = floats ? [1, 1] : [120, 60];
    let width = num(o.width, least[0], 4000, 600), height = num(o.height, least[1], 3000, 420);
    const at = {};
    const middle = () => { // of the display the pointer is on
      const a = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
      return { x: Math.round(a.x + Math.max(0, a.width - width) / 2), y: Math.round(a.y + Math.max(0, a.height - height) / 2) };
    };
    const corner = () => { const a = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea; return { x: Math.round(a.x + Math.max(0, a.width - width - 16)), y: Math.round(a.y + Math.max(0, a.height - height - 16)) }; };
    let where = placed ? o.at : null, on = o.display;
    if (where) { const b = this._at(where, on, width, height); at.x = b.x; at.y = b.y; } else if (o.corner === true) Object.assign(at, corner()); else if (o.center !== false) Object.assign(at, middle());
    // A frameless window on top is a panel on the Mac: it takes the keys while the app in front stays in front.
    const panel = process.platform === 'darwin' && o.frame === false && (o.onTop === true || floats);
    const w = new BrowserWindow({
      width, height, ...at, title: live.m.name, frame: o.frame !== false, autoHideMenuBar: true, show: false, ...(panel ? { type: 'panel' } : {}),
      ...(o.frame === false ? { resizable: false, skipTaskbar: true, minimizable: false, maximizable: false, fullscreenable: false } : {}),
      ...(floats ? { movable: false, enableLargerThanScreen: true, hasShadow: o.shadow === true, thickFrame: false, focusable: o.focusable !== false } : {}),
      ...(o.transparent === true ? { transparent: true, backgroundColor: '#00000000' } : { backgroundColor: dark() ? '#1e1e1f' : '#f2f2f5' }), webPreferences: this._prefs(id, live.dir),
    });
    w.setMenuBarVisibility(false);
    if (o.over === true) {
      w.setAlwaysOnTop(true, 'screen-saver'); // over the menu bar, the taskbar and full-screen apps
      if (process.platform === 'darwin') w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    } else if (o.onTop === true || floats) w.setAlwaysOnTop(true, 'floating');
    // Windows makes none under 32 × 39: the rest of a smaller one is cut off, and what's under it gets the clicks.
    let cut = null; // win.shape()'s part of it
    const size = (b) => {
      w.setBounds(b);
      if (cut) return w.setShape([cut]);
      if (process.platform !== 'win32') return;
      const got = w.getBounds();
      w.setShape(got.width > b.width || got.height > b.height ? [{ x: 0, y: 0, width: b.width, height: b.height }] : []);
    };
    if (floats) { const b = w.getBounds(); size({ x: at.x === undefined ? b.x : at.x, y: at.y === undefined ? b.y : at.y, width, height }); }
    if (o.clickThrough === true) w.setIgnoreMouseEvents(true, { forward: true });
    const fns = { message: [], closed: [], blur: [], shown: [], hidden: [], drop: [] };
    const emit = (name, ...a) => { for (const fn of fns[name].slice()) safe(fn, ...a); };
    const can = (c) => live.m.needs.includes(c) || live.m.wants.includes(c);
    const mine = this._own(id, w.webContents, { extra: true, close: () => w.destroy(), closable: true, on: emit, files: can('files'), full: o.frame !== false && !floats });
    // Windows leaves the keyboard with a window that was hidden while it had it: handed to the app before it first.
    const hide = () => { if (process.platform === 'win32' && w.isFocused()) w.blur(); if (w.isVisible()) w.hide(); };
    let covered = false; // out of the way of a question
    let want = true; // hide() before it was ready keeps it hidden
    const appear = () => { if (floats && this.asks.length) { covered = true; return; } if (o.focus === false) w.showInactive(); else { w.show(); w.focus(); } }; // focus: false: whoever is typing keeps typing
    w.once('ready-to-show', () => { if (want && !w.isDestroyed()) appear(); });
    if (floats) mine.cover = (yes) => { if (w.isDestroyed()) return; if (yes) { covered = covered || w.isVisible(); w.hide(); } else { if (covered && want) w.showInactive(); covered = false; } };
    const put = () => { if (!w.isDestroyed()) size(this._at(where, on, width, height)); };
    if (placed) { // it keeps its place as displays come, go and change
      const { screen: s } = require('electron');
      const evs = ['display-added', 'display-removed', 'display-metrics-changed'];
      for (const e of evs) s.on(e, put);
      w.once('closed', () => { for (const e of evs) s.off(e, put); });
    }
    w.on('show', () => emit('shown'));
    w.on('hide', () => emit('hidden'));
    w.on('blur', () => { emit('blur'); if (o.hideOnBlur === true && !w.isDestroyed() && w.isVisible()) w.hide(); });
    w.on('closed', () => emit('closed'));
    w.loadFile(path.join(live.dir, ...o.html.split('/')), this._query());
    return {
      send: (msg) => { if (w.isDestroyed()) return false; const go = () => { if (!w.isDestroyed()) w.webContents.send('plugin-msg', msg); }; if (w.webContents.isLoading()) w.webContents.once('did-finish-load', go); else go(); return true; },
      on: (name, fn) => {
        if (!Object.hasOwn(fns, name) || typeof fn !== 'function') throw new Error(`on: ${Object.keys(fns).join(', ')}`);
        fns[name].push(fn);
        return () => { fns[name] = fns[name].filter((x) => x !== fn); };
      },
      close: () => { if (!w.isDestroyed()) w.destroy(); },
      show: () => { want = true; if (w.isDestroyed()) return; if (o.center === true && !w.isVisible()) w.setBounds({ ...middle(), width, height }); appear(); },
      hide: () => { want = false; if (!w.isDestroyed()) hide(); },
      visible: () => !w.isDestroyed() && w.isVisible(),
      // Only for one that opened with `at`: another size or place, its edge kept.
      place: (p) => {
        if (!placed) throw new Error('place: open it with at');
        if (!p || typeof p !== 'object') return;
        if (EDGES.includes(p.at) || (p.at && typeof p.at === 'object')) where = p.at;
        if (p.display !== undefined) on = p.display;
        width = num(p.width, 1, 4000, width);
        height = num(p.height, 1, 3000, height);
        put();
      },
      // Only this part of it is there, {x, y, width, height}: what is under the rest gets the clicks. null: all of it. Without
      // moving or sizing the window, so nothing jumps. false: not on a Mac (use place).
      shape: (r) => {
        if (!floats) throw new Error('shape: open it with at, over or transparent');
        if (process.platform === 'darwin') return false;
        if (w.isDestroyed()) return true;
        cut = r && typeof r === 'object' ? { x: num(r.x, 0, 4000, 0), y: num(r.y, 0, 3000, 0), width: num(r.width, 1, 4000, width), height: num(r.height, 1, 3000, height) } : null;
        if (cut) w.setShape([cut]); else size(w.getBounds());
        return true;
      },
      // For one with focusable: false: the keyboard while something is typed in it, then given back.
      keyboard: (yes) => {
        if (!floats) throw new Error('keyboard: open it with at, over or transparent');
        if (w.isDestroyed() || w.isFocusable() === (yes === true)) return;
        w.setFocusable(yes === true);
        w.setSkipTaskbar(true);
        if (yes === true) { w.focus(); w.webContents.focus(); }
      },
      clickThrough: (yes) => {
        if (!floats) throw new Error('clickThrough: open it with at, over or transparent');
        if (!w.isDestroyed()) w.setIgnoreMouseEvents(yes === true, { forward: true });
      },
      // Files out of the window, from its page's dragstart: the person drops them in any app.
      drag: async (paths) => {
        if (!can('files')) throw new Error('drag: needs files');
        const { app } = require('electron');
        const files = (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string' && path.isAbsolute(p) && require('fs').existsSync(p)).slice(0, 200);
        if (!files.length || w.isDestroyed()) return false;
        const icon = await app.getFileIcon(files[0]);
        if (w.isDestroyed()) return false;
        w.webContents.startDrag(files.length > 1 ? { file: files[0], files, icon } : { file: files[0], icon });
        return true;
      },
    };
  }

  // ---- ctx.confirm ----

  confirm(id, name, o) {
    o = o && typeof o === 'object' ? o : {};
    return this._queue(id, { name, title: str(o.title, 120), body: str(o.body, 1000), detail: str(o.detail, 8000), allow: str(o.allow, 40), deny: str(o.deny, 40), always: o.always !== false }, num(o.timeout, 5000, 600000, ASK_MS), o.signal);
  }

  // A capability the person allows first: the words are TwinDesk's (plugin-confirm.js), `why` alone is the plugin's.
  allow(id, name, cap, { why, all, signal } = {}) {
    return this._queue(id, { name, cap, why: str(why, 200), all: all === true, always: true, hour: true }, ASK_MS, signal);
  }

  _queue(id, ask, ms, signal) { // signal, an AbortSignal: what it asked about is off, so the question goes too
    if (this.asks.length >= MAX_ASKS || (signal && signal.aborted)) return Promise.resolve('deny');
    return new Promise((done) => {
      let q = null;
      const off = () => this._answer(q, 'deny');
      const resolve = (how) => { if (signal) signal.removeEventListener('abort', off); done(how); };
      if (signal) signal.addEventListener('abort', off);
      this.asks.push(q = { id, resolve, ask, ms });
      this._ask();
    });
  }

  // The floating windows of every plugin make way for the question.
  _cover(yes) { for (const x of this.all.values()) if (x.cover) x.cover(yes); }

  _ask() {
    const q = this.asks[0];
    if (!q) this._cover(false);
    if (!q || q.win) return;
    this._cover(true);
    const { BrowserWindow, ipcMain, screen } = require('electron');
    if (!this.wired) {
      this.wired = true;
      ipcMain.handle('plugin-confirm', (e) => { const x = this.asks[0]; return x && x.win && e.sender === x.win.webContents ? { ...x.ask, ms: x.ms } : null; });
      ipcMain.on('plugin-confirm', (e, a) => {
        const x = this.asks[0];
        if (!x || !x.win || e.sender !== x.win.webContents) return;
        // A yes in the first moment was meant for whatever was there before.
        const yes = (a === 'once' || (a === 'always' && x.ask.always) || (a === 'hour' && x.ask.hour)) && x.at && Date.now() - x.at > 500;
        if (yes || a === 'deny') this._answer(x, yes ? a : 'deny');
      });
    }
    const width = 460, height = q.ask.detail ? 380 : 260;
    const a = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const w = new BrowserWindow({
      width, height, x: Math.round(a.x + (a.width - width) / 2), y: Math.round(a.y + (a.height - height) / 2),
      show: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true, title: 'TwinDesk', autoHideMenuBar: true,
      backgroundColor: dark() ? '#1e1e1f' : '#f2f2f5',
      webPreferences: { preload: path.join(__dirname, 'plugin-confirm-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    q.win = w;
    w.setMenuBarVisibility(false);
    w.setAlwaysOnTop(true, 'pop-up-menu');
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', (e) => e.preventDefault());
    w.once('ready-to-show', () => { if (!w.isDestroyed()) { w.show(); w.focus(); q.at = Date.now(); } });
    w.on('closed', () => this._answer(q, 'deny'));
    q.timer = setTimeout(() => this._answer(q, 'deny'), q.ms);
    w.loadFile(path.join(__dirname, 'plugin-confirm.html'), this._query());
  }

  _answer(q, how) {
    if (!this.asks.includes(q)) return;
    this.asks = this.asks.filter((x) => x !== q);
    clearTimeout(q.timer);
    if (q.win && !q.win.isDestroyed()) q.win.destroy();
    q.resolve(how);
    this._ask();
  }

  stop(id) {
    for (const q of this.asks.filter((x) => x.id === id)) this._answer(q, 'deny');
    for (const x of [...this.all.values()].filter((y) => y.id === id)) x.close();
    for (const [key, v] of [...this.views]) if (v.id === id) this._dropView(key);
    this.pages.delete(id);
  }
}

module.exports = { PluginWindows };
