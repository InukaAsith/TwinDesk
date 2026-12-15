// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notifications as a plugin (shared/plugins/notifications), Phone battery alerts merged in:
//   battery (./battery.js)  off until asked, one low alert per discharge, one full alert per charge, no repeat of
//                           the same sample, and a new session starts clean
//   positive  turned on, it switches the app's sync on (ctx.app 'notifs'); the mains' phoneBattery hook reaches
//             it: a low phone alerts, its click shows the window; the battery switch through the app's settings;
//             its state; the engines (Windows one-to-one, Linux Multi-device) read, send and show again once on
//   negative  until the main serves its switch it does nothing; off, the engines read, send and show nothing,
//             and tell every device they take none (their settings untouched); unknown or bad hook calls
//             refused; a forgotten phone, or the switch off (here or elsewhere), remembers nothing; a battery
//             set that isn't a boolean, or one the app refuses, changes nothing; turned off: sync off, no hook,
//             no alert
//   manifest  it fits each system; the page lights up Notifications and its tab goes while it's off; General ›
//             Modules' Notifications off keeps it off; no longer a module; no Phone battery alerts plugin left;
//             each main makes the engine off and serves its switch; nothing of the app's watches the battery
// Run with: node shared/test/plugin-notifications.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { mock } = require('node:test');
const { BatteryAlerts, createPhoneBatteryWatch, showDesktopNotification, showMacNotification } = require('../plugins/notifications/battery.js');
// Electron isn't installed where the shared tests run (CI): a plain stand-in while an app file loads, as Node gives
// the npm package's path string here, which has none of Electron's parts either.
const withoutElectron = (fn) => {
  const Module = require('module');
  const load = Module._load;
  Module._load = function (id, ...a) { return id === 'electron' ? {} : load.call(this, id, ...a); };
  try { return fn(); } finally { Module._load = load; }
};

function sample(over) {
  return { deviceId: 'phone-a', sessionId: 'sess-1', name: 'Pixel', battery: 50, charging: false, ...over };
}

function kinds(list) {
  return list.map((a) => a.kind);
}

// Off by default: samples are ignored and do not arm a later alert.
{
  const seen = [];
  const alerts = new BatteryAlerts({ notify: (a) => seen.push(a) });
  assert.strictEqual(alerts.enabled, false);
  assert.deepStrictEqual(alerts.update(sample({ battery: 10, charging: false })), []);
  assert.deepStrictEqual(alerts.update(sample({ battery: 80, charging: true })), []);
  alerts.setEnabled(true);
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 100, charging: true }))), [], 'a full phone plugged in before the switch was on does not alert');
  assert.deepStrictEqual(seen, []);
}

// Low battery: once at <= 15% while not charging. Re-arm at >= 20% or when charging starts.
{
  const alerts = new BatteryAlerts({ enabled: true });
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 16, charging: false }))), []);
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 15, charging: false }))), ['low']);
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 15, charging: false }))), [], 'the same low sample does not repeat');
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 14, charging: false }))), []);
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 19, charging: false }))), [], 'still in the low zone');
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 20, charging: false }))), [], '20% re-arms without alerting');
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 15, charging: false }))), ['low']);
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 12, charging: true }))), [], 'plugging in re-arms and does not alert');
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 12, charging: false }))), ['low'], 'unplugging again is a new discharge');
  const chargingFirst = new BatteryAlerts({ enabled: true });
  assert.deepStrictEqual(kinds(chargingFirst.update(sample({ battery: 10, charging: true }))), []);
  assert.deepStrictEqual(kinds(chargingFirst.update(sample({ battery: 10, charging: false }))), ['low']);
}

// Full battery: only after this session has seen a level below 100%. Already full and plugged in is quiet.
{
  const alerts = new BatteryAlerts({ enabled: true });
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 100, charging: true }))), []);
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 100, charging: true }))), [], 'the same full sample does not repeat');
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 100, charging: false }))), [], 'unplugging an already-full phone does not by itself arm');
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 100, charging: true }))), []);
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 90, charging: true }))), []);
  const full = alerts.update(sample({ battery: 100, charging: true }));
  assert.deepStrictEqual(kinds(full), ['full']);
  assert.strictEqual(full[0].name, 'Pixel');
  assert.strictEqual(full[0].battery, 100);
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 100, charging: true }))), []);
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 96, charging: true }))), [], '96% is still in the full zone');
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 100, charging: true }))), []);
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 95, charging: true }))), [], '95% re-arms');
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 100, charging: true }))), ['full']);
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 100, charging: false }))), [], 'unplugging re-arms');
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 100, charging: true }))), ['full'], 'plugging a full phone back in is the next charge cycle');
}

// A discharge that was seen below 100% can finish at full, including one that was not charging yet.
{
  const alerts = new BatteryAlerts({ enabled: true });
  alerts.update(sample({ battery: 40, charging: false }));
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 100, charging: true }))), ['full']);
}

// Invalid levels and a missing session are ignored, and they do not disturb a cycle in progress.
{
  const alerts = new BatteryAlerts({ enabled: true });
  assert.deepStrictEqual(alerts.update(sample({ battery: null, charging: false })), []);
  assert.deepStrictEqual(alerts.update(sample({ battery: undefined, charging: false })), []);
  assert.deepStrictEqual(alerts.update(sample({ battery: NaN, charging: false })), []);
  assert.deepStrictEqual(alerts.update(sample({ battery: '15', charging: false })), []);
  assert.deepStrictEqual(alerts.update(sample({ battery: 101, charging: false })), []);
  assert.deepStrictEqual(alerts.update(sample({ battery: -1, charging: false })), []);
  assert.deepStrictEqual(alerts.update(sample({ battery: 10, charging: 'false' })), []);
  assert.deepStrictEqual(alerts.update(sample({ battery: 10, charging: 0 })), []);
  assert.deepStrictEqual(alerts.update({ battery: 10, charging: false, name: 'Pixel' }), [], 'no session');
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 10, charging: false }))), ['low']);
  assert.deepStrictEqual(alerts.update(sample({ battery: null, charging: false })), []);
  assert.deepStrictEqual(kinds(alerts.update(sample({ battery: 9, charging: false }))), [], 'the invalid sample did not clear the latch');
}

// Another phone, a new session, and a late close of the old one.
{
  let on = true;
  const seen = [];
  const watch = createPhoneBatteryWatch({ getEnabled: () => on, notify: (a) => seen.push(a.kind) });
  const pixel = { deviceId: 'pixel', resumeKey: 'aaa', name: 'Pixel' };
  const pixelAgain = { deviceId: 'pixel', resumeKey: 'bbb', name: 'Pixel' };
  const galaxy = { deviceId: 'galaxy', resumeKey: 'aaa', name: 'Galaxy' };
  assert.deepStrictEqual(watch.info({ battery: 5, charging: false }, pixel), [], 'info before the authenticated session is ignored');
  watch.begin(pixel);
  assert.deepStrictEqual(kinds(watch.info({ battery: 5, charging: false }, pixel)), ['low']);
  assert.deepStrictEqual(watch.info({ battery: 5, charging: false }, pixel), []);
  watch.begin(galaxy);
  assert.deepStrictEqual(kinds(watch.info({ battery: 5, charging: false }, galaxy)), ['low'], 'the other phone has its own cycle');
  assert.deepStrictEqual(watch.info({ battery: 4, charging: false }, pixel), [], 'the first phone stays latched');
  watch.begin(pixelAgain);
  assert.deepStrictEqual(watch.info({ battery: 5, charging: false }, pixel), [], 'stale replaced session cannot trigger or mutate the new session');
  watch.end(pixel); // the replaced session closes after the new one is up
  assert.deepStrictEqual(kinds(watch.info({ battery: 5, charging: false }, pixelAgain)), ['low'], 'the new login starts a new cycle');
  assert.deepStrictEqual(watch.info({ battery: 5, charging: false }, { ...pixelAgain, authed: false }), [], 'unauthenticated ctx is rejected');
  assert.deepStrictEqual(watch.info({ battery: 5, charging: false }, { ...pixelAgain, released: true }), [], 'released ctx is rejected');
  watch.end(pixelAgain);
  assert.deepStrictEqual(watch.info({ battery: 5, charging: false }, pixelAgain), [], 'disconnect drops the session');
  watch.begin(pixelAgain);
  assert.deepStrictEqual(kinds(watch.info({ battery: 4, charging: false }, pixelAgain)), ['low']);
  watch.forget('pixel');
  assert.deepStrictEqual(watch.info({ battery: 3, charging: false }, pixelAgain), [], 'forget drops it until the next login');
  watch.begin(pixelAgain);
  watch.reset();
  assert.deepStrictEqual(watch.info({ battery: 2, charging: false }, pixelAgain), [], 'reset clears active sessions on quit');
  on = false;
  watch.setting(false);
  watch.begin(galaxy);
  assert.deepStrictEqual(watch.info({ battery: 1, charging: false }, galaxy), []);
  on = true;
  watch.setting(true);
  assert.deepStrictEqual(kinds(watch.info({ battery: 1, charging: false }, galaxy)), ['low'], 'turning the switch back on starts clean');
  assert.deepStrictEqual(seen.filter((k) => k === 'low').length >= 4, true);
}

// Both entry points use the same safe notification helper.
{
  assert.strictEqual(showMacNotification, showDesktopNotification);
  assert.strictEqual(showMacNotification({ kind: 'low', name: 'Pixel', battery: 10 }, {}), false);
  assert.strictEqual(showMacNotification({ kind: 'low', name: 'Pixel', battery: 10 }, { Notification: { isSupported: () => false } }), false);
  assert.strictEqual(showMacNotification({ kind: 'low', name: 'Pixel', battery: 10 }, {
    Notification: class { static isSupported() { return true; } constructor() { throw new Error('denied'); } },
  }), false);
  const shown = [];
  const listeners = [];
  function Note(opts) { this.opts = opts; this.handlers = {}; shown.push(opts); listeners.push(this.handlers); }
  Note.isSupported = () => true;
  Note.prototype.show = function () { this.shown = true; };
  Note.prototype.on = function (ev, fn) { this.handlers[ev] = fn; };
  let clicked = null;
  assert.strictEqual(showDesktopNotification({ kind: 'full', name: 'Pixel', battery: 100 }, {
    Notification: Note,
    t: (s, vars) => s.replace('{name}', vars && vars.name || '').replace('{percent}', vars && vars.percent != null ? String(vars.percent) : ''),
    onClick: (a) => { clicked = a; },
  }), true);
  assert.strictEqual(shown[0].title, 'Pixel is fully charged');
  assert.strictEqual(shown[0].body, 'Battery is at 100%');
  assert.strictEqual(typeof listeners[0].click, 'function');
  listeners[0].click();
  assert.strictEqual(clicked && clicked.name, 'Pixel');
  assert.strictEqual(showMacNotification({ kind: 'low', name: 'Pixel', battery: 10 }, {
    Notification: Note,
    onClick: () => { throw new Error('window gone'); },
  }), true);
  assert.doesNotThrow(() => listeners[1].click());
  assert.strictEqual(showMacNotification({ kind: 'nope', battery: 1 }, { Notification: Note }), false);

  const timer = { unref() {} };
  const schedule = mock.method(global, 'setTimeout', () => timer);
  const cancel = mock.method(global, 'clearTimeout', () => {});
  try {
    class Denied extends Note { show() { throw new Error('permission denied'); } }
    assert.strictEqual(showDesktopNotification({ kind: 'low', battery: 5 }, { Notification: Denied }), false);
    assert.strictEqual(schedule.mock.callCount(), 1);
    assert.deepStrictEqual(cancel.mock.calls.map(({ arguments: args }) => args), [[timer]]);
  } finally {
    schedule.mock.restore();
    cancel.mock.restore();
  }
}


const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

// The plugin, with the app's settings, the sync's switch, the hud service and Electron's Notification stand-ins.
async function plugin() {
  const Hooks = require('../app-hooks.js');
  const main = require('../plugins/notifications/main.js');
  Hooks._reset();
  let shownWindow = 0;
  const sync = [];
  Hooks.serve('hud', { show() {}, window: () => { shownWindow += 1; } });
  const settings = { notifs: { batteryAlerts: false, send: true, receive: true } };
  let refuse = false;
  const shown = [];
  const clicks = [];
  function Note(opts) { shown.push(opts); this.on = (ev, fn) => { if (ev === 'click') clicks.push(fn); }; }
  Note.isSupported = () => true;
  Note.prototype.show = function () {};
  const c = { handlers: {}, stops: [], page: null };
  const ctx = {
    app: { ready: (n) => Hooks.ready(n) },
    t: (s, vars) => s.replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m)),
    appSettings: (section) => ({
      get: () => settings[section],
      set: (partial) => { if (refuse) return false; settings[section] = { ...settings[section], ...partial }; return true; },
      onChange: (fn) => c.stops.push(Hooks.on('settings', (x) => x === section && fn())),
    }),
    hooks: { provide: (name, fn) => c.stops.push(Hooks.provide(name, 'Notifications', fn)) },
    state: (fn) => { c.page = fn; },
    handle: (op, fn) => { c.handlers[op] = fn; },
    onStop: (fn) => c.stops.unshift(fn),
  };
  // Negative: until the main serves the sync's switch, nothing.
  const started = main.activate(ctx, { electron: { Notification: Note }, disconnectMs: 10 });
  await tick();
  assert.strictEqual(c.page, null, 'waits for the app');
  assert.strictEqual(Hooks.call('phoneBattery', 'begin', {}), undefined, 'no hook yet');
  // Positive: served, the sync turns on.
  Hooks.serve('notifs', { on: (v) => sync.push(v) });
  await started;
  assert.deepStrictEqual(sync, [true], 'sync on');
  assert.deepStrictEqual(settings.notifs, { batteryAlerts: false, send: true, receive: true }, 'its settings untouched');
  const pixel = { deviceId: 'pixel', resumeKey: 'r1', name: 'Pixel', os: 'android' };
  const low = { battery: 10, charging: false };

  // Negative: battery alerts off until asked.
  assert.deepStrictEqual(c.page(), { battery: false, disconnect: false });
  assert.strictEqual(Hooks.call('phoneBattery', 'begin', pixel), true);
  assert.strictEqual(Hooks.call('phoneBattery', 'info', low, pixel), false, 'off: no alert');
  assert.strictEqual(shown.length, 0);
  // Positive: switched on (through the app's settings), a low phone alerts; its click shows the window.
  assert.strictEqual(c.handlers.battery({ on: true }), true);
  assert.strictEqual(settings.notifs.batteryAlerts, true);
  assert.deepStrictEqual(c.page(), { battery: true, disconnect: false });
  Hooks.call('phoneBattery', 'begin', pixel);
  assert.strictEqual(Hooks.call('phoneBattery', 'info', low, pixel), true);
  assert.strictEqual(shown[0].title, 'Pixel battery is low');
  clicks[0]();
  assert.strictEqual(shownWindow, 1, 'its click shows the window');
  assert.strictEqual(Hooks.call('phoneBattery', 'info', low, pixel), false, 'once per discharge');
  // Negative: bad calls; a forgotten phone remembers nothing.
  for (const bad of [['nope'], ['forget', ''], ['forget', 42]]) assert.strictEqual(Hooks.call('phoneBattery', ...bad), false, bad.join(' '));
  assert.strictEqual(Hooks.call('phoneBattery', 'forget', 'pixel'), true);
  assert.strictEqual(Hooks.call('phoneBattery', 'info', { battery: 5, charging: false }, pixel), false, 'forgotten: until it logs in again');
  // A computer instead: the phone's session dropped.
  Hooks.call('phoneBattery', 'begin', pixel);
  Hooks.call('phoneBattery', 'reset');
  assert.strictEqual(Hooks.call('phoneBattery', 'info', { battery: 5, charging: false }, pixel), false);
  // Negative: a set that isn't a boolean, or one the app refuses; an unknown action.
  for (const r of [{ on: 'yes' }, {}, null]) assert.strictEqual(c.handlers.battery(r), false);
  assert.strictEqual(c.handlers.set, undefined, 'only battery');
  refuse = true;
  assert.strictEqual(c.handlers.battery({ on: false }), false, 'refused by the app');
  assert.strictEqual(settings.notifs.batteryAlerts, true);
  refuse = false;
  // Switched off elsewhere (the app's page, a pair's sync): no alert.
  Hooks.call('phoneBattery', 'begin', pixel);
  settings.notifs.batteryAlerts = false;
  Hooks.emit('settings', 'notifs');
  assert.strictEqual(Hooks.call('phoneBattery', 'info', { battery: 4, charging: false }, pixel), false);
  settings.notifs.batteryAlerts = true;
  Hooks.emit('settings', 'notifs');
  // Disconnect alerts: off until asked, then a phone that drops and stays away alerts (its click shows the window);
  // one back in time, or one closed while TwinDesk quits, says nothing; switched off while one waits: nothing.
  const dropped = { ...pixel, authed: true };
  const drops = () => shown.filter((n) => / disconnected$/.test(n.title));
  Hooks.call('phoneBattery', 'begin', dropped);
  Hooks.call('phoneBattery', 'end', dropped);
  await tick(40);
  assert.strictEqual(drops().length, 0, 'off: no disconnect alert');
  assert.strictEqual(c.handlers.disconnect({ on: true }), true);
  assert.strictEqual(settings.notifs.disconnectAlerts, true);
  assert.deepStrictEqual(c.page(), { battery: true, disconnect: true });
  Hooks.call('phoneBattery', 'begin', dropped);
  Hooks.call('phoneBattery', 'end', dropped);
  await tick(40);
  assert.deepStrictEqual(drops().map((n) => n.title), ['Pixel disconnected']);
  const windows = shownWindow;
  clicks[clicks.length - 1]();
  assert.strictEqual(shownWindow, windows + 1, 'its click shows the window');
  Hooks.call('phoneBattery', 'begin', dropped);
  Hooks.call('phoneBattery', 'end', dropped);
  Hooks.call('phoneBattery', 'begin', dropped);
  await tick(40);
  assert.strictEqual(drops().length, 1, 'a blip says nothing');
  Hooks.call('phoneBattery', 'end', dropped, true);
  await tick(40);
  assert.strictEqual(drops().length, 1, 'quitting says nothing');
  for (const r of [{ on: 'yes' }, {}, null]) assert.strictEqual(c.handlers.disconnect(r), false);
  Hooks.call('phoneBattery', 'begin', dropped);
  Hooks.call('phoneBattery', 'end', dropped);
  settings.notifs.disconnectAlerts = false;
  Hooks.emit('settings', 'notifs');
  await tick(40);
  assert.strictEqual(drops().length, 1, 'switched off elsewhere while it waited');
  settings.notifs.disconnectAlerts = true;
  Hooks.emit('settings', 'notifs');
  Hooks.call('phoneBattery', 'begin', dropped);
  Hooks.call('phoneBattery', 'end', dropped); // turned off below while it waits: nothing either

  // Turned off: sync off, no hook, no alert, no switch.
  const before = shown.length;
  for (const fn of c.stops.splice(0)) fn();
  assert.deepStrictEqual(sync, [true, false], 'sync off');
  assert.strictEqual(Hooks.call('phoneBattery', 'begin', pixel), undefined, 'no hook');
  assert.strictEqual(shown.length, before);
  assert.strictEqual(c.handlers.battery({ on: false }), false, 'off');
  assert.strictEqual(c.handlers.disconnect({ on: false }), false, 'off');
  await tick(40);
  assert.strictEqual(shown.length, before, 'what waited was dropped');
  assert.strictEqual(settings.notifs.send && settings.notifs.receive, true, 'the sync’s own switches stay as they were');
}

// The engines' switch (shared/notifacts.js setOff): the Windows one-to-one engine and Linux's Multi-device one.
function engines() {
  const { EventEmitter } = require('events');
  const P = require('../protocol.js');
  const T = P.T;
  const Note = function () { this.show = () => {}; this.on = () => {}; };
  Note.isSupported = () => true;

  // Windows, one-to-one: the helper reads the database only while asked to.
  {
    const Notifs = withoutElectron(() => require('../../windows/notifs.js'));
    const link = new EventEmitter();
    link.status = { state: 'connected' };
    link.sent = [];
    link.send = (m) => link.sent.push(m);
    const helper = new EventEmitter();
    helper.running = true;
    helper.asked = [];
    helper.request = (op, a) => { helper.asked.push([op, a.on]); return Promise.resolve({ readable: true }); };
    const settings = { notifs: { send: true, receive: true, muted: [], hideText: false } };
    let changed = 0;
    const n = new Notifs({ link, helper, settings, save() {}, selfIds: [], peerName: () => 'Mac', onChange: () => { changed += 1; }, Notification: Note });
    n.switchedOff = true; // as the mains make it
    // Negative: off, the policy says none and the database isn't read even with the other side accepting.
    link.emit('welcome');
    assert.strictEqual(link.sent.pop().accept, false, 'off: takes none');
    link.emit(T.NOTIF_POLICY, { accept: true });
    assert.deepStrictEqual(helper.asked.pop(), ['notifWatch', false], 'off: not read');
    n.want(true); // TwinDesk Web asks too
    assert.deepStrictEqual(helper.asked.pop(), ['notifWatch', false], 'off: not for TwinDesk Web either');
    n._local({ app: 'Mail', title: 'Hi', body: 'there' });
    assert.strictEqual(link.sent.length, 0, 'off: nothing sent');
    link.emit(T.NOTIF, { id: '1', app: 'com.whatsapp', appName: 'WhatsApp', title: 'Ana', body: 'hola' });
    assert.strictEqual(n.shown, 0, 'off: nothing shown');
    assert.strictEqual(n.setOff(true), false, 'already off');
    // Positive: on, the policy, the reading and the sending again.
    const was = changed;
    assert.strictEqual(n.setOff(false), true);
    assert.ok(changed > was, 'the page drawn again');
    assert.strictEqual(link.sent.pop().accept, true, 'on: takes them');
    assert.deepStrictEqual(helper.asked.pop(), ['notifWatch', true], 'on: read');
    n._local({ app: 'Mail', title: 'Hi', body: 'there' });
    assert.strictEqual(link.sent.pop().t, T.NOTIF, 'on: sent');
    // Off again: the settings stay as they were.
    n.setOff(true);
    assert.strictEqual(link.sent.pop().accept, false);
    assert.deepStrictEqual(helper.asked.pop(), ['notifWatch', false]);
    assert.strictEqual(settings.notifs.send && settings.notifs.receive, true, 'settings untouched');
  }

  // Linux, Multi-device: dbus-monitor runs only while on, and every device hears we take none while off.
  {
    const Notifs = withoutElectron(() => require('../../linux/mesh/notifs.js'));
    const handlers = new Map(), peerHandlers = new Map();
    const sent = [];
    const bus = {
      on: (t, fn) => handlers.set(t, fn),
      onPeer: (ev, fn) => peerHandlers.set(ev, fn),
      send: (id, m) => sent.push([id, m]),
      connectedIds: () => ['mac'],
    };
    const entry = { id: 'mac', name: 'Mac', notifPool: false, send: (m) => sent.push(['mac', m]) };
    const mesh = { selfId: 'me', get: (id) => (id === 'mac' ? entry : null), peers: () => [entry] };
    let spawned = 0;
    const spawn = () => {
      spawned += 1;
      const p = new EventEmitter();
      p.stdout = new EventEmitter(); p.stderr = new EventEmitter();
      p.stdin = new EventEmitter();
      p.stdin.end = () => { p.ended = true; };
      return p;
    };
    const settings = { notifs: { send: true, receive: true, muted: [], hideText: false } };
    const n = new Notifs({ bus, mesh, settings, save() {}, peerName: () => 'Mac', onChange() {}, Notification: Note, spawn, selfName: 'nitro' });
    n.switchedOff = true;
    peerHandlers.get('welcome')('mac');
    assert.strictEqual(sent.pop()[1].accept, false, 'off: takes none');
    handlers.get(T.NOTIF_POLICY)({ accept: true }, 'mac');
    assert.strictEqual(spawned, 0, 'off: dbus-monitor not started');
    handlers.get(T.NOTIF)({ id: '1', app: 'Mail', title: 'Hi', body: 'x', at: Date.now() }, 'mac');
    assert.strictEqual(n.shown, 0, 'off: nothing shown');
    assert.strictEqual((n.history || []).length, 0, 'off: nothing kept');
    n.setOff(false);
    assert.strictEqual(sent.pop()[1].accept, true, 'on: takes them');
    assert.strictEqual(spawned, 1, 'on: dbus-monitor started');
    const mon = n.mon;
    n.setOff(true);
    assert.ok(mon.ended && !n.mon, 'off: dbus-monitor stopped');
    assert.strictEqual(typeof n.off, 'function', 'its EventEmitter off() is still there (the switch is switchedOff)');
    assert.strictEqual(sent.pop()[1].accept, false);
  }
}

function manifest() {
  const M = require('../plugin-model.js');
  const main = require('../plugins/notifications/main.js');
  const root = path.join(__dirname, '..', '..');
  const dir = path.join(__dirname, '..', 'plugins', 'notifications');
  const r = M.manifest(JSON.parse(fs.readFileSync(path.join(dir, 'twindesk-plugin.json'), 'utf8')), { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.deepStrictEqual(r.m.ui, ['ui.js']);
  const ui = fs.readFileSync(path.join(dir, 'ui.js'), 'utf8');
  assert.ok(/places\(\['notifications'\]\)/.test(ui), 'Notifications lights up when it’s turned on or off');
  assert.ok(/card\.hidden = !v/.test(ui), 'its battery switch gone while it’s off');
  assert.deepStrictEqual(main.migrate({ modules: { off: ['notifications'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['mirror'] } }), {});
  assert.deepStrictEqual(main.migrate(null), {});
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'notifications'), 'no longer a module');
  assert.ok(Mods.MOVED.includes('notifications') && Mods.normalize({ off: ['notifications'] }).off.includes('notifications'));
  assert.ok(Mods.scriptOn(['mirror'], '../shared/ui-notifs.js'), 'its page script always loads');
  // No Phone battery alerts plugin left; the app watches no battery itself.
  assert.ok(!fs.existsSync(path.join(root, 'shared', 'plugins', 'battery-alerts')));
  assert.ok(!fs.existsSync(path.join(root, 'shared', 'battery-alerts.js')));
  for (const sys of ['linux', 'windows', 'mac']) {
    const page = fs.readFileSync(path.join(root, sys, 'ui-notifs.js'), 'utf8');
    assert.ok(/places\(\['notifications'\]\)/.test(page) && /hidden: \(s\) => !!NotifsPlugin\(\) && !NotifsPlugin\(\)\.state\(s\)/.test(page), `${sys}: its tab goes while the plugin is off`);
    assert.ok(/UI\.batteryAlertsCard/.test(page), `${sys}: Notifications shows the battery switch`);
    for (const f of [`${sys}/main.js`, `${sys}/mesh/main.js`, `${sys}/ipc.js`, `${sys}/mesh/ipc.js`, `${sys}/ui-notifs.js`]) {
      const src = fs.readFileSync(path.join(root, f), 'utf8');
      assert.ok(!/battery-alerts|createPhoneBatteryWatch|ctx\.batteryAlerts|batteryAlerts\.(begin|end|info|forget|setting)/.test(src), `${f} watches no battery itself`);
    }
    for (const f of [`${sys}/main.js`, `${sys}/mesh/main.js`]) {
      const src = fs.readFileSync(path.join(root, f), 'utf8');
      assert.ok(/Hooks\.serve\('hud', \{[^\n]*window: /.test(src), `${f} serves the window for a battery alert's click`);
      assert.ok(/Hooks\.serve\('notifs', \{ on: \(v\) => (svc\.)?notifs\.setOff\(!v\) \}\)/.test(src), `${f} serves the sync's switch`);
    }
  }
  // Each engine starts off, until the plugin turns it on.
  for (const f of ['linux/main.js', 'linux/mesh/main.js', 'windows/main.js', 'windows/mesh/main.js', 'mac/services.js', 'mac/mesh/services.js']) {
    assert.ok(/\n  notifs\.switchedOff = true;/.test(fs.readFileSync(path.join(root, f), 'utf8')), `${f} makes it off`);
  }
}

(async () => {
  await plugin();
  engines();
  manifest();
  console.log('plugin-notifications: ok');
})().catch((e) => { console.error(e); process.exit(1); });
