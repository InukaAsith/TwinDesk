// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Calls plugin's sound (shared/plugins/calls/sound.js: the Call sound plugin before, merged into Calls) with a
// stand-in callaudio: made
// only while Calls and Talk and listen here are on with a phone connected; Calls switched (the app's 'settings'
// event for 'hub') starts or stops it; the phone's Bluetooth name and its forget; hub.policy's bt (callSound) and
// the Calls plugin's Mute (callMute) through hooks; a call under way pulls its sound here, its end gives the microphone back; the page's
// and the call window's actions; Forget here and on the phone; turned off: stopped, the phone told again. The hub
// asks the hooks. A computer that can't (the Mac one-to-one): nothing made. Its part of the Calls plugin: state.sound,
// the 'sound' action, and no Call sound plugin left. Run with: node shared/test/plugin-calls-sound.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const P = require('../protocol.js');
const Sound = require('../plugins/calls/sound.js');
// As the Calls plugin starts it (./main.js): its state and actions, here as the page's and 'do'.
const main = { activate: async (ctx, o) => { const app = await ctx.app.ready('phoneLink'); const s = Sound.start(ctx, app, o); ctx.state(s.state); ctx.handle('do', s.act); if (app.policy) app.policy(); ctx.onStop(() => { s.stop(); if (app.policy) app.policy(); }); } };

const T = P.T;

function maker() {
  const made = [];
  const make = (opts) => {
    const a = new EventEmitter();
    Object.assign(a, { opts, calls: [], view: { state: 'ready', here: false, address: 'AA' } });
    for (const m of ['start', 'stop', 'phone', 'idle', 'transfer', 'mute', 'check', 'unpair']) a[m] = (...x) => a.calls.push([m, ...x]);
    made.push(a);
    return a;
  };
  return { made, make };
}

function context(settings) {
  const c = { handlers: {}, stops: [], page: null, saved: 0 };
  c.ctx = {
    app: { ready: (n) => Hooks.ready(n) },
    appSettings: () => ({ get: () => settings.hub, save: () => { c.saved += 1; }, onChange: (fn) => c.stops.push(Hooks.on('settings', (x) => x === 'hub' && fn())) }),
    hooks: { provide: (n, fn) => c.stops.push(Hooks.provide(n, 'Call sound', fn)) },
    refresh() {},
    log() {},
    state: (fn) => { c.page = fn; },
    handle: (op, fn) => { c.handlers[op] = fn; },
    onStop: (fn) => c.stops.unshift(fn),
  };
  c.stop = () => { for (const fn of c.stops.splice(0)) fn(); };
  return c;
}

async function plugin() {
  Hooks._reset();
  const settings = { hub: { calls: true, callAudio: true } };
  const { made, make } = maker();
  const phone = { os: 'android', deviceId: 'p1', name: 'Pixel' };
  const link = new EventEmitter();
  link.current = null;
  const sent = [];
  link.sendToClient = (m) => sent.push(m);
  let policies = 0, unasked = 0, settingsOpened = 0;
  Hooks.serve('phoneLink', {
    link: () => link, policy: () => { policies += 1; }, unasked: () => { unasked += 1; },
    callSound: () => ({ make, btSettings: () => { settingsOpened += 1; }, limit: 'wired only', store: false }),
  });
  const timers = [];
  const c = context(settings);
  await main.activate(c.ctx, { setTimeout: (fn) => timers.push(fn) });
  assert.strictEqual(made.length, 0, 'no phone: nothing made');
  assert.strictEqual(Hooks.call('callSound'), true, 'hub.policy bt');

  // A phone: made, started with the phone's Bluetooth name once it says it.
  link.current = phone;
  link.emit('client', phone);
  const a = made[0];
  assert.deepStrictEqual(a.calls.splice(0), [['start', '']]);
  link.emit(`t:${T.HUB_STATE}`, { bt: { name: 'Pixel 8' } }, phone);
  assert.deepStrictEqual(a.calls.splice(0), [['phone', 'Pixel 8']]);
  // Its device, per phone, saved in settings.hub.btDevices.
  a.opts.save('dev1');
  assert.strictEqual(a.opts.device(), 'dev1');
  assert.deepStrictEqual(settings.hub.btDevices, { p1: 'dev1' });
  a.emit('address', 'BB');
  assert.deepStrictEqual(sent.pop(), { t: T.HUB_BT, address: 'BB' });
  // A call under way: its sound comes here a moment after; ended: the microphone back.
  Hooks.emit('phoneCall', { state: 'offhook' }, null);
  timers.shift()();
  assert.deepStrictEqual(a.calls.splice(0), [['transfer', true]]);
  assert.strictEqual(Hooks.call('callMute', true), true, 'muted here');
  Hooks.emit('phoneCall', null, { state: 'offhook' });
  assert.deepStrictEqual(a.calls.splice(0), [['mute', true], ['idle']]);
  // Sent to the phone during the call: not pulled back.
  Hooks.emit('phoneCall', { state: 'offhook' }, null);
  c.handlers.do({ a: 'phone' });
  timers.shift()();
  assert.deepStrictEqual(a.calls.splice(0), [['transfer', false]]);
  Hooks.emit('phoneCall', null, { state: 'offhook' });
  a.calls.splice(0);
  // The page: its view; the call window's actions.
  assert.strictEqual(c.page().can, true);
  assert.strictEqual(c.page().limit, 'wired only');
  assert.strictEqual(Hooks.call('callSoundView'), a.view);
  Hooks.call('callSoundDo', { a: 'here' });
  assert.deepStrictEqual(a.calls.splice(0), [['transfer', true]]);
  // Forget here: the phone told, a Save's exception gone, Bluetooth settings opened and the phone looked for.
  c.handlers.do({ a: 'forget' });
  assert.deepStrictEqual(sent.pop(), { t: T.HUB_BT, address: 'AA', unpair: true });
  assert.strictEqual(unasked, 1);
  assert.strictEqual(settingsOpened, 1);
  assert.strictEqual(c.page().pairWatch, true);
  assert.deepStrictEqual(a.calls.splice(0), [['unpair']]);
  // Forget on the phone: forgotten here too (the hub drops the Save itself).
  link.emit(`t:${T.HUB_BT}`, { unpair: true }, phone);
  assert.deepStrictEqual(a.calls.splice(0), [['unpair']]);
  assert.strictEqual(unasked, 1);
  // The phone asks to be forgotten (bt.forget, once).
  link.emit(`t:${T.HUB_STATE}`, { bt: { name: 'Pixel 8', forget: true } }, phone);
  link.emit(`t:${T.HUB_STATE}`, { bt: { name: 'Pixel 8', forget: true } }, phone);
  assert.deepStrictEqual(a.calls.splice(0).filter((x) => x[0] === 'unpair'), [['unpair']]);
  // Another device picked: made again.
  c.handlers.do({ a: 'device', id: 'dev2' });
  assert.strictEqual(made.length, 2);
  assert.deepStrictEqual(a.calls, [['stop']]);
  const b = made[1];
  // Calls switched off (the hub's 'settings' event): stopped.
  settings.hub.calls = false;
  Hooks.emit('settings', 'hub');
  assert.deepStrictEqual(b.calls.slice(-1), [['stop']]);
  settings.hub.calls = true;
  Hooks.emit('settings', 'hub');
  assert.strictEqual(made.length, 3);
  // Turned off: stopped (the phone gets its calls back), the hooks gone, the phone told again.
  const before = policies;
  c.stop();
  assert.deepStrictEqual(made[2].calls.slice(-1), [['stop']]);
  assert.strictEqual(policies, before + 1);
  assert.strictEqual(Hooks.has('callSound'), false);
  assert.strictEqual(Hooks.has('callMute'), false);
  link.emit('client', phone);
  assert.strictEqual(made.length, 3, 'stopped: not made again');
}

// The Mac one-to-one: no maker, nothing made; the hook says no.
async function cannot() {
  Hooks._reset();
  const link = new EventEmitter();
  link.current = { os: 'android', deviceId: 'p' };
  link.sendToClient = () => {};
  Hooks.serve('phoneLink', { link: () => link, policy() {} });
  const c = context({ hub: { calls: true, callAudio: true } });
  await main.activate(c.ctx);
  assert.strictEqual(Hooks.call('callSound'), false);
  assert.strictEqual(c.page().can, false);
  assert.strictEqual(Hooks.call('callMute', true), false, 'the phone mutes it');
  c.stop();
}

// The hub: bt asks the hook; Calls' switches emitted (a call's Mute and each call are the Calls plugin's: plugin-calls.js).
function hub() {
  Hooks._reset();
  const { PhoneHub } = require('../phonehub.js');
  const server = new EventEmitter();
  const sent = [];
  server.sendToClient = (m) => sent.push(m);
  server.current = { os: 'android', deviceId: 'p', name: 'P' };
  const settings = { hub: { calls: true, callAudio: true } };
  const h = new PhoneHub({ server, getSettings: () => settings, save() {} });
  h.policy();
  assert.strictEqual(sent.pop().bt, false, 'no plugin: the phone keeps its calls’ sound');
  const offs = [Hooks.provide('callSound', 'x', () => true)];
  h.policy();
  assert.strictEqual(sent.pop().bt, true);
  const sections = [];
  Hooks.on('settings', (s) => sections.push(s));
  h.act({ do: 'opt', callAudio: false });
  assert.deepStrictEqual(sections, ['hub']);
  let unasked = 0;
  h.on('unasked', () => { unasked += 1; });
  server.emit(`t:${T.HUB_BT}`, { unpair: true }, server.current);
  assert.strictEqual(unasked, 1, 'the phone’s Forget: a Save’s exception goes');
  for (const off of offs) off();
}

// One plugin, one tab: no Call sound plugin; Calls has its sound in its state and its 'sound' action.
async function merged() {
  assert.ok(!fs.existsSync(path.join(__dirname, '..', 'plugins', 'call-sound')), 'no Call sound plugin');
  Hooks._reset();
  const link = new EventEmitter();
  link.current = null;
  link.sendToClient = () => {};
  const { made, make } = maker();
  Hooks.serve('phoneLink', { link: () => link, policy() {}, callSound: () => ({ make }) });
  const c = context({ hub: { calls: true, callAudio: true } });
  await require('../plugins/calls/main.js').activate(c.ctx);
  assert.deepStrictEqual(Object.keys(c.page().sound).sort(), ['audio', 'btSettings', 'can', 'device', 'limit', 'pairWatch', 'store']);
  assert.strictEqual(c.page().sound.can, true);
  assert.strictEqual(typeof c.handlers.sound, 'function', 'its actions: Calls’ sound');
  assert.strictEqual(c.handlers.sound({ a: 'connect' }), undefined, 'no phone: nothing to connect');
  assert.strictEqual(made.length, 0);
  assert.strictEqual(Hooks.call('callSound'), true, 'hub.policy bt, from Calls');
  c.stop();
  assert.strictEqual(Hooks.call('callSound'), undefined, 'Calls off: its sound’s hooks gone too');
  const ui = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'calls', 'ui.js'), 'utf8');
  assert.ok(!/call-sound/.test(ui), 'the page asks Calls, not another plugin');
}

(async () => {
  await plugin();
  await cannot();
  hub();
  await merged();
  console.log('plugin-calls-sound: ok');
})().catch((e) => { console.error(e); process.exit(1); });
