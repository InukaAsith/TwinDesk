// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone folders as a plugin (shared/plugins/phone-folders, the Phone hub's third piece) with a stand-in FolderShare:
// what it reads of the hub (the session, its phone, settings.hub and save, the shared folders in settings.drive) and
// the main's options; started and stopped with a phone's session (at once with one there); the phone's share.offer
// and share.set; the shared folders changed (the app's 'settings' event for 'drive'): offered again; the page's
// actions; turned off: stopped, the phone told, the session no longer heard. Its window part: Phone Files' card only
// while it runs. The hub no longer makes it. Run with: node shared/test/plugin-phone-folders.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const P = require('../protocol.js');
const main = require('../plugins/phone-folders/main.js');

const T = P.T;

function fake() {
  const made = [];
  class FolderShare extends EventEmitter {
    constructor(hub, opts) { super(); Object.assign(this, { hub, opts, calls: [] }); this.view = { phone: {}, mine: {} }; made.push(this); }
    started() { this.calls.push('started'); }
    stopped() { this.calls.push('stopped'); }
    stop() { this.calls.push('stop'); }
    onOffer(m) { this.calls.push(['offer', m.port]); }
    host() { this.calls.push('host'); }
    act(a, r) { this.calls.push(['act', a, r.on]); }
  }
  return { made, FolderShare };
}

function context(settings) {
  const c = { handlers: {}, stops: [], page: null, saved: 0, refreshed: 0 };
  c.ctx = {
    app: { ready: (n) => Hooks.ready(n) },
    appSettings: (sec) => ({
      get: () => settings[sec],
      save: () => { c.saved += 1; },
      onChange: (fn) => c.stops.push(Hooks.on('settings', (x) => x === sec && fn())),
    }),
    refresh: () => { c.refreshed += 1; },
    state: (fn) => { c.page = fn; },
    handle: (op, fn) => { c.handlers[op] = fn; },
    onStop: (fn) => c.stops.unshift(fn),
  };
  c.stop = () => { for (const fn of c.stops.splice(0)) fn(); };
  return c;
}

async function plugin() {
  Hooks._reset();
  const settings = { hub: { shareServe: true, shareFolder: '' }, drive: { folders: [{ id: 'a', path: '/x', devices: ['p1'] }] } };
  const { made, FolderShare } = fake();
  const phone = { os: 'android', deviceId: 'p1' };
  const link = new EventEmitter();
  link.current = phone; // a phone already there
  const sent = [];
  link.sendToClient = (m) => sent.push(m);
  const opts = { mounter: { m: 1 }, serialOf: (id) => `s-${id}`, chooseFolder: async () => '/c', defaultFolder: '/home/u/MacShare', tls: () => null, wifi: null };
  Hooks.serve('phoneLink', { link: () => link, adb: () => ({ adb: true }), folders: () => opts });
  const c = context(settings);
  await main.activate(c.ctx, { FolderShare });
  const [f] = made;
  // What it reads of the hub, and the main's options.
  assert.strictEqual(f.hub.phone, phone);
  assert.strictEqual(f.hub.settings, settings.hub);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(f.hub.getSettings())), settings, 'the shared folders too');
  f.hub.save();
  assert.strictEqual(c.saved, 1);
  assert.strictEqual(f.opts.mounter, opts.mounter);
  assert.strictEqual(f.opts.defaultFolder, '/home/u/MacShare');
  assert.deepStrictEqual(f.opts.adb, { adb: true });
  assert.deepStrictEqual(f.calls.splice(0), ['started'], 'a phone there: started at once');
  // The session; a computer's isn't a phone's.
  link.emit('closed', { os: 'win' });
  link.emit('closed', phone);
  link.emit('client', phone);
  assert.deepStrictEqual(f.calls.splice(0), ['stopped', 'started']);
  // The phone's offer and switch.
  link.emit(`t:${T.SHARE_OFFER}`, { port: 4000 }, phone);
  link.emit(`t:${T.SHARE_SET}`, { serve: false }, phone);
  link.emit(`t:${T.SHARE_OFFER}`, { port: 1 }, { os: 'mac' });
  assert.deepStrictEqual(f.calls.splice(0), [['offer', 4000], 'host', ['act', 'serve', false]]);
  // A folder shared with the phone (shared/folders-host.js): offered again.
  Hooks.emit('settings', 'drive');
  assert.deepStrictEqual(f.calls.splice(0), ['host']);
  // The page.
  assert.deepStrictEqual(c.page(), { phone: {}, mine: {} });
  c.handlers.act({ a: 'auto', on: true });
  assert.deepStrictEqual(f.calls.splice(0), [['act', 'auto', true]]);
  f.emit('change');
  assert.ok(c.refreshed > 0);
  // Turned off: stopped, the phone told; the session no longer heard.
  c.stop();
  assert.deepStrictEqual(f.calls.splice(0), ['stop']);
  assert.deepStrictEqual(sent.pop(), { t: T.SHARE_HOST, on: false, serve: false });
  link.emit('client', phone);
  link.emit(`t:${T.SHARE_OFFER}`, { port: 4000 }, phone);
  Hooks.emit('settings', 'drive');
  assert.deepStrictEqual(f.calls, []);
}

// The hub no longer makes it, and the folders host tells the plugin through the app's event.
function hubAndHost() {
  Hooks._reset();
  const { PhoneHub } = require('../phonehub.js');
  const server = new EventEmitter();
  server.sendToClient = () => {};
  const hub = new PhoneHub({ server, getSettings: () => ({ hub: {} }), save() {} });
  assert.strictEqual(hub.share, undefined);
  assert.ok(!('share' in hub.view));
  assert.ok(!Object.keys(require.cache).some((k) => k.endsWith('foldershare.js')), 'the hub never loads it');
}

function windowTest() {
  const node = () => ({ hidden: false, textContent: '' });
  const row = () => ({ label: node(), hint: { classList: { toggle() {} } }, setHint(h) { this.h = h; } });
  const UI = {
    switch: () => ({ set(v) { this.on = v; } }),
    button: () => node(),
    row,
    card: () => node(),
    phoneName: () => 'Pixel',
    onBle: () => false,
  };
  const calls = [];
  const placed = {};
  const ctx = {
    UI,
    navigator: { platform: 'Linux' },
    TdPlugin: (id) => ({ state: (s) => (s.plugins && s.plugins.state[id]) || null, places: (p) => { placed[id] = p; }, call: (op, a) => calls.push([op, a]) }),
  };
  ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'phone-folders', 'ui.js'), 'utf8'), ctx);
  assert.strictEqual(JSON.stringify(placed['phone-folders']), '["pfiles"]', 'it lights up there when turned on or off');
  const c = UI.phoneFoldersCard();
  c.update({ plugins: { state: {} } });
  assert.strictEqual(c.el.hidden, true, 'the plugin off: no card');
  c.update({ plugins: { state: { 'phone-folders': { phone: { offered: false, auto: false }, mine: { on: true, folder: '/home/u/MacShare' } } } } });
  assert.strictEqual(c.el.hidden, false);
}

function manifest() {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'phone-folders', 'twindesk-plugin.json'), 'utf8'));
  const r = M.manifest(raw, { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
}

(async () => {
  await plugin();
  hubAndHost();
  windowTest();
  manifest();
  console.log('plugin-phone-folders: ok');
})().catch((e) => { console.error(e); process.exit(1); });
