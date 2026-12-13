// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Photos as a plugin (shared/plugins/photos, the Phone hub's seventh piece) with a stand-in phone link and Electron:
//   positive  the page's asks go to the phone with only their fields; Save tells the main a Send was asked for (#239);
//             Delete goes where the phone says it deletes; the phone's answers reach the page (pictures kept); Copy
//             puts the picture on the clipboard, Share writes it to a file and opens the system's Share, Open opens it;
//             hub.policy's media asks the hook; turned on with a phone there, the phone is told
//   negative  an ask that isn't Photos', or with Photos switched off, or without a phone, never reaches it; Delete
//             with a phone that can't, or with no ids, and Save with no ids, go nowhere; bad ids are dropped; answers
//             from a computer or while switched off aren't passed on; a thumbnail that isn't a picture is dropped; a
//             picture too big to decode (its size read first) isn't copied, shared or opened;
//             Copy, Share and Open refuse what isn't a picture, Share without a Share sheet (Linux); turned off: its
//             hook gone, the phone told; no plugin: the hub tells the phone no photos and asks for none itself
//   manifest  it fits each system; the module switched off in General › Modules keeps it off; no longer a module
// Run with: node shared/test/plugin-photos.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const P = require('../protocol.js');
const main = require('../plugins/photos/main.js');

const T = P.T;
const PIC = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/wAARCAABAAEDASIAAhEBAxEB/9k='; // a 1 × 1 JPEG's headers: its size is read first (shared/imgsize.js)
const HUGE = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/wAARCP////8DASIAAhEBAxEB/9k='; // 65535 × 65535: never decoded
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-photos-'));

function context(settings) {
  const c = { handlers: {}, stops: [], page: null, toWindow: [], logs: [] };
  c.ctx = {
    app: { ready: (n) => Hooks.ready(n) },
    appSettings: () => ({ get: () => settings.hub, save() {}, onChange: (fn) => c.stops.push(Hooks.on('settings', (x) => x === 'hub' && fn())) }),
    hooks: { provide: (n, fn) => c.stops.push(Hooks.provide(n, 'Photos', fn)) },
    refresh() {},
    log: (x) => c.logs.push(x),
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

// Electron's parts Photos uses: an image from a data: URL, the clipboard, the shell.
function electron() {
  const e = { clip: [], opened: [] };
  e.nativeImage = { createFromDataURL: (d) => ({ isEmpty: () => !/^data:image\/jpeg/.test(d), toPNG: () => Buffer.from('png') }) };
  e.clipboard = { writeImage: (img) => e.clip.push(img), write() {}, writeBuffer() {} };
  e.shell = { openPath: (p) => { e.opened.push(p); return Promise.resolve(''); } };
  return e;
}

async function plugin() {
  Hooks._reset();
  const settings = { hub: { media: true } };
  const link = phoneLink();
  const phone = { os: 'android', deviceId: 'p1', name: 'Pixel' };
  link.current = phone;
  let policies = 0;
  const asked = [];
  const shared = [];
  let hubState = { media: { remove: true } };
  Hooks.serve('phoneLink', { link: () => link, policy: () => { policies += 1; }, hubState: () => hubState, asked: (c) => asked.push(c), photos: () => ({ shareSheet: (paths, title) => shared.push([paths, title]) }) });
  const el = electron();
  const c = context(settings);
  await main.activate(c.ctx, { electron: el, tempDir: tmp });
  assert.strictEqual(policies, 1);
  assert.strictEqual(Hooks.call('phonePhotos'), true);
  assert.strictEqual(c.page().shareSheet, true);

  // Positive: asks with only their fields.
  const ok = [
    [{ t: T.MEDIA_LIST, kind: 'videos', before: 'k', n: 9999, album: 'cam/1', x: 1 }, { t: T.MEDIA_LIST, kind: 'videos', before: 'k', n: 500, album: 'cam/1' }],
    [{ t: T.MEDIA_ALBUMS, x: 1 }, { t: T.MEDIA_ALBUMS }],
    [{ t: T.MEDIA_THUMB, ids: ['1', 'a2', 'bad id', 7] }, { t: T.MEDIA_THUMB, ids: ['1', 'a2'] }],
    [{ t: T.MEDIA_VIEW, id: '42' }, { t: T.MEDIA_VIEW, id: '42' }],
    [{ t: T.MEDIA_DELETE, ids: ['3'] }, { t: T.MEDIA_DELETE, ids: ['3'] }],
  ];
  for (const [m, out] of ok) { assert.strictEqual(c.handlers.ask(m), true, m.t); assert.deepStrictEqual(link.sent.pop(), out); }
  // Save: the main told a Send was asked for, on this phone.
  c.handlers.ask({ t: T.MEDIA_SAVE, ids: ['5'] });
  assert.deepStrictEqual(link.sent.pop(), { t: T.MEDIA_SAVE, ids: ['5'] });
  assert.deepStrictEqual(asked, [phone]);
  // Negative: bad kind and album fall back; not Photos'; Save and Delete with no ids; Delete where the phone can't.
  c.handlers.ask({ t: T.MEDIA_LIST, kind: 'nope', album: '../x y' });
  assert.deepStrictEqual(link.sent.pop(), { t: T.MEDIA_LIST, kind: 'all', before: '', n: 120 });
  for (const m of [{ t: T.SMS_THREADS }, { t: T.FS_LIST, path: '' }, { t: 'media.nope' }, null, { t: T.MEDIA_SAVE, ids: ['x y'] }, { t: T.MEDIA_DELETE, ids: [] }]) assert.strictEqual(c.handlers.ask(m), false);
  hubState = { media: { remove: false } };
  assert.strictEqual(c.handlers.ask({ t: T.MEDIA_DELETE, ids: ['3'] }), false, 'an older phone app: no Delete');
  hubState = null;
  assert.strictEqual(c.handlers.ask({ t: T.MEDIA_DELETE, ids: ['3'] }), false, 'the hub not loaded: no Delete');
  assert.strictEqual(link.sent.length, 0);
  assert.strictEqual(asked.length, 1, 'only a Save that went asks');

  // Positive: answers reach the page, pictures kept; negative: a thumbnail that isn't a picture, a computer's.
  link.emit(`t:${T.MEDIA_THUMB}`, { t: T.MEDIA_THUMB, id: '1', data: PIC }, phone);
  link.emit(`t:${T.MEDIA_VIEW}`, { t: T.MEDIA_VIEW, id: '2', data: 'data:text/html;base64,AAAA' }, phone);
  link.emit(`t:${T.MEDIA_LIST}`, { t: T.MEDIA_LIST, items: [] }, { os: 'mac', deviceId: 'pc' });
  assert.deepStrictEqual(c.toWindow.map((m) => [m.t, m.data]), [[T.MEDIA_THUMB, PIC], [T.MEDIA_VIEW, '']]);

  // Copy, Share, Open: the picture; negative: what isn't one.
  assert.strictEqual(c.handlers.copyImage({ data: PIC }), true);
  assert.strictEqual(c.handlers.copyImage({ data: 'data:image/png;base64,AAAA' }), false, 'an empty image');
  assert.strictEqual(c.handlers.copyImage({ data: HUGE }), false, 'too big to decode');
  assert.strictEqual(c.handlers.copyImage({ data: 'nope' }), false);
  assert.strictEqual(c.handlers.shareImage({ data: PIC, name: 'IMG_1.heic' }), true);
  assert.strictEqual(shared.length, 1);
  assert.strictEqual(path.basename(shared[0][0][0]), 'IMG_1.jpg');
  assert.strictEqual(shared[0][1], 'IMG_1');
  assert.ok(fs.existsSync(shared[0][0][0]), 'written to a file first');
  assert.strictEqual(c.handlers.shareImage({ data: 'nope' }), false);
  assert.strictEqual(c.handlers.openImage({ data: PIC, name: '../../evil' }), true);
  assert.ok(el.opened.length === 1 && path.dirname(el.opened[0]) === tmp, 'a name with a path stays in the folder');
  assert.strictEqual(c.handlers.openImage({ data: 'javascript:1' }), false);

  // Negative: switched off, no phone.
  settings.hub.media = false;
  assert.strictEqual(c.handlers.ask({ t: T.MEDIA_ALBUMS }), false);
  link.emit(`t:${T.MEDIA_ALBUMS}`, { t: T.MEDIA_ALBUMS }, phone);
  assert.strictEqual(c.toWindow.length, 2, 'switched off: not passed on');
  settings.hub.media = true;
  link.current = null;
  assert.strictEqual(c.handlers.ask({ t: T.MEDIA_ALBUMS }), false);
  link.current = phone;

  // Turned off: its hook gone, the phone told, nothing passed on.
  const before = policies;
  c.stop();
  assert.strictEqual(policies, before + 1);
  assert.strictEqual(Hooks.has('phonePhotos'), false);
  link.emit(`t:${T.MEDIA_ALBUMS}`, { t: T.MEDIA_ALBUMS }, phone);
  assert.strictEqual(c.toWindow.length, 2);
}

// Linux: no Share sheet.
async function noShare() {
  Hooks._reset();
  const link = phoneLink();
  link.current = { os: 'android', deviceId: 'p' };
  Hooks.serve('phoneLink', { link: () => link, policy() {}, photos: () => ({}) });
  const c = context({ hub: { media: true } });
  await main.activate(c.ctx, { electron: electron(), tempDir: tmp });
  assert.strictEqual(c.page().shareSheet, false);
  assert.strictEqual(c.handlers.shareImage({ data: PIC }), false);
  c.stop();
}

function hub() {
  Hooks._reset();
  const { PhoneHub } = require('../phonehub.js');
  const server = phoneLink();
  server.current = { os: 'android', deviceId: 'p', name: 'P' };
  const settings = { hub: { media: true } };
  const h = new PhoneHub({ server, getSettings: () => settings, save() {} });
  h.policy();
  assert.strictEqual(server.sent.pop().media, false, 'no plugin: no photos');
  const off = Hooks.provide('phonePhotos', 'x', () => true);
  h.policy();
  assert.strictEqual(server.sent.pop().media, true);
  assert.strictEqual(h.ask, undefined, 'the hub asks for no photos and passes none on');
  h.act({ do: 'send', msg: { t: T.MEDIA_ALBUMS } });
  h.act({ do: 'copyImage', data: PIC });
  assert.strictEqual(server.sent.length, 0, 'the hub asks for no photos');
  assert.strictEqual('shareSheet' in h.view, false);
  off();
  assert.strictEqual(h.view.media, true, 'the view shows the switch, plugin or not');
}

function manifest() {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'photos', 'twindesk-plugin.json'), 'utf8'));
  const r = M.manifest(raw, { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  const ui = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'photos', 'ui.js'), 'utf8');
  assert.ok(/places\(\['media'\]\)/.test(ui), 'Photos lights up when it’s turned on or off');
  assert.deepStrictEqual(main.migrate({ modules: { off: ['media'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['pfiles'] } }), {});
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'media'), 'no longer a module');
  assert.ok(Mods.normalize({ off: ['media'] }).off.includes('media'));
}

(async () => {
  await plugin();
  await noShare();
  hub();
  manifest();
  console.log('plugin-photos: ok');
})().catch((e) => { console.error(e); process.exit(1); });
