// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The window Flick draws in (shared/flick.js): one see-through window over the display the pointer is on, that takes no
// click and no focus. Made for an animation, gone LINGER_MS after it, so nothing is left behind it. The page in it is ours
// (flick.html) or a plugin's scene, in the plugins' sandbox; both get the same messages and say close() when they're done:
//   {do: 'hold' | 'go', side, at, x, y, dx, dy, land, width, height, count, files, drag, leaving}, {do: 'at', at, x, y},
//   {do: 'pics', files}, {do: 'off'}, {do: 'follow', x, y} (a drag held here: the pointer), {do: 'drop'}
// A drag that isn't a flick has a page and a window of its own (`edge`): a small one at the border, flick-edge.html, with no
// graphics of its own, no picture of the screen and no pointer to follow.
// A scene with a `light` gets our own page under it in that colour, without the files: the edge glows and bends, and the
// scene itself never sees the screen.
'use strict';

const path = require('path');

const LINGER_MS = 2500; // the next flick in a row starts at once
// Nothing here stays: whatever is or isn't heard, each of these ends it.
const MAX_MS = 6000; // let go: a scene that never says it's done is taken away
const HOLD_MS = 10000; // held at the edge: the picture goes, the files are still held
const CARRY_MS = 20000; // a drag held here, the picture with it
const LAST_MS = 27000; // from its first moment, and nothing makes it longer: the window itself goes
const READY_MS = 4000; // a page that isn't there by then: too late to be worth showing
const FOLLOW_MS = 16;
const SHOT_MS = 160;
const EDGE = [230, 460]; // the small one: how far into the screen, how long along the border
const START_MS = 1800; // for a drag to begin here

class FlickWindow {
  // o: the Flick: language(), accent(), windows(), dragging(), still(bounds) → a data URL of that part of the screen, or ''
  constructor(o) {
    this.o = o;
    this.w = null;
    this.key = ''; // the page it has
    this.e = null; // what it shows
    this.b = null; // the display's bounds
    this.timers = {};
    this.under = null; // the light under a scene, another of these
  }

  _timer(name, ms, fn) { clearTimeout(this.timers[name]); this.timers[name] = ms ? setTimeout(fn, ms) : null; }

  get holding() { return !!this.e && this.e.do === 'hold' && !this.e.over; }

  close() {
    if (this.under) this.under.close();
    this.under = null;
    for (const k of Object.keys(this.timers)) this._timer(k, 0);
    clearInterval(this.following);
    this.following = null;
    const w = this.w;
    this.w = null;
    this.e = null;
    this.waiting = null;
    this.key = '';
    if (w && !w.isDestroyed()) w.destroy();
  }

  _make(scene, b, page) {
    const { BrowserWindow } = require('electron');
    const mac = process.platform === 'darwin';
    const plugin = scene && this.o.windows().scene(scene.id, scene.html); // {webPreferences, file} or null: off by now
    const w = new BrowserWindow({
      ...b, show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, thickFrame: false, title: 'TwinDesk',
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, focusable: false, skipTaskbar: true,
      enableLargerThanScreen: true, ...(mac ? { type: 'panel' } : process.platform === 'linux' ? { type: 'notification' } : {}),
      webPreferences: plugin ? { ...plugin.webPreferences, backgroundThrottling: false }
        : { preload: path.join(__dirname, 'plugin-page-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
    });
    w.setMenuBarVisibility(false);
    w.setIgnoreMouseEvents(true); // a drag held over it goes to what's under it
    w.setAlwaysOnTop(true, 'screen-saver');
    if (mac) w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', (e) => e.preventDefault());
    w.webContents.ipc.on('plugin-page', (_e, m) => { if (m && m.close === true && this.w === w) this._done(); });
    w.webContents.on('render-process-gone', () => { if (this.w === w) this.close(); });
    w.on('closed', () => { if (this.w === w) this.close(); });
    w.ready = new Promise((resolve) => { w.webContents.once('did-finish-load', () => resolve(true)); setTimeout(resolve, READY_MS, false); });
    w.loadFile(plugin ? plugin.file : path.join(__dirname, page), { query: { language: this.o.language(), accent: this.o.accent ? this.o.accent() || '' : '' } }).catch(() => {});
    return w;
  }

  // The animation is over: nothing on the screen, and the window soon gone.
  _done() {
    this._timer('end', 0);
    clearInterval(this.following);
    this.following = null;
    this.e = null;
    this.waiting = null;
    this._timer('last', 0);
    if (this.w && !this.w.isDestroyed()) this.w.hide();
    this._timer('gone', LINGER_MS, () => this.close());
  }

  // What comes while the beginning is still on its way (the still of the screen, a page that loads) waits for it: a quick
  // throw is let go by then, and a `hold` after its `go` would be held for good.
  _say(m) {
    if (this.waiting) return void this.waiting.push(m);
    const w = this.w;
    if (w && !w.isDestroyed()) w.webContents.send('plugin-msg', m);
  }

  // Held for too long: it goes as if taken back.
  _tired() {
    if (!this.e) return;
    this.e.over = 'off';
    this._say({ do: 'off' });
    this._timer('end', 1500, () => this._done());
  }

  // A drag held here: the picture goes where the pointer goes, until it's let go.
  _follow() {
    clearInterval(this.following);
    const { screen } = require('electron');
    const since = Date.now();
    let was = false, last = '';
    this.following = setInterval(() => {
      if (Date.now() - since > CARRY_MS) return void this.drop();
      const on = this.o.dragging ? !!this.o.dragging() : false;
      if ((was && !on) || (!was && !on && Date.now() - since > START_MS)) return void this.drop();
      was = was || on;
      const p = screen.getCursorScreenPoint(), key = p.x + ',' + p.y;
      if (key === last || !this.b) return;
      last = key;
      this._say({ do: 'follow', x: p.x - this.b.x, y: p.y - this.b.y });
    }, FOLLOW_MS);
  }

  drop() {
    if (!this.following) return;
    clearInterval(this.following);
    this.following = null;
    this._say({ do: 'drop' });
    this._timer('end', MAX_MS, () => this._done());
  }

  async show(m, scene) {
    if (m.do === 'drop') return this.drop();
    const begins = m.do === 'hold' || (m.do === 'go' && !!m.side), light = (scene && scene.light) || '';
    if (begins && !light && this.under) { this.under.close(); this.under = null; }
    if (light && begins) this.under ||= new FlickWindow({ ...this.o, language: () => this.o.language(), still: this.o.still && ((b) => this.o.still(b)) });
    const lit = this.under && m.do !== 'pics' ? this.under.show({ ...m, drag: false, soft: m.drag && !m.flick, light, files: [] }).catch(() => {}) : null;
    if (!begins) { // about what's shown
      if (!this.e || this.e.over) return;
      if (m.do === 'at') { this.e.at = m.at; this._say({ do: 'at', ...place(this.e, this.b), at: m.at }); return; }
      if (m.do === 'pics') return this._say({ do: 'pics', files: pics(m.files) });
      this.e.over = m.do;
      if (this.waiting && m.do === 'off') return void this._done(); // taken back before any of it was seen
      this._say(m.do === 'go' ? { ...event(this.e, this.b), do: 'go' } : { do: 'off' });
      this._timer('end', MAX_MS, () => this._done());
      return;
    }
    const { screen } = require('electron');
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const whole = { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height }, b = m.edge ? small(m, whole) : whole;
    const key = scene ? `${scene.id}/${scene.html}` : m.edge ? 'edge' : 'own';
    if (this.w && (this.w.isDestroyed() || this.key !== key)) this.close();
    if (!this.w) { this.w = this._make(scene, b, m.edge ? 'flick-edge.html' : 'flick.html'); this.key = key; }
    this._timer('gone', 0);
    clearInterval(this.following);
    this.following = null;
    const w = this.w, e = this.e = { ...m }, waiting = this.waiting = [];
    this._timer('last', LAST_MS, () => this.close());
    if (!this.b || this.b.x !== b.x || this.b.y !== b.y || this.b.width !== b.width || this.b.height !== b.height || !w.isVisible()) { this.b = b; w.setBounds(b); }
    // A still of the screen for ours to bend, taken before anything of it shows. Never a plugin's, and not waited for long.
    const shot = scene || m.edge || !this.o.still ? '' : await Promise.race([Promise.resolve(this.o.still(b)).catch(() => ''), new Promise((r) => setTimeout(r, SHOT_MS, ''))]);
    if (lit) await lit; // under it, and its still taken
    if (!(await w.ready)) { if (this.w === w) this.close(); return; }
    if (this.e !== e || w.isDestroyed()) return; // a newer one, or taken back meanwhile
    w.webContents.send('plugin-msg', { ...(m.edge ? { ...event(e, whole), ...at(e, whole, b) } : event(e, b)), do: m.do, data: scene ? scene.data : null, ...(shot ? { screen: shot } : {}) });
    this.waiting = null;
    for (const x of waiting) this._say(x);
    if (!w.isVisible()) w.showInactive();
    if (process.platform !== 'darwin') w.moveTop();
    const carried = m.do === 'go' && m.drag && !m.leaving && !m.edge;
    if (m.do === 'hold' && !e.over) this._timer('end', HOLD_MS, () => this._tired());
    else this._timer('end', carried ? CARRY_MS + MAX_MS : MAX_MS, () => this._done());
    if (carried) this._follow();
  }
}

// (x, y): where on the edge; (dx, dy): into the screen from there; land: where a file let go comes to rest. In the page's pixels.
function place(e, b) {
  return {
    x: e.side === 'left' ? 0 : e.side === 'right' ? b.width : e.at * b.width,
    y: e.side === 'top' ? 0 : e.side === 'bottom' ? b.height : e.at * b.height,
  };
}

// The small window's part of the display, round the place on its border; and that place in it.
function small(e, b) {
  const p = place(e, b), across = e.side === 'left' || e.side === 'right';
  const w = Math.min(EDGE[across ? 0 : 1], b.width), h = Math.min(EDGE[across ? 1 : 0], b.height);
  const near = (v, size, all) => Math.round(Math.min(Math.max(v - size / 2, 0), all - size));
  return { x: b.x + near(p.x, w, b.width), y: b.y + near(p.y, h, b.height), width: w, height: h };
}
const at = (e, whole, b) => { const p = place(e, whole); return { x: p.x - (b.x - whole.x), y: p.y - (b.y - whole.y), width: b.width, height: b.height }; };

const pics = (l) => l.map((f) => ({ name: f.name, dir: !!f.dir, thumb: f.thumb ? 'data:image/jpeg;base64,' + f.thumb : '' }));

function event(e, b) {
  const across = e.side === 'left' || e.side === 'right';
  const { x, y } = place(e, b);
  const dx = e.side === 'left' ? 1 : e.side === 'right' ? -1 : 0, dy = e.side === 'top' ? 1 : e.side === 'bottom' ? -1 : 0;
  const deep = Math.min(520, (across ? b.width : b.height) * 0.36);
  const keep = (v, max) => Math.min(Math.max(v, 120), Math.max(120, max - 120));
  return {
    leaving: !!e.leaving, drag: !!e.drag, flick: !!e.flick, side: e.side, at: e.at, x, y, dx, dy, width: b.width, height: b.height,
    land: { x: across ? x + dx * deep : keep(x, b.width), y: across ? keep(y, b.height) : y + dy * deep },
    count: e.count, files: pics(e.files || []), ...(e.light ? { light: e.light, soft: !!e.soft } : {}),
  };
}

module.exports = { FlickWindow, event, small };
