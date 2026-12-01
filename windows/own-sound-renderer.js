// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Hidden window (own-sound.js): this PC's sound, as the helper captures it without TwinDesk's own, on each
// extra speaker the mixer ticks: one AudioContext per speaker (sinkId), the frames through a small jitter
// buffer (pcm-worklet.js), then the speaker's delay and volume.
'use strict';

const api = window.sound;
const sinks = new Map(); // speaker id -> {ctx, player, delay, gain} (or {pending} while it starts)

async function open(o) {
  const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive', sinkId: o.id });
  await ctx.audioWorklet.addModule('pcm-worklet.js');
  const player = new AudioWorkletNode(ctx, 'pcm-player', { outputChannelCount: [2] });
  const delay = ctx.createDelay(1);
  const gain = ctx.createGain();
  player.connect(delay).connect(gain).connect(ctx.destination);
  await ctx.resume();
  return { ctx, player, delay, gain };
}

async function route(outs) {
  const want = new Map(outs.map((o) => [o.id, o]));
  for (const [id, s] of sinks) {
    if (want.has(id)) continue;
    sinks.delete(id);
    if (s.ctx) s.ctx.close().catch(() => {});
  }
  for (const o of outs) {
    let s = sinks.get(o.id);
    if (!s) {
      s = { pending: true };
      sinks.set(o.id, s);
      try {
        Object.assign(s, await open(o), { pending: false });
        if (sinks.get(o.id) !== s) { s.ctx.close().catch(() => {}); continue; } // unticked meanwhile
      } catch (e) {
        console.error('speaker', o.id, e && e.message);
        sinks.delete(o.id);
        continue;
      }
    }
    if (s.pending) continue;
    s.gain.gain.value = o.vol;
    s.delay.delayTime.value = o.delay / 1000;
  }
}

api.on((m) => {
  if (m.t === 'own-outs') route(Array.isArray(m.outs) ? m.outs : []);
});
api.pcm((buf) => {
  if (!sinks.size) return;
  const frames = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength >> 2);
  for (const s of sinks.values()) {
    if (s.pending || !s.player) continue;
    const copy = new Float32Array(frames);
    s.player.port.postMessage(copy, [copy.buffer]);
  }
});
api.ready();
