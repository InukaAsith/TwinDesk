// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins in the windows of a phone's screen, apps and camera (ctx.phoneWindow, docs/plugins.md), the same on Windows,
// Linux and the Mac (*/phoneview.js). Loaded by shared/plugin-services.js for the first plugin that asked for it.
//   api(h) → {on('open' | 'close' | 'app' | 'rotate', fn), list(), button(win, {icon, title, op}), layer(win, {js, css, data})}
// A layer is a file of the plugin running in that window's page, in a JavaScript world of its own: it sees the page but not
// its code, and gets `layer` (LAYER below). Until one is put there the window has nothing of this but a function in its
// preload that nobody calls, and until it calls capture() not one listener: the window's own input path is as it was.
'use strict';

const fs = require('fs');
const path = require('path');
const P = require('./protocol.js');

const CH = 'phoneview:layer';
const PRELOAD_WORLD = 999; // Electron's context isolation
const HIDDEN = ['sound', 'netsound', 'mic']; // they only play the phone's sound
const NAMES = ['open', 'close', 'app', 'rotate'];
const ACT = { down: 0, up: 1, move: 2, cancel: 3 };
const MAX_JS = 2 * 1024 * 1024;
const num = (v) => (Number.isFinite(v) ? v : 0);
const unit = (v) => Math.max(0, Math.min(1, num(v)));

// Runs in the window's page, in its layer's own world. host: the preload's bridge {send, on}.
function LAYER(host, data, run) {
  const canvas = document.getElementById('screen');
  const fns = { message: [], size: [], lock: [], stop: [] };
  const emit = (n, x) => { for (const f of fns[n].slice()) { try { f(x); } catch (e) { host.send({ t: 'error', text: String((e && e.stack) || e) }); } } };
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:40';
  document.body.appendChild(root);
  let seen = null, last = null, swallowed = false, dead = false;
  const pressed = new Set(); // mouse buttons it kept from the phone: their release is told wherever the pointer is by then
  const locked = () => document.pointerLockElement === canvas;
  const mods = (e) => ({ shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey });
  const ask = (e, x) => {
    let eat = false;
    try { eat = seen(x) === true; } catch (err) { host.send({ t: 'error', text: String((err && err.stack) || err) }); }
    if (eat) { e.preventDefault(); e.stopImmediatePropagation(); }
    return eat;
  };
  const key = (e) => ask(e, { type: e.type, code: e.code, key: e.key, repeat: e.repeat, ...mods(e) });
  const mouse = (e) => {
    if (e.target !== canvas && !locked() && !(pressed.size && /^pointer(up|cancel|move)$/.test(e.type))) return; // the bars stay TwinDesk's
    const r = canvas.getBoundingClientRect();
    const x = { type: { pointerdown: 'mousedown', pointerup: 'mouseup', pointercancel: 'mouseup', pointermove: 'mousemove', wheel: 'wheel' }[e.type], x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, dx: e.movementX || 0, dy: e.movementY || 0, button: e.button, buttons: e.buttons, pointer: e.pointerType || 'mouse', ...mods(e) };
    if (e.type === 'wheel') { x.deltaX = e.deltaX; x.deltaY = e.deltaY; }
    // A second button while one is held comes from the browser as a move that names it.
    if (e.type === 'pointermove' && e.button >= 0) x.type = e.buttons & ([1, 4, 2, 8, 16][e.button] || 0) ? 'mousedown' : 'mouseup';
    const eat = ask(e, x);
    if (e.type === 'pointerdown') swallowed = eat;
    if (x.type === 'mousedown' && eat) pressed.add(e.button);
    else if (e.type === 'pointerup' || e.type === 'pointercancel') pressed.clear(); // the last one
    else if (x.type === 'mouseup') pressed.delete(e.button);
  };
  const menu = (e) => { if (swallowed) { e.preventDefault(); e.stopImmediatePropagation(); } };
  const blur = () => { pressed.clear(); try { seen({ type: 'blur' }); } catch (_) { /* its own trouble */ } };
  const ALL = [['keydown', key], ['keyup', key], ['pointerdown', mouse], ['pointerup', mouse], ['pointercancel', mouse], ['pointermove', mouse], ['wheel', mouse], ['contextmenu', menu]];
  const listen = (on) => {
    const f = on ? 'addEventListener' : 'removeEventListener';
    for (const [n, fn] of ALL) window[f](n, fn, { capture: true, passive: false });
    window[f]('blur', blur);
  };
  const lockChange = () => emit('lock', locked());
  document.addEventListener('pointerlockchange', lockChange);
  const layer = {
    data, root,
    get canvasRect() { const r = canvas.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; },
    get size() { return last || { width: canvas.width, height: canvas.height }; },
    get locked() { return locked(); },
    capture(fn) { if (dead) return; if (seen) listen(false); seen = typeof fn === 'function' ? fn : null; if (seen) listen(true); },
    touch: (action, id, x, y) => host.send({ t: 'touch', action, id, x, y }),
    scroll: (x, y, dx, dy) => host.send({ t: 'scroll', x, y, dx, dy }),
    pointerLock: async (on) => { try { if (on) await canvas.requestPointerLock(); else if (locked()) document.exitPointerLock(); return true; } catch (_) { return false; } },
    send: (msg) => host.send({ t: 'msg', msg }),
    on: (n, fn) => { if (!fns[n]) throw new Error('on: ' + Object.keys(fns).join(', ')); fns[n].push(fn); return () => { fns[n] = fns[n].filter((f) => f !== fn); }; },
  };
  host.on((m) => {
    if (m.t === 'msg') emit('message', m.msg);
    else if (m.t === 'size') { last = m.size; emit('size', m.size); } else if (m.t === 'stop' && !dead) {
      emit('stop');
      dead = true;
      if (seen) listen(false);
      seen = null;
      document.removeEventListener('pointerlockchange', lockChange);
      if (locked()) document.exitPointerLock();
      root.remove();
    }
  });
  try { run(layer); } catch (e) { host.send({ t: 'error', text: String((e && e.stack) || e) }); }
}

// A button in the window's title bar, as its own look there (Linux and the Mac have no .ctl of their own).
const BUTTON_CSS = `.td-plugin-ctl { -webkit-app-region: no-drag; --app-region: no-drag; width: 26px; height: 24px; border: 0; border-radius: 6px; background: none; display: grid; place-items: center; padding: 0; flex: none; }
.td-plugin-ctl:hover { background: var(--hover); }
.td-plugin-ctl svg { width: 15px; height: 15px; fill: none; stroke: var(--text); stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }`;
function BUTTON(layer) {
  const { title, d } = layer.data;
  const b = document.createElement('button');
  b.className = 'ctl td-plugin-ctl';
  b.title = title;
  b.setAttribute('aria-label', title);
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', d);
  svg.appendChild(p);
  b.appendChild(svg);
  b.addEventListener('click', (e) => { if (e.isTrusted) layer.send('press'); });
  const at = document.getElementById('b-rail');
  at.parentNode.insertBefore(b, at);
  layer.on('stop', () => b.remove());
}

class PhoneWindows {
  constructor(S) {
    this.S = S;
    this.subs = new Set(); // {name, fn}
    this.known = new Map(); // window id → what the plugins were told of it
    this.watched = new Map(); // PhoneViews → its listeners
    this.layers = new Map(); // key → layer
    this.stops = new WeakSet(); // plugins (h) whose layers go when they stop
    this.seq = 0;
    this.offs = [];
  }

  // Every phone's windows, whichever phones came since.
  units() { return this.S.units().filter((u) => u && u.views && u.views.views); }
  _device(u) { return u.id || (u.link && u.link.id) || this.S.phoneIds()[0] || ''; }
  _find(win) {
    const id = win && typeof win === 'object' ? win.id : win;
    for (const u of this.units()) { const v = u.views.views.get(Number(id)) || u.views.views.get(id); if (v && !HIDDEN.includes(v.kind) && v.win && !v.win.isDestroyed()) return { u, v }; }
    return null;
  }
  _view(u, v) {
    const s = v.size || {};
    return { id: v.id, device: this._device(u), kind: v.kind, app: v.app || (v.kind === 'screen' ? u.views.activeApp || '' : ''), title: String(v.title || ''), width: s.width || 0, height: s.height || 0, focused: !!v.win && !v.win.isDestroyed() && v.win.isFocused(),
      fingers: v.native || v.relay || v.usb ? 1 : 10 }; // only wireless debugging and the USB cable to an Android phone hold several
  }
  list() {
    const out = [];
    for (const u of this.units()) for (const v of u.views.views.values()) if (!HIDDEN.includes(v.kind) && v.win && !v.win.isDestroyed()) out.push(this._view(u, v));
    return out;
  }

  _watch() {
    for (const { views } of this.units()) {
      if (this.watched.has(views)) continue;
      const l = { change: () => this._look(), size: (v) => this._size(v) };
      views.on('change', l.change);
      views.on('size', l.size);
      this.watched.set(views, l);
    }
  }
  _start() {
    if (this.offs.length) return;
    this._watch();
    this.known = new Map(this.list().map((w) => [w.id, w]));
    this.offs.push(
      this.S.onUp(() => setTimeout(() => { if (this.offs.length) { this._watch(); this._look(); } }, 500)),
      this.S.hear(P.T.PHONE_ACTIVE_APP, () => setImmediate(() => this._look())),
    );
  }
  _maybeStop() {
    if (this.subs.size || this.layers.size) return;
    for (const f of this.offs.splice(0)) f();
    for (const [views, l] of this.watched) { views.removeListener('change', l.change); views.removeListener('size', l.size); }
    this.watched.clear();
    this.known.clear();
  }
  _emit(name, w) { for (const s of [...this.subs]) if (s.name === name) s.fn(w); }
  _look() {
    const now = new Map(this.list().map((w) => [w.id, w]));
    for (const [id, w] of this.known) if (!now.has(id)) { this.known.delete(id); for (const x of [...this.layers.values()]) if (x.win === id) this._drop(x, true); this._emit('close', w); }
    for (const [id, w] of now) {
      const was = this.known.get(id);
      this.known.set(id, w);
      if (!was) this._emit('open', w);
      else if (was.app !== w.app) this._emit('app', w);
    }
  }
  _size(v) {
    const f = this._find(v);
    if (!f) return;
    const w = this._view(f.u, f.v), was = this.known.get(w.id);
    for (const x of this.layers.values()) if (x.win === w.id) x.post({ t: 'size', size: { width: w.width, height: w.height } });
    this._look();
    this.known.set(w.id, w);
    if (was && was.width && (was.width > was.height) !== (w.width > w.height)) this._emit('rotate', w);
  }

  // Puts code in a window: {post, remove}. body: the source of a function(layer).
  _put(h, win, { body, css, data, url, onMessage, onClose }) {
    const f = this._find(win);
    if (!f) throw new Error('That window is closed');
    if (!this.ipc) {
      this.ipc = true;
      this.S.el.ipcMain.on(CH, (e, m) => { const x = m && this.layers.get(m.key); if (x && e.sender === x.wc) this._from(x, m); });
    }
    const wc = f.v.win.webContents;
    const key = `${++this.seq}`;
    const x = { key, win: f.v.id, wc, world: 1200 + this.seq, down: new Map(), ready: false, queue: [], onMessage, onClose, h };
    x.post = (m) => { if (!x.ready) x.queue.push(m); else if (!wc.isDestroyed()) wc.send(CH, { key, m }); };
    x.end = () => {
      if (wc.isDestroyed()) return;
      wc.send(CH, { key, m: { t: 'stop' } });
      if (x.css) wc.removeInsertedCSS(x.css).catch(() => {});
    };
    // Taken away while it was still starting: it ends as soon as it can hear it, or it would keep the window's keys.
    const gone = () => { if (this.layers.has(key)) return false; x.end(); return true; };
    x.start = async () => {
      await wc.executeJavaScriptInIsolatedWorld(PRELOAD_WORLD, [{ code: `twindeskLayers(${JSON.stringify(key)}, ${x.world}, ${JSON.stringify(h.m.name)})` }]);
      if (gone()) return;
      if (css) x.css = await wc.insertCSS(css);
      if (gone()) return;
      const code = `(${LAYER})(globalThis.twindeskLayer, ${JSON.stringify(data === undefined ? null : data)}, function (layer) {\n${body}\n})`;
      await wc.executeJavaScriptInIsolatedWorld(x.world, [{ code, ...(url ? { url } : {}) }]);
      if (gone()) return;
      x.ready = true;
      for (const m of x.queue.splice(0)) x.post(m);
    };
    this.layers.set(key, x);
    this._start();
    const go = () => { if (!wc.isDestroyed() && this.layers.has(key)) x.start().catch((e) => { this.S.log(`[plugins] ${h.id}: phone window: ${e.message}`); this._drop(x); x.end(); }); };
    if (wc.isLoading()) wc.once('did-finish-load', go); else go();
    if (!this.stops.has(h)) { this.stops.add(h); h.onStop(() => { for (const l of [...this.layers.values()]) if (l.h === h) this._drop(l); }); }
    return x;
  }
  _from(x, m) {
    const d = m.m || {};
    const f = this._find(x.win);
    if (d.t === 'msg') return x.onMessage(d.msg);
    if (d.t === 'error') return this.S.log(`[plugins] ${x.h.id}: phone window: ${String(d.text).slice(0, 1000)}`);
    if (!f || !f.v.size || !x.h.alive()) return undefined;
    const { width, height } = f.v.size;
    if (d.t === 'scroll') return f.u.views._input(f.v, { t: 'scroll', x: unit(d.x) * width, y: unit(d.y) * height, hs: num(d.dx), vs: num(d.dy) });
    if (d.t !== 'touch' || !Object.hasOwn(ACT, d.action) || !Number.isInteger(d.id) || d.id < 0 || d.id > 9) return undefined;
    return this._touch(x, f, d.action, d.id, unit(d.x), unit(d.y));
  }
  _touch(x, f, action, id, px, py) {
    if (action === 'down') x.down.set(id, [px, py]);
    else if (!x.down.has(id)) return; // never pressed, or let go already
    else if (action === 'move') x.down.set(id, [px, py]);
    else x.down.delete(id);
    const up = action === 'up' || action === 'cancel';
    f.u.views._input(f.v, { t: 'touch', action: ACT[action], pointer: id, x: px * f.v.size.width, y: py * f.v.size.height, buttons: up ? 0 : 1, actionButton: 0 });
  }
  _drop(x, closed = false) {
    if (!this.layers.delete(x.key)) return;
    const f = closed ? null : this._find(x.win);
    if (f && f.v.size) for (const [id, [px, py]] of [...x.down]) this._touch(x, f, 'up', id, px, py); // no finger stays on the phone
    if (x.ready) x.end();
    if (x.onClose) x.onClose();
    this._maybeStop();
  }

  api(h) {
    return {
      on: (name, fn) => {
        if (!NAMES.includes(name) || typeof fn !== 'function') throw new Error(`on: ${NAMES.join(', ')}`);
        const s = { name, fn: (w) => h.safe(fn, w) };
        this.subs.add(s);
        this._start();
        const off = () => { if (this.subs.delete(s)) this._maybeStop(); };
        h.onStop(off);
        return off;
      },
      list: () => this.list(),
      // icon: one of the Deck's symbols by name, or the d of a 24 x 24 path. Pressed: the plugin's op, with {win}.
      button: (win, o) => {
        const icons = require('./deck-icons.js');
        const d = String((o && icons.PATHS && icons.PATHS[o.icon]) || (o && o.icon) || '');
        if (!/^[Mm][0-9A-Za-z ,.\-]{4,4000}$/.test(d)) throw new Error('icon');
        const x = this._put(h, win, {
          body: `(${BUTTON})(layer)`, css: BUTTON_CSS, data: { title: String((o && o.title) || h.m.name).slice(0, 80), d },
          onMessage: () => { const f = this._find(x.win); if (f) h.call(String(o.op), { ...(o.args && typeof o.args === 'object' ? o.args : {}), win: this._view(f.u, f.v) }).then((r) => { if (!r.ok) this.S.log(`[plugins] ${h.id}: ${r.error}`); }); },
        });
        return { remove: () => this._drop(x) };
      },
      layer: (win, o) => {
        const { insidePath } = require('./plugin-model.js');
        const file = (p, re) => { if (!insidePath(p, re)) throw new Error(`a file inside the plugin: ${p}`); const t = fs.readFileSync(path.join(h.dir, ...p.split('/')), 'utf8'); if (t.length > MAX_JS) throw new Error('too large'); return t; };
        const fns = { message: [], closed: [] };
        const x = this._put(h, win, {
          body: file(o && o.js, /\.js$/), css: o.css ? file(o.css, /\.css$/) : '', data: o.data, url: `twindesk-plugin://${h.id}/${o.js}`,
          onMessage: (m) => { for (const f of fns.message) h.safe(f, m); }, onClose: () => { for (const f of fns.closed) h.safe(f); },
        });
        return {
          send: (msg) => { if (!this.layers.has(x.key)) return false; x.post({ t: 'msg', msg }); return true; },
          on: (n, fn) => { if (!fns[n] || typeof fn !== 'function') throw new Error('on: message, closed'); fns[n].push(fn); return () => { fns[n] = fns[n].filter((f) => f !== fn); }; },
          remove: () => this._drop(x),
        };
      },
    };
  }
}

module.exports = { PhoneWindows, LAYER, BUTTON, CH };
