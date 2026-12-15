// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone Files as a plugin (shared/plugins/phone-files, the Phone hub's last piece) with a stand-in phone link:
//   positive  a folder listed, made, renamed, deleted, with only their fields and paths kept inside the phone's
//             storage; Save tells the main a Send was asked for (#239); Upload tells the phone where the batch goes and
//             sends it (files picked here, or dropped); the phone's answers reach the page; hub.policy's files asks
//             the hook; turned on with a phone there, the phone is told
//   negative  a path out of the storage ('..'), a name with a slash or '..', an unknown action, Delete or Save with
//             nothing, an ask that isn't Phone Files', with Phone Files switched off, or without a phone, never
//             reaches it; Upload with nothing picked sends nothing, and one the sender refuses says so on the page;
//             answers from a computer or while switched off aren't passed on; turned off: its hook gone, the phone
//             told; the hub: no plugin, no files; it relays nothing to the window any more
//   manifest  it fits each system; the module switched off in General › Modules keeps it off; no longer a module
// Run with: node shared/test/plugin-phone-files.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const P = require('../protocol.js');
const main = require('../plugins/phone-files/main.js');

const T = P.T;

function context(settings) {
  const c = { handlers: {}, stops: [], page: null, toWindow: [] };
  c.ctx = {
    app: { ready: (n) => Hooks.ready(n) },
    appSettings: () => ({ get: () => settings.hub, save() {}, onChange: (fn) => c.stops.push(Hooks.on('settings', (x) => x === 'hub' && fn())) }),
    hooks: { provide: (n, fn) => c.stops.push(Hooks.provide(n, 'Phone Files', fn)) },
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

async function plugin() {
  Hooks._reset();
  const settings = { hub: { files: true } };
  const link = phoneLink();
  const phone = { os: 'android', deviceId: 'p1', name: 'Pixel' };
  link.current = phone;
  let policies = 0;
  const asked = [];
  const batches = [];
  let sendOk = true;
  let picked = ['/home/me/a.txt'];
  Hooks.serve('phoneLink', {
    link: () => link, policy: () => { policies += 1; }, asked: (c) => asked.push(c),
    files: () => ({ send: (paths, batch) => { batches.push([paths, batch]); return sendOk; }, choose: async () => picked }),
  });
  const c = context(settings);
  await main.activate(c.ctx);
  assert.strictEqual(policies, 1);
  assert.strictEqual(Hooks.call('phoneFiles'), true);
  assert.ok(c.page(), 'its page shows while it runs');

  // Positive: list, make, rename, delete, save, with only their fields; paths tidied inside the storage.
  const ok = [
    [{ t: T.FS_LIST, path: '/DCIM//Camera/./', hidden: 1, x: 1 }, { t: T.FS_LIST, path: 'DCIM/Camera', hidden: true }],
    [{ t: T.FS_DO, a: 'mkdir', path: 'Download', name: ' New ', ref: 'r1' }, { t: T.FS_DO, a: 'mkdir', path: 'Download', ref: 'r1', name: 'New' }],
    [{ t: T.FS_DO, a: 'rename', path: 'Download/a.txt', name: 'b.txt' }, { t: T.FS_DO, a: 'rename', path: 'Download/a.txt', ref: '', name: 'b.txt' }],
    [{ t: T.FS_DO, a: 'delete', path: 'Download', paths: ['Download/a', '../etc', 'Download/b'] }, { t: T.FS_DO, a: 'delete', path: 'Download', ref: '', paths: ['Download/a', 'Download/b'] }],
  ];
  for (const [m, out] of ok) { assert.strictEqual(c.handlers.ask(m), true, JSON.stringify(m)); assert.deepStrictEqual(link.sent.pop(), out); }
  c.handlers.ask({ t: T.FS_SAVE, paths: ['DCIM/1.jpg', '/../x'] });
  assert.deepStrictEqual(link.sent.pop(), { t: T.FS_SAVE, paths: ['DCIM/1.jpg'] });
  assert.deepStrictEqual(asked, [phone], 'Save: the main told, with the phone');
  // Negative: out of the storage, bad names, unknown actions, nothing to delete or save, not Phone Files'.
  const bad = [
    { t: T.FS_LIST, path: '../..' }, { t: T.FS_LIST, path: 'a/../../b' }, { t: T.FS_LIST, path: 5 },
    { t: T.FS_DO, a: 'mkdir', path: 'x', name: 'a/b' }, { t: T.FS_DO, a: 'rename', path: 'x', name: '..' }, { t: T.FS_DO, a: 'chmod', path: 'x' },
    { t: T.FS_DO, a: 'delete', path: 'x', paths: ['..'] }, { t: T.FS_SAVE, paths: [] }, { t: T.FS_SAVE, paths: ['../a'] },
    { t: T.MEDIA_LIST }, { t: 'fs.nope' }, null,
  ];
  for (const m of bad) assert.strictEqual(c.handlers.ask(m), false, JSON.stringify(m));
  assert.strictEqual(link.sent.length, 0);
  assert.strictEqual(asked.length, 1);

  // Upload: picked here, then dropped; the phone told where the batch goes first.
  assert.strictEqual(await c.handlers.upload({ path: 'Download' }), true);
  const expect = link.sent.pop();
  assert.deepStrictEqual([expect.t, expect.path], [T.FS_EXPECT, 'Download']);
  assert.deepStrictEqual(batches.pop(), [['/home/me/a.txt'], expect.batch]);
  assert.strictEqual(await c.handlers.upload({ path: 'DCIM', paths: ['/x/y.png', 3, ''] }), true);
  assert.deepStrictEqual(batches.pop()[0], ['/x/y.png']);
  link.sent.pop();
  // Negative: nothing picked; a path out of the storage; the sender refusing: the page told.
  picked = [];
  assert.strictEqual(await c.handlers.upload({ path: 'Download' }), false);
  assert.strictEqual(await c.handlers.upload({ path: '../x', paths: ['/a'] }), false);
  assert.strictEqual(link.sent.length, 0, 'nothing picked: the phone isn’t told');
  sendOk = false;
  assert.strictEqual(await c.handlers.upload({ path: 'Download', paths: ['/a'] }), false);
  assert.deepStrictEqual(c.toWindow.pop(), { t: T.FS_DONE, ok: false, error: 'Nothing to send', path: 'Download' });
  link.sent.pop();
  sendOk = true;

  // Positive: answers reach the page; negative: a computer's.
  link.emit(`t:${T.FS_LIST}`, { t: T.FS_LIST, path: '', items: [] }, phone);
  link.emit(`t:${T.FS_DONE}`, { t: T.FS_DONE, ok: true }, phone);
  link.emit(`t:${T.FS_LIST}`, { t: T.FS_LIST }, { os: 'linux', deviceId: 'pc' });
  assert.deepStrictEqual(c.toWindow.map((m) => m.t), [T.FS_LIST, T.FS_DONE]);

  // Negative: switched off, no phone.
  settings.hub.files = false;
  assert.strictEqual(c.handlers.ask({ t: T.FS_LIST, path: '' }), false);
  assert.strictEqual(await c.handlers.upload({ path: '', paths: ['/a'] }), false);
  link.emit(`t:${T.FS_LIST}`, { t: T.FS_LIST }, phone);
  assert.strictEqual(c.toWindow.length, 2, 'switched off: not passed on');
  settings.hub.files = true;
  link.current = null;
  assert.strictEqual(c.handlers.ask({ t: T.FS_LIST, path: '' }), false);
  link.current = phone;

  // Turned off: its hook gone, the phone told.
  const before = policies;
  c.stop();
  assert.strictEqual(policies, before + 1);
  assert.strictEqual(Hooks.has('phoneFiles'), false);
  link.emit(`t:${T.FS_LIST}`, { t: T.FS_LIST }, phone);
  assert.strictEqual(c.toWindow.length, 2);
}

// The hub: no plugin, no files; and with every piece a plugin now, it relays nothing to the window.
function hub() {
  Hooks._reset();
  const { PhoneHub } = require('../phonehub.js');
  const server = phoneLink();
  server.current = { os: 'android', deviceId: 'p', name: 'P' };
  const settings = { hub: { files: true, media: true, calls: true, messages: true } };
  const h = new PhoneHub({ server, getSettings: () => settings, save() {} });
  h.policy();
  const none = server.sent.pop();
  assert.deepStrictEqual([none.calls, none.messages, none.media, none.files], [false, false, false, false], 'no plugins: the phone offers nothing');
  const offs = ['phoneCalls', 'phoneMessages', 'phonePhotos', 'phoneFiles'].map((n) => Hooks.provide(n, 'x', () => true));
  h.policy();
  const all = server.sent.pop();
  assert.deepStrictEqual([all.calls, all.messages, all.media, all.files], [true, true, true, true]);
  for (const k of ['ask', 'upload', 'onAnswer', 'callAct', 'copyImage']) assert.strictEqual(h[k], undefined, k);
  const data = [];
  h.on('data', (m) => data.push(m));
  for (const t of [T.FS_LIST, T.SMS_NEW, T.MEDIA_THUMB, T.CALL_LOG]) server.emit(`t:${t}`, { t }, server.current);
  h.act({ do: 'send', msg: { t: T.FS_LIST, path: '' } });
  h.act({ do: 'upload', path: '', paths: ['/a'] });
  assert.deepStrictEqual(data, []);
  assert.strictEqual(server.sent.length, 0);
  // What it keeps: the switches, Allow.
  h.act({ do: 'set', what: 'files', on: false });
  assert.strictEqual(settings.hub.files, false);
  assert.strictEqual(server.sent.pop().files, false);
  h.act({ do: 'ask', what: 'files' });
  assert.deepStrictEqual(server.sent.pop(), { t: T.HUB_ASK, what: 'files' });
  for (const off of offs) off();
}

function manifest() {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'phone-files', 'twindesk-plugin.json'), 'utf8'));
  const r = M.manifest(raw, { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  const ui = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'phone-files', 'ui.js'), 'utf8');
  assert.ok(/places\(\['pfiles'\]\)/.test(ui), 'Phone Files lights up when it’s turned on or off');
  assert.deepStrictEqual(main.migrate({ modules: { off: ['pfiles'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['files'] } }), {}, 'this computer’s Files is another module');
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'pfiles'), 'no longer a module');
  assert.ok(Mods.normalize({ off: ['pfiles'] }).off.includes('pfiles'));
}

(async () => {
  await plugin();
  hub();
  manifest();
  console.log('plugin-phone-files: ok');
})().catch((e) => { console.error(e); process.exit(1); });
