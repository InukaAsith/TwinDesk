// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const path = require('path');
const { spawn } = require('child_process');
const binary = path.join(__dirname, 'kde-capture');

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
    clearTimeout(timeout);
    try { frames.push(chunk); } catch (e) { abort(e.message); }
  });
  return stop;
}

// A KWin stream may keep its old buffer size after the application commits a
// resize. Reopen just that source once per settled change, preserving the
// renderer's outstanding pull and the existing WebRTC track.
function capture(uuid, fps, fail, open = openCapture) {
  let frames = new Frames(check), timer, expected;
  let close = open(uuid, fps, fail, frames);
  function geometry(info) {
    const { width, height } = info.capture || info;
    expected = { width: width * info.scale, height: height * info.scale };
    check();
  }
  // An old popup buffer can arrive even after its close event. Watch both
  // sides of the size change and never keep retrying an unchanged request.
  function check() {
    clearTimeout(timer);
    const size = frames.size;
    if (!size || !expected || !expected.width || !expected.height ||
        (Math.abs(size.width - expected.width) <= 2 && Math.abs(size.height - expected.height) <= 2)) return;
    timer = setTimeout(() => {
      expected = null;
      close();
      const send = frames.send;
      frames = new Frames(check);
      if (send) frames.pull(send);
      close = open(uuid, fps, fail, frames);
    }, 350);
  }
  return {
    pull: send => frames.pull(send),
    geometry,
    stop() { expected = null; clearTimeout(timer); close(); },
  };
}
module.exports = { binary, capture, Frames };
