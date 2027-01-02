// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the app uses of Electron's main process, over the native shell (wire.js): the same names, the same
// answers, the same order of events. Only what the app uses; docs/native-shell.md has what isn't here yet.
'use strict';

const { EventEmitter } = require('events');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const wire = require('./wire.js');
const { enc, dec } = require('./values.js');

const LINUX = process.platform === 'linux', MAC = process.platform === 'darwin', WIN = process.platform === 'win32';
const VERBOSE = !!process.env.TWINDESK_SHELL_LOG;
const BRIDGE = fs.readFileSync(path.join(__dirname, '..', 'page', 'bridge.js'), 'utf8');
let boot = null; // {appDir, pkg, packaged, exe, args}
let sys = { displays: [], dark: false, accent: '', locale: 'en' }; // the shell's hello, kept up to date
const missing = new Set();
const notYet = (what) => { if (!missing.has(what)) { missing.add(what); console.warn('[shell] not in the native shell yet:', what); } };
const later = (fn) => setImmediate(fn);
const preventable = (extra) => { const e = { defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, ...extra }; return e; };

// ---- pictures ----

// What to do to its source is kept; the shell does it when the result is needed, and keeps nothing.
class NativeImage {
  constructor(src, ops = [], size = null) { this._src = src; this._ops = ops; this._size = size; this._png = null; }
  _do(out, extra) { return wire.ask('image', { ...this._src, ops: this._ops, out, ...extra }); }
  isEmpty() { const s = this.getSize(); return !s.width || !s.height; }
  getSize() {
    if (!this._size) { const s = this._src ? this._do('size') : null; this._size = s ? { width: s.w, height: s.h } : { width: 0, height: 0 }; }
    return { ...this._size };
  }
  getAspectRatio() { const s = this.getSize(); return s.height ? s.width / s.height : 1; }
  getScaleFactors() { return [1]; }
  toPNG() {
    if (this.isEmpty()) return Buffer.alloc(0);
    if (!this._png) this._png = Buffer.from(this._do('png') || '', 'base64');
    return this._png;
  }
  toJPEG(quality) { return this.isEmpty() ? Buffer.alloc(0) : Buffer.from(this._do('jpeg', { quality }) || '', 'base64'); }
  toBitmap() { return this.isEmpty() ? Buffer.alloc(0) : Buffer.from(this._do('bgra') || '', 'base64'); }
  getBitmap() { return this.toBitmap(); }
  toDataURL() { return 'data:image/png;base64,' + this.toPNG().toString('base64'); }
  resize({ width, height } = {}) {
    const s = this.getSize();
    if (!s.width || !s.height) return new NativeImage(null);
    const w = Math.max(1, Math.round(width || (height * s.width) / s.height)), h = Math.max(1, Math.round(height || (width * s.height) / s.width));
    return new NativeImage(this._src, [...this._ops, { resize: [w, h] }], { width: w, height: h });
  }
  crop({ x, y, width, height }) {
    const s = this.getSize();
    const l = Math.max(0, Math.round(x)), t = Math.max(0, Math.round(y)), w = Math.min(s.width - l, Math.round(width)), h = Math.min(s.height - t, Math.round(height));
    return w > 0 && h > 0 ? new NativeImage(this._src, [...this._ops, { crop: [l, t, w, h] }], { width: w, height: h }) : new NativeImage(null);
  }
  addRepresentation({ scaleFactor, width, height, buffer, dataURL } = {}) { // the Mac's menu bar: a sharper one
    if (scaleFactor === 2) this._two = dataURL ? nativeImage.createFromDataURL(dataURL) : nativeImage.createFromBuffer(buffer, { width, height });
  }
  setTemplateImage(on) { this.isMacTemplateImage = !!on; }
  isTemplateImage() { return !!this.isMacTemplateImage; }
}
const nativeImage = {
  createEmpty: () => new NativeImage(null),
  createFromPath: (p) => new NativeImage({ path: String(p) }),
  createFromBuffer: (b, o) => {
    if (o && o.width && o.height && !looksEncoded(b)) return nativeImage.createFromBitmap(b, o);
    return new NativeImage(b && b.length ? { data: Buffer.from(b).toString('base64') } : null);
  },
  createFromBitmap: (b, { width, height }) => new NativeImage({ raw: Buffer.from(b).toString('base64'), w: width, h: height }, [], { width, height }),
  createFromDataURL: (u) => { const m = /^data:[^,]*;base64,(.*)$/s.exec(u); return new NativeImage(m ? { data: m[1] } : null); },
  createThumbnailFromPath: async (p, size) => {
    const v = await wire.call('thumb', { path: String(p), w: Math.round(size.width), h: Math.round(size.height) });
    return new NativeImage({ data: v });
  },
};
const looksEncoded = (b) => b.length > 4 && ((b[0] === 0x89 && b[1] === 0x50) || (b[0] === 0xff && b[1] === 0xd8));
const asImage = (i) => (typeof i === 'string' ? nativeImage.createFromPath(i) : i);
const png64 = (i) => { const m = i && asImage(i); return m && !m.isEmpty() ? m.toPNG().toString('base64') : ''; };

// ---- windows ----

const windows = new Map(); // by id
let ids = 0;

class WebContents extends EventEmitter {
  constructor(win, prefs) {
    super();
    this.id = win.id;
    this._win = win;
    this._url = '';
    this._loading = false;
    this._opener = null;
    this._calls = 0;
    this.token = crypto.randomBytes(24).toString('base64url'); // page/bridge.js
    this.session = prefs.session || (prefs.partition ? session.fromPartition(prefs.partition) : session.defaultSession);
    this.ipc = new IpcMain();
    const self = this;
    this.mainFrame = { get url() { return self._url; }, parent: null, processId: 0, routingId: 1, send: (...a) => self.send(...a) };
    if (MAC) this.on('newListener', (ev) => { if (ev === 'before-input-event' && !this._keys) { this._keys = true; win._set('keys', true); } }); // the shell holds each key until this has seen it
    this.navigationHistory = { canGoBack: () => false, canGoForward: () => false };
  }
  isDestroyed() { return this._win.isDestroyed(); }
  _js(code) { wire.send('win.js', { id: this.id, code }); }
  _in(m) { this._js(`window.__td&&__td(${JSON.stringify(this.token)},${JSON.stringify(m)})`); }
  send(c, ...a) { if (!this.isDestroyed()) this._in({ c: String(c), a: enc(a) }); }
  loadURL(url) {
    this._url = url;
    this._loading = true;
    return new Promise((ok, no) => {
      const done = (fn, v) => { this.off('did-finish-load', good); this.off('did-fail-load', bad); this._win.off('closed', bad); fn(v); };
      const good = () => done(ok), bad = () => done(no, new Error(`ERR_FAILED loading '${url}'`));
      this.on('did-finish-load', good); this.on('did-fail-load', bad); this._win.on('closed', bad);
      wire.send('win.load', { id: this.id, url });
    });
  }
  loadFile(file, o) { return this._win.loadFile(file, o); }
  getURL() { return this._url; }
  getTitle() { return this._win.getTitle(); }
  isLoading() { return this._loading; }
  isLoadingMainFrame() { return this._loading; }
  isCrashed() { return false; }
  isFocused() { return this._win.isFocused(); }
  focus() { this._win.focus(); }
  reload() { wire.send('win.reload', { id: this.id }); }
  reloadIgnoringCache() { this.reload(); }
  async executeJavaScript(code) { const v = await wire.call('win.eval', { id: this.id, code: String(code) }); return v === '' || v == null ? undefined : JSON.parse(v); }
  async executeJavaScriptInIsolatedWorld(world, list) {
    let v;
    for (const x of list) v = await wire.call('win.eval', { id: this.id, code: String(x.code), world: 'td' + world });
    return v === '' || v == null ? undefined : JSON.parse(v);
  }
  async insertCSS(css) { const key = 'c' + (++this._calls); wire.send('win.css', { id: this.id, key, css: String(css) }); return key; }
  async removeInsertedCSS(key) { wire.send('win.css', { id: this.id, key }); }
  setWindowOpenHandler(fn) { this._opener = fn; }
  setZoomFactor(z) { this._zoom = z; wire.send('win.zoom', { id: this.id, z }); }
  getZoomFactor() { return this._zoom || 1; }
  setBackgroundThrottling() {}
  setAudioMuted(on) { wire.send('win.mute', { id: this.id, on: !!on }); }
  setIgnoreMenuShortcuts() {}
  openDevTools() { wire.send('win.tools', { id: this.id }); }
  isDevToolsOpened() { return false; }
  getOSProcessId() { return 0; }
  startDrag({ file, files, icon }) { wire.send('win.drag', { id: this.id, files: files || [file], icon: png64(icon) }); }
  close() { this._win.close(); }
}

const inside = (d, w, h) => ({ x: Math.round(d.workArea.x + (d.workArea.width - w) / 2), y: Math.round(d.workArea.y + (d.workArea.height - h) / 2) });

class BrowserWindow extends EventEmitter {
  constructor(o = {}) {
    super();
    const p = o.webPreferences || {};
    this.id = ++ids;
    const width = Math.round(o.width || 800), height = Math.round(o.height || 600);
    const at = o.x === undefined || o.y === undefined ? inside(screen.getPrimaryDisplay(), width, height) : { x: Math.round(o.x), y: Math.round(o.y) };
    this._s = {
      bounds: { ...at, width, height }, normal: null, inset: { x: 0, y: 0, width: 0, height: 0 }, visible: false, focused: false, max: false, min: false, full: false,
      title: o.title === undefined ? app.name : String(o.title), top: !!o.alwaysOnTop, resizable: o.resizable !== false, focusable: o.focusable !== false,
      minimizable: o.minimizable !== false, maximizable: o.maximizable !== false, closable: o.closable !== false, movable: o.movable !== false,
      fullscreenable: o.fullscreenable !== false, opacity: o.opacity === undefined ? 1 : o.opacity, minSize: [o.minWidth || 0, o.minHeight || 0], maxSize: [o.maxWidth || 0, o.maxHeight || 0], menuBar: !o.autoHideMenuBar,
    };
    this._dead = false;
    this._parent = o.parent || null;
    this.webContents = new WebContents(this, p);
    windows.set(this.id, this);
    // Its own title bar and edges: a window without the system's frame that can be resized.
    if (MAC) { this._s.protect = false; this._look = { vibrancy: o.vibrancy || '', effect: o.visualEffectState || '', movable: this._s.movable, closable: this._s.closable, fullscreenable: this._s.fullscreenable && this._s.resizable, firstMouse: !!o.acceptFirstMouse, larger: !!o.enableLargerThanScreen, round: o.roundedCorners !== false }; }
    const frameless = o.frame === false || (o.titleBarStyle === 'hidden' && !MAC);
    const env = { platform: process.platform, arch: process.arch, edges: frameless && !o.transparent && this._s.resizable && LINUX, log: VERBOSE, bar: this._bar(o) };
    const preloads = [...this.webContents.session._preloads.values(), ...(p.preload ? [p.preload] : [])].map((f) => `function(require,process,exports,module){${fs.readFileSync(f, 'utf8')}\n}`);
    wire.send('win.new', {
      id: this.id, ...this._s.bounds, title: this._s.title, frame: !frameless, titleBarStyle: o.titleBarStyle || '', transparent: !!o.transparent, background: o.transparent ? '' : o.backgroundColor || '#ffffff',
      top: this._s.top, skipTaskbar: !!o.skipTaskbar, focusable: this._s.focusable, resizable: this._s.resizable, minimizable: this._s.minimizable, maximizable: this._s.maximizable, contentSize: !!o.useContentSize,
      min: this._s.minSize, max: this._s.maxSize, type: o.type || '', shadow: o.hasShadow !== false, parent: this._parent ? this._parent.id : 0, modal: !!o.modal, icon: png64(o.icon),
      ...this._look, partition: this.webContents.session._name || '', autoplay: p.autoplayPolicy === 'no-user-gesture-required', throttle: p.backgroundThrottling !== false,
      token: this.webContents.token, script: `${BRIDGE.trimEnd()}(${JSON.stringify(this.webContents.token)},${JSON.stringify(env)},[${preloads}]);`,
    });
    if (this._s.opacity !== 1) this.setOpacity(this._s.opacity);
    if (o.fullscreen) this.setFullScreen(true);
    app.emit('browser-window-created', {}, this);
    app.emit('web-contents-created', {}, this.webContents);
    if (o.show !== false) this.show();
  }
  // titleBarOverlay: Windows' minimize, maximize and close over a page that draws the rest of its title bar (page/bridge.js).
  _bar(o) {
    const b = o.titleBarStyle === 'hidden' && !MAC && o.titleBarOverlay;
    return b ? { color: b.color || '#ffffff', symbol: b.symbolColor || '#000000', height: b.height || 32, min: this._s.minimizable, max: this._s.maximizable && this._s.resizable } : null;
  }
  static getAllWindows() { return [...windows.values()]; }
  static fromId(id) { return windows.get(id) || null; }
  static fromWebContents(wc) { return (wc && wc._win && !wc._win._dead && wc._win) || null; }
  static getFocusedWindow() { return [...windows.values()].find((w) => w._s.focused) || null; }

  _set(k, v) { if (!this._dead) wire.send('win.set', { id: this.id, k, v }); }
  loadURL(url) { return this.webContents.loadURL(String(url)); }
  loadFile(file, { query, search, hash } = {}) {
    const u = pathToFileURL(path.resolve(app.getAppPath(), file));
    if (query) u.search = new URLSearchParams(query).toString();
    else if (search) u.search = search;
    if (hash) u.hash = hash;
    const p = this.webContents.loadURL(u.href);
    p.catch(() => {}); // the caller may not look
    return p;
  }

  isDestroyed() { return this._dead; }
  close() {
    if (this._dead) return;
    const e = preventable();
    this.emit('close', e);
    if (!e.defaultPrevented) this.destroy();
  }
  destroy() {
    if (this._dead) return;
    this._dead = true;
    windows.delete(this.id);
    wire.send('win.gone', { id: this.id });
    for (const w of [...windows.values()]) if (w._parent === this) w.destroy();
    this.webContents.emit('destroyed');
    this.emit('closed');
    later(() => { if (!windows.size && !quitting && !app.emit('window-all-closed')) app.quit(); });
  }

  _show(on, focus) {
    if (this._dead) return;
    const was = this._s.visible;
    this._s.visible = on;
    wire.send('win.show', { id: this.id, on, focus });
    if (was !== on) later(() => { if (!this._dead) this.emit(on ? 'show' : 'hide'); });
  }
  show() { this._show(true, this._s.focusable); }
  showInactive() { this._show(true, false); }
  hide() { this._show(false, false); }
  isVisible() { return this._s.visible && !this._dead; }
  focus() { if (!this._dead && this._s.visible) wire.send('win.focus', { id: this.id }); }
  blur() { wire.send('win.blur', { id: this.id }); }
  isFocused() { return this._s.focused; }
  moveTop() { wire.send('win.raise', { id: this.id }); }
  minimize() { this._set('min', true); }
  restore() { this._set(this._s.min || !this._s.max ? 'min' : 'max', false); this._s.min = false; }
  isMinimized() { return this._s.min; }
  maximize() { if (!this._s.visible) this.show(); this._set('max', true); }
  unmaximize() { this._set('max', false); }
  isMaximized() { return this._s.max; }
  setFullScreen(on) { this._set('full', !!on); }
  isFullScreen() { return this._s.full; }
  isSimpleFullScreen() { return false; }
  setSimpleFullScreen(on) { this.setFullScreen(on); }

  getBounds() { return { ...this._s.bounds }; }
  getNormalBounds() { return { ...((this._s.max || this._s.full || this._s.min) && this._s.normal ? this._s.normal : this._s.bounds) }; }
  getContentBounds() { const b = this._s.bounds, i = this._s.inset; return { x: b.x + i.x, y: b.y + i.y, width: b.width - i.width, height: b.height - i.height }; }
  setBounds(b) {
    const n = { ...this._s.bounds };
    for (const k of ['x', 'y', 'width', 'height']) if (Number.isFinite(b[k])) n[k] = Math.round(b[k]);
    const was = this._s.bounds;
    this._s.bounds = n;
    this._set('bounds', { ...n, move: n.x !== was.x || n.y !== was.y, size: n.width !== was.width || n.height !== was.height });
  }
  setContentBounds(b) { const i = this._s.inset; this.setBounds({ x: b.x - i.x, y: b.y - i.y, width: b.width + i.width, height: b.height + i.height }); }
  getPosition() { return [this._s.bounds.x, this._s.bounds.y]; }
  setPosition(x, y) { this.setBounds({ x, y }); }
  getSize() { return [this._s.bounds.width, this._s.bounds.height]; }
  setSize(width, height) { this.setBounds({ width, height }); }
  getContentSize() { const b = this.getContentBounds(); return [b.width, b.height]; }
  setContentSize(w, h) { this.setBounds({ width: w + this._s.inset.width, height: h + this._s.inset.height }); }
  center() { this.setBounds(inside(screen.getDisplayMatching(this._s.bounds), this._s.bounds.width, this._s.bounds.height)); }
  setMinimumSize(w, h) { this._s.minSize = [w, h]; this._set('minSize', [w, h]); }
  getMinimumSize() { return [...this._s.minSize]; }
  setMaximumSize(w, h) { this._s.maxSize = [w, h]; this._set('maxSize', [w, h]); }
  setAspectRatio(r, extra) { this._set('aspect', MAC ? { r, width: (extra && extra.width) || 0, height: (extra && extra.height) || 0 } : r); }
  setResizable(on) { this._s.resizable = !!on; this._set('resizable', !!on); }
  isResizable() { return this._s.resizable; }
  setMovable(on) { this._s.movable = !!on; if (MAC) this._set('movable', !!on); }
  setMinimizable(on) { this._s.minimizable = !!on; }
  setMaximizable(on) { this._s.maximizable = !!on; }
  isMaximizable() { return this._s.maximizable; }
  setFullScreenable(on) { this._s.fullscreenable = !!on; }
  setClosable(on) { this._s.closable = !!on; }

  setTitle(t) { this._s.title = String(t); this._set('title', this._s.title); }
  getTitle() { return this._s.title; }
  setIcon(i) { this._set('icon', png64(i)); }
  setAlwaysOnTop(on, level) { this._s.top = !!on; this._set('top', { on: !!on, level: level || '' }); }
  isAlwaysOnTop() { return this._s.top; }
  setSkipTaskbar(on) { this._set('skipTaskbar', !!on); }
  setFocusable(on) { this._s.focusable = !!on; this._set('focusable', !!on); }
  isFocusable() { return this._s.focusable; }
  setVisibleOnAllWorkspaces(on, o) {
    if (MAC && !(o && o.skipTransformProcessType)) app.dock[o && o.visibleOnFullScreen ? 'hide' : 'show'](); // as Electron: only an app without a Dock icon goes over full-screen ones
    this._set('everywhere', { on: !!on, full: !!(o && o.visibleOnFullScreen) });
  }
  setIgnoreMouseEvents(on, o) { this._set('through', { on: !!on, forward: !!(o && o.forward) }); }
  setShape(rects) { this._set('shape', rects); }
  setOpacity(v) { this._s.opacity = v; this._set('opacity', v); }
  getOpacity() { return this._s.opacity; }
  setBackgroundColor(c) { this._set('background', String(c)); }
  setHasShadow(on) { this._set('shadow', !!on); }
  setContentProtection(on) { this._s.protect = !!on; this._set('protect', !!on); }
  isContentProtected() { return !!this._s.protect; }
  setVibrancy(v) { this._set('vibrancy', v || ''); }
  getMediaSourceId() { return MAC ? `window:${(!this._dead && wire.ask('win.handle', { id: this.id })) || 0}:0` : ''; }
  setProgressBar(v) { this._set('progress', v); }
  setOverlayIcon(i, text) { this._set('overlay', { icon: png64(i), text: text || '' }); }
  flashFrame(on) { this._set('flash', !!on); }
  setMenu() {}
  removeMenu() {}
  setMenuBarVisibility(on) { this._s.menuBar = !!on; }
  setAutoHideMenuBar() {}
  setTitleBarOverlay({ color, symbolColor: symbol, height } = {}) { this.webContents._in({ w: { ...(color ? { color } : {}), ...(symbol ? { symbol } : {}), ...(height ? { height } : {}) } }); }
  setParentWindow(w) { this._parent = w || null; this._set('parent', w ? w.id : 0); }
  getParentWindow() { return this._parent; }
  getChildWindows() { return [...windows.values()].filter((w) => w._parent === this); }
  getNativeWindowHandle() {
    const v = BigInt(this._dead ? 0 : wire.ask('win.handle', { id: this.id }) || 0);
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(v);
    return b;
  }

  // What the shell says of it. A change of our own is in _s already and comes back the same.
  _state(m) {
    const s = this._s, was = { ...s };
    s.focused = m.focused; s.max = m.max; s.min = m.min; s.full = m.full; s.inset = m.inset;
    if (!m.min) {
      if (!m.max && !m.full) s.normal = m.bounds;
      s.bounds = m.bounds;
    }
    const b = was.bounds, n = s.bounds;
    if (b.width !== n.width || b.height !== n.height) this.emit('resize');
    if (b.x !== n.x || b.y !== n.y) { this.emit('move'); if (!LINUX) this.emit('moved'); }
    if (was.max !== s.max || was.full !== s.full) this.webContents._in({ w: { on: s.max, full: s.full } });
    if (was.max !== s.max) this.emit(s.max ? 'maximize' : 'unmaximize');
    if (was.min !== s.min) this.emit(s.min ? 'minimize' : 'restore');
    if (was.full !== s.full) this.emit(s.full ? 'enter-full-screen' : 'leave-full-screen');
    if (was.focused !== s.focused) { this.emit(s.focused ? 'focus' : 'blur'); app.emit(s.focused ? 'browser-window-focus' : 'browser-window-blur', {}, this); }
  }
}
for (const [prop, get, set] of [['title', 'getTitle', 'setTitle'], ['resizable', 'isResizable', 'setResizable'], ['fullScreen', 'isFullScreen', 'setFullScreen']]) {
  Object.defineProperty(BrowserWindow.prototype, prop, { get() { return this[get](); }, set(v) { this[set](v); } });
}

// ---- messages from the pages ----

class IpcMain extends EventEmitter {
  constructor() { super(); this._h = new Map(); this.setMaxListeners(0); }
  handle(ch, fn) { if (this._h.has(ch)) throw new Error(`Attempted to register a second handler for '${ch}'`); this._h.set(ch, fn); }
  handleOnce(ch, fn) { this.handle(ch, (...a) => { this._h.delete(ch); return fn(...a); }); }
  removeHandler(ch) { this._h.delete(ch); }
}
const ipcMain = new IpcMain();

function fromPage(win, m) {
  const wc = win.webContents;
  const [kind, a, b, id] = m;
  if (kind === 'send' || kind === 'invoke') {
    const args = dec(b);
    const e = { sender: wc, senderFrame: wc.mainFrame, frameId: 1, processId: 0, reply: (...x) => wc.send(...x), returnValue: undefined };
    if (kind === 'send') { wc.ipc.emit(a, e, ...args); ipcMain.emit(a, e, ...args); return; }
    const h = wc.ipc._h.get(a) || ipcMain._h.get(a);
    const back = (r) => { if (!win._dead) wc._in({ r: id, ...r }); };
    if (!h) return back({ e: `Error: No handler registered for '${a}'` });
    Promise.resolve().then(() => h(e, ...args)).then((v) => back({ v: enc(v) })).catch((x) => { console.error(`Error occurred in handler for '${a}':`, x); back({ e: String(x) }); });
    return;
  }
  if (kind === 'log') {
    if (VERBOSE || a >= 3) console.log(`[page ${win.id}]`, b);
    const e = { message: b, level: ['debug', 'info', 'warning', 'error'][a], lineNumber: 0, sourceId: '' };
    wc.emit('console-message', e, a, b, 0, '');
  } else if (kind === 'zoom' && win._s.resizable && win._s.maximizable) win.isMaximized() ? win.unmaximize() : win.maximize();
  else if (kind === 'min') win.minimize();
  else if (kind === 'close') win.close();
}

// ---- the app ----

let quitting = false, exiting = false, again = null;
const app = new EventEmitter();
app.setMaxListeners(0);
const paths = {};
const switches = new Map();
const homeDir = (env, fallback) => process.env[env] || path.join(os.homedir(), fallback);
function xdgDir(key, fallback) {
  try {
    const m = new RegExp(`^XDG_${key}_DIR="(.*)"`, 'm').exec(fs.readFileSync(path.join(homeDir('XDG_CONFIG_HOME', '.config'), 'user-dirs.dirs'), 'utf8'));
    if (m) return m[1].replace('$HOME', os.homedir());
  } catch (_) { /* none */ }
  return path.join(os.homedir(), fallback);
}
function defaultPath(name) {
  const home = os.homedir();
  const support = MAC ? path.join(home, 'Library/Application Support') : WIN ? homeDir('APPDATA', 'AppData\\Roaming') : homeDir('XDG_CONFIG_HOME', '.config');
  const user = { desktop: ['DESKTOP', 'Desktop'], documents: ['DOCUMENTS', 'Documents'], downloads: ['DOWNLOAD', 'Downloads'], music: ['MUSIC', 'Music'], pictures: ['PICTURES', 'Pictures'], videos: ['VIDEOS', MAC ? 'Movies' : 'Videos'] }[name];
  if (user) return LINUX ? xdgDir(...user) : WIN ? wire.ask('folder', { name }) || path.join(home, user[1]) : path.join(home, user[1]);
  switch (name) {
    case 'home': return home;
    case 'appData': return support;
    case 'userData': return path.join(app.getPath('appData'), app.name);
    case 'sessionData': return app.getPath('userData');
    case 'cache': return MAC ? path.join(home, 'Library/Caches') : WIN ? homeDir('LOCALAPPDATA', 'AppData\\Local') : homeDir('XDG_CACHE_HOME', '.cache');
    case 'logs': return MAC ? path.join(home, 'Library/Logs', app.name) : path.join(app.getPath('userData'), 'logs');
    case 'temp': return os.tmpdir();
    case 'exe': return boot.exe;
    case 'module': return boot.exe;
    case 'crashDumps': return path.join(app.getPath('userData'), 'Crashpad');
    default: throw new Error(`Failed to get '${name}' path`);
  }
}
const login = (o = {}) => ({ path: o.path || boot.exe, args: o.args || [], name: o.name || '' });
let ready;
const isReady = new Promise((r) => { ready = r; });
Object.assign(app, {
  name: '', isPackaged: false, isReadyNow: false,
  whenReady: () => isReady, isReady: () => app.isReadyNow,
  getName: () => app.name, setName: (n) => { app.name = n; },
  getVersion: () => boot.pkg.version, getAppPath: () => boot.appDir,
  getPath: (n) => paths[n] || defaultPath(n),
  setPath: (n, p) => { paths[n] = p; if (n === 'userData') { fs.mkdirSync(p, { recursive: true }); wire.send('data', { dir: p }); } },
  setAppLogsPath: (p) => { if (p) paths.logs = p; },
  getLocale: () => sys.locale, getSystemLocale: () => sys.locale, getPreferredSystemLanguages: () => sys.languages || [sys.locale], getLocaleCountryCode: () => (/[-_]([A-Z]{2})/.exec(sys.locale) || [])[1] || '',
  commandLine: {
    appendSwitch: (k, v) => { switches.set(k, v === undefined ? '' : String(v)); }, appendArgument() {},
    hasSwitch: (k) => switches.has(k), getSwitchValue: (k) => switches.get(k) || '', removeSwitch: (k) => { switches.delete(k); },
  },
  requestSingleInstanceLock: (data) => {
    if (electronRuns()) { console.error('TwinDesk (the Electron version) runs already'); return false; }
    return !!wire.ask('lock', { name: app.getPath('userData'), argv: process.argv, cwd: process.cwd(), data });
  },
  hasSingleInstanceLock: () => true, releaseSingleInstanceLock: () => wire.send('unlock', {}),
  relaunch: (o = {}) => { again = { exe: o.execPath || boot.exe, args: o.args || process.argv.slice(1) }; },
  quit() {
    if (quitting) return;
    const e = preventable();
    app.emit('before-quit', e);
    if (e.defaultPrevented) return;
    quitting = true;
    for (const w of [...windows.values()]) { w.close(); if (!w._dead) { quitting = false; return; } } // one said no
    const w = preventable();
    app.emit('will-quit', w);
    if (w.defaultPrevented) { quitting = false; return; }
    app.exit(0);
  },
  exit(code = 0) {
    if (exiting) return;
    exiting = quitting = true;
    app.emit('quit', {}, code);
    wire.send('bye', { code, again });
    process.exit(code);
  },
  focus: (o) => { if (MAC) return void wire.send('app.focus', { steal: !!(o && o.steal) }); const w = [...windows.values()].find((x) => x.isVisible()); if (w) w.focus(); },
  hide() { wire.send('app.hide', {}); }, show() { wire.send('app.show', {}); },
  getAppMetrics: () => metrics(),
  getGPUFeatureStatus: () => ({}), getGPUInfo: async () => ({}), disableHardwareAcceleration() {}, disableDomainBlockingFor3DAPIs() {},
  setAppUserModelId: (id) => wire.send('app.id', { id: process.env.TWINDESK_PREVIEW ? id + '.preview' : id }), setBadgeCount: (n) => { wire.send('app.badge', { n }); return true; }, getBadgeCount: () => 0,
  setAsDefaultProtocolClient: (s) => MAC && !!wire.ask('app.scheme', { s, set: 1 }), isDefaultProtocolClient: (s) => MAC && !!wire.ask('app.scheme', { s }), removeAsDefaultProtocolClient: () => false,
  setLoginItemSettings: (o) => wire.send('app.login', { on: !!o.openAtLogin, ...login(o) }), getLoginItemSettings: (o) => ({ openAtLogin: false, ...(LINUX ? null : wire.ask('app.logins', login(o))) }),
  setActivationPolicy: (p) => wire.send('app.policy', { p }), setAccessibilitySupportEnabled() {}, setJumpList() {}, setUserTasks() {}, setAboutPanelOptions() {},
  addRecentDocument() {}, getFileIcon: async (p) => new NativeImage({ data: await wire.call('icon', { path: p }) }),
});
if (MAC) {
  let shown = true;
  const dock = (on) => { shown = on; app.setActivationPolicy(on ? 'regular' : 'accessory'); };
  app.dock = { hide: () => dock(false), show: async () => dock(true), isVisible: () => shown, setIcon: (i) => wire.send('app.icon', { icon: png64(i) }), setMenu() {}, setBadge: (t) => wire.send('app.badge', { text: String(t) }), bounce: () => 0, cancelBounce() {} };
}

// Its processes: this one, the shell, and the shell's web views.
function metrics() {
  const rows = wire.ask('procs', {}) || [];
  return rows.map((p) => ({ pid: p.pid, type: p.pid === process.pid ? 'Browser' : p.type, name: p.name, creationTime: 0, cpu: { percentCPUUsage: 0, idleWakeupsPerSecond: 0, cumulativeCPUUsage: p.cpu || 0 }, memory: { workingSetSize: p.kb || 0, peakWorkingSetSize: p.kb || 0 } }));
}

// The Electron version on the same settings: two would share one port and one identity.
function electronRuns() {
  if (!LINUX && !MAC) return false; // Windows: the shell knows its window
  try {
    const [, host, pid] = /^(.*)-(\d+)$/.exec(fs.readlinkSync(path.join(app.getPath('userData'), 'SingletonLock')));
    if (host !== os.hostname()) return false;
    process.kill(Number(pid), 0);
    return !LINUX || !fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').startsWith(boot.exe);
  } catch (_) { return false; }
}

// ---- displays ----

const screen = new EventEmitter();
screen.setMaxListeners(0);
const near = (p, r) => { const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.width - 1)), dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.height - 1)); return dx * dx + dy * dy; };
const shared = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
const best = (list, f) => list.reduce((a, d) => (f(d) < f(a) ? d : a), list[0]);
Object.assign(screen, {
  getAllDisplays: () => sys.displays.map((d) => structuredClone(d)),
  getPrimaryDisplay: () => structuredClone(sys.displays.find((d) => d.primary) || sys.displays[0]),
  getCursorScreenPoint: () => wire.ask('cursor', {}),
  getDisplayNearestPoint: (p) => structuredClone(best(sys.displays, (d) => near(p, d.bounds))),
  getDisplayMatching: (r) => { const d = best(sys.displays, (x) => -shared(r, x.bounds)); return shared(r, d.bounds) ? structuredClone(d) : screen.getDisplayNearestPoint({ x: r.x + r.width / 2, y: r.y + r.height / 2 }); },
  dipToScreenPoint: (p) => onNative(p, 'bounds', 'native', (d) => d.scaleFactor),
  screenToDipPoint: (p) => onNative(p, 'native', 'bounds', (d) => 1 / d.scaleFactor),
  dipToScreenRect: (_w, r) => rectBy(r, screen.dipToScreenPoint, (d) => d.scaleFactor),
  screenToDipRect: (_w, r) => rectBy(r, screen.screenToDipPoint, (d) => 1 / d.scaleFactor),
});
const onNative = (p, from, to, by) => { const d = best(sys.displays, (x) => near(p, x[from] || x.bounds)); const f = d[from] || d.bounds, t = d[to] || d.bounds; return { x: Math.round(t.x + (p.x - f.x) * by(d)), y: Math.round(t.y + (p.y - f.y) * by(d)) }; };
const rectBy = (r, point, by) => { const a = point({ x: r.x, y: r.y }); const d = screen.getDisplayMatching(r); return { ...a, width: Math.round(r.width * by(d)), height: Math.round(r.height * by(d)) }; };
function displaysNow(list) {
  const old = sys.displays;
  sys.displays = list;
  for (const d of list) {
    const was = old.find((x) => x.id === d.id);
    if (!was) screen.emit('display-added', {}, structuredClone(d));
    else {
      const changed = ['bounds', 'workArea', 'scaleFactor', 'rotation'].filter((k) => JSON.stringify(was[k]) !== JSON.stringify(d[k]));
      if (changed.length) screen.emit('display-metrics-changed', {}, structuredClone(d), changed);
    }
  }
  for (const d of old) if (!list.some((x) => x.id === d.id)) screen.emit('display-removed', {}, structuredClone(d));
}

// ---- clipboard ----

const clip = (what, a, type) => wire.ask('clip', { what, sel: type === 'selection' ? 1 : 0, ...a });
const clipboard = {
  readText: (t) => clip('text', {}, t) || '',
  writeText: (text, t) => { clip('write', { text: String(text) }, t); },
  readHTML: (t) => clip('html', {}, t) || '',
  writeHTML: (html, t) => { clip('write', { html: String(html) }, t); },
  readRTF: (t) => Buffer.from(clip('data', { format: 'text/rtf' }, t) || '', 'base64').toString('utf8'),
  readImage: (t) => new NativeImage((() => { const d = clip('image', {}, t); return d ? { data: d } : null; })()),
  writeImage: (i, t) => { clip('write', { image: png64(i) }, t); },
  readBookmark: () => ({ title: '', url: '' }),
  availableFormats: (t) => clip('formats', {}, t) || [],
  has: (f, t) => (clip('formats', {}, t) || []).includes(f),
  read: (f) => Buffer.from(clip('data', { format: f }) || '', 'base64').toString('utf8'),
  readBuffer: (f) => Buffer.from(clip('data', { format: f }) || '', 'base64'),
  writeBuffer: (f, b, t) => { clip('write', { data: [[f, Buffer.from(b).toString('base64')]] }, t); },
  write: (d, t) => { clip('write', { text: d.text, html: d.html, image: d.image ? png64(d.image) : undefined, data: d.rtf ? [['text/rtf', Buffer.from(d.rtf).toString('base64')]] : undefined }, t); },
  clear: (t) => { clip('clear', {}, t); },
};

// ---- menus and the tray ----

const LABELS = { quit: 'Quit', copy: 'Copy', cut: 'Cut', paste: 'Paste', pasteAndMatchStyle: 'Paste and Match Style', selectAll: 'Select All', undo: 'Undo', redo: 'Redo', close: 'Close Window', minimize: 'Minimize', delete: 'Delete', hide: 'Hide', about: 'About', togglefullscreen: 'Toggle Full Screen', hideOthers: 'Hide Others', unhide: 'Show All', zoom: 'Zoom', front: 'Bring All to Front', windowMenu: 'Window' };
const SUBMENUS = { windowMenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }] }; // the Mac's
let itemIds = 0;
class MenuItem {
  constructor(o) {
    Object.assign(this, { label: '', enabled: true, visible: true, checked: false, ...o });
    this.type = o.type || (o.submenu ? 'submenu' : 'normal');
    if (!this.label && o.role) this.label = (LABELS[o.role] || o.role) + (MAC && ['quit', 'hide', 'about'].includes(o.role) ? ' ' + app.name : '');
    if (MAC && !o.submenu && SUBMENUS[o.role]) { o = { ...o, submenu: SUBMENUS[o.role] }; this.type = 'submenu'; }
    this.commandId = ++itemIds;
    if (o.submenu) this.submenu = o.submenu instanceof Menu ? o.submenu : Menu.buildFromTemplate(o.submenu);
  }
}
class Menu extends EventEmitter {
  constructor() { super(); this.items = []; }
  static buildFromTemplate(t) { const m = new Menu(); for (const i of t) m.append(i instanceof MenuItem ? i : new MenuItem(i)); return m; }
  static setApplicationMenu(m) { if (MAC && appMenu) oldAppMenus = [appMenu, ...oldAppMenus].slice(0, OLD); appMenu = m; if (MAC) wire.send('app.menu', { items: m ? m._wire(true) : [] }); }
  static getApplicationMenu() { return appMenu; }
  append(i) { this.items.push(i); }
  insert(at, i) { this.items.splice(at, 0, i); }
  getMenuItemById(id) { for (const i of this.items) { if (i.id === id) return i; const s = i.submenu && i.submenu.getMenuItemById(id); if (s) return s; } return null; }
  _wire(keys) { return this.items.filter((i) => i.visible !== false || (keys && i.acceleratorWorksWhenHidden !== false)).map((i) => ({ ...(i.visible === false ? { hidden: 1 } : null), id: i.commandId, type: i.type, label: i.label, enabled: i.enabled !== false, checked: !!i.checked, role: i.role || '', key: i.accelerator || '', hint: i.sublabel || '', icon: png64(i.icon), items: i.submenu ? i.submenu._wire(keys) : undefined })); }
  _click(id, win) {
    for (const i of this.items) {
      if (i.commandId === id) {
        if (i.type === 'checkbox') i.checked = !i.checked;
        if (i.type === 'radio') { for (const x of this.items) if (x.type === 'radio') x.checked = x === i; }
        if (i.click) i.click(i, win || BrowserWindow.getFocusedWindow() || undefined, {});
        else if (i.role) role(i.role, win);
        return true;
      }
      if (i.submenu && i.submenu._click(id, win)) return true;
    }
    return false;
  }
  popup({ window, x, y, callback } = {}) {
    const win = window || BrowserWindow.getFocusedWindow();
    if (open) open.closePopup();
    open = this;
    this.emit('menu-will-show', {});
    wire.call('menu', { win: win ? win.id : 0, x, y, items: this._wire() }).then((id) => {
      if (open === this) open = null;
      this.emit('menu-will-close', {});
      if (id) this._click(id, win);
      if (callback) callback();
    }, () => { if (callback) callback(); });
  }
  closePopup() { wire.send('menu.close', {}); }
}
let appMenu = null, open = null, oldAppMenus = [];
const OLD = 20; // menus put in place of one that may be open: a click in that one still counts
function role(r, win) {
  if (r === 'quit') app.quit();
  else if (r === 'close' && win) win.close();
  else if (r === 'minimize' && win) win.minimize();
  else if (win) wire.send('win.edit', { id: win.id, what: r });
}
const trays = new Map();
// The Mac's menu bar tints a "…Template" picture and takes the @2x beside it, so it gets the file.
function trayIcon(image) {
  if (!MAC) return { icon: png64(image) };
  const i = asImage(image), file = !i._ops.length && i._src && i._src.path;
  return { ...(file ? { file } : { icon: png64(i), icon2: png64(i._two) }), template: i.isMacTemplateImage === undefined ? /Template(@\dx)?\.\w+$/.test(file || '') : i.isMacTemplateImage };
}
class Tray extends EventEmitter {
  constructor(image) {
    super();
    this.id = ++ids;
    this._old = [];
    if (!wire.ask('tray.new', { id: this.id, ...trayIcon(image) })) throw new Error('no tray on this desktop');
    trays.set(this.id, this);
  }
  setImage(i) { wire.send('tray.icon', { id: this.id, ...trayIcon(i) }); }
  setPressedImage() {}
  setToolTip(t) { wire.send('tray.tip', { id: this.id, text: String(t) }); }
  setTitle(t, o) { wire.send('tray.title', { id: this.id, text: String(t), mono: !!(o && o.fontType === 'monospacedDigit') }); }
  setIgnoreDoubleClickEvents() {}
  setContextMenu(m) { if (this._menu) this._old = [this._menu, ...this._old].slice(0, OLD); this._menu = m; wire.send('tray.menu', { id: this.id, items: m ? m._wire() : [] }); }
  popUpContextMenu(m) { (m || this._menu || new Menu()).popup({}); }
  displayBalloon({ title, content }) { new Notification({ title, body: content }).show(); }
  getBounds() { return wire.ask('tray.bounds', { id: this.id }) || { x: 0, y: 0, width: 0, height: 0 }; }
  isDestroyed() { return !trays.has(this.id); }
  destroy() { if (trays.delete(this.id)) wire.send('tray.gone', { id: this.id }); }
}

// ---- notifications ----

const notes = new Map();
class Notification extends EventEmitter {
  constructor(o = {}) { super(); this.id = ++ids; Object.assign(this, { title: '', body: '', silent: false, actions: [], ...o }); this.on('error', () => {}); }
  static isSupported() { return true; }
  show() {
    notes.set(this.id, this); // kept until it's gone, for its click
    wire.send('note', { id: this.id, title: String(this.title), body: String(this.body || ''), subtitle: this.subtitle || '', silent: !!this.silent, icon: png64(this.icon), urgency: this.urgency || '', stay: this.timeoutType === 'never',
      actions: (this.actions || []).map((a) => a.text || ''), reply: this.hasReply ? this.replyPlaceholder || ' ' : '', xml: this.toastXml || '' });
  }
  close() { wire.send('note.close', { id: this.id }); }
}

// ---- dialogs, the desktop ----

const split = (a, b) => (a instanceof BrowserWindow ? [a, b || {}] : [null, a || b || {}]);
const file = (kind) => async (a, b) => {
  const [win, o] = split(a, b);
  const v = await wire.call('dialog', { kind, win: win ? win.id : 0, title: o.title || '', at: o.defaultPath || '', button: o.buttonLabel || '', props: o.properties || [], filters: o.filters || [] });
  return kind === 'save' ? { canceled: !v.length, filePath: v[0] || '' } : { canceled: !v.length, filePaths: v };
};
const dialog = {
  showOpenDialog: file('open'), showSaveDialog: file('save'),
  showMessageBox: async (a, b) => {
    const [win, o] = split(a, b);
    const buttons = o.buttons && o.buttons.length ? o.buttons : ['OK'];
    const v = await wire.call('message', { win: win ? win.id : 0, type: o.type || '', title: o.title || '', message: o.message || '', detail: o.detail || '', buttons, def: o.defaultId || 0, cancel: o.cancelId === undefined ? -1 : o.cancelId, check: o.checkboxLabel || '', checked: !!o.checkboxChecked });
    return { response: v.button, checkboxChecked: !!v.checked };
  },
  showErrorBox: (title, content) => { console.error(title, content); dialog.showMessageBox({ type: 'error', message: title, detail: content }).catch(() => {}); },
};
const shell = {
  openExternal: (url) => wire.call('open', { url: String(url) }).then(() => {}),
  openPath: (p) => wire.call('open', { path: String(p) }).then(() => '', (e) => e.message),
  showItemInFolder: (p) => wire.send('reveal', { path: String(p) }),
  trashItem: (p) => wire.call('trash', { path: String(p) }).then(() => {}),
  beep: () => wire.send('beep', {}),
  writeShortcutLink: (p, op, o) => !!wire.ask('link', { path: p, op: typeof op === 'string' ? op : 'create', o: o || op }), readShortcutLink: (p) => wire.ask('link', { path: p, op: 'read' }),
};

// ---- the system ----

const nativeTheme = new EventEmitter();
nativeTheme.setMaxListeners(0);
let themeSource = 'system';
Object.defineProperties(nativeTheme, {
  shouldUseDarkColors: { get: () => (themeSource === 'system' ? !!sys.dark : themeSource === 'dark') },
  shouldUseHighContrastColors: { get: () => !!sys.contrast }, shouldUseInvertedColorScheme: { get: () => false }, prefersReducedTransparency: { get: () => !!sys.opaque },
  themeSource: { get: () => themeSource, set(v) { if (v === themeSource) return; const was = nativeTheme.shouldUseDarkColors; themeSource = v; wire.send('theme', { v }); if (was !== nativeTheme.shouldUseDarkColors) later(() => nativeTheme.emit('updated')); } },
});
const powerMonitor = new EventEmitter();
powerMonitor.setMaxListeners(0);
Object.assign(powerMonitor, {
  getSystemIdleTime: () => Math.floor(wire.ask('idle', {}) || 0),
  getSystemIdleState: (s) => (sys.locked ? 'locked' : powerMonitor.getSystemIdleTime() >= s ? 'idle' : 'active'),
  isOnBatteryPower: () => !!wire.ask('battery', {}), getCurrentThermalState: () => 'unknown',
});
const powerSaveBlocker = (() => { const on = new Set(); let n = 0; return { start: (type) => { on.add(++n); wire.send('awake', { id: n, type }); return n; }, stop: (id) => { if (on.delete(id)) wire.send('awake', { id, off: 1 }); }, isStarted: (id) => on.has(id) }; })();
const told = []; // the Mac's notifications by name: the look's
const systemPreferences = Object.assign(new EventEmitter(), {
  getAccentColor: () => { if (!sys.accent) throw new Error('none'); return sys.accent; }, getMediaAccessStatus: (k) => (LINUX ? 'granted' : wire.ask('access', { k })), askForMediaAccess: (k) => (LINUX ? Promise.resolve(true) : wire.call('access.ask', { k })),
  isTrustedAccessibilityClient: (ask) => (MAC ? !!wire.ask('trusted', { ask: !!ask }) : true), getUserDefault: (k, t) => wire.ask('default', { k, t }), getColor: () => '#000000', getAnimationSettings: () => ({ shouldRenderRichAnimation: true, scrollAnimationsEnabledBySystem: true, prefersReducedMotion: !!sys.still }),
  subscribeNotification: (name, fn) => { if (MAC) told.push({ name, fn, id: told.length + 1 }); return told.length; }, subscribeWorkspaceNotification: () => 0, unsubscribeNotification(id) { const x = told.find((y) => y.id === id); if (x) x.fn = null; }, unsubscribeWorkspaceNotification() {},
});
const hot = new Map();
const globalShortcut = {
  register: (a, fn) => { if (hot.has(a) || !wire.ask('key', { a })) return false; hot.set(a, fn); return true; },
  registerAll: (l, fn) => l.forEach((a) => globalShortcut.register(a, fn)), isRegistered: (a) => hot.has(a),
  unregister: (a) => { if (hot.delete(a)) wire.send('key.off', { a }); }, unregisterAll: () => { for (const a of [...hot.keys()]) globalShortcut.unregister(a); },
};
// Windows: the monitors by name, for page/bridge.js's capture; no pictures of them, no windows.
const desktopCapturer = { getSources: async ({ types = [] } = {}) => {
  if (!WIN || types.includes('window')) notYet('desktopCapturer.getSources');
  return WIN && types.includes('screen') ? sys.displays.map((d, i) => ({ id: `screen:${i}:0`, name: `Screen ${i + 1}`, display_id: String(d.id), thumbnail: nativeImage.createEmpty(), appIcon: null })) : [];
} };
const net = { fetch: (...a) => fetch(...a), isOnline: () => Object.values(os.networkInterfaces()).flat().some((i) => i && !i.internal), get online() { return net.isOnline(); } };

const sessions = new Map();
function makeSession(name) {
  const s = new EventEmitter();
  const schemes = new Map();
  return Object.assign(s, {
    _name: name, _preloads: new Map(), registerPreloadScript: ({ id, filePath }) => { const k = id || filePath; s._preloads.set(k, filePath); return k; }, unregisterPreloadScript: (id) => { s._preloads.delete(id); },
    isPersistent: () => !name || name.startsWith('persist:'), resolveProxy: async (url) => proxyFor(url), setProxy: async () => {}, fetch: net.fetch,
    setPermissionRequestHandler(fn) { s._ask = fn; }, setPermissionCheckHandler(fn) { s._check = fn; }, setDisplayMediaRequestHandler(fn) { s._display = fn; }, setDevicePermissionHandler() {}, setCertificateVerifyProc() {},
    clearCache: async () => {}, clearStorageData: async () => {}, closeAllConnections: async () => {}, setSpellCheckerEnabled() {}, setUserAgent() {}, getUserAgent: () => '',
    webRequest: new Proxy({}, { get: (_t, k) => () => notYet('session.webRequest.' + String(k)) }), cookies: { get: async () => [], set: async () => {}, flushStore: async () => {} },
    protocol: { isProtocolHandled: (n) => schemes.has(n), handle(n, fn) { schemes.set(n, fn); notYet('protocol.handle'); }, unhandle: (n) => schemes.delete(n) },
  });
}
// As the desktop's environment says; a proxy set in the desktop's own settings isn't read yet.
function proxyFor(url) {
  const u = new URL(url), e = process.env;
  const p = u.protocol === 'https:' ? e.https_proxy || e.HTTPS_PROXY : e.http_proxy || e.HTTP_PROXY;
  const no = (e.no_proxy || e.NO_PROXY || '').split(',').map((x) => x.trim().replace(/^\*?\./, '')).filter(Boolean);
  if (!p || no.some((x) => x === '*' || u.hostname === x || u.hostname.endsWith('.' + x))) return 'DIRECT';
  return 'PROXY ' + new URL(p).host;
}
const session = { defaultSession: makeSession(''), fromPartition: (n) => { if (!sessions.has(n)) sessions.set(n, makeSession(n)); return sessions.get(n); } };
const protocol = Object.assign(session.defaultSession.protocol, { registerSchemesAsPrivileged() {} });

const utilityProcess = {
  fork(file2, args = [], o = {}) {
    const c = cp.fork(file2, args, { execPath: process.env.TWINDESK_NODE, execArgv: ['-r', path.join(__dirname, 'child.js'), ...(o.execArgv || [])], env: o.env || process.env, cwd: o.cwd, serialization: 'advanced', stdio: [...(Array.isArray(o.stdio) ? o.stdio : ['ignore', o.stdio === 'ignore' ? 'ignore' : o.stdio === 'pipe' ? 'pipe' : 'inherit', o.stdio === 'ignore' ? 'ignore' : o.stdio === 'pipe' ? 'pipe' : 'inherit']), 'ipc'] });
    const u = new EventEmitter();
    Object.assign(u, { stdout: c.stdout, stderr: c.stderr, postMessage: (m) => { if (c.connected) c.send(m); }, kill: () => c.kill() });
    Object.defineProperty(u, 'pid', { get: () => (c.exitCode === null && c.signalCode === null ? c.pid : undefined) });
    c.on('spawn', () => u.emit('spawn'));
    c.on('message', (m) => u.emit('message', m));
    c.on('error', (e) => u.emit('error', 'FatalError', e.message, ''));
    c.on('exit', (code) => { u.emit('exit', code === null ? 1 : code); app.emit('child-process-gone', {}, { type: 'Utility', reason: code ? 'crashed' : 'clean-exit', exitCode: code, name: o.serviceName || '' }); });
    return u;
  },
};

// ---- what the shell says ----

function onEvent(m) {
  const win = m.id !== undefined ? windows.get(m.id) : null;
  switch (m.e) {
    case 'page': if (win) fromPage(win, JSON.parse(m.m)); return;
    case 'state': if (win) win._state(m); return;
    case 'close': if (win) win.close(); return;
    case 'draw': app.emit('drawn', m); return; // (a test's)
    case 'load': {
      if (!win) return;
      const wc = win.webContents;
      if (m.url) wc._url = m.url;
      if (m.at === 'start') { wc._loading = true; wc.emit('did-start-loading'); }
      else if (m.at === 'commit') { wc.emit('did-navigate', {}, wc._url, 200, ''); wc.emit('dom-ready'); }
      else if (m.at === 'done') { wc._loading = false; wc.emit('did-finish-load'); wc.emit('did-stop-loading'); if (!win._ready) { win._ready = true; win.emit('ready-to-show'); } }
      else if (m.at === 'fail') { wc._loading = false; console.error('[page]', m.url, m.why); wc.emit('did-fail-load', {}, -2, m.why || '', m.url, true); }
      return;
    }
    case 'leave': { // a link in the page to another one
      if (!win) return;
      const e = preventable({ url: m.url });
      win.webContents.emit('will-navigate', e, m.url);
      if (!e.defaultPrevented && !win._dead) win.webContents.loadURL(m.url).catch(() => {});
      return;
    }
    case 'popup': {
      if (!win || !win.webContents._opener) return;
      const r = win.webContents._opener({ url: m.url, frameName: '', features: '', disposition: 'new-window' });
      if (r && r.action === 'allow') { const w = new BrowserWindow(r.overrideBrowserWindowOptions || {}); w.loadURL(m.url).catch(() => {}); }
      return;
    }
    case 'title': if (win) { const e = preventable(); win.emit('page-title-updated', e, m.title, true); if (!e.defaultPrevented) win.setTitle(m.title); } return;
    case 'crashed': if (win) { const d = { reason: m.why || 'crashed', exitCode: 1 }; win.webContents.emit('render-process-gone', {}, d); app.emit('render-process-gone', {}, win.webContents, d); } return;
    case 'stuck': if (win) win.emit(m.on ? 'unresponsive' : 'responsive'); return;
    case 'tray': { const t = trays.get(m.id); if (!t) return; if (m.item) [t._menu, ...t._old].some((x) => x && x._click(m.item)); else t.emit(m.what || 'click', {}, m.bounds || {}, m.at || {}); return; }
    case 'menu': [appMenu, ...oldAppMenus].some((x) => x && x._click(m.item)); return;
    case 'resized': if (win) win.emit('resized'); return;
    case 'input': { // a key, held until this has said whether the page (and the menus) get it
      const e = preventable();
      const { e: _e, id: _id, n, ...input } = m;
      try { if (win) win.webContents.emit('before-input-event', e, { ...input, modifiers: ['shift', 'control', 'alt', 'meta'].filter((k) => m[k]) }); } finally { if (win && !win._dead) wire.send('win.key', { id: m.id, n, go: !e.defaultPrevented }); }
      return;
    }
    case 'note': {
      const n = notes.get(m.id);
      if (!n) return;
      if (m.what === 'action') n.emit('action', {}, m.index);
      else if (m.what === 'reply') n.emit('reply', {}, m.text);
      else if (m.what === 'failed') n.emit('failed', {}, m.why);
      else n.emit(m.what);
      if (m.what === 'close' || m.what === 'failed') notes.delete(m.id);
      return;
    }
    case 'displays': displaysNow(m.list); return;
    case 'theme': {
      const dark = nativeTheme.shouldUseDarkColors, accent = sys.accent;
      sys.dark = m.dark;
      sys.accent = m.accent;
      if (dark !== nativeTheme.shouldUseDarkColors) nativeTheme.emit('updated');
      if (accent !== sys.accent) {
        systemPreferences.emit('accent-color-changed', {}, sys.accent);
        for (const x of told) if (x.fn && x.name === 'AppleColorPreferencesChangedNotification') x.fn(x.name, {}, '');
      }
      return;
    }
    case 'power': if (m.what === 'lock-screen') sys.locked = true; if (m.what === 'unlock-screen') sys.locked = false; powerMonitor.emit(m.what); return;
    case 'second': app.emit('second-instance', {}, m.argv, m.cwd, m.data); return;
    case 'openurl': app.emit('open-url', preventable(), m.url); return;
    case 'activate': app.emit('activate', {}, windows.size > 0); return;
    case 'key': { const fn = hot.get(m.a); if (fn) fn(); return; }
    case 'quit': app.quit(); return;
    default: if (VERBOSE) console.log('[shell] ?', m.e);
  }
}

function $start(o) {
  boot = o;
  app.name = o.pkg.productName || o.pkg.name;
  app.isPackaged = o.packaged;
  for (const a of o.args) { const m = /^--([^=]+)(?:=(.*))?$/s.exec(a); if (m) switches.set(m[1], m[2] || ''); }
  if (switches.get('user-data-dir')) app.setPath('userData', path.resolve(switches.get('user-data-dir')));
  Object.assign(sys, wire.ask('hello', { name: app.name, pid: process.pid }));
  wire.listen((m) => { try { onEvent(m); } catch (e) { console.error('[main]', e && e.stack || e); } }, () => { if (!exiting) { exiting = true; process.exit(1); } });
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => app.quit());
  later(() => { app.isReadyNow = true; app.emit('will-finish-launching'); app.emit('ready', {}, {}); ready(); });
}

module.exports = {
  $start, app, BrowserWindow, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, MenuItem, nativeImage, nativeTheme, net, Notification,
  powerMonitor, powerSaveBlocker, protocol, screen, session, shell, systemPreferences, Tray, utilityProcess,
  safeStorage: require('./safestorage.js')({ wire, app }), webContents: { getAllWebContents: () => [...windows.values()].map((w) => w.webContents), fromId: (id) => { const w = windows.get(id); return w ? w.webContents : undefined; } },
};
