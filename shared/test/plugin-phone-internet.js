// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone internet as a plugin (shared/plugins/phone-internet, the Phone hub's first piece) with stand-ins for
// tether.js and phonenet.js: what they read of the hub (the session, its phone, settings.hub and save), Internet
// over USB only with USB debugging here, the system proxy by system, both started and stopped with a phone's
// session (and at once with one there), the page's switches, turned off: the relay down and the proxy as it was,
// the session no longer heard. Its window part: the Overview's cards only while it runs and the phone can.
// Run with: node shared/test/plugin-phone-internet.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const main = require('../plugins/phone-internet/main.js');

function fakes() {
  const made = { tether: [], net: [] };
  class Tether extends EventEmitter {
    constructor(hub, opts) { super(); Object.assign(this, { hub, opts, calls: [] }); this.view = { can: true, on: false }; made.tether.push(this); }
    started() { this.calls.push('started'); }
    stopped() { this.calls.push('stopped'); }
    close() { this.calls.push('close'); }
    act(a, r) { this.calls.push(['act', a, r.on]); this.hub.settings.tether = !!r.on; this.hub.save(); }
  }
  class PhoneNet extends EventEmitter {
    constructor(hub, opts) { super(); Object.assign(this, { hub, opts, calls: [] }); this.view = { can: true, on: false, state: 'off' }; made.net.push(this); }
    started() { this.calls.push('started'); }
    stopped() { this.calls.push('stopped'); }
    close() { this.calls.push('close'); }
    act(a, r) { this.calls.push(['act', a, r.on]); }
  }
  return { made, Tether, PhoneNet, systemProxy: (o) => ({ made: o }), runSync: () => '' };
}

function context(settings, osName) {
  const c = { handlers: {}, stops: [], page: null, saved: 0, refreshed: 0 };
  c.ctx = {
    app: { ready: (n) => Hooks.ready(n) },
    appSettings: (sec) => { assert.strictEqual(sec, 'hub'); return { get: () => settings.hub, save: () => { c.saved += 1; } }; },
    system: { os: osName },
    refresh: () => { c.refreshed += 1; },
    state: (fn) => { c.page = fn; },
    handle: (op, fn) => { c.handlers[op] = fn; },
    onStop: (fn) => c.stops.push(fn),
  };
  c.stop = () => { for (const fn of c.stops.splice(0)) fn(); };
  return c;
}

function phoneLink(current) {
  const l = new EventEmitter();
  l.current = current;
  l.sent = [];
  l.sendToClient = (m) => l.sent.push(m);
  return l;
}

async function linuxWithPhone() {
  Hooks._reset();
  const settings = { hub: { tether: false, phoneNet: true, calls: true } };
  const f = fakes();
  const phone = { os: 'android', deviceId: 'p1' };
  const link = phoneLink(phone); // a phone already there when it starts
  Hooks.serve('phoneLink', { link: () => link, adb: () => ({ adb: true }), cableSerial: (id) => `serial-${id}` });
  const c = context(settings, 'linux');
  await main.activate(c.ctx, { ...f, dataDir: '/data' });
  const [tether] = f.made.tether;
  const [net] = f.made.net;
  // What they read of the hub.
  assert.strictEqual(tether.hub.phone, phone);
  assert.strictEqual(tether.hub.settings, settings.hub, 'settings.hub, live');
  assert.strictEqual(tether.opts.cableSerial('p1'), 'serial-p1');
  assert.deepStrictEqual(tether.opts.adb, { adb: true });
  assert.deepStrictEqual(net.opts.sysProxy, { made: { run: f.runSync } }, 'Linux: GNOME’s settings');
  assert.strictEqual(net.opts.stateFile, path.join('/data', 'phonenet-proxy.json'), 'the same file as before (a crash’s proxy put back)');
  assert.deepStrictEqual([tether.calls, net.calls], [['started'], ['started']], 'a phone already there: started at once');
  // The session's messages reach them through the plugin; a computer's session isn't a phone's.
  let heard = 0;
  tether.hub.server.on('t:tether.state', () => { heard += 1; });
  link.emit('t:tether.state', {}, phone);
  assert.strictEqual(heard, 1);
  link.emit('closed', { os: 'win' });
  assert.deepStrictEqual(tether.calls, ['started']);
  link.emit('closed', phone);
  link.emit('client', phone);
  assert.deepStrictEqual([tether.calls, net.calls], [['started', 'stopped', 'started'], ['started', 'stopped', 'started']]);
  // The page: its state and switches.
  assert.deepStrictEqual(c.page(), { tether: { can: true, on: false }, phoneNet: { can: true, on: false, state: 'off' } });
  c.handlers.tether({ a: 'set', on: true });
  assert.strictEqual(settings.hub.tether, true);
  assert.strictEqual(c.saved, 1, 'saved as the app’s');
  c.handlers.phonenet({ a: 'set', on: false });
  assert.deepStrictEqual(net.calls.at(-1), ['act', 'set', false]);
  tether.emit('change');
  assert.ok(c.refreshed > 0);
  // Turned off: the relay down, this computer's proxy as it was; the session no longer heard.
  c.stop();
  assert.strictEqual(tether.calls.at(-1), 'close');
  assert.strictEqual(net.calls.at(-1), 'close');
  link.emit('t:tether.state', {}, phone);
  assert.strictEqual(heard, 1);
  link.emit('client', phone);
  assert.strictEqual(net.calls.filter((x) => x === 'started').length, 2, 'stopped: not started again');
}

async function windowsAndMac() {
  // Windows: the proxy through the helper; no USB debugging here: no Internet over USB.
  Hooks._reset();
  let f = fakes();
  const winHelper = () => Promise.resolve({});
  Hooks.serve('phoneLink', { link: () => phoneLink(null), adb: () => null, cableSerial: () => null, winHelper });
  let c = context({ hub: {} }, 'win');
  await main.activate(c.ctx, { ...f, dataDir: '/d' });
  assert.strictEqual(f.made.tether.length, 0);
  assert.deepStrictEqual(f.made.net[0].opts.sysProxy, { made: { winHelper } });
  assert.deepStrictEqual(f.made.net[0].calls, [], 'no phone yet');
  assert.strictEqual(c.page().tether, null);
  c.stop();
  // The Mac: its proxy set by hand (the card says how).
  Hooks._reset();
  f = fakes();
  Hooks.serve('phoneLink', { link: () => phoneLink(null), adb: () => ({}), cableSerial: () => null });
  c = context({ hub: {} }, 'mac');
  await main.activate(c.ctx, { ...f, dataDir: '/d' });
  assert.strictEqual(f.made.net[0].opts.sysProxy, null);
  c.stop();
}

// Its window part: the cards only while the plugin runs, the phone is there and can.
function windowTest() {
  const calls = [];
  const node = () => ({ hidden: false });
  const UI = {
    el: node,
    switch: (fn) => ({ fn, set(v) { this.on = v; } }),
    row: () => ({ setHint(h) { this.hint = h; } }),
    card: () => ({ hidden: false }),
  };
  const ctx = {
    UI,
    TdPlugin: (id) => ({ state: (s) => (s.plugins && s.plugins.state[id]) || null, places() {}, call: (op, a) => calls.push([op, a]) }),
  };
  ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'phone-internet', 'ui.js'), 'utf8'), ctx);
  const tc = UI.tetherCard();
  const nc = UI.phoneNetCard();
  const phone = { connected: { name: 'Pixel' } };
  tc.update({ phone, plugins: { state: {} } });
  assert.strictEqual(tc.el.hidden, true, 'the plugin off: no card');
  tc.update({ phone, plugins: { state: { 'phone-internet': { tether: { can: true, on: true, state: 'on', down: 2e6, up: 1e6 }, phoneNet: { can: false } } } } });
  assert.strictEqual(tc.el.hidden, false);
  nc.update({ phone, plugins: { state: { 'phone-internet': { tether: null, phoneNet: { can: false } } } } });
  assert.strictEqual(nc.el.hidden, true, 'a phone that can’t');
  nc.update({ phone, plugins: { state: { 'phone-internet': { tether: null, phoneNet: { can: true, on: false } } } } });
  assert.strictEqual(nc.el.hidden, false);
}

function manifest() {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'phone-internet', 'twindesk-plugin.json'), 'utf8'));
  const r = M.manifest(raw, { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
}

(async () => {
  await linuxWithPhone();
  await windowsAndMac();
  windowTest();
  manifest();
  console.log('plugin-phone-internet: ok');
})().catch((e) => { console.error(e); process.exit(1); });
