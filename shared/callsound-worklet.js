// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The call sound window's audio (shared/callsound-renderer.js), 16 kHz mono.
'use strict';

const START = 960; // 60 ms queued before it plays: the phone's 20 ms pieces come over Wi-Fi
const MOST = 3200; // 200 ms behind: back to START

class CallPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(16000);
    this.r = 0;
    this.n = 0;
    this.playing = false;
    this.port.onmessage = (e) => {
      const cap = this.buf.length;
      for (const x of e.data) {
        if (this.n === cap) { this.r = (this.r + 1) % cap; this.n--; }
        this.buf[(this.r + this.n++) % cap] = x;
      }
      if (this.n > MOST) { this.r = (this.r + this.n - START) % cap; this.n = START; }
    };
  }

  process(_in, out) {
    const o = out[0][0];
    if (!this.playing && this.n >= START) this.playing = true;
    for (let i = 0; i < o.length; i++) {
      if (!this.playing || !this.n) { this.playing = false; o[i] = 0; continue; }
      o[i] = this.buf[this.r];
      this.r = (this.r + 1) % this.buf.length;
      this.n--;
    }
    return true;
  }
}

class CallMic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.out = new DataView(new ArrayBuffer(640)); // 20 ms
    this.n = 0;
  }

  process(input) {
    const ch = input[0] && input[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.out.setInt16(this.n, Math.max(-1, Math.min(1, ch[i])) * 32767, true);
      this.n += 2;
      if (this.n === 640) { this.port.postMessage(this.out.buffer.slice(0)); this.n = 0; }
    }
    return true;
  }
}

registerProcessor('call-player', CallPlayer);
registerProcessor('call-mic', CallMic);
