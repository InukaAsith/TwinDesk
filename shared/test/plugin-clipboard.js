// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Clipboard as a plugin (shared/plugins/clipboard): the engines stay the app's, the plugin switches them.
//   positive  turned on, it switches the app's sync on (ctx.app 'clipboard'); two Multi-device engines (Linux's)
//             on a stand-in bus: a copy on one lands on the other once both are on; the one-to-one engine
//             (Windows') tells the other side it takes the clipboard again
//   negative  until the main serves its switch it does nothing; off, an engine takes nothing (the other's copy
//             isn't written), sends nothing, stops looking at the clipboard and tells every device it takes
//             none, its settings untouched; turned off: sync off
//   manifest  it fits each system and lights up Clipboard; General › Modules' Clipboard off keeps it off; no
//             longer a module; each main makes the engine off, serves its switch and drops the tray item while
//             it's off; the pages and Overview's rows go while it's off
// Run with: node shared/test/plugin-clipboard.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const P = require('../protocol.js');
const main = require('../plugins/clipboard/main.js');
// Electron isn't installed where the shared tests run (CI): a plain stand-in while an app file loads, as Node gives
// the npm package's path string here, which has none of Electron's parts either.
const withoutElectron = (fn) => {
  const Module = require('module');
  const load = Module._load;
  Module._load = function (id, ...a) { return id === 'electron' ? {} : load.call(this, id, ...a); };
  try { return fn(); } finally { Module._load = load; }
};

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const quiet = (fn) => async (...a) => { const log = console.log; console.log = () => {}; try { return await fn(...a); } finally { console.log = log; } };

async function plugin() {
  Hooks._reset();
  const sync = [];
  const c = { stops: [], page: null };
  const ctx = { app: { ready: (n) => Hooks.ready(n) }, state: (fn) => { c.page = fn; }, onStop: (fn) => c.stops.unshift(fn) };
  // Negative: until the main serves the switch, nothing.
  const started = main.activate(ctx);
  await tick();
  assert.strictEqual(c.page, null, 'waits for the app');
  assert.deepStrictEqual(sync, []);
  // Positive: served, the sync turns on; its state says it runs.
  Hooks.serve('clipboard', { on: (v) => sync.push(v) });
  await started;
  assert.deepStrictEqual(sync, [true]);
  assert.deepStrictEqual(c.page(), { on: true });
  // Turned off: the sync off.
  for (const fn of c.stops.splice(0)) fn();
  assert.deepStrictEqual(sync, [true, false]);
}

// Two of Linux's Multi-device engines, a and b, on a stand-in bus.
function fakeClipboard() {
  return { text: '', readText() { return this.text; }, writeText(t) { this.text = t; }, availableFormats: () => [], readImage: () => ({ isEmpty: () => true }), has: () => false, read: () => '' };
}

const meshEngines = quiet(async () => {
  const Clip = withoutElectron(() => require('../../linux/mesh/clip.js'));
  const nodes = {};
  const sent = [];
  const deliver = (to, m, from) => { sent.push([from, to, m.t, m.accept]); const h = nodes[to].handlers.get(m.t); if (h) h(JSON.parse(JSON.stringify(m)), from); return true; };
  const make = (id, other) => {
    const handlers = new Map(), peer = new Map();
    const bus = { on: (t, fn) => handlers.set(t, fn), onPeer: (e, fn) => peer.set(e, fn), send: (to, m) => deliver(to, m, id), connectedIds: () => [other], selectedId: () => other };
    const entry = { id: other, name: other, mesh: true, pool: true, send: (m) => deliver(other, m, id) };
    const mesh = { selfId: id, get: (x) => (x === other ? entry : null), peers: () => [entry] };
    const settings = { enabled: true, send: true, receive: true, mode: 'manual', historySize: 20, maxKB: 512, images: false, queue: false, skipConcealed: false };
    const clipboard = fakeClipboard();
    const clip = new Clip({ bus, mesh, getSettings: () => settings, onChange() {}, clipboard });
    clip.switchedOff = true; // as the mains make it
    nodes[id] = { handlers, peer, clip, clipboard, settings };
  };
  make('a', 'b');
  make('b', 'a');
  const { a, b } = nodes;
  a.peer.get('welcome')('b');
  b.peer.get('welcome')('a');
  // Negative: off, both say they take none; a copy isn't sent.
  assert.ok(sent.filter((x) => x[2] === P.T.CLIP_POLICY).every((x) => x[3] === false), 'off: they take none');
  a.clipboard.text = 'hello from a';
  await a.clip.sendIfChanged('test');
  assert.ok(!sent.some((x) => x[2] === P.T.CLIP), 'off: nothing sent');
  // b on, a still off: a's copy still doesn't go.
  b.clip.setOff(false);
  assert.strictEqual(sent.filter((x) => x[2] === P.T.CLIP_POLICY && x[0] === 'b').pop()[3], true, 'on: b takes it');
  await a.clip.sendIfChanged('test');
  assert.ok(!sent.some((x) => x[2] === P.T.CLIP), 'a off: still nothing sent');
  // Positive: a on too, its copy lands on b.
  assert.strictEqual(a.clip.setOff(false), true);
  assert.strictEqual(a.clip.setOff(false), false, 'already on');
  await a.clip.sendIfChanged('test');
  await tick();
  assert.strictEqual(b.clipboard.text, 'hello from a', 'on: copied over');
  // Negative: b off again, a's next copy isn't written there; the settings stay as they were.
  b.clip.setOff(true);
  assert.strictEqual(sent.filter((x) => x[2] === P.T.CLIP_POLICY && x[0] === 'b').pop()[3], false, 'off: b takes none');
  a.clipboard.text = 'second';
  await a.clip.sendIfChanged('test');
  await tick();
  assert.strictEqual(b.clipboard.text, 'hello from a', 'off: not written');
  // Even one that reaches it (sent before the policy arrived) is dropped.
  nodes.b.handlers.get(P.T.CLIP)({ t: P.T.CLIP, text: 'late', ts: Date.now(), s: 99, o: 'a' }, 'a');
  await tick();
  assert.strictEqual(b.clipboard.text, 'hello from a', 'off: a late one dropped');
  assert.strictEqual(b.settings.enabled && b.settings.receive, true, 'settings untouched');
  // Instant mode: looking at the clipboard only while on.
  a.settings.mode = 'instant';
  a.clip.applySettings();
  assert.ok(a.clip.poll, 'on: looks');
  a.clip.setOff(true);
  assert.strictEqual(a.clip.poll, null, 'off: stops looking');
  a.clip.destroy(); b.clip.destroy();
});

// Windows' one-to-one engine: its clip.policy follows the switch.
const oneToOne = quiet(async () => {
  // Electron's clipboard: a stand-in (plain Node), while the engine is loaded and made.
  const Module = require('module');
  const load = Module._load;
  Module._load = function (id, ...args) { return id === 'electron' ? { clipboard: fakeClipboard(), nativeImage: {} } : load.call(this, id, ...args); };
  let Clip;
  try { Clip = require('../../windows/clip.js'); } finally { Module._load = load; }
  const link = new EventEmitter();
  link.status = { state: 'connected' };
  link.sent = [];
  link.send = (m) => link.sent.push(m);
  const settings = { enabled: true, send: true, receive: true, mode: 'manual', historySize: 20, maxKB: 512, images: false, queue: false };
  Module._load = function (id, ...args) { return id === 'electron' ? { clipboard: fakeClipboard(), nativeImage: {} } : load.call(this, id, ...args); };
  let clip;
  try { clip = new Clip(link, () => settings, () => {}, {}); } finally { Module._load = load; }
  clip.switchedOff = true;
  clip.sendPolicy();
  assert.strictEqual(link.sent.pop().accept, false, 'off: takes none');
  clip.setOff(false);
  assert.strictEqual(link.sent.filter((m) => m.t === P.T.CLIP_POLICY).pop().accept, true, 'on: takes it');
  clip.setOff(true);
  assert.strictEqual(link.sent.filter((m) => m.t === P.T.CLIP_POLICY).pop().accept, false, 'off again');
  assert.strictEqual(settings.enabled, true, 'settings untouched');
  if (clip.destroy) clip.destroy();
  if (clip.awayTimer) clearInterval(clip.awayTimer);
});

function manifest() {
  const root = path.join(__dirname, '..', '..');
  const dir = path.join(__dirname, '..', 'plugins', 'clipboard');
  const r = M.manifest(JSON.parse(fs.readFileSync(path.join(dir, 'twindesk-plugin.json'), 'utf8')), { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.deepStrictEqual(r.m.places, ['clipboard'], 'Clipboard lights up when it’s turned on or off');
  assert.deepStrictEqual(main.migrate({ modules: { off: ['clipboard'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['mirror'] } }), {});
  assert.deepStrictEqual(main.migrate(undefined), {});
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'clipboard'), 'no longer a module');
  assert.ok(Mods.MOVED.includes('clipboard'));
  assert.ok(Mods.scriptOn(['mirror'], '../shared/ui-clipboard.js'), 'its page script always loads');
  for (const sys of ['linux', 'windows', 'mac']) {
    const page = fs.readFileSync(path.join(root, sys, 'ui-clipboard.js'), 'utf8');
    assert.ok(/hidden: \(s\) => !!ClipPlugin\(\) && !ClipPlugin\(\)\.state\(s\)/.test(page), `${sys}: its tab goes while the plugin is off`);
    assert.ok(/PLUGGED = \[[^\]]*'clipboard'/.test(fs.readFileSync(path.join(root, sys, 'mesh', 'ui-overview.js'), 'utf8')), `${sys}: Overview's Clipboard rows go while it's off`);
    for (const f of [`${sys}/main.js`, `${sys}/mesh/main.js`]) {
      const src = fs.readFileSync(path.join(root, f), 'utf8');
      assert.ok(/Hooks\.serve\('clipboard', \{ on: \(v\) => (svc\.clipboard|clip)\.setOff\(!v\) \}\)/.test(src), `${f} serves the switch`);
      assert.ok(/off: \[\.\.\.modulesAtStart\.filter\([^\n]*'clipboard'[^\n]*\.\.\.\((svc && svc\.clipboard|clip)\.switchedOff \? \['clipboard'\] : \[\]\)/.test(src), `${f}: no tray item while it's off, and back once on (the old module's off no longer hides it)`);
    }
  }
  for (const f of ['linux/main.js', 'linux/mesh/main.js', 'windows/main.js', 'windows/mesh/main.js']) assert.ok(/\n  clip\.switchedOff = true;/.test(fs.readFileSync(path.join(root, f), 'utf8')), `${f} makes it off`);
  for (const f of ['mac/services.js', 'mac/mesh/services.js']) assert.ok(/\n  clipboard\.switchedOff = true;/.test(fs.readFileSync(path.join(root, f), 'utf8')), `${f} makes it off`);
  for (const f of ['linux/clip.js', 'windows/clip.js', 'linux/mesh/clip.js', 'windows/mesh/clip.js', 'mac/clipboard.js', 'mac/mesh/clipboard.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(/withOffSwitch\(\w+\)/.test(src) && /return this\.switchedOff \? \{ \.\.\.c, enabled: false \} : c;/.test(src), `${f}: its switch`);
  }
}

(async () => {
  await plugin();
  await meshEngines();
  await oneToOne();
  manifest();
  console.log('plugin-clipboard: ok');
})().catch((e) => { console.error(e); process.exit(1); });
