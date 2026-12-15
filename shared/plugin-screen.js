// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The plugins' screen (capability `screen`, docs/plugins.md; only plugins that come with TwinDesk): the
// displays, a picture of one with what it takes to map a point of it back onto the desktop, and image
// tools on Electron's nativeImage. Main process only: shared/plugin-host.js gives it to the plugins.
//   displays() → [{index, id, primary, bounds {x, y, width, height}, scale, pixels {width, height}}]
//       bounds: the desktop's points (Electron's DIPs, as its screen module gives them), pixels: physical
//   capture({display, rect, maxSide, format, quality}) → {bin, mime, meta}
//       display: an index (default: the primary); rect: only that part (desktop points); maxSide: the
//       picture's longer side at most (default: as taken); format 'png' | 'jpeg'
//       meta: {display (its index, or 'all' when one picture holds every display: Wayland, or X11's one
//       source), bounds (the desktop points the picture covers), taken {width, height} (pixels as
//       captured), width, height (as sent), scale (picture pixels per desktop point), tool, at}
//   image: size(buf), diff(a, b, {grid}) → {changed (0–1 of the cells), cells: [{x, y, width, height}]}
// Windows and the Mac: Electron's desktopCapturer (the Mac: with Screen Recording allowed); Linux on
// Wayland: an installed tool (shared/debuglocal.js waylandShot), all displays in one picture.
'use strict';

const union = (list) => {
  const x = Math.min(...list.map((d) => d.bounds.x));
  const y = Math.min(...list.map((d) => d.bounds.y));
  return {
    x, y,
    width: Math.max(...list.map((d) => d.bounds.x + d.bounds.width)) - x,
    height: Math.max(...list.map((d) => d.bounds.y + d.bounds.height)) - y,
  };
};

// The picture's pixels for a rectangle of desktop points, inside a picture covering `bounds`.
function toPixels(rect, bounds, size) {
  const sx = size.width / bounds.width, sy = size.height / bounds.height;
  const x = Math.max(0, Math.round((rect.x - bounds.x) * sx));
  const y = Math.max(0, Math.round((rect.y - bounds.y) * sy));
  return {
    x, y,
    width: Math.max(1, Math.min(size.width - x, Math.round(rect.width * sx))),
    height: Math.max(1, Math.min(size.height - y, Math.round(rect.height * sy))),
  };
}

function electronScreen(el = require('electron')) {
  const wayland = () => process.platform === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY);

  function displays() {
    const primary = el.screen.getPrimaryDisplay().id;
    return el.screen.getAllDisplays().map((d, index) => ({
      index, id: d.id, primary: d.id === primary, bounds: { ...d.bounds }, scale: d.scaleFactor,
      pixels: { width: Math.round(d.bounds.width * d.scaleFactor), height: Math.round(d.bounds.height * d.scaleFactor) },
    }));
  }

  // The picture holding `display` (an index; default the primary): {img, display, bounds, tool}.
  async function grab(display) {
    const list = displays();
    if (!list.length) throw new Error('no display');
    const want = Number.isInteger(display) && list[display] ? list[display] : list.find((d) => d.primary) || list[0];
    if (wayland()) {
      const r = await require('./debuglocal.js').waylandShot();
      return { img: el.nativeImage.createFromBuffer(r.bin), display: list.length === 1 ? 0 : 'all', bounds: union(list), tool: r.data.tool };
    }
    const all = union(list);
    const scale = Math.max(...list.map((d) => d.scale));
    const size = { width: Math.round(Math.max(all.width * scale, ...list.map((d) => d.pixels.width))), height: Math.round(Math.max(all.height * scale, ...list.map((d) => d.pixels.height))) };
    const sources = await el.desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    if (!sources.length) throw new Error(process.platform === 'darwin' ? 'no screen: Screen Recording isn’t allowed for TwinDesk' : 'no screen');
    const src = sources.find((s) => s.display_id && String(s.display_id) === String(want.id))
      || (sources.length === list.length ? sources[want.index] : null);
    if (src) return { img: src.thumbnail, display: want.index, bounds: want.bounds, tool: 'electron' };
    return { img: sources[0].thumbnail, display: list.length === 1 ? 0 : 'all', bounds: list.length === 1 ? want.bounds : all, tool: 'electron' }; // one source for every display (X11)
  }

  async function capture({ display, rect, maxSide = 0, format = 'png', quality = 80 } = {}) {
    const g = await grab(display);
    let img = g.img;
    const taken = img.getSize();
    if (!taken.width) throw new Error('an empty picture (Screen Recording isn’t allowed?)');
    let bounds = g.bounds;
    if (rect) {
      const r = { x: Number(rect.x), y: Number(rect.y), width: Number(rect.width), height: Number(rect.height) };
      if (![r.x, r.y, r.width, r.height].every(Number.isFinite) || r.width <= 0 || r.height <= 0) throw new Error('rect: x, y, width and height in desktop points');
      const inside = { x: Math.max(r.x, bounds.x), y: Math.max(r.y, bounds.y) };
      inside.width = Math.min(r.x + r.width, bounds.x + bounds.width) - inside.x;
      inside.height = Math.min(r.y + r.height, bounds.y + bounds.height) - inside.y;
      if (inside.width <= 0 || inside.height <= 0) throw new Error('rect is outside the picture');
      img = img.crop(toPixels(inside, bounds, taken));
      bounds = inside;
    }
    let size = img.getSize();
    const side = Number(maxSide) || 0;
    if (side > 0 && Math.max(size.width, size.height) > side) {
      const k = side / Math.max(size.width, size.height);
      img = img.resize({ width: Math.max(1, Math.round(size.width * k)), height: Math.max(1, Math.round(size.height * k)), quality: 'best' });
      size = img.getSize();
    }
    const jpeg = format === 'jpeg';
    const bin = jpeg ? img.toJPEG(Math.max(30, Math.min(95, Number(quality) || 80))) : img.toPNG();
    return {
      bin,
      mime: jpeg ? 'image/jpeg' : 'image/png',
      meta: { display: g.display, bounds, taken, width: size.width, height: size.height, scale: size.width / bounds.width, tool: g.tool, at: Date.now() },
    };
  }

  return { displays, capture };
}

// Image tools on nativeImage: the picture's size, and where two pictures differ (each one made smaller
// first, then compared cell by cell: a cell differs when its average differs by more than a few levels).
function electronImage(el = require('electron')) {
  const load = (buf) => el.nativeImage.createFromBuffer(Buffer.isBuffer(buf) ? buf : Buffer.alloc(0));
  return {
    size: (buf) => load(buf).getSize(),
    diff(a, b, { grid = 16 } = {}) {
      const ia = load(a), ib = load(b);
      const sa = ia.getSize(), sb = ib.getSize();
      if (!sa.width || sa.width !== sb.width || sa.height !== sb.height) return { changed: 1, cells: [{ x: 0, y: 0, width: sb.width, height: sb.height }] };
      const w = Math.min(256, sa.width), h = Math.max(1, Math.round(sa.height * (w / sa.width)));
      const pa = ia.resize({ width: w, height: h }).toBitmap(), pb = ib.resize({ width: w, height: h }).toBitmap();
      return gridDiff(pa, pb, w, h, grid, sa);
    },
  };
}

// Two BGRA bitmaps of w×h: the cells of a grid×grid split whose average colour differs, in the
// original picture's pixels (size).
function gridDiff(pa, pb, w, h, grid, size) {
  const n = Math.max(1, Math.min(64, grid | 0));
  const cells = [];
  for (let gy = 0; gy < n; gy++) {
    for (let gx = 0; gx < n; gx++) {
      const x0 = Math.floor((gx * w) / n), x1 = Math.floor(((gx + 1) * w) / n);
      const y0 = Math.floor((gy * h) / n), y1 = Math.floor(((gy + 1) * h) / n);
      let sum = 0, count = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * w + x) * 4;
          sum += Math.abs(pa[i] - pb[i]) + Math.abs(pa[i + 1] - pb[i + 1]) + Math.abs(pa[i + 2] - pb[i + 2]);
          count += 3;
        }
      }
      if (count && sum / count > 3) {
        const kx = size.width / w, ky = size.height / h;
        cells.push({ x: Math.round(x0 * kx), y: Math.round(y0 * ky), width: Math.round((x1 - x0) * kx), height: Math.round((y1 - y0) * ky) });
      }
    }
  }
  return { changed: cells.length / (n * n), cells };
}

module.exports = { electronScreen, electronImage, gridDiff, toPixels, union };
