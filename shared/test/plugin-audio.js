// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio as a plugin (shared/plugins/audio): the engines stay the app's, the plugin switches them.
//   positive  turned on, it switches the app's sound on (ctx.app 'audio'); Linux's sound engine takes the other
//             side's sound and says so (audio.policy) once on; the microphone says it takes the other's; this
//             device's extra speakers play; Multi-device's set turns every device's sound on, the ones that
//             connect later too (Linux/Windows' SoundSet, the Mac's AudioSet)
//   negative  until the main serves its switch it does nothing; off, the sound engine ignores an offer and
//             says it takes none, the microphone says it takes none, the extra speakers play nothing, a
//             set's devices are all off (a new one too), their settings untouched; turned off: sound off
//   manifest  it fits each system and lights up Audio; General › Modules' Audio off keeps it off; no longer a
//             module; each main makes the engines off, serves the switch (sound, speakers, microphone) and
//             drops the tray's Send Sound while it's off; the pages and Overview's rows go while it's off
// Run with: node shared/test/plugin-audio.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const P = require('../protocol.js');
const main = require('../plugins/audio/main.js');

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

// Electron and Linux's loopback: stand-ins while the engines load (plain Node).
const windows = [];
function FakeWindow() {
  this.webContents = { sent: [], send: (ch, m) => this.webContents.sent.push([ch, m]), on() {}, once() {} };
  this.destroyed = false;
  windows.push(this);
}
FakeWindow.prototype.loadFile = () => Promise.resolve();
FakeWindow.prototype.isDestroyed = function () { return this.destroyed; };
FakeWindow.prototype.destroy = function () { this.destroyed = true; };
FakeWindow.prototype.close = function () { this.destroyed = true; };
FakeWindow.prototype.on = () => {};
FakeWindow.prototype.once = () => {};
const electron = { BrowserWindow: FakeWindow, ipcMain: { on() {}, removeListener() {}, handle() {} }, app: { getPath: () => '/tmp' } };
const loopback = { setMute() {}, acquire: () => Promise.resolve('TwinDesk-Sound'), release() {}, LABEL: 'TwinDesk-Sound' };
const load = Module._load;
Module._load = function (id, ...a) {
  if (id === 'electron') return electron;
  if (/(^|\/)loopback$/.test(id)) return loopback;
  return load.call(this, id, ...a);
};
const Sound = require('../../linux/sound.js');
const { Mic } = require('../mic.js');
const { OwnSound } = require('../own-sound.js');
const { SoundSet } = require('../sound-mesh.js');
const { AudioSet } = require('../../mac/mesh/audioset.js');
Module._load = load;
const quiet = (fn) => async (...a) => { const log = console.log; console.log = () => {}; try { return await fn(...a); } finally { console.log = log; } };

async function plugin() {
  Hooks._reset();
  const sw = [];
  const c = { stops: [], page: null };
  const ctx = { app: { ready: (n) => Hooks.ready(n) }, state: (fn) => { c.page = fn; }, onStop: (fn) => c.stops.unshift(fn) };
  const started = main.activate(ctx);
  await tick();
  assert.strictEqual(c.page, null, 'waits for the app');
  Hooks.serve('audio', { on: (v) => sw.push(v) });
  await started;
  assert.deepStrictEqual(sw, [true], 'on');
  assert.deepStrictEqual(c.page(), { on: true });
  for (const fn of c.stops.splice(0)) fn();
  assert.deepStrictEqual(sw, [true, false], 'off');
}

function link() {
  const l = new EventEmitter();
  l.status = { state: 'connected' };
  l.current = { deviceId: 'mac', name: 'Mac' };
  l.sent = [];
  l.send = (m) => { l.sent.push(m); return true; };
  l.policies = () => l.sent.filter((m) => m.t === P.T.AUDIO_POLICY || m.t === P.T.MIC_POLICY);
  return l;
}

const soundEngine = quiet(async () => {
  const l = link();
  const settings = { audio: { send: false, receive: true, volume: 1, muteLocal: false, sync: false } };
  const snd = new Sound({ link: l, settings, onChange() {} });
  snd.switchedOff = true; // as the mains make it
  l.emit('welcome', {});
  assert.strictEqual(l.policies().pop().accept, false, 'off: takes no sound');
  l.emit(P.T.AUDIO_OFFER, { t: P.T.AUDIO_OFFER, dir: 'm2w', session: 1, sdp: 'v=0' });
  assert.ok(!windows.some((w) => w.webContents.sent.some(([, m]) => m && m.t === P.T.AUDIO_OFFER)), 'off: an offer ignored');
  assert.strictEqual(snd.setOff(false), true);
  assert.strictEqual(snd.setOff(false), false, 'already on');
  assert.strictEqual(l.policies().pop().accept, true, 'on: takes it');
  snd.setOff(true);
  assert.strictEqual(l.policies().pop().accept, false, 'off again');
  assert.strictEqual(settings.audio.receive, true, 'settings untouched');
});

const microphone = quiet(async () => {
  const l = link();
  const settings = { micSend: false, micReceive: true };
  const made = windows.length;
  const mic = new Mic({ link: l, cfg: () => settings, platform: 'win', switchedOff: true }); // as the mains make it: off before its first apply
  await tick();
  assert.strictEqual(l.policies().filter((m) => m.t === P.T.MIC_POLICY).pop().accept, false, 'off from the start: takes no microphone');
  assert.strictEqual(windows.length, made, 'off from the start: no microphone window made');
  await mic.setOff(false);
  await tick();
  assert.strictEqual(l.policies().filter((m) => m.t === P.T.MIC_POLICY).pop().accept, true, 'on: takes it');
  mic.setOff(true);
  await tick();
  assert.strictEqual(l.policies().filter((m) => m.t === P.T.MIC_POLICY).pop().accept, false, 'off again');
  assert.strictEqual(settings.micReceive, true, 'settings untouched');
});

function speakers() {
  const settings = { audio: { ownMode: 'custom', ownOuts: [{ id: 'hdmi', vol: 1, delay: 0 }] } };
  const own = new OwnSound({ settings: () => settings, capture: { acquire: () => Promise.resolve(true), release() {} }, dir: '/tmp' });
  own.switchedOff = true;
  assert.deepStrictEqual(own.outs(), [], 'off: no extra speakers');
  own.switchedOff = false;
  assert.strictEqual(own.outs().length, 1, 'on: its speakers');
  assert.strictEqual(typeof own.setOff, 'function');
}

// Multi-device's sets: every device's engine follows the switch, a new one too.
function sets() {
  class FakeSound {
    constructor() { this.applied = 0; }
    _on() { return true; }
    apply() { this.applied += 1; }
    applySettings() { this.applied += 1; }
    view() { return {}; }
    on() {}
    setSpeakers() {}
    evaluate() {}
  }
  const hub = new EventEmitter();
  hub.selectedId = 'a';
  hub._connectedIds = () => ['a'];
  hub.scoped = () => { const l = new EventEmitter(); return l; };
  hub.sessions = { get: () => null };
  const set = new SoundSet({ Sound: FakeSound, hub, settings: { audio: {} }, onChange() {}, switchedOff: true });
  const a = set.byId.get('a');
  assert.strictEqual(a.switchedOff, true, 'made off');
  assert.strictEqual(a._on('receive'), false, 'off: nothing');
  assert.strictEqual(a._on('send'), false, 'off: not even the graph’s edge');
  assert.strictEqual(set.setOff(false), true);
  assert.strictEqual(a.switchedOff, false);
  assert.strictEqual(a._on('receive'), true, 'on');
  hub.emit('peerAdded', 'b');
  assert.strictEqual(set.byId.get('b').switchedOff, false, 'a new one, on');
  set.setOff(true);
  hub.emit('peerAdded', 'c');
  assert.ok(['a', 'b', 'c'].every((id) => set.byId.get(id).switchedOff === true), 'all off, a new one too');

  // The Mac's AudioSet the same way.
  const mhub = new EventEmitter();
  mhub.selectedId = 'a';
  mhub._connectedIds = () => ['a'];
  mhub.route = () => ({ refresh() {} });
  mhub.server = {};
  class FakeAudio extends FakeSound { constructor() { super(); this.ev = new EventEmitter(); } on(e, f) { this.ev.on(e, f); } }
  function Peer() {}
  const aset = new AudioSet({ Audio: FakeAudio, Peer, hub: mhub, audioHub: {}, stream: { audio: { on: false } }, getSettings: () => ({ audio: {} }), switchedOff: true });
  assert.strictEqual(aset.byId.get('a')._on('receive'), false, 'Mac: off');
  aset.setOff(false);
  assert.strictEqual(aset.byId.get('a')._on('receive'), true, 'Mac: on');
  aset.setOff(true);
  mhub.emit('peerAdded', 'b');
  assert.strictEqual(aset.byId.get('b')._on('receive'), false, 'Mac: a new one, off');
}

function manifest() {
  const root = path.join(__dirname, '..', '..');
  const dir = path.join(__dirname, '..', 'plugins', 'audio');
  const r = M.manifest(JSON.parse(fs.readFileSync(path.join(dir, 'twindesk-plugin.json'), 'utf8')), { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.deepStrictEqual(r.m.places, ['audio']);
  assert.deepStrictEqual(main.migrate({ modules: { off: ['audio'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['camera'] } }), {});
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'audio') && Mods.MOVED.includes('audio'), 'no longer a module');
  assert.ok(Mods.scriptOn(['camera'], '../shared/ui-mic.js') && Mods.scriptOn(['camera'], 'ui-audio.js'), 'its page scripts always load');
  for (const sys of ['linux', 'windows', 'mac']) {
    assert.ok(/hidden: \(s\) => !!AudioPlugin\(\) && !AudioPlugin\(\)\.state\(s\)/.test(fs.readFileSync(path.join(root, sys, 'ui-audio.js'), 'utf8')), `${sys}: its tab goes while it's off`);
    assert.ok(/PLUGGED = \[[^\]]*'audio'/.test(fs.readFileSync(path.join(root, sys, 'mesh', 'ui-overview.js'), 'utf8')), `${sys}: Overview's Sound rows go while it's off`);
    for (const f of [`${sys}/main.js`, `${sys}/mesh/main.js`]) {
      const src = fs.readFileSync(path.join(root, f), 'utf8');
      assert.ok(/Hooks\.serve\('audio', \{\n    on: \(v\) => \{\n      (svc\.audio|sound)\.setOff\(!v\);\n      (svc\.)?ownSound\.setOff\(!v\);\n      const m = v \? (svc\.)?loadMic\(\) : (svc\.)?mic;/.test(src), `${f} serves the switch`);
      assert.ok(/\['audio'\] : \[\]\)\]/.test(src), `${f}: no Send Sound while it's off`);
      assert.ok(/new Mic\(\{ switchedOff: !!(svc\.audio|sound)\.switchedOff, /.test(src), `${f}: a microphone made later follows it, before its first apply`);
    }
  }
  for (const f of ['linux/main.js', 'windows/main.js']) assert.ok(/\n  sound\.switchedOff = true;/.test(fs.readFileSync(path.join(root, f), 'utf8')), `${f} makes it off`);
  for (const f of ['linux/mesh/main.js', 'windows/mesh/main.js']) assert.ok(/new SoundSet\(\{[^\n]*switchedOff: true \}\)/.test(fs.readFileSync(path.join(root, f), 'utf8')), `${f} makes it off`);
  assert.ok(/\n  audio\.switchedOff = true;/.test(fs.readFileSync(path.join(root, 'mac/services.js'), 'utf8')));
  assert.ok(/new AudioSet\(\{[^\n]*switchedOff: true \}\)/.test(fs.readFileSync(path.join(root, 'mac/mesh/services.js'), 'utf8')));
  for (const f of ['linux/main.js', 'windows/main.js', 'linux/mesh/main.js', 'windows/mesh/main.js', 'mac/services.js', 'mac/mesh/services.js']) {
    assert.ok(/\n  ownSound\.switchedOff = true;[^\n]*\n  ownSound\.apply\(\);/.test(fs.readFileSync(path.join(root, f), 'utf8')), `${f}: the extra speakers off before they start`);
  }
}

(async () => {
  await plugin();
  await soundEngine();
  await microphone();
  speakers();
  sets();
  manifest();
  console.log('plugin-audio: ok');
})().catch((e) => { console.error(e); process.exit(1); });
