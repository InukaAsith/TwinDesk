// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Calls as a plugin (shared/plugins/calls, the Phone hub's sixth piece) with a stand-in phone link, call window and
// call pause:
//   positive  a call ringing, answered and ended: its state, 'phoneCall' heard (Call sound, Multi-device), the call
//             window made and told, Pause what plays here told, phoneCallNow; a missed call kept as ended; Answer,
//             End, Hold, the keypad and Call go to the phone with only their fields; Mute is Call sound's first
//             (callMute), else the phone's; the call log and contacts asked for and passed to the page; the call
//             window's actions and its Sound here (callSoundDo); hub.policy's calls asks the hook
//   negative  with Calls switched off, or without a phone, nothing is sent and a call isn't followed; a keypad key,
//             a number or an action that isn't one goes nowhere; an ask that isn't Calls' is refused; answers from a
//             computer or while switched off aren't passed on; a photo that isn't a picture is dropped; the session
//             ending ends the call; Calls switched off mid-call ends it; turned off mid-call: 'phoneCall' says it
//             ended, the window let go, its hooks gone, the phone told; no plugin: the hub tells the phone no calls
//   manifest  it fits each system; the module switched off in General › Modules keeps it off; no longer a module
// Run with: node shared/test/plugin-calls.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const P = require('../protocol.js');
const main = require('../plugins/calls/main.js');

const T = P.T;
const PIC = 'data:image/jpeg;base64,AAAA';

function context(settings) {
  const c = { handlers: {}, stops: [], page: null, toWindow: [] };
  c.ctx = {
    app: { ready: (n) => Hooks.ready(n) },
    appSettings: () => ({ get: () => settings.hub, save() {}, onChange: (fn) => c.stops.push(Hooks.on('settings', (x) => x === 'hub' && fn())) }),
    hooks: { provide: (n, fn) => c.stops.push(Hooks.provide(n, 'Calls', fn)) },
    refresh() {},
    toWindow: (m) => c.toWindow.push(m),
    state: (fn) => { c.page = fn; },
    handle: (op, fn) => { c.handlers[op] = fn; },
    onStop: (fn) => c.stops.unshift(fn),
  };
  c.stop = () => { for (const fn of c.stops.splice(0)) fn(); };
  return c;
}

function phoneLink() {
  const link = new EventEmitter();
  link.current = null;
  link.sent = [];
  link.sendToClient = (m) => link.sent.push(m);
  return link;
}

// Stand-ins: the call window and the call pause.
function fakes() {
  const f = { wins: [], paused: [] };
  f.callWin = (o) => { const w = { o, updates: 0, sends: 0, disposed: false, update() { this.updates += 1; }, send() { this.sends += 1; }, dispose() { this.disposed = true; } }; f.wins.push(w); return w; };
  f.CallPause = class { onCall(c) { f.paused.push(c ? c.state : null); } };
  return f;
}

async function plugin() {
  Hooks._reset();
  const settings = { hub: { calls: true, callPause: true } };
  const link = phoneLink();
  const phone = { os: 'android', deviceId: 'p1', name: 'Pixel' };
  link.current = phone;
  let policies = 0;
  const opened = [];
  Hooks.serve('phoneLink', { link: () => link, policy: () => { policies += 1; }, calls: () => ({ open: (tab) => opened.push(tab), corner: 'bottom', language: () => 'de', media: () => null }) });
  const f = fakes();
  const c = context(settings);
  await main.activate(c.ctx, { electron: { BrowserWindow: class {} }, callWin: f.callWin, CallPause: f.CallPause });
  assert.strictEqual(policies, 1, 'turned on with a phone there: the phone is told');
  assert.strictEqual(Hooks.call('phoneCalls'), true);
  assert.strictEqual(f.wins.length, 0, 'no call: no window');
  const heard = [];
  Hooks.on('phoneCall', (now, was) => heard.push([now && now.state, was && was.state]));

  // Positive: a call rings, is answered and ends.
  link.emit(`t:${T.CALL_STATE}`, { state: 'ringing', number: '555', name: 'Ada', photo: PIC, dir: 'in', can: ['hold', 'nope'] }, phone);
  const w = f.wins[0];
  assert.ok(w && w.updates === 1, 'a call: the window made and told');
  assert.strictEqual(w.o.corner, 'bottom');
  assert.strictEqual(w.o.language(), 'de');
  assert.strictEqual(c.page().call.state, 'ringing');
  assert.deepStrictEqual(c.page().call.can, ['hold'], 'only what it knows');
  assert.strictEqual(c.page().call.photo, PIC);
  assert.strictEqual(Hooks.call('phoneCallNow').number, '555', 'Multi-device keeps this phone');
  link.emit(`t:${T.CALL_STATE}`, { state: 'offhook', dir: 'in' }, phone);
  assert.strictEqual(c.page().call.name, 'Ada', 'kept from before');
  // Negative: a photo that isn't a picture.
  link.emit(`t:${T.CALL_STATE}`, { state: 'offhook', photo: 'javascript:1' }, phone);
  assert.strictEqual(c.page().call.photo, PIC, 'not a picture: the one before kept');
  // Actions: only their fields.
  const acts = [
    [{ a: 'answer', extra: 1 }, { t: T.CALL_DO, a: 'answer' }],
    [{ a: 'hold', on: 1 }, { t: T.CALL_DO, a: 'hold', on: true }],
    [{ a: 'dtmf', key: '#' }, { t: T.CALL_DO, a: 'dtmf', key: '#' }],
    [{ a: 'dial', number: '+1 (555) 12-34', sim: 's1' }, { t: T.CALL_DO, a: 'dial', number: '+15551234', sim: 's1' }],
  ];
  for (const [r, out] of acts) { assert.strictEqual(c.handlers.call(r), true); assert.deepStrictEqual(link.sent.pop(), out); }
  // Negative: a key or a number that isn't one, an unknown action.
  for (const r of [{ a: 'dtmf', key: '12' }, { a: 'dial', number: 'abc' }, { a: 'explode' }, null]) assert.strictEqual(c.handlers.call(r), false);
  assert.strictEqual(link.sent.length, 0);
  // Mute: its sound's here when that's on (plugin-calls-sound.js), else the phone's: none here (no Talk and listen here).
  c.handlers.call({ a: 'mute', on: true });
  assert.deepStrictEqual(link.sent.pop(), { t: T.CALL_DO, a: 'mute', on: true }, 'no sound here: the phone mutes');
  assert.strictEqual(Hooks.has('callMute'), true, 'Calls has its sound’s Mute itself');
  // The call window's: a call action, and Sound here (its own sound's, which has nothing to move here).
  w.o.act({ do: 'call', a: 'end' });
  assert.deepStrictEqual(link.sent.pop(), { t: T.CALL_DO, a: 'end' });
  assert.doesNotThrow(() => w.o.act({ do: 'audio', a: 'here' }));
  assert.strictEqual(link.sent.length, 0, 'no sound here: nothing sent');
  assert.strictEqual(w.o.act('nope'), false);
  w.o.open('calls');
  assert.deepStrictEqual(opened, ['calls']);
  // It ends.
  link.emit(`t:${T.CALL_STATE}`, { state: 'idle' }, phone);
  assert.strictEqual(c.page().call, null);
  assert.strictEqual(c.page().ended.missed, false, 'answered: not missed');
  assert.strictEqual(Hooks.call('phoneCallNow'), null);
  assert.deepStrictEqual(heard.map((x) => x.join('/')), ['ringing/', 'offhook/ringing', 'offhook/offhook', '/offhook']);
  assert.deepStrictEqual(f.paused, ['ringing', 'offhook', 'offhook', null], 'Pause what plays here told each time');
  // A missed one.
  link.emit(`t:${T.CALL_STATE}`, { state: 'ringing', dir: 'in' }, phone);
  link.emit(`t:${T.CALL_STATE}`, { state: 'idle' }, phone);
  assert.strictEqual(c.page().ended.missed, true);

  // Positive: the call log and contacts, asked for and passed on.
  c.handlers.ask({ t: T.CALL_LOG, n: 5000 });
  assert.deepStrictEqual(link.sent.pop(), { t: T.CALL_LOG, n: 300 });
  c.handlers.ask({ t: T.CONTACTS, q: 'ad' });
  assert.deepStrictEqual(link.sent.pop(), { t: T.CONTACTS, q: 'ad' });
  c.handlers.ask({ t: T.CALL_DO, a: 'answer' });
  assert.deepStrictEqual(link.sent.pop(), { t: T.CALL_DO, a: 'answer' });
  link.emit(`t:${T.CALL_LOG}`, { t: T.CALL_LOG, items: [] }, phone);
  link.emit(`t:${T.CONTACTS}`, { t: T.CONTACTS, items: [], data: 'nope' }, phone);
  assert.deepStrictEqual(c.toWindow.map((m) => m.t), [T.CALL_LOG, T.CONTACTS]);
  assert.strictEqual(c.toWindow[1].data, '', 'not a picture: dropped');
  // Negative: not Calls' asks; from a computer.
  for (const m of [{ t: T.SMS_THREADS }, { t: T.MEDIA_LIST }, { t: 'call.nope' }, null]) assert.strictEqual(c.handlers.ask(m), false);
  link.emit(`t:${T.CALL_LOG}`, { t: T.CALL_LOG }, { os: 'win', deviceId: 'pc' });
  link.emit(`t:${T.CALL_STATE}`, { state: 'ringing' }, { os: 'win', deviceId: 'pc' });
  assert.strictEqual(c.toWindow.length, 2);
  assert.strictEqual(c.page().call, null, 'a computer’s call.state isn’t a call');

  // Negative: no phone.
  link.current = null;
  assert.strictEqual(c.handlers.call({ a: 'answer' }), false);
  assert.strictEqual(c.handlers.ask({ t: T.CALL_LOG }), false);
  link.current = phone;
  // The session ending ends the call.
  link.emit(`t:${T.CALL_STATE}`, { state: 'offhook' }, phone);
  link.emit('closed', phone);
  assert.strictEqual(c.page().call, null);
  assert.deepStrictEqual(heard[heard.length - 1], [null, 'offhook']);
  // Calls switched off mid-call: it ends, and nothing is followed or sent while off.
  link.emit(`t:${T.CALL_STATE}`, { state: 'offhook' }, phone);
  settings.hub.calls = false;
  Hooks.emit('settings', 'hub');
  assert.strictEqual(c.page().call, null);
  link.emit(`t:${T.CALL_STATE}`, { state: 'ringing' }, phone);
  assert.strictEqual(c.page().call, null, 'switched off: not followed');
  assert.strictEqual(c.handlers.call({ a: 'answer' }), false);
  link.emit(`t:${T.CALL_LOG}`, { t: T.CALL_LOG }, phone);
  assert.strictEqual(c.toWindow.length, 2, 'switched off: not passed on');
  settings.hub.calls = true;

  // Turned off mid-call: the call ends for Call sound and Multi-device, the window let go, its hooks gone, the phone told.
  link.emit(`t:${T.CALL_STATE}`, { state: 'offhook' }, phone);
  const before = policies;
  c.stop();
  assert.deepStrictEqual(heard[heard.length - 1], [null, 'offhook']);
  assert.strictEqual(f.paused[f.paused.length - 1], null, 'what it paused plays again');
  assert.ok(w.disposed);
  assert.strictEqual(policies, before + 1);
  for (const h of ['phoneCalls', 'phoneCallNow']) assert.strictEqual(Hooks.has(h), false, h);
  const n = heard.length;
  link.emit(`t:${T.CALL_STATE}`, { state: 'ringing' }, phone);
  assert.strictEqual(heard.length, n, 'off: no call followed');
}

// Without Electron's windows (or before a call): no window; the rest works.
async function noWindow() {
  Hooks._reset();
  const link = phoneLink();
  link.current = { os: 'android', deviceId: 'p' };
  Hooks.serve('phoneLink', { link: () => link, policy() {} });
  const c = context({ hub: { calls: true } });
  await main.activate(c.ctx, { CallPause: fakes().CallPause });
  link.emit(`t:${T.CALL_STATE}`, { state: 'ringing' }, link.current);
  assert.strictEqual(c.page().call.state, 'ringing');
  c.stop();
}

// The hub: the phone sends calls only while the plugin runs; it follows none itself.
function hub() {
  Hooks._reset();
  const { PhoneHub } = require('../phonehub.js');
  const server = phoneLink();
  server.current = { os: 'android', deviceId: 'p', name: 'P' };
  const settings = { hub: { calls: true } };
  const h = new PhoneHub({ server, getSettings: () => settings, save() {} });
  h.policy();
  assert.strictEqual(server.sent.pop().calls, false, 'no plugin: no calls');
  const off = Hooks.provide('phoneCalls', 'x', () => true);
  h.policy();
  assert.strictEqual(server.sent.pop().calls, true);
  const heard = [];
  Hooks.on('phoneCall', () => heard.push(1));
  server.emit(`t:${T.CALL_STATE}`, { state: 'ringing' }, server.current);
  assert.deepStrictEqual(heard, [], 'the hub follows no call');
  assert.strictEqual(h.ask, undefined);
  h.act({ do: 'send', msg: { t: T.CALL_LOG } });
  h.act({ do: 'call', a: 'answer' });
  assert.strictEqual(server.sent.length, 0, 'the hub sends no call action');
  for (const k of ['call', 'ended', 'muted']) assert.strictEqual(k in h.view, false, k);
  off();
  assert.strictEqual(h.view.calls, true, 'the view shows the switch, plugin or not');
}

function manifest() {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'calls', 'twindesk-plugin.json'), 'utf8'));
  const r = M.manifest(raw, { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  const ui = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'calls', 'ui.js'), 'utf8');
  assert.ok(/places\(\['calls'\]\)/.test(ui), 'Calls lights up when it’s turned on or off');
  assert.deepStrictEqual(main.migrate({ modules: { off: ['calls'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['messages'] } }), {});
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'calls'), 'no longer a module');
  assert.ok(Mods.normalize({ off: ['calls'] }).off.includes('calls'), 'kept in settings.modules for its migrate');
  assert.strictEqual(main.callOf({ state: 'idle' }, null), null);
}

(async () => {
  await plugin();
  await noWindow();
  hub();
  manifest();
  console.log('plugin-calls: ok');
})().catch((e) => { console.error(e); process.exit(1); });
