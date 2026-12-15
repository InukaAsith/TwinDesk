// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Controller sharing as a plugin (shared/plugins/pad-share, Wave 4): two computers with it over stand-in
// devices and messages (ctx.devices, ctx.wire): settings.pads taken over once into its own file, the
// computers it can go to (known ones, connected or not), its offer to a computer that connects, the window's
// controller states going there through the plugin, the receiver's driver from the main (ctx.app 'gamepad'),
// a Mac that only sends, stopped on stop. Its manifest fits every system. The Camera page reads its state.
// Run with: node shared/test/plugin-pad-share.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const main = require('../plugins/pad-share/main.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pad-plugin-'));
const tick = () => new Promise((r) => setTimeout(r, 5));

// Two computers' plugins on one stand-in network: wire.send(to) reaches the other's wire.on(type).
function net() {
  const nodes = {};
  const make = (id, name, gamepad) => {
    const dir = path.join(tmp, id);
    fs.mkdirSync(dir, { recursive: true });
    const n = { id, handlers: {}, ups: [], up: new Set(), page: null, calls: {}, stops: [], gamepad };
    n.ctx = {
      app: { ready: async (s) => (s === 'gamepad' ? n.gamepad : null) },
      dataDir: () => dir,
      log: () => {},
      refresh: () => {},
      wire: {
        on: (t, fn) => { assert.ok(t.startsWith('pad.')); n.handlers[t] = fn; },
        send: (to, m) => { if (!n.up.has(to) || !nodes[to]) return 0; const fn = nodes[to].handlers[m.t]; if (fn) fn(JSON.parse(JSON.stringify(m)), id); return 1; },
      },
      devices: {
        list: () => [...n.up].map((x) => ({ id: x, name: nodes[x] ? nodes[x].name : '', os: 'win' })),
        known: () => Object.values(nodes).filter((x) => x.id !== id).map((x) => ({ id: x.id, name: x.name, os: x.os, online: n.up.has(x.id) })),
        onUp: (fn) => n.ups.push(fn),
      },
      state: (fn) => { n.page = fn; },
      handle: (op, fn) => { n.calls[op] = fn; },
      onStop: (fn) => n.stops.push(fn),
    };
    Object.assign(n, { name, os: 'win' });
    nodes[id] = n;
    return n;
  };
  const connect = (a, b) => {
    a.up.add(b.id); b.up.add(a.id);
    for (const fn of a.ups) fn(b.id);
    for (const fn of b.ups) fn(a.id);
  };
  return { make, connect, nodes };
}

async function pluginTest() {
  Hooks._reset();
  const { make, connect } = net();
  const writes = [];
  let plugged = 0;
  const driver = { check: async () => ({ supported: true, installed: true }), install: async () => {}, feed: () => { plugged += 1; return { stdin: { write: (b) => writes.push(b.length), end: () => { plugged -= 1; } } }; } };
  const mac = make('mac', 'MacBook', {}); // a Mac: no driver, it only sends
  const pc = make('pc', 'Ryzen9', { loadPad: () => driver });
  make('far', 'Laptop', {}); // known, not connected

  // The Mac had shared its controller with the PC (settings.pads): taken over into its own file.
  assert.deepStrictEqual(main.migrate({ pads: { on: true, share: true, to: ['pc'] } }, { dataDir: mac.ctx.dataDir }), {});
  assert.ok(fs.existsSync(path.join(tmp, 'mac', 'pads.json')));
  assert.deepStrictEqual(main.migrate({}, { dataDir: pc.ctx.dataDir }), {}, 'nothing to take: defaults');
  await main.activate(mac.ctx);
  await main.activate(pc.ctx);
  assert.strictEqual(mac.page().canReceive, false, 'a Mac can’t receive');
  assert.strictEqual(pc.page().canReceive, true);
  assert.ok(mac.page().devices.some((d) => d.id === 'far' && !d.connected), 'a known computer that isn’t there');

  // Turned on to receive on the PC (its page); the PC connects: the Mac's offer comes.
  pc.calls.set({ on: true, receive: true });
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'pc', 'pads.json'), 'utf8')).receive, true, 'saved in its own file');
  connect(mac, pc);
  await tick();
  assert.ok(pc.page().offers.some((o) => o.from === 'mac' && o.device === 'MacBook'), JSON.stringify(pc.page()));

  // The window reads the controller: its states go to the PC, where the driver plugs in.
  mac.calls.state({ b: 1, lx: 0.5 });
  await tick();
  assert.strictEqual(plugged, 1);
  assert.deepStrictEqual(writes, [12]);
  assert.strictEqual(pc.page().playing, 'mac');
  mac.calls.set({ share: false });
  await tick();
  assert.strictEqual(plugged, 0, 'no longer shared: it unplugs there');

  for (const n of [mac, pc]) for (const fn of n.stops) fn();
}

// Its window part: Controller, its own page in the sidebar, there only while the plugin runs and for computers.
function windowTest() {
  const tabs = [];
  const placed = {};
  const ctx = {
    UI: { tab: (d) => tabs.push(d), deviceKind: (s) => (s.phone ? 'android' : 'computer') },
    I18n: { t: (k) => k },
    navigator: { platform: 'Linux x86_64', getGamepads: () => [] },
    TdPlugin: (id) => ({
      state: (s) => (s && s.plugins && s.plugins.state && s.plugins.state[id]) || null,
      running: (s) => !!(s && s.plugins && s.plugins.state && s.plugins.state[id]),
      places: (ids) => { placed[id] = ids; },
      call: () => null,
    }),
  };
  ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'pad-share', 'ui.js'), 'utf8'), ctx);
  const tab = tabs.find((d) => d.id === 'controller');
  assert.ok(tab && typeof ctx.UI.padCard === 'function');
  assert.strictEqual(tab.title, 'Controller');
  assert.strictEqual(tab.icon, 'gamepad');
  assert.strictEqual(JSON.stringify(placed['pad-share']), '["controller"]', 'it lights up there when turned on or off');
  const st = (pads, more = {}) => ({ peers: [], plugins: { state: pads ? { 'pad-share': pads } : {} }, ...more });
  assert.strictEqual(tab.hidden(st(null)), true, 'the plugin off: no page');
  assert.strictEqual(tab.hidden(st({ on: false })), false);
  assert.strictEqual(tab.hidden(st({ on: true }, { phone: {} })), true, 'a phone in session: none');
  assert.strictEqual(tab.master.get(st({ on: true })), true);
  assert.strictEqual(tab.badge(st({ on: true, share: true, to: ['b'] })), 'on');
  assert.strictEqual(tab.badge(st({ on: true, share: false, to: [] })), '');
}

function manifest() {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'pad-share', 'twindesk-plugin.json'), 'utf8'));
  const r = M.manifest(raw, { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.deepStrictEqual(r.m.messages, ['pad']);
}

(async () => {
  await pluginTest();
  windowTest();
  manifest();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-pad-share: ok');
})().catch((e) => { console.error(e); process.exit(1); });
