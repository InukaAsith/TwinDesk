// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Hidden window (shared/own-sound.js): this computer's sound, as its helper captures it without TwinDesk's
// own, on each extra speaker the mixer ticks: one AudioContext per speaker (sinkId), the frames through a
// small jitter buffer (the platform's pcm-worklet.js, next to the page), then the speaker's delay and volume.
'use strict';

const api = window.ownSound;
const sinks = new Map(); // speaker id -> {ctx, player, delay, gain} (or {pending} while it starts)
let source = ''; // Linux: the capture device's label (frames come as a stream, not PCM)
let stream = null;

// Linux: the capture device (linux/loopback.js's), by its label.
async function sourceStream() {
  if (stream) return stream;
  const d = (await navigator.mediaDevices.enumerateDevices()).find((x) => x.kind === 'audioinput' && x.label === source);
  if (!d) throw new Error('the sound loopback device didn’t show up');
  stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: d.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 } });
  return stream;
}

async function open(o) {
  const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive', sinkId: o.id });
  const delay = ctx.createDelay(1);
  const gain = ctx.createGain();
  let player = null;
  if (source) ctx.createMediaStreamSource(await sourceStream()).connect(delay);
  else {
    await ctx.audioWorklet.addModule('pcm-worklet.js');
    player = new AudioWorkletNode(ctx, 'pcm-player', { outputChannelCount: [2] });
    player.connect(delay);
  }
  delay.connect(gain).connect(ctx.destination);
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
  source = (m && typeof m.source === 'string') ? m.source : '';
  const outs = Array.isArray(m && m.outs) ? m.outs : [];
  if (!outs.length && stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  route(outs);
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
