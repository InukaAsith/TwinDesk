// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Mount as a plugin (shared/plugins/mount) with a stand-in drive (shared/phonedrive.js's PhoneDrive) and app settings:
//   positive  nothing made until it's needed; its state is the drive's view with the switch; Mount mounts while the
//             switch is on; Unmount unmounts; the switch through the app's settings; a drive's change refreshes the
//             page; made once, after the phone's part started late
//   negative  Mount with the switch off, or before the phone's part exists, does nothing; Unmount with no drive; the
//             switch off (here or by the app) stops the drive; a set that isn't a boolean, or one the app refuses,
//             changes nothing; a maker that throws leaves none; turned off: the drive shut down (unmounted), and
//             nothing made again
//   manifest  it fits each system, with Windows' and Linux's page and the Mac's; the module switched off in
//             General › Modules keeps it off; no longer a module; nothing of the app's makes a drive itself
// Run with: node shared/test/plugin-mount.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const main = require('../plugins/mount/main.js');

function drive() {
  const d = new EventEmitter();
  d.calls = [];
  d.view = { usb: null, name: 'Pixel', via: 'usb', mounted: '', busy: '', message: '' };
  for (const m of ['mount', 'unmount', 'stop', 'shutdown']) d[m] = () => d.calls.push(m);
  return d;
}

function context(settings, { refuse = false } = {}) {
  const c = { handlers: {}, stops: [], page: null, refreshed: 0, logs: [] };
  c.ctx = {
    app: { ready: (n) => Hooks.ready(n) },
    appSettings: (section) => ({
      get: () => settings[section],
      set: (partial) => { if (refuse) return false; settings[section] = { ...settings[section], ...partial }; Hooks.emit('settings', section); return true; },
      onChange: (fn) => c.stops.push(Hooks.on('settings', (x) => x === section && fn())),
    }),
    refresh: () => { c.refreshed += 1; },
    log: (x) => c.logs.push(x),
    state: (fn) => { c.page = fn; },
    handle: (op, fn) => { c.handlers[op] = fn; },
    onStop: (fn) => c.stops.unshift(fn),
  };
  c.stop = () => { for (const fn of c.stops.splice(0)) fn(); };
  return c;
}

async function plugin() {
  Hooks._reset();
  const settings = { mount: { on: true } };
  let phoneUp = false; // the phone's part starts with the app, maybe after the plugin
  const made = [];
  Hooks.serve('phoneLink', { mount: () => ({ make: () => { if (!phoneUp) return null; const d = drive(); made.push(d); return d; } }) });
  const c = context(settings);
  await main.activate(c.ctx);
  assert.strictEqual(made.length, 0, 'nothing made at start');
  // Negative: before the phone's part exists.
  assert.deepStrictEqual(c.page(), { on: true }, 'no drive yet: only the switch');
  assert.strictEqual(c.handlers.mount(), false);
  assert.strictEqual(c.handlers.unmount(), false, 'no drive: nothing to unmount');
  // Positive: made once it can be, once.
  phoneUp = true;
  assert.strictEqual(c.page().name, 'Pixel');
  assert.strictEqual(c.page().on, true);
  assert.strictEqual(c.handlers.mount(), true);
  assert.strictEqual(made.length, 1, 'made once');
  const d = made[0];
  assert.deepStrictEqual(d.calls.splice(0), ['mount']);
  assert.strictEqual(c.handlers.unmount(), true);
  assert.deepStrictEqual(d.calls.splice(0), ['unmount']);
  const before = c.refreshed;
  d.emit('change');
  assert.strictEqual(c.refreshed, before + 1, 'the drive changed: the page drawn again');

  // The switch: off stops the drive and Mount does nothing; on again works.
  assert.strictEqual(c.handlers.set({ on: false }), true);
  assert.strictEqual(settings.mount.on, false);
  assert.ok(d.calls.includes('stop'), 'off: stopped');
  d.calls.length = 0;
  assert.strictEqual(c.handlers.mount(), false, 'off: no Mount');
  assert.deepStrictEqual(d.calls, []);
  c.handlers.set({ on: true });
  assert.strictEqual(c.handlers.mount(), true);
  // Negative: a set that isn't a boolean.
  for (const r of [{ on: 'yes' }, {}, null]) assert.strictEqual(c.handlers.set(r), false);
  assert.strictEqual(settings.mount.on, true);
  // The app switching it off (a pair's sync): stopped too.
  d.calls.length = 0;
  settings.mount.on = false;
  Hooks.emit('settings', 'mount');
  assert.deepStrictEqual(d.calls, ['stop']);
  settings.mount.on = true;

  // Turned off: the drive shut down (unmounted now), nothing made again.
  d.calls.length = 0;
  c.stop();
  assert.deepStrictEqual(d.calls, ['shutdown']);
  assert.strictEqual(c.handlers.mount(), false);
  assert.strictEqual(made.length, 1);
}

// The app refusing the change; a maker that throws.
async function refusals() {
  Hooks._reset();
  const settings = { mount: { on: false } };
  Hooks.serve('phoneLink', { mount: () => ({ make: () => { throw new Error('no adb'); } }) });
  const c = context(settings, { refuse: true });
  await main.activate(c.ctx);
  assert.strictEqual(c.handlers.set({ on: true }), false, 'refused by the app');
  assert.strictEqual(settings.mount.on, false);
  settings.mount.on = true;
  assert.strictEqual(c.handlers.mount(), false, 'the maker threw: no drive');
  assert.ok(c.logs.some((l) => /no adb/.test(l)));
  c.stop();
  // A main that serves no Mount: nothing.
  Hooks._reset();
  Hooks.serve('phoneLink', {});
  const c2 = context({ mount: { on: true } });
  await main.activate(c2.ctx);
  assert.strictEqual(c2.handlers.mount(), false);
  c2.stop();
}

function manifest() {
  const dir = path.join(__dirname, '..', 'plugins', 'mount');
  const r = M.manifest(JSON.parse(fs.readFileSync(path.join(dir, 'twindesk-plugin.json'), 'utf8')), { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.deepStrictEqual(r.m.ui, ['ui.js', 'ui-mac.js']);
  for (const f of r.m.ui) assert.ok(/places\(\['mount'\]\)/.test(fs.readFileSync(path.join(dir, f), 'utf8')), `${f}: Mount lights up when it’s turned on or off`);
  assert.deepStrictEqual(main.migrate({ modules: { off: ['mount'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['files'] } }), {});
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'mount'), 'no longer a module');
  assert.ok(Mods.normalize({ off: ['mount'] }).off.includes('mount'));
  // Only the Mount plugin makes a drive: the mains serve a maker, nothing else holds one.
  const root = path.join(__dirname, '..', '..');
  for (const f of ['linux/main.js', 'windows/main.js', 'mac/main.js', 'linux/mesh/main.js', 'windows/mesh/main.js', 'mac/mesh/main.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(!/phoneDrive\b/.test(src), `${f} holds no drive`);
    assert.ok(/mount: \(\) => \(\{ make: /.test(src), `${f} serves Mount's maker`);
  }
}

(async () => {
  await plugin();
  await refusals();
  manifest();
  console.log('plugin-mount: ok');
})().catch((e) => { console.error(e); process.exit(1); });
