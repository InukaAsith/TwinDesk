// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone's screen (HEVC, the only codec its display stream sends) as H.264 for a phone window that
// can't decode HEVC: Chromium on Linux has no software HEVC decoder, and decodes it in hardware only
// with a VA-API driver that has it. ffmpeg (the system's) turns it into H.264, which every window
// decodes. Packets in and out are the windows' own: {config, key, pts, data} (Annex B).
'use strict';

const { spawn } = require('child_process');
const { EventEmitter } = require('events');

const NAL_AUD = 9;
const NAL_SPS = 7;
const NAL_PPS = 8;
const NAL_IDR = 5;

// Annex B: the NAL units of buf, each with its start code, and what's left after the last full one
// (the next access unit delimiter ends it).
function nals(buf) {
  const starts = [];
  for (let i = 0; i + 3 < buf.length; i++) {
    if (buf[i] === 0 && buf[i + 1] === 0 && (buf[i + 2] === 1 || (buf[i + 2] === 0 && buf[i + 3] === 1))) {
      starts.push(i);
      i += buf[i + 2] === 1 ? 2 : 3;
    }
  }
  return starts;
}

const typeAt = (buf, s) => buf[s + (buf[s + 2] === 1 ? 3 : 4)] & 0x1f;

class HevcToH264 extends EventEmitter {
  // bin: the ffmpeg to run (default: the one on PATH).
  constructor({ bin = 'ffmpeg' } = {}) {
    super();
    this.closed = false;
    this.buf = Buffer.alloc(0);
    this.pts = 0;
    this.proc = spawn(bin, [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      // Not -fflags nobuffer nor -flags low_delay: with either, the HEVC decoder drops every frame.
      '-probesize', '65536', '-analyzeduration', '0', '-threads', '1', // one decoding thread: no frames held for the others
      '-f', 'hevc', '-i', 'pipe:0',
      '-an', '-fps_mode', 'passthrough',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p',
      '-force_key_frames', 'source', '-g', '120', '-bf', '0',
      '-bsf:v', 'h264_metadata=aud=insert', // each access unit starts with a delimiter: where one ends
      '-f', 'h264', 'pipe:1',
    ], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.on('error', (e) => this._end(e.code === 'ENOENT' ? 'missing' : e.message));
    this.proc.on('exit', (code) => this._end(`ffmpeg ended (${code})`));
    this.proc.stdin.on('error', () => {});
    let err = '';
    this.proc.stderr.on('data', (d) => { err = (err + d).slice(-400); });
    this.proc.stderr.on('end', () => { if (err.trim()) console.log('[hevc] ffmpeg:', err.trim()); });
    this.proc.stdout.on('data', (d) => this._out(d));
  }

  // A window packet (HEVC): its parameter sets go before the next keyframe, as the window does.
  push(p) {
    if (this.closed) return;
    const data = Buffer.from(p.data);
    if (p.config) { this.config = data; return; }
    this.proc.stdin.write(p.key && this.config ? Buffer.concat([this.config, data]) : data);
  }

  _out(d) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    const starts = nals(this.buf);
    // Access units: from one delimiter to the next (the last one waits for more).
    const auds = starts.filter((s) => typeAt(this.buf, s) === NAL_AUD);
    for (let i = 0; i + 1 < auds.length; i++) this._unit(this.buf.subarray(auds[i], auds[i + 1]));
    if (auds.length > 1) this.buf = Buffer.from(this.buf.subarray(auds[auds.length - 1]));
  }

  _unit(au) {
    const starts = nals(au);
    const config = [];
    const frame = [];
    let key = false;
    for (let i = 0; i < starts.length; i++) {
      const n = au.subarray(starts[i], i + 1 < starts.length ? starts[i + 1] : au.length);
      const t = typeAt(au, starts[i]);
      if (t === NAL_AUD) continue;
      if (t === NAL_SPS || t === NAL_PPS) config.push(n);
      else {
        if (t === NAL_IDR) key = true;
        frame.push(n);
      }
    }
    if (config.length) this.emit('video', { config: true, key: false, pts: this.pts, data: Buffer.concat(config) });
    if (frame.length) this.emit('video', { config: false, key, pts: (this.pts += 16667), data: Buffer.concat(frame) });
  }

  _end(why) {
    if (this.closed) return;
    this.closed = true;
    this.emit('closed', why);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try { this.proc.stdin.end(); } catch {}
    try { this.proc.kill(); } catch {}
  }
}

module.exports = { HevcToH264, nals };
