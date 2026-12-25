// SPDX-License-Identifier: GPL-3.0-only
'use strict';

const POPUP_FRAME_TIMEOUT = 1800;
const POPUP_SEND_TIMEOUT = 2800;
const STATIC_REFRESH_MS = 220;
const SLOW_POPUP = 500;
const SIZE_TOLERANCE = 2; // fractional scaling and even video dimensions

// KWin sends one tightly packed I420 frame for the union of the window and
// its popup chain. Keep each receiver's pull and previous picture independent.
class Layer {
  pull(send) {
    this.send = send;
    this.flush();
  }

  publish(frame) {
    if (!this.previous && this.started) {
      clearTimeout(this.initial);
      this.elapsed('first frame');
    }
    this.previous = frame;
    this.pending = true;
    this.flush();
  }

  elapsed(stage) {
    const ms = Date.now() - this.started;
    if (ms >= SLOW_POPUP) console.warn('[KDE windows] slow popup', stage, ms, 'ms');
  }

  // A static window or menu can finish painting before WebRTC is live.
  refresh() {
    if (this.started) {
      this.elapsed('WebRTC connected');
      this.connected = true;
      // ICE can be connected before the receiver has attached its decoder.
      clearTimeout(this.replay);
      this.replay = setTimeout(() => {
        if (this.previous) this.publish(this.previous);
      }, STATIC_REFRESH_MS);
    }
    if (this.previous) this.publish(this.previous);
  }

  flush() {
    if (!this.pending || !this.send) return;
    const send = this.send;
    this.send = null;
    this.pending = false;
    send(this.previous);
  }
}

function planes({ width, height }) {
  const w = Math.ceil(width / 2), h = Math.ceil(height / 2), y = width * height;
  return [[0, width, height], [y, w, h], [y + w * h, w, h]];
}

// Restore only the pixels obscured by a higher menu. The rest of the
// underlying window keeps updating, even with an open submenu.
function extract(frame, rect, covers, previous) {
  const { width, height } = rect;
  const result = { width, height };
  const src = planes(frame), dst = planes(result);
  const [offset, stride, rows] = dst[2];
  const data = result.data = Buffer.allocUnsafeSlow(offset + stride * rows);
  const restore = previous?.width === width && previous?.height === height;
  for (let p = 0; p < 3; p++) {
    const [start, sw, sh] = src[p], [out, w, h] = dst[p];
    const x = Math.min(sw - w, rect.x >> (p ? 1 : 0));
    const y = Math.min(sh - h, rect.y >> (p ? 1 : 0));
    for (let row = 0; row < h; row++) {
      const from = start + (y + row) * sw + x;
      frame.data.copy(data, out + row * w, from, from + w);
    }
    if (!restore) continue;
    const step = p ? 2 : 1;
    for (const cover of covers) {
      const left = Math.max(0, Math.floor((cover.x - rect.x) / step));
      const right = Math.min(w, Math.ceil((cover.x + cover.width - rect.x) / step));
      if (right <= left) continue;
      const top = Math.max(0, Math.floor((cover.y - rect.y) / step));
      const bottom = Math.min(h, Math.ceil((cover.y + cover.height - rect.y) / step));
      for (let row = top; row < bottom; row++) {
        const pos = out + row * w;
        previous.data.copy(data, pos + left, pos + left, pos + right);
      }
    }
  }
  return result;
}

function fits(frame, rect) {
  return rect.width > 0 && rect.height > 0 && rect.width <= frame.width && rect.height <= frame.height &&
    rect.x + rect.width <= frame.width + SIZE_TOLERANCE && rect.y + rect.height <= frame.height + SIZE_TOLERANCE;
}

class Layers {
  constructor() {
    this.main = new Layer();
    this.menus = new Map();
    this.cached = new Map();
  }

  popup(uuid, fail) {
    const layer = new Layer();
    layer.started = Date.now();
    // A missing popup picture must not leave an invisible grab on the
    // application. Its failure only releases the menu, never the owner.
    const clear = () => {
      clearTimeout(layer.initial);
      clearTimeout(layer.outbound);
      clearTimeout(layer.replay);
    };
    const timeout = reason => {
      if (this.menus.get(uuid) !== layer) return;
      clear();
      fail(reason);
    };
    if (fail) {
      layer.initial = setTimeout(() => timeout('KWin did not provide a popup frame'), POPUP_FRAME_TIMEOUT);
      layer.outbound = setTimeout(() => timeout(layer.connected
        ? 'Popup video did not start sending' : 'Popup WebRTC handshake timed out'), POPUP_SEND_TIMEOUT);
      layer.sent = () => clearTimeout(layer.outbound);
    }
    this.menus.set(uuid, layer);
    // Renewing a WebRTC session does not repaint an idle Wayland surface.
    const saved = this.cached.get(uuid);
    if (saved) layer.publish(saved);
    layer.stop = () => {
      clear();
      layer.send = null;
      if (this.menus.get(uuid) === layer) this.menus.delete(uuid);
    };
    return layer;
  }

  geometry(info) {
    for (const id of this.cached.keys()) {
      if (!info.menus?.some(m => m.uuid === id && !m.excluded)) this.cached.delete(id);
    }
    if (this.info?.menus?.length) this.lastMenu = this.info;
    this.info = info;
    if (this.waiting) return this.push(this.waiting);
    return false;
  }

  // A reopened PipeWire node can keep the previous union's dimensions.
  // Crop at its actual origin (including menus above or left of the owner).
  // Unknown dimensions on a fresh source are still usable for a lone window.
  recover(frame) {
    const old = this.lastMenu, g = this.info;
    if (old && matches(frame, old)) {
      const width = Math.round(g.width * g.scale), height = Math.round(g.height * g.scale);
      const x = Math.round(-Math.min(0, ...old.menus.map(m => m.x)) * old.scale);
      const y = Math.round(-Math.min(0, ...old.menus.map(m => m.y)) * old.scale);
      const rect = { x, y, width, height };
      if (fits(frame, rect)) {
        this.main.publish(extract(frame, rect, []));
        return;
      }
    }
    this.main.publish(frame);
  }

  push(frame, reopened = false) {
    const g = this.info;
    this.waiting = null;
    if (!g?.capture) {
      this.main.publish(frame);
      return true;
    }
    // The PipeWire and KWin notifications can arrive in either order. Never
    // display an expanded buffer under the previous layout.
    if (!matches(frame, g)) {
      if (reopened && !g.menus?.length) this.recover(frame);
      else this.waiting = frame;
      return false;
    }
    if (!g.menus?.length) {
      this.lastMenu = null;
      this.main.publish(frame);
      return true;
    }
    const left = Math.min(0, ...g.menus.map(m => m.x));
    const top = Math.min(0, ...g.menus.map(m => m.y));
    const pixel = n => Math.round(n * g.scale);
    const regions = [{ x: 0, y: 0, width: g.width, height: g.height }, ...g.menus].map(r => ({
      x: Math.max(0, pixel(r.x - left)), y: Math.max(0, pixel(r.y - top)),
      width: Math.min(frame.width, pixel(r.width)), height: Math.min(frame.height, pixel(r.height)),
    }));
    for (let i = 0; i < regions.length; i++) {
      const menu = i && g.menus[i - 1];
      if (menu && menu.excluded) continue;
      const layer = menu ? this.menus.get(menu.uuid) : this.main;
      const r = regions[i];
      if (!layer || !fits(frame, r)) continue;
      r.x = Math.min(r.x, frame.width - r.width);
      r.y = Math.min(r.y, frame.height - r.height);
      const picture = extract(frame, r, regions.slice(i + 1), layer.previous);
      // Highlight changes in a menu usually leave its owner unchanged.
      if (layer.previous?.width === r.width && layer.previous.height === r.height &&
          picture.data.equals(layer.previous.data)) continue;
      if (menu) this.cached.set(menu.uuid, picture);
      layer.publish(picture);
    }
    return true;
  }
}

function matches(frame, info) {
  const { width, height } = info.capture || info;
  return Math.abs(frame.width - width * info.scale) <= SIZE_TOLERANCE &&
    Math.abs(frame.height - height * info.scale) <= SIZE_TOLERANCE;
}

module.exports = { Layers, matches };
