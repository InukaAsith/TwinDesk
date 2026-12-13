// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Photo backup as a plugin (shared/plugins/photo-backup, the Phone hub's second piece) with a stand-in PhotoBackup:
// off for every phone, its code isn't made (a phone connecting reads the file only); on in the file, made at the
// session; what it reads of the hub (the phone, what the phone said it can, settings.hub, policy); hub.policy's
// backup through the hubBackup hook; its answers only while Photos is on; the page's actions (load, then act);
// turned off: shut down, the hook gone, the phone told again, the session no longer heard. The hub's policy asks the
// hook. Its window part: Photos › settings' cards only while it runs. Run with: node shared/test/plugin-photo-backup.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const P = require('../protocol.js');
const main = require('../plugins/photo-backup/main.js');

const T = P.T;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pb-plugin-'));

function fake() {
  const made = [];
  class PhotoBackup extends EventEmitter {
    constructor(hub, opts) { super(); Object.assign(this, { hub, opts, calls: [], wanted: true, view: { on: true } }); made.push(this); }
    kick(force) { this.calls.push(['kick', force]); }
    stop() { this.calls.push('stop'); }
    shutdown() { this.calls.push('shutdown'); }
    onAnswer(m) { this.calls.push(['answer', m.t]); }
    act(r) { this.calls.push(['act', r.a]); }
  }
  return { made, PhotoBackup };
}

function context(settings) {
  const c = { handlers: {}, stops: [], page: null, refreshed: 0 };
  c.ctx = {
    app: { ready: (n) => Hooks.ready(n) },
    appSettings: (sec) => { assert.strictEqual(sec, 'hub'); return { get: () => settings.hub, save() {} }; },
    hooks: { provide: (n, fn) => c.stops.push(Hooks.provide(n, 'Photo backup', fn)) },
    refresh: () => { c.refreshed += 1; },
    state: (fn) => { c.page = fn; },
    handle: (op, fn) => { c.handlers[op] = fn; },
    onStop: (fn) => c.stops.unshift(fn), // the plugin's own first, then the host's (the hook)
  };
  c.stop = () => { for (const fn of c.stops.splice(0)) fn(); };
  return c;
}

function phoneLink(current) {
  const l = new EventEmitter();
  l.current = current;
  l.sendToClient = () => {};
  return l;
}

async function lazyAndWired() {
  Hooks._reset();
  const dir = path.join(tmp, 'a');
  fs.mkdirSync(dir);
  const settings = { hub: { media: true } };
  const { made, PhotoBackup } = fake();
  const phone = { os: 'android', deviceId: 'p1', name: 'Pixel' };
  const link = phoneLink(null);
  let policies = 0;
  const receiver = { busy: () => false };
  Hooks.serve('phoneLink', { link: () => link, receiver: () => receiver, hubState: () => ({ media: { backup: false } }), policy: () => { policies += 1; } });
  const c = context(settings);
  const electron = { app: { getPath: () => dir } };
  await main.activate(c.ctx, { PhotoBackup, dataDir: dir, pictures: '/pics', electron });

  // Off (no file, then a file with every phone off): a phone connects, nothing made; the hub's policy says no.
  link.current = phone;
  link.emit('client', phone);
  assert.strictEqual(made.length, 0);
  assert.strictEqual(Hooks.call('hubBackup'), false);
  fs.writeFileSync(path.join(dir, 'photo-backup.json'), JSON.stringify({ phones: { p1: { on: false } } }));
  link.emit('client', phone);
  assert.strictEqual(made.length, 0, 'saved off: not made');
  assert.deepStrictEqual(c.page(), { loaded: false, view: null });

  // On in the file: made at the session, and the hook says so.
  fs.writeFileSync(path.join(dir, 'photo-backup.json'), JSON.stringify({ phones: { p1: { on: true, albums: { 1: 'Camera' } } } }));
  link.emit('client', phone);
  assert.strictEqual(made.length, 1);
  const b = made[0];
  assert.strictEqual(Hooks.call('hubBackup'), true);
  assert.strictEqual(b.opts.file, path.join(dir, 'photo-backup.json'), 'the same file as before');
  assert.strictEqual(b.opts.pictures, '/pics');
  assert.strictEqual(b.opts.receiver(), receiver);
  // What it reads of the hub: the phone, what it can (the hub's until the phone says, then the phone's), settings, policy.
  assert.strictEqual(b.hub.phone, phone);
  assert.strictEqual(b.hub.settings, settings.hub);
  assert.deepStrictEqual(b.hub.state, { media: { backup: false } });
  link.emit(`t:${T.HUB_STATE}`, { media: { backup: true } }, phone);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(b.hub.state)), { media: { backup: true } });
  assert.deepStrictEqual(b.calls.splice(0), [['kick', true]], 'the phone says what it can: a pass');
  b.hub.policy();
  assert.strictEqual(policies, 1);
  // Its answers, only a phone's and only while Photos is on.
  link.emit(`t:${T.MEDIA_INDEX}`, { t: T.MEDIA_INDEX }, phone);
  link.emit(`t:${T.MEDIA_INDEX}`, { t: T.MEDIA_INDEX }, { os: 'win' });
  settings.hub.media = false;
  link.emit(`t:${T.MEDIA_HAS}`, { t: T.MEDIA_HAS }, phone);
  settings.hub.media = true;
  assert.deepStrictEqual(b.calls.splice(0), [['answer', T.MEDIA_INDEX]]);
  link.emit('closed', phone);
  assert.deepStrictEqual(b.calls.splice(0), ['stop']);
  // The page: its view, its actions.
  assert.deepStrictEqual(c.page(), { loaded: true, view: { on: true } });
  c.handlers.act({ a: 'load' });
  assert.ok(c.refreshed > 0);
  c.handlers.act({ a: 'set', on: false });
  assert.deepStrictEqual(b.calls.splice(0), [['act', 'set']]);
  // Turned off: shut down, the hook gone, the phone told again; the session no longer heard.
  c.stop();
  assert.deepStrictEqual(b.calls.splice(0), ['shutdown']);
  assert.strictEqual(policies, 2);
  assert.strictEqual(Hooks.has('hubBackup'), false);
  link.emit(`t:${T.MEDIA_INDEX}`, { t: T.MEDIA_INDEX }, phone);
  link.emit('client', phone);
  assert.deepStrictEqual(b.calls, []);
  assert.strictEqual(made.length, 1, 'stopped: not made again');
}

// Settings opened with backup off: made then (the page's load).
async function openedFirst() {
  Hooks._reset();
  const dir = path.join(tmp, 'b');
  fs.mkdirSync(dir);
  const { made, PhotoBackup } = fake();
  Hooks.serve('phoneLink', { link: () => phoneLink(null), receiver: () => null });
  const c = context({ hub: { media: true } });
  await main.activate(c.ctx, { PhotoBackup, dataDir: dir, pictures: dir, electron: {} });
  assert.strictEqual(made.length, 0);
  c.handlers.act({ a: 'load' });
  assert.strictEqual(made.length, 1);
  c.stop();
}

// The hub's policy: backup only while Photos is on and the hook says so.
function hubPolicy() {
  Hooks._reset();
  const { PhoneHub } = require('../phonehub.js');
  const server = new EventEmitter();
  const sent = [];
  server.sendToClient = (m) => sent.push(m);
  server.current = { os: 'android', deviceId: 'p', name: 'P' };
  const settings = { hub: { media: true } };
  const hub = new PhoneHub({ server, getSettings: () => settings, save() {} });
  hub.policy();
  assert.strictEqual(sent.pop().backup, false, 'no plugin: no backup');
  const off = Hooks.provide('hubBackup', 'Photo backup', () => true);
  hub.policy();
  assert.strictEqual(sent.pop().backup, true);
  settings.hub.media = false;
  hub.policy();
  assert.strictEqual(sent.pop().backup, false, 'Photos off');
  off();
  assert.ok(!Object.keys(require.cache).some((k) => k.endsWith(path.join('photo-backup', 'photo-backup.js'))), 'the hub never loads it');
}

// Its window part: the cards only while the plugin runs.
function windowTest() {
  const node = (props = {}) => ({ hidden: false, ...props, replaceChildren() {} });
  const UI = {
    el: () => node(),
    switch: () => ({ set(v) { this.on = v; }, disable() {} }),
    row: () => ({ setHint(h) { this.hint = h; } }),
    card: () => node(),
    button: () => node(),
    phoneName: () => 'Pixel',
    onBle: () => false,
  };
  const calls = [];
  const ctx = {
    UI,
    navigator: { platform: 'Linux' },
    TdPlugin: (id) => ({ state: (s) => (s.plugins && s.plugins.state[id]) || null, places() {}, call: (op, a) => calls.push([op, a]) }),
  };
  ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'photo-backup', 'ui.js'), 'utf8'), ctx);
  const pb = UI.photoBackup();
  const [, settingsCard, albumsCard] = pb.els;
  const hub = { media: true, connected: true, perm: { media: { backup: true } } };
  pb.render({ hub, plugins: { state: {} } }, []);
  assert.ok(settingsCard.hidden && albumsCard.hidden, 'the plugin off: no cards');
  pb.render({ hub, plugins: { state: { 'photo-backup': { loaded: true, view: { on: true, albums: {}, can: true, done: 0, state: 'idle' } } } } }, []);
  assert.ok(!settingsCard.hidden && !albumsCard.hidden);
  pb.opened();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(calls)), [['act', { a: 'load' }]]);
}

function manifest() {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'photo-backup', 'twindesk-plugin.json'), 'utf8'));
  const r = M.manifest(raw, { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
}

(async () => {
  await lazyAndWired();
  await openedFirst();
  hubPolicy();
  windowTest();
  manifest();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-photo-backup: ok');
})().catch((e) => { console.error(e); process.exit(1); });
