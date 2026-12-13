// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin turned off leaves memory, not only require's cache (plugins-off.js checks the cache): nothing of the
// app's still holds its code once it stopped. The app's services here are stand-ins that keep every listener a
// plugin hands them for good, as the app's links, hubs, Electron's app and ipcMain do:
//   positive  every bundled plugin, on (running, or failed for lack of a real app) then off: its modules collected;
//             the gate (shared/plugin-gate.js) takes its listeners off what can, and lets go of the plugin's
//             function on what can't; an app file a plugin was first to require has the host as its parent (Node
//             keeps a module's first parent for good)
//   negative  a listener handed to an app object without the gate keeps the plugin's code (what this test catches);
//             a gated listener is never called once the gate is closed
// Run with: node shared/test/plugins-freed.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const v8 = require('v8');
const vm = require('vm');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const { PluginHost } = require('../plugin-host.js');
const { gate } = require('../plugin-gate.js');

v8.setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');
const BUNDLED = path.join(__dirname, '..', 'plugins');
const ids = fs.readdirSync(BUNDLED).filter((d) => fs.existsSync(path.join(BUNDLED, d, 'twindesk-plugin.json')));
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const collect = async () => { for (let i = 0; i < 4; i++) { gc(); await tick(10); } };

// What the app keeps for good: every listener handed to any of its stand-in objects.
const kept = []; // {fn, where}
// A stand-in for anything the app serves: every property is another stand-in, every call returns one; on/once/
// onPeer/closed keep the listener. Not a thenable, and empty as a string or number.
function stub(name) {
  const cache = new Map();
  const fn = function () {};
  return new Proxy(fn, {
    get(t, k) {
      if (k === 'then' || k === 'toJSON' || k === 'constructor') return undefined;
      if (k === Symbol.toPrimitive) return () => (name.endsWith('on') ? false : '');
      if (k === Symbol.iterator) return function* () {};
      if (typeof k === 'symbol') return undefined;
      if (['on', 'once', 'onPeer', 'closed', 'addListener', 'onChange'].includes(k)) {
        return (...a) => {
          const where = (new Error().stack.split('\n').find((l) => l.includes(`${path.sep}plugins${path.sep}`)) || '').trim();
          for (const x of a) if (typeof x === 'function') kept.push({ fn: x, where: `${name}.${k}(${typeof a[0] === 'string' ? a[0] : ''}) ${where}` });
          return () => {};
        };
      }
      if (['removeListener', 'off'].includes(k)) return (ev, fn) => { const i = kept.findIndex((x) => x.fn === fn); if (i >= 0) kept.splice(i, 1); };
      if (k === 'length' || k === 'size') return 0;
      if (!cache.has(k)) cache.set(k, stub(`${name}.${String(k)}`));
      return cache.get(k);
    },
    apply: () => stub(`${name}()`),
  });
}

const SERVICES = ['phoneLink', 'phones', 'iphones', 'camera', 'gamepad', 'terminal', 'rezume', 'hud', 'deck', 'sound', 'notifs', 'clipboard', 'audio', 'remote', 'apps', 'files', 'phoneScreen', 'phoneUnlock', 'shareScreen', 'receiveScreen', 'proximityLock', 'unlocker', 'fullKvm'];

async function everyPlugin() {
  Hooks._reset();
  for (const s of SERVICES) Hooks.serve(s, stub(s));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-freed-'));
  const off = Object.fromEntries(ids.map((id) => [id, false]));
  fs.writeFileSync(path.join(dir, 'plugins.json'), JSON.stringify({ on: off, enabled: off, settings: {} }));
  const electron = stub('electron');
  const h = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: BUNDLED, userDir: path.join(dir, 'user'), dataDir: dir, services: { electron, legacy: () => null, settingsChange: () => true }, push() {}, log() {} });
  h.start();
  await tick();
  const refs = {};
  for (const id of ids) {
    await h.act({ do: 'set', id, on: true });
    await tick(20);
    refs[id] = Object.keys(require.cache).filter((f) => f.startsWith(path.join(BUNDLED, id) + path.sep)).map((f) => new WeakRef(require.cache[f]));
    await h.act({ do: 'set', id, on: false });
    await tick(20);
  }
  await collect();
  const held = ids.filter((id) => refs[id].some((w) => w.deref()));
  if (held.length) for (const { where } of kept) if (held.some((id) => where.includes(`${path.sep}plugins${path.sep}${id}${path.sep}`))) console.log('  kept:', where.replace(BUNDLED, ''));
  if (held.length && process.env.TD_SNAPSHOT) console.log('snapshot', v8.writeHeapSnapshot(process.env.TD_SNAPSHOT));
  assert.deepStrictEqual(held, [], `off, yet still in memory: ${held.join(', ')}`);
  assert.ok(ids.filter((id) => refs[id].length).length >= Math.ceil(ids.length * 2 / 3), 'most plugins were loaded at all');
  h.stopAll();
  fs.rmSync(dir, { recursive: true, force: true });
}

// The gate on its own.
async function theGate() {
  // Positive: an EventEmitter's listeners taken off; an on that returns its off, called; neither called after stop.
  const em = new EventEmitter();
  let offCalled = 0;
  const custom = { on: () => () => { offCalled += 1; } };
  const g = gate();
  let heard = 0;
  g.link(em).on('x', () => { heard += 1; });
  g.link(em).once('y', () => { heard += 1; });
  g.link(custom).on('z', () => {});
  em.emit('x');
  assert.strictEqual(heard, 1);
  g.stop();
  assert.strictEqual(em.listenerCount('x'), 0, 'taken off');
  assert.strictEqual(em.listenerCount('y'), 0, 'a once taken off too');
  assert.strictEqual(offCalled, 1, 'its off called');
  em.emit('x');
  assert.strictEqual(heard, 1, 'closed: not called');

  // Positive: what can't be taken off lets go of the function. Negative: without the gate, it's held.
  const forever = [];
  const sticky = { on: (ev, fn) => { forever.push(fn); return sticky; } };
  let big = { payload: new Array(1000).fill('x') };
  const ref = new WeakRef(big);
  const g2 = gate();
  g2.link(sticky).on('a', ((o) => () => o.payload.length)(big));
  let big2 = { payload: [1] };
  const ref2 = new WeakRef(big2);
  sticky.on('b', ((o) => () => o.payload.length)(big2)); // no gate
  big = null;
  big2 = null;
  g2.stop();
  await collect();
  assert.strictEqual(ref.deref(), undefined, 'gated: let go once closed');
  assert.ok(ref2.deref(), 'not gated: still held (what the test above would catch)');
  forever.length = 0;
}

// An app file a plugin was first to require doesn't point back to it.
async function firstParent() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-parent-'));
  const shared = path.join(dir, 'shared-thing.js');
  fs.writeFileSync(shared, 'module.exports = { n: 1 };');
  const pdir = path.join(dir, 'plugins', 'p1');
  fs.mkdirSync(pdir, { recursive: true });
  fs.writeFileSync(path.join(pdir, 'twindesk-plugin.json'), JSON.stringify({ id: 'p1', name: 'P1', version: '1.0.0', main: 'main.js', twindesk: '>=3.0.0' }));
  fs.writeFileSync(path.join(pdir, 'main.js'), `require(${JSON.stringify(shared)}); exports.activate = () => {};`);
  const h = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: path.join(dir, 'plugins'), userDir: path.join(dir, 'user'), dataDir: dir, services: {}, push() {}, log() {} });
  h.start();
  await h.act({ do: 'set', id: 'p1', on: true });
  process.noDeprecation = true;
  const ref = new WeakRef(require.cache[path.join(pdir, 'main.js')]);
  assert.ok(ref.deref(), 'loaded');
  assert.notStrictEqual(require.cache[shared].parent, ref.deref(), 'the plugin was first to require the app file, yet it isn’t its parent');
  assert.ok(require.cache[shared].parent.filename.endsWith('plugin-host.js'), 'the host is its parent');
  await h.act({ do: 'set', id: 'p1', on: false });
  await collect();
  assert.strictEqual(ref.deref(), undefined, 'the plugin collected');
  h.stopAll();
  delete require.cache[shared];
  fs.rmSync(dir, { recursive: true, force: true });
}

(async () => {
  await theGate();
  await firstParent();
  await everyPlugin();
  console.log('plugins-freed: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
