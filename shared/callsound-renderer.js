// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Hidden call sound window (shared/callsound.js): plays the call on this computer's speakers and hands over
// its microphone, both 16 kHz mono 16-bit. Echo cancelling is on, so the others don't hear themselves
// from the speakers.
'use strict';

const api = window.callsound;
let player = null;
let mic = null; // the microphone's track
let muted = false;
let odd = null; // half a sample left over from the last piece

function play(d) {
  let b = d instanceof Uint8Array ? d : new Uint8Array(d);
  if (odd !== null) { const j = new Uint8Array(b.length + 1); j[0] = odd; j.set(b, 1); b = j; odd = null; }
  if (b.length & 1) { odd = b[b.length - 1]; b = b.subarray(0, b.length - 1); }
  if (!player || !b.length) return;
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  const f = new Float32Array(b.length >> 1);
  for (let i = 0; i < f.length; i++) f[i] = v.getInt16(i * 2, true) / 32768;
  player.port.postMessage(f, [f.buffer]);
}

api.on((m) => {
  if (m.pcm) play(m.pcm);
  if (typeof m.mute === 'boolean') { muted = m.mute; if (mic) mic.enabled = !muted; }
});

async function start() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }, video: false });
  mic = stream.getAudioTracks()[0];
  if (!mic) throw new Error('no microphone');
  mic.enabled = !muted;
  mic.onended = () => api.state({ error: 'the microphone went' });
  const ctx = new AudioContext({ sampleRate: 16000, latencyHint: 'interactive' });
  await ctx.audioWorklet.addModule('callsound-worklet.js');
  player = new AudioWorkletNode(ctx, 'call-player', { numberOfInputs: 0, outputChannelCount: [1] });
  player.connect(ctx.destination);
  const taker = new AudioWorkletNode(ctx, 'call-mic', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
  taker.port.onmessage = (e) => api.mic(new Uint8Array(e.data));
  ctx.createMediaStreamSource(stream).connect(taker);
  await ctx.resume();
  api.state({ on: true });
}

start().catch((e) => api.state({ error: e.message || e.name || 'failed' }));
