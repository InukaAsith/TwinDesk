// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/phonetray.js: what the tray asks the phone for and shows (a section that's off says so), a file
// fetched before its drag, Stop, safe names, the temp copies cleaned up, a phone without fs.save's batch
// through adb, and nothing running once it's shut. The real receivers take the tray's one file quietly.
// No phone: a fake hub answers.  Run: node shared/test/phonetray.js
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');
const P = require('../protocol.js');
const { PhoneTray, safeName, sweep } = require('../phonetray.js');

const T = P.T;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-tray-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const tickOnce = () => new Promise((r) => setImmediate(r));

for (const [bad, good] of [['../../evil.exe', 'evil.exe'], ['a:b?.txt', 'a_b_.txt'], ['CON.txt', '_CON.txt'], ['  .. ', '  '.trim() || 'file'], ['x\u202egpj.exe', 'x_gpj.exe'], ['name. ', 'name'], ['', 'file'], ['.hidden', 'hidden']]) assert.strictEqual(safeName(bad), good, JSON.stringify(bad));
assert.ok(safeName('x'.repeat(300) + '.jpeg').length <= 120 && safeName('x'.repeat(300) + '.jpeg').endsWith('.jpeg'));
assert.ok(Buffer.byteLength(safeName('\u{1F600}'.repeat(100) + '.png')) <= 120 && safeName('\u{1F600}'.repeat(100) + '.png').endsWith('.png'), 'capped in bytes, extension kept');

function world({ os: phoneOs = P.OS.ANDROID, media = true, files = true, one = true, transport = 'wifi', perm = 'ok', adb = null } = {}) {
  const sent = [], out = [], drags = [], acts = [], expected = new Map(), stopped = [];
  let recents = [];
  const receiver = {
    expectBackup: (batch, dir, on) => expected.set(batch, { dir, on }), stopBatch: (b) => stopped.push(b),
    progress: () => null, recentOf: (id) => (id === 'D1' ? recents : []),
  };
  const hub = Object.assign(new EventEmitter(), {
    taps: new Set(), backupOpts: { receiver: () => receiver }, act: (m) => acts.push(m),
    settings: { media, files }, state: { media: { perm, backup: true }, files: { perm, one } },
    phone: { deviceId: 'D1', os: phoneOs, transport }, server: { sendToClient: (m) => sent.push(m) },
  });
  const tray = new PhoneTray({ hub: () => hub, dev: () => 'D1', adb: () => adb, send: (m) => out.push(m), startDrag: (f) => drags.push(f), root: path.join(tmp, 'root') });
  const answer = (m) => [...hub.taps].some((fn) => fn(m));
  const sections = () => { const s = out.filter((m) => m.sections).pop().sections; return Object.fromEntries(s.map((x) => [x.id, x])); };
  return { tray, hub, receiver, sent, out, drags, acts, expected, stopped, answer, sections, setRecents: (r) => { recents = r; } };
}

(async () => {
  // Opened: the newest photos and downloads are asked for with the pages' own requests.
  let w = world();
  const here = path.join(tmp, 'sent.txt');
  fs.writeFileSync(here, 'hello');
  w.setRecents([{ name: 'sent.txt', path: here, at: 1, ok: true }, { name: 'gone', path: path.join(tmp, 'gone'), at: 1, ok: true }]);
  w.tray.handle({ a: 'open' });
  const ask = w.sent.find((m) => m.t === T.MEDIA_LIST);
  assert.ok(ask && ask.before.length <= 40 && w.sent.some((m) => m.t === T.FS_LIST && m.path === './Download'));
  assert.deepStrictEqual(w.sections().shared.items.map((i) => [i.name, i.state]), [['sent.txt', 'ready']]);
  assert.strictEqual(w.answer({ t: T.MEDIA_LIST, before: '', items: [] }), false, 'the Photos page’s own answer is left to it');
  assert.strictEqual(w.answer({ t: T.MEDIA_LIST, before: ask.before, items: [{ id: '7', name: 'IMG_1.jpg', size: 5 }, { id: 9 }] }), true);
  assert.deepStrictEqual(w.sent.pop(), { t: T.MEDIA_THUMB, ids: ['7'] });
  assert.strictEqual(w.answer({ t: T.MEDIA_THUMB, id: '7', data: 'data:image/jpeg;base64,AA' }), false, 'a thumbnail is for the page too');
  assert.ok(w.out.some((m) => m.thumb));
  assert.strictEqual(w.answer({ t: T.FS_LIST, path: 'Download', items: [] }), false);
  w.answer({ t: T.FS_LIST, path: './Download', items: [{ name: 'old.pdf', size: 1, at: 1 }, { name: 'new.pdf', size: 2, at: 9 }, { name: 'dir', dir: true, at: 10 }, { name: 'x.crdownload', at: 11 }, { name: 'a/b', at: 12 }] });
  assert.deepStrictEqual(w.sections().files.items.map((i) => i.name), ['new.pdf', 'old.pdf']);

  // A photo dragged before it's here: fetched into a folder of its own, dragged once it arrives.
  const photo = w.sections().photos.items[0].key;
  w.tray.handle({ a: 'drag', key: photo });
  const req = w.sent.pop();
  assert.strictEqual(req.t, T.MEDIA_BACKUP);
  assert.strictEqual(req.id, '7');
  assert.strictEqual(w.drags.length, 0);
  let e = w.expected.get(req.batch);
  let f = path.join(e.dir, 'IMG_1.jpg');
  fs.writeFileSync(f, 'photo');
  e.on({ batch: req.batch, ok: true, placed: [f] });
  assert.deepStrictEqual(w.drags, [f]);
  assert.ok(w.tray.owns(f), 'dropped back on the phone’s window: not sent to it');
  assert.ok(!w.tray.owns(path.join(tmp, 'else.txt')));
  w.tray.handle({ a: 'drag', key: photo });
  assert.strictEqual(w.drags.length, 2, 'here already: at once');

  // Let go before it arrives: no drag. A path outside its folder is never taken.
  const [newest, oldest] = w.sections().files.items;
  w.tray.handle({ a: 'drag', key: newest.key });
  let r = w.sent.pop();
  assert.deepStrictEqual([r.t, r.paths], [T.FS_SAVE, ['Download/new.pdf']]);
  w.tray.handle({ a: 'up' });
  e = w.expected.get(r.batch);
  f = path.join(e.dir, 'new.pdf');
  fs.writeFileSync(f, 'x');
  e.on({ ok: true, placed: [f] });
  assert.strictEqual(w.drags.length, 2);
  w.tray.handle({ a: 'fetch', key: oldest.key });
  r = w.sent.pop();
  w.expected.get(r.batch).on({ ok: true, placed: [here] });
  assert.strictEqual(w.out.filter((m) => m.item).pop().item.state, 'failed');

  // Stop, and an answer that comes after it; the phone couldn't read one.
  w.tray.handle({ a: 'fetch', key: oldest.key });
  r = w.sent.pop();
  w.tray.handle({ a: 'stop', key: oldest.key });
  assert.deepStrictEqual(w.stopped.pop(), r.batch);
  assert.strictEqual(w.out.filter((m) => m.item).pop().item.state, '');
  w.expected.get(r.batch).on({ ok: true, placed: [here] });
  assert.strictEqual(w.out.filter((m) => m.item).pop().item.state, '', 'stopped is stopped');
  w.tray.handle({ a: 'fetch', key: oldest.key });
  r = w.sent.pop();
  assert.strictEqual(w.answer({ t: T.FS_DONE, ref: r.batch, ok: false }), true);
  assert.strictEqual(w.out.filter((m) => m.item).pop().item.state, 'failed');
  w.tray.handle({ a: 'fetch', key: 'nonsense' });
  w.tray.handle({ a: 'drag', key: '../../x' });

  // Shut: no listeners, no timers; the copies go with the window.
  const dir = w.tray.dir;
  w.receiver.onRecent();
  assert.ok(fs.existsSync(dir));
  w.tray.handle({ a: 'shut' });
  assert.strictEqual(w.hub.taps.size, 0);
  assert.strictEqual(w.receiver.onRecent, null);
  assert.ok([...w.tray.items.values()].every((i) => !i.thumb), 'its pictures are let go');
  assert.strictEqual(w.hub.listenerCount('change'), 0);
  w.tray.close(true);
  assert.ok(!fs.existsSync(dir), 'the temp copies are gone');
  assert.ok(fs.existsSync(here), 'what the phone sent stays');
  fs.mkdirSync(path.join(tmp, 'root', 'left'), { recursive: true });
  fs.utimesSync(path.join(tmp, 'root', 'left'), 1, 1);
  fs.mkdirSync(path.join(tmp, 'root', 'now'));
  sweep(path.join(tmp, 'root'));
  assert.deepStrictEqual(fs.readdirSync(path.join(tmp, 'root')), ['now'], 'an older run’s leftovers');

  // What can't be shown says why, and Turn on is this computer's own switch.
  w = world({ media: false, perm: 'ask' });
  w.tray.handle({ a: 'open' });
  assert.deepStrictEqual([w.sections().photos.state, w.sections().files.state], ['off', 'ask']);
  assert.strictEqual(w.sent.length, 0, 'nothing is asked of the phone');
  w.tray.handle({ a: 'on', what: 'media' });
  assert.deepStrictEqual(w.acts, [{ do: 'set', what: 'media', on: true }]);
  w.hub.settings.media = true;
  w.hub.state.media.perm = 'ok';
  w.hub.emit('change');
  assert.strictEqual(w.sent.length, 1);
  w.tray.close(true);
  for (const [o, want] of [[{ transport: 'ble' }, 'ble'], [{ perm: 'none' }, 'none'], [{ one: false }, 'old']]) {
    w = world(o);
    w.tray.handle({ a: 'open' });
    assert.strictEqual(w.sections().files.state, want);
    w.tray.close(true);
  }
  w = world({ os: P.OS.IOS });
  w.tray.handle({ a: 'open' });
  assert.ok(!w.sections().files, 'an iPhone has no Downloads');
  w.hub.phone.deviceId = 'D2';
  w.hub.emit('change');
  assert.strictEqual(w.sections().photos.state, 'other');
  w.tray.close(true);

  // An older TwinDesk on the phone: through adb, its name an argument of its own.
  const pulls = [];
  w = world({ one: false, adb: { serial: 'SER', adb: { run: async (a) => { pulls.push(a); fs.writeFileSync(a[4], 'y'); return { code: 0 }; } } } });
  w.tray.handle({ a: 'open' });
  w.answer({ t: T.FS_LIST, path: './Download', items: [{ name: 'a; reboot.pdf', size: 1, at: 1 }] });
  w.tray.handle({ a: 'fetch', key: w.sections().files.items[0].key });
  await tickOnce();
  await tickOnce();
  assert.deepStrictEqual(pulls[0].slice(0, 4), ['-s', 'SER', 'pull', '/sdcard/Download/a; reboot.pdf']);
  assert.strictEqual(w.out.filter((m) => m.item).pop().item.state, 'ready');
  w.tray.close(true);

  // The receivers: the tray's file goes to it alone, not to Photo backup, Recent or a notification.
  const load = Module._load;
  const electron = { app: { getPath: () => tmp }, shell: { showItemInFolder() { throw new Error('shown'); } }, clipboard: {}, Notification: class {}, BrowserWindow: class {}, screen: {} };
  Module._load = function (r2, ...a) { return r2 === 'electron' ? electron : load.call(this, r2, ...a); };
  const platforms = process.platform === 'win32' ? ['windows', 'linux'] : ['linux'];
  for (const o of platforms) {
    const mod = require(`../../${o}/filerecv.js`);
    const FileRecv = mod.FileRecv || mod;
    const link = Object.assign(new EventEmitter(), { sent: [], send: (m) => link.sent.push(m), id: 'D1' });
    const recv = new FileRecv({ link, helper: Object.assign(new EventEmitter(), { request: async () => ({}) }), settings: { files: { acceptDrops: true } }, onChange() {} });
    let backups = 0;
    recv.onBackup = () => backups++;
    recv.onBatch = () => { throw new Error('not a Send'); };
    const to = fs.mkdtempSync(path.join(tmp, `${o}-`));
    const data = Buffer.from('picture');
    const offer = (batch) => link.emit(T.FILE_OFFER, { t: T.FILE_OFFER, id: `f-${batch}`, name: 'IMG.jpg', rel: 'IMG.jpg', size: data.length, bytes: data.length, count: 1, index: 0, drop: 'backup', batch });
    const got = new Promise((res) => recv.expectBackup('b1', to, res));
    offer('b1');
    await tickOnce();
    assert.deepStrictEqual(recv.progress('b1'), { got: 0, total: data.length }, o);
    link.emit(T.FILE_CHUNK, { t: T.FILE_CHUNK, id: 'f-b1', seq: 0, data: data.toString('base64') });
    link.emit(T.FILE_END, { t: T.FILE_END, id: 'f-b1', sha256: crypto.createHash('sha256').update(data).digest('hex') });
    const done = await got;
    assert.ok(done.ok, o);
    assert.strictEqual(fs.readFileSync(done.placed[0], 'utf8'), 'picture');
    assert.strictEqual(recv.recent.length, 0);
    const failed = new Promise((res) => recv.expectBackup('b2', to, res));
    offer('b2');
    await tickOnce();
    recv.stopBatch('b2');
    assert.strictEqual((await failed).ok, false);
    assert.strictEqual(recv.progress('b2'), null);
    recv.expectBackup('b3', to, () => {});
    recv.stopBatch('b3');
    offer('b3');
    await tickOnce();
    assert.strictEqual(link.sent.pop().t, T.FILE_REFUSE, `${o}: stopped before it was offered`);
    assert.strictEqual(backups, 0);
    recv._remember({ name: 'x', path: here, ok: true });
    assert.strictEqual(recv.recentOf('D1').length, 1);
    assert.strictEqual(recv.recentOf('D2').length, 0);
  }
  console.log('phonetray: ok');
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
