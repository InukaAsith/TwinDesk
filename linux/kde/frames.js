// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const path = require('path');
const { Layers, matches } = require('./layers');
const { spawn } = require('child_process');
let binary = path.join(__dirname, 'kde-capture');

// Incoming pipe reads can split any header or payload. Bound memory to a single
// assembling frame and the latest completed one. The renderer pulls at its own pace.
class Frames {
  constructor(onSize) {
    this.onSize = onSize;
    this.buf = Buffer.alloc(8);
    this.used = 0;
  }

  push(chunk) {
    let pos = 0;
    while (pos < chunk.length) {
      const n = Math.min(chunk.length - pos, this.buf.length - this.used);
      chunk.copy(this.buf, this.used, pos, pos + n);
      this.used += n;
      pos += n;
      if (this.used !== this.buf.length) return;
      this.used = 0;
      if (!this.width) {
        const w = this.buf.readUInt32LE(0), h = this.buf.readUInt32LE(4);
        if (!w || !h || w > 8192 || h > 8192 || w * h > 16777216) throw new Error('Invalid window dimensions');
        this.width = w;
        this.height = h;
        this.buf = Buffer.allocUnsafeSlow(w * h + 2 * Math.ceil(w / 2) * Math.ceil(h / 2));
      } else {
        this.latest = { data: this.buf, width: this.width, height: this.height };
        if (this.width !== this.size?.width || this.height !== this.size?.height) {
          this.size = { width: this.width, height: this.height };
          this.onSize?.();
        }
        this.width = 0;
        this.buf = Buffer.alloc(8);
        this.flush();
      }
    }
  }

  pull(send) {
    this.send = send;
    this.flush();
  }

  flush() {
    if (!this.send || !this.latest) return;
    const frame = this.latest, send = this.send;
    this.latest = this.send = null;
    send(frame);
  }
}

function openCapture(uuid, fps, fail, frames) {
  const child = spawn(binary, [uuid, String(Math.round(Math.min(60, fps || 30)))], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stopped = false, error = '';
  const stop = () => {
    stopped = true;
    clearTimeout(timeout);
    child.kill();
  };
  const abort = (why) => {
    if (stopped) return;
    stop();
    fail(why);
  };
  const timeout = setTimeout(() => abort('KWin did not provide video'), 8000);
  child.on('error', (e) => abort(e.message));
  child.stderr.on('data', (b) => { error = (error + b).slice(-512); });
  child.on('close', () => abort(error || 'KWin ended the window stream'));
  child.stdout.on('data', (chunk) => {
    if (stopped) return;
    try {
      frames.push(chunk);
      if (frames.size) clearTimeout(timeout);
    } catch (e) { abort(e.message); }
  });
  return stop;
}

// Normal resize events arrive in bursts. A popup needs a frame promptly,
// even if it fits entirely inside its owner and the buffer size never changes.
const RESIZE_WAIT = 350;
const MENU_WAIT = 85;
const MENU_REFRESH = 180;

function capture(uuid, fps, fail, open = openCapture) {
  const layers = new Layers();
  let frames, info, timer, reopened = false, stopped = false;
  let close = start();

  function start() {
    const source = frames = new Frames();
    function distribute(frame) {
      if (stopped || source !== frames) return;
      const accepted = layers.push(frame, reopened);
      if (!info || matches(frame, info)) {
        if (accepted) clearWatch();
        reopened = false;
      } else {
        watch(info.menus?.length ? MENU_WAIT : RESIZE_WAIT);
      }
      source.pull(distribute);
    }
    source.pull(distribute);
    return open(uuid, fps, fail, source);
  }

  function clearWatch() {
    clearTimeout(timer);
    timer = null;
  }

  // At most one restart per unsettled transition. Keep the WebRTC sessions
  // and their pending pulls. Discard buffered data from the previous node.
  function watch(delay) {
    if (timer || reopened || stopped) return;
    timer = setTimeout(() => {
      timer = null;
      reopened = true;
      const size = frames.size;
      const target = info.capture || info;
      console.warn('[KDE windows] refreshing capture', {
        actual: size && [size.width, size.height],
        expected: [Math.round(target.width * info.scale), Math.round(target.height * info.scale)],
        menus: info.menus?.length || 0,
      });
      close();
      layers.waiting = null;
      close = start();
    }, delay);
  }

  function geometry(next) {
    if (stopped) return;
    const prev = info, before = prev?.menus || [], after = next.menus || [];
    const transition = before.length !== after.length || before.some((m, i) => m.uuid !== after[i].uuid);
    const old = prev?.capture || prev, target = next.capture || next;
    const changed = transition || prev?.scale !== next.scale ||
      old?.width !== target.width || old?.height !== target.height;
    if (changed) {
      clearWatch();
      reopened = false;
    }
    info = next;
    if (layers.geometry(next)) {
      clearWatch();
      return;
    }
    if (frames.size && !matches(frames.size, next)) {
      watch(transition || after.length ? MENU_WAIT : RESIZE_WAIT);
    } else if (transition) {
      watch(MENU_REFRESH);
    }
  }

  return {
    pull: send => layers.main.pull(send),
    refresh: () => layers.main.refresh(),
    popup: (uuid, onError) => layers.popup(uuid, onError),
    geometry,
    stop() {
      stopped = true;
      clearWatch();
      for (const layer of layers.menus.values()) layer.stop();
      close();
    },
  };
}
module.exports = { get binary() { return binary; }, setBinary(file) { binary = file; }, capture, Frames };
