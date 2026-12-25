// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ctx.screen (docs/plugins.md): the displays, and a picture of one. Nothing is taken before the person at this computer
// allows it: h.guard (shared/plugin-host.js) asks, remembers and refuses. Loaded once a plugin that asked for `screen` starts.
// Windows, the Mac (with Screen Recording) and X11: Electron's desktopCapturer. Wayland lets no app read the screen, so an
// installed tool takes it (shared/debuglocal.js waylandShot), every display in one picture.
'use strict';

const GONE_MS = 250; // the question's window leaves the screen before the picture is taken
const MAX_WAITING = 4;

const num = (v, lo, hi, d) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const isWayland = () => process.platform === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY);

function union(list) {
  const x = Math.min(...list.map((d) => d.x)), y = Math.min(...list.map((d) => d.y));
  return { x, y, width: Math.max(...list.map((d) => d.x + d.width)) - x, height: Math.max(...list.map((d) => d.y + d.height)) - y };
}

// The part of `rect` (desktop points) inside `area`, or null.
function within(rect, area) {
  const r = ['x', 'y', 'width', 'height'].map((k) => rect[k]);
  if (!r.every(Number.isFinite) || r[2] <= 0 || r[3] <= 0) return null;
  const x = Math.max(r[0], area.x), y = Math.max(r[1], area.y);
  const width = Math.min(r[0] + r[2], area.x + area.width) - x, height = Math.min(r[1] + r[3], area.y + area.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

// The pixels of `rect` in a picture of `size` that covers `area`.
function pixels(rect, area, size) {
  const sx = size.width / area.width, sy = size.height / area.height;
  const x = Math.min(size.width - 1, Math.round((rect.x - area.x) * sx)), y = Math.min(size.height - 1, Math.round((rect.y - area.y) * sy));
  return { x, y, width: Math.max(1, Math.min(size.width - x, Math.round(rect.width * sx))), height: Math.max(1, Math.min(size.height - y, Math.round(rect.height * sy))) };
}

const smaller = (img, k) => { const s = img.getSize(); return img.resize({ width: Math.max(1, Math.round(s.width * k)), height: Math.max(1, Math.round(s.height * k)), quality: 'best' }); };

// The picture as a file, made smaller until it's within `most` bytes (0: any size).
function encode(img, { jpeg, quality, most }) {
  let q = quality;
  for (;;) {
    const data = jpeg ? img.toJPEG(q) : img.toPNG();
    if (!most || data.length <= most) return { img, data };
    const s = img.getSize();
    if (Math.max(s.width, s.height) <= 64) throw new Error('maxBytes is too small for a picture');
    if (jpeg && q > 50) q = Math.max(50, q - 15);
    else img = smaller(img, Math.min(0.9, Math.max(0.3, Math.sqrt(most / data.length) * 0.95)));
  }
}

class PluginScreen {
  // S: PluginServices (el, system). shot, wayland and wait: for the tests.
  constructor(S, { shot, tool, wayland = isWayland, wait = GONE_MS } = {}) {
    this.S = S;
    this.wayland = wayland;
    this.wait = wait;
    this.shot = shot || (() => require('./debuglocal.js').waylandShot());
    this.tool = tool || (() => require('./debuglocal.js').waylandTool());
    this.last = Promise.resolve();
    this.waiting = 0;
  }

  displays() {
    const { screen } = this.S.el;
    const first = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((d) => ({ id: d.id, name: d.label || '', ...d.bounds, scale: d.scaleFactor, primary: d.id === first }));
  }

  // '' or why there can be no picture on this computer.
  why() {
    if (this.S.system === 'mac' && this.S.el.systemPreferences.getMediaAccessStatus('screen') !== 'granted') return 'Screen Recording isn’t allowed for TwinDesk in System Settings';
    if (this.wayland() && !this.tool()) return 'Wayland: needs spectacle, grim or gnome-screenshot';
    return '';
  }

  async _grab(want, list) {
    const { desktopCapturer, nativeImage } = this.S.el;
    const all = { display: list.length === 1 ? want.id : 'all', area: union(list) };
    if (this.wayland()) return { img: nativeImage.createFromBuffer((await this.shot()).bin), ...all };
    const area = all.area, scale = Math.max(...list.map((d) => d.scale));
    // Room for the largest display, and for one source that holds them all (X11).
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(area.width * scale), height: Math.round(area.height * scale) } });
    if (!sources.length) throw new Error('No picture: this computer may be locked, or its displays off');
    const one = sources.find((s) => String(s.display_id) === String(want.id)) || (sources.length === list.length ? sources[list.indexOf(want)] : null);
    if (one) return { img: one.thumbnail, display: want.id, area: { x: want.x, y: want.y, width: want.width, height: want.height } };
    // One picture for several displays. Otherwise it isn't known which display each one is: say so rather than show another.
    if (sources.length !== 1) throw new Error('No picture of that display');
    return { img: sources[0].thumbnail, ...all };
  }

  async _take(o, want, list) {
    const g = await this._grab(want, list);
    let img = g.img, area = g.area;
    const taken = img.getSize();
    if (!taken.width || !taken.height) throw new Error('The picture is empty');
    if (o.rect) {
      const r = within(o.rect, area);
      if (!r) throw new Error('rect is outside the picture');
      img = img.crop(pixels(r, area, taken));
      area = r;
    }
    const s = img.getSize(), side = num(o.maxSide, 16, 32768, 0);
    if (side && Math.max(s.width, s.height) > side) img = smaller(img, side / Math.max(s.width, s.height));
    const jpeg = o.format === 'jpeg';
    const out = encode(img, { jpeg, quality: Math.round(num(o.quality, 30, 95, 80)), most: num(o.maxBytes, 1, Infinity, 0) });
    return { data: out.data, mime: jpeg ? 'image/jpeg' : 'image/png', ...out.img.getSize(), display: g.display, area, at: Date.now() };
  }

  // One picture at a time, whoever asks.
  _next(fn) {
    if (this.waiting >= MAX_WAITING) return Promise.reject(new Error('Too many pictures at once'));
    this.waiting += 1;
    const p = this.last.then(fn);
    this.last = p.catch(() => {}).then(() => { this.waiting -= 1; });
    return p;
  }

  api(h) {
    return {
      displays: () => this.displays(),
      why: () => this.why(),
      allowed: () => h.allowed('screen'),
      onAllowed: (fn) => h.onAllowed('screen', fn),
      capture: async (o) => {
        o = o && typeof o === 'object' ? { ...o } : {};
        const why = this.why();
        if (why) throw new Error(why);
        const pick = () => {
          const list = this.displays();
          const want = o.display === undefined ? list.find((d) => d.primary) || list[0] : list.find((d) => d.id === o.display);
          if (!want) throw new Error('No such display');
          return [want, list];
        };
        const [, list] = pick(); // a wrong display isn't worth a question
        const pass = await h.guard('screen', { why: o.why, all: this.wayland() && list.length > 1 });
        return this._next(async () => {
          if (pass.asked && this.wait) await new Promise((r) => setTimeout(r, this.wait));
          pass.check(); // taken back while it waited
          const r = await this._take(o, ...pick());
          pass.check();
          pass.used();
          return r;
        });
      },
    };
  }
}

module.exports = { PluginScreen, union, within, pixels, encode };
