// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web as a plugin (shared/plugins/web) with a stand-in of the main's maker (webwire's {view, actions,
// shutdown}), and webwire's shutdown letting go of what it made:
//   positive  made once it's turned on; its state is webwire's view; each of webwire's actions is the page's, with the
//             page's argument; turned off: the main's stop (shut down); on again: made afresh
//   negative  a maker that makes none: it doesn't start; an action after it stopped does nothing; nothing of TwinDesk
//             Web runs before it's turned on (no main makes it at start), and no window calls it through the app
//   manifest  it fits each system and lights up its places; the module switched off in General › Modules keeps it
//             off; no longer a module; ui-web.js draws it from the plugin's state only
// Run with: node shared/test/plugin-web.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const main = require('../plugins/web/main.js');

function context() {
  const c = { handlers: {}, stops: [], page: null };
  c.ctx = {
    app: { ready: (n) => Hooks.ready(n) },
    state: (fn) => { c.page = fn; },
    handle: (op, fn) => { c.handlers[op] = fn; },
    onStop: (fn) => c.stops.unshift(fn),
  };
  c.stop = () => { for (const fn of c.stops.splice(0)) fn(); };
  return c;
}

async function plugin() {
  Hooks._reset();
  const calls = [];
  let made = 0;
  let stops = 0;
  let web = null;
  Hooks.serve('web', {
    make: () => {
      if (!web) {
        made += 1;
        web = {
          view: () => ({ cfg: { on: true }, devices: [{ id: 'd1' }], running: true }),
          actions: { webSet: (a) => { calls.push(['webSet', a]); }, webForget: (id) => { calls.push(['webForget', id]); return true; } },
          shutdown() {},
        };
      }
      return web;
    },
    stop: () => { stops += 1; web = null; },
  });
  assert.strictEqual(made, 0, 'nothing made before it runs');
  const c = context();
  await main.activate(c.ctx);
  // Positive: made, its view the state, its actions the page's.
  assert.strictEqual(made, 1);
  assert.deepStrictEqual(c.page(), { cfg: { on: true }, devices: [{ id: 'd1' }], running: true });
  assert.deepStrictEqual(Object.keys(c.handlers).sort(), ['webForget', 'webSet']);
  c.handlers.webSet({ a: { on: false } });
  assert.strictEqual(c.handlers.webForget({ a: 'd1' }), true);
  assert.deepStrictEqual(calls, [['webSet', { on: false }], ['webForget', 'd1']]);
  // Turned off: shut down through the main; an action after that does nothing.
  c.stop();
  assert.strictEqual(stops, 1);
  assert.strictEqual(c.handlers.webSet({ a: { on: true } }), false);
  assert.strictEqual(calls.length, 2);
  // On again: made afresh.
  const c2 = context();
  await main.activate(c2.ctx);
  assert.strictEqual(made, 2);
  c2.stop();

  // Negative: a maker that makes none.
  Hooks._reset();
  let stopped = 0;
  Hooks.serve('web', { make: () => null, stop: () => { stopped += 1; } });
  const c3 = context();
  await assert.rejects(main.activate(c3.ctx), /could not start/);
  c3.stop();
  assert.strictEqual(stopped, 1, 'stopped all the same');
}

// webwire's shutdown lets go of what it made (so turning it on again starts clean): with stand-ins for Electron.
function shutdown() {
  const Module = require('module');
  const listeners = new Map();
  const destroyed = [];
  const ipcMain = {
    on: (ch, fn) => { if (!listeners.has(ch)) listeners.set(ch, new Set()); listeners.get(ch).add(fn); },
    removeListener: (ch, fn) => { if (listeners.has(ch)) listeners.get(ch).delete(fn); },
  };
  class BrowserWindow { constructor() { this.webContents = { on() {}, send() {} }; } isDestroyed() { return !!this.gone; } destroy() { this.gone = true; destroyed.push(this); } }
  const electron = {
    ipcMain, BrowserWindow,
    session: { fromPartition: () => ({ setDisplayMediaRequestHandler() {} }) },
    screen: { getPrimaryDisplay: () => ({ id: 1 }), getAllDisplays: () => [] },
    desktopCapturer: { getSources: async () => [] },
    clipboard: { readText: () => '', writeText() {} },
  };
  const load = Module._load;
  Module._load = function (req, ...rest) { return req === 'electron' ? electron : load.call(this, req, ...rest); };
  try {
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'td-web-'));
    const { EventEmitter } = require('events');
    const notifs = new EventEmitter();
    notifs.want = () => {};
    const { startWeb } = require('../web/webwire.js');
    const settings = { web: { on: false } };
    const make = () => startWeb({
      dir, root: path.join(__dirname, '..', '..'), settings: () => settings, save() {}, pushState() {},
      self: () => ({ id: 'me', name: 'Me', os: 'linux', version: '3.3.4' }), receivedDir: () => dir, say() {}, reveal() {}, open() {},
      capture: { audio: 'source', source: { acquire() {}, release() {} } }, notifs,
    });
    const count = () => [...listeners.values()].reduce((n, s) => n + s.size, 0);
    const w1 = make();
    const heard = count();
    assert.ok(heard >= 3, 'its windows listen on ipcMain');
    assert.strictEqual(notifs.listenerCount('notif'), 1);
    w1.shutdown();
    assert.strictEqual(count(), 0, 'shut down: nothing left on ipcMain');
    assert.strictEqual(notifs.listenerCount('notif'), 0, 'nor on the notifications');
    const w2 = make();
    assert.strictEqual(count(), heard, 'on again: as many as the first time, not twice');
    w2.shutdown();
    w2.shutdown(); // quitting after it was turned off: harmless
    fs.rmSync(dir, { recursive: true, force: true });
  } finally {
    Module._load = load;
  }
}

function manifest() {
  const dir = path.join(__dirname, '..', 'plugins', 'web');
  const r = M.manifest(JSON.parse(fs.readFileSync(path.join(dir, 'twindesk-plugin.json'), 'utf8')), { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.deepStrictEqual(r.m.places, ['web', 'airplay', 'connection']);
  assert.deepStrictEqual(main.migrate({ modules: { off: ['web'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['airplay'] } }), {});
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'web'), 'no longer a module');
  assert.ok(Mods.normalize({ off: ['web'] }).off.includes('web'));
  const root = path.join(__dirname, '..', '..');
  const ui = fs.readFileSync(path.join(root, 'shared', 'ui-web.js'), 'utf8');
  assert.ok(!/api\(\)\.web[A-Z]/.test(ui), 'the page calls the plugin, not the app');
  assert.ok(/TdPlugin\('web'\)/.test(ui) && !/s\.web\b/.test(ui), 'its state is the plugin’s');
  assert.ok(/hidden: \(s\) => !on\(s\)/.test(ui), 'its page gone while it’s off');
  // No main makes it at start, nor hands the window its actions.
  for (const sys of ['linux', 'windows', 'mac']) {
    for (const f of [`${sys}/main.js`, `${sys}/mesh/main.js`]) {
      const src = fs.readFileSync(path.join(root, f), 'utf8');
      assert.ok(/Hooks\.serve\('web', \{/.test(src), `${f} serves TwinDesk Web's maker`);
      assert.ok(!/^\s*(web = require\('[./]+web'\)\.setupWeb|setupWeb\(\);)/m.test(src), `${f} doesn't make it at start`);
      assert.ok(!/state\.web = |^\s*web: web \? web\.view\(\)/m.test(src), `${f}: the window has it from the plugin`);
      assert.ok(!/ipcMain\.(on|handle)\(name/.test(src), `${f} hands the window none of its actions`);
    }
  }
  for (const f of ['linux/web.js', 'windows/web.js']) assert.ok(!/ipcMain/.test(fs.readFileSync(path.join(root, f), 'utf8')), `${f}: no ipc`);
  for (const f of ['linux/preload-app.js', 'linux/mesh/preload-app.js', 'windows/preload-app.js', 'windows/mesh/preload-app.js', 'mac/preload-control.js', 'mac/mesh/preload-control.js']) {
    assert.ok(!/'webSet'/.test(fs.readFileSync(path.join(root, f), 'utf8')), `${f}: no web* calls`);
  }
}

(async () => {
  await plugin();
  shutdown();
  manifest();
  console.log('plugin-web: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
