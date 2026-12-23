// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const path = require('path');
const { spawn } = require('child_process');
const binary = path.join(__dirname, 'kde-capture');

// Incoming pipe reads can split any header or payload. Bound memory to a single
// assembling frame and the latest completed one. The renderer pulls at its own pace.
class Frames {
  constructor() {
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

function capture(uuid, fps, fail) {
  const frames = new Frames();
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
  return { pull: (send) => frames.pull(send), stop };
}
module.exports = { binary, capture, Frames };
