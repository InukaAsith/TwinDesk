// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The WebRTC windows: a candidate that comes while the ones before it are still being added is added
// too (it was lost: a slow or failed connection), and a session stopped while it starts leaves
// nothing open: no connection, capture or timer.
'use strict';

const assert = require('assert');
const { test } = require('node:test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const P = require('../protocol.js');

const ROOT = path.join(__dirname, '..', '..');
const T = P.T;
const turn = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

function open(file, name) {
  const peers = [], tracks = [], sent = [], timers = new Set(), on = {};
  const slow = { gum: null, ice: null, resume: null };
  const track = (kind) => { const t = { kind, live: true, stop() { t.live = false; }, applyConstraints: async () => {}, getSettings: () => ({}) }; tracks.push(t); return t; };
  class MediaStream {
    constructor(list = []) { this.list = [...list]; }
    getTracks() { return this.list; }
    getVideoTracks() { return this.list.filter((t) => t.kind === 'video'); }
    getAudioTracks() { return this.list.filter((t) => t.kind === 'audio'); }
    addTrack(t) { this.list.push(t); }
  }
  class RTCPeerConnection {
    constructor() { this.ice = []; this.closed = false; this.localDescription = null; peers.push(this); }
    addTransceiver() { return { setCodecPreferences() {}, sender: { getParameters: () => ({ encodings: [{}] }), setParameters: async () => {} } }; }
    async createOffer() { return { sdp: 'v=0' }; }
    async createAnswer() { return { sdp: 'v=0' }; }
    async setLocalDescription(d) { this.localDescription = d; }
    async setRemoteDescription() { this.remote = true; }
    async addIceCandidate(c) { assert.ok(this.remote, 'after the remote description'); if (slow.ice) await slow.ice; this.ice.push(c); }
    getTransceivers() { return []; }
    getSenders() { return []; }
    async getStats() { return new Map(); }
    close() { this.closed = true; }
  }
  const api = new Proxy({}, { get: (_t, k) => (k === 'on' ? (a, b) => { if (b) on[a] = b; else on.msg = a; } : /^on[A-Z]/.test(String(k)) ? (fn) => { on[k] = fn; } : k === 'send' ? (m) => sent.push(m) : () => {}) });
  const element = () => ({ classList: { toggle() {}, add() {}, remove() {} }, dataset: {}, addEventListener() {}, play: async () => {} });
  const devices = {
    enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'l', label: 'Loop' }],
    getUserMedia: async (c) => { if (slow.gum) await slow.gum; return new MediaStream([...(c.video ? [track('video')] : []), ...(c.audio ? [track('audio')] : [])]); },
    getDisplayMedia: async (c) => new MediaStream([track('video'), ...(c.audio ? [track('audio')] : [])]),
    addEventListener() {},
  };
  const window = { MacShareProtocol: P, addEventListener() {}, SoundOuts: { create: () => ({ play() {}, stop() {}, watch() {}, info: () => ({}), volume() {}, route() {} }) }, [name]: api, TwinDeskScreenCodec: require('../screencodec.js') };
  const ctx = vm.createContext({
    window, MediaStream, RTCPeerConnection, console: { log() {}, warn() {}, error() {} }, performance, URLSearchParams, Float32Array, location: { search: '' },
    navigator: { mediaDevices: devices }, document: { getElementById: element, querySelector: element, body: element() },
    RTCRtpSender: { getCapabilities: () => ({ codecs: [] }) },
    AudioContext: class { constructor() { this.audioWorklet = { addModule: async () => {} }; } createMediaStreamDestination() { return { stream: new MediaStream([track('audio')]) }; } async resume() { if (slow.resume) await slow.resume; } close() { return Promise.resolve(); } },
    AudioWorkletNode: class { constructor() { this.port = { postMessage() {} }; } connect() {} },
    setInterval: () => { const t = {}; timers.add(t); return t; }, clearInterval: (t) => timers.delete(t), setTimeout, clearTimeout,
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx);
  return { on, peers, tracks, sent, timers, slow };
}
const gate = () => { let go; const p = new Promise((r) => { go = r; }); p.go = go; return p; };

// file, preload's name, start(w), then what a candidate and an answer look like to it.
const screen = { session: 1, sourceId: 's', width: 100, height: 100, mbps: 5, offer: { kind: 'screen' } };
const SENDERS = {
  'linux/sender-renderer.js': ['sender', (w) => w.on.msg({ t: 'start', ...screen }), (w, m) => w.on.msg(m), T.RTC2_ICE, T.RTC2_ANSWER, {}, (w) => w.on.msg({ t: 'stop', session: 1 })],
  'mac/appsend-renderer.js': ['appsend', (w) => w.on.msg({ t: 'start', ...screen }), (w, m) => w.on.msg(m), T.RTC2_ICE, T.RTC2_ANSWER, {}, (w) => w.on.msg({ t: 'stop', session: 1 })],
  'linux/sound-renderer.js': ['sound', (w) => w.on.msg({ t: 'start-send', session: 1, label: 'Loop' }), (w, m) => w.on.msg(m), T.AUDIO_ICE, T.AUDIO_ANSWER, { dir: 'w2m' }, (w) => w.on.msg({ t: 'stop-send' })],
  'mac/audio-rtc.js': ['audioApi', (w) => w.on['send-start']({ session: 1 }), (w, m) => w.on.remote(m), T.AUDIO_ICE, T.AUDIO_ANSWER, { dir: 'm2w' }, (w) => w.on['send-stop']()],
};

for (const [file, [name, start, say, ICE, ANSWER, more, stop]] of Object.entries(SENDERS)) {
  test(`${file}: no candidate is lost while the first ones are added`, async () => {
    const w = open(file, name);
    start(w);
    await turn();
    assert.strictEqual(w.peers.length, 1);
    say(w, { t: ICE, session: 1, candidate: 'a', ...more });
    w.slow.ice = gate();
    say(w, { t: ANSWER, session: 1, sdp: 'v=0', ...more });
    await turn();
    say(w, { t: ICE, session: 1, candidate: 'b', ...more }); // 'a' is still being added
    await turn();
    w.slow.ice.go();
    await turn();
    say(w, { t: ICE, session: 1, candidate: 'c', ...more });
    await turn();
    assert.deepStrictEqual([...w.peers[0].ice].sort(), ['a', 'b', 'c']);
  });
  test(`${file}: stopped while it starts, nothing stays open`, async () => {
    const w = open(file, name);
    w.slow.gum = gate();
    w.slow.resume = gate();
    start(w);
    await turn();
    stop(w);
    w.slow.gum.go();
    w.slow.resume.go();
    await turn();
    assert.ok(w.peers.every((p) => p.closed), 'its connection is closed');
    assert.strictEqual(w.timers.size, 0);
    if (name !== 'audioApi') assert.ok(w.tracks.every((t) => !t.live), 'its capture is stopped');
  });
}

for (const [file, name, say, dir] of [['linux/sound-renderer.js', 'sound', (w, m) => w.on.msg(m), 'm2w'], ['mac/audio-rtc.js', 'audioApi', (w, m) => (m.t === T.AUDIO_OFFER ? w.on.recv(m) : w.on.remote(m)), 'w2m']]) {
  test(`${file}: the sound coming in: no candidate is lost either`, async () => {
    const w = open(file, name);
    w.slow.ice = gate();
    say(w, { t: T.AUDIO_OFFER, dir, session: 1, sdp: 'v=0' });
    say(w, { t: T.AUDIO_ICE, dir, session: 1, candidate: 'a' });
    await turn();
    say(w, { t: T.AUDIO_ICE, dir, session: 1, candidate: 'b' });
    await turn();
    w.slow.ice.go();
    await turn();
    assert.deepStrictEqual([...w.peers[0].ice].sort(), ['a', 'b']);
    assert.ok(w.sent.some((m) => m.t === T.AUDIO_ANSWER));
  });
}

test('shared/web/webcap-renderer.js: the loopback source is let go with the stream', async () => {
  const w = open('shared/web/webcap-renderer.js', 'webcap');
  const o = { session: 1, video: true, audio: 'source', label: 'Loop', maxH: 720, fps: 30, mbps: 5 };
  w.on.onStart(o);
  await turn();
  assert.strictEqual(w.tracks.length, 2);
  w.on.onStop();
  assert.ok(w.tracks.every((t) => !t.live));
  w.slow.gum = gate(); // stopped while the source opens
  w.on.onStart({ ...o, session: 2 });
  await turn();
  w.on.onStop();
  w.slow.gum.go();
  await turn();
  assert.ok(w.tracks.every((t) => !t.live) && w.peers.every((p) => p.closed));
});
