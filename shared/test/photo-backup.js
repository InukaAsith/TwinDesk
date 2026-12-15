// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Photo backup (shared/plugins/photo-backup/photo-backup.js): off loads and runs nothing; on, the picked albums' new items
// come one at a time into a folder per album; an item already there (same name and size) isn't asked
// for; never over Bluetooth; Remove here what's removed on the phone moves only this backup's
// unchanged copies to the Trash, and only when the phone says they're gone. node shared/test/photo-backup.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../protocol.js');
const { PhotoBackup, folderName } = require('../plugins/photo-backup/photo-backup.js');

const T = P.T;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-backup-'));
const file = path.join(tmp, 'photo-backup.json');
const pictures = path.join(tmp, 'Pictures');

// A phone with two albums; media.backup writes the file into the folder the receiver was told.
function world({ transport = 'wifi', backupCap = true } = {}) {
  const library = {
    '10': [{ key: 'i1', id: 'i1', name: 'IMG_1.jpg', at: 1, size: 3, video: false }, { key: 'v2', id: 'v2', name: 'VID_2.mp4', at: 2, size: 4, video: true }],
    '20': [{ key: 'i3', id: 'i3', name: 'shot.png', at: 3, size: 5, video: false }],
  };
  const receiver = new EventEmitter();
  receiver.expected = new Map();
  receiver.expectBackup = (batch, dir) => receiver.expected.set(batch, dir);
  receiver.busy = () => false;
  const sent = [];
  const trashed = [];
  const hub = {
    settings: { media: true },
    state: { media: { backup: backupCap } },
    phone: { deviceId: 'phone1', name: 'Pixel', transport },
    policy() { sent.push({ t: 'hub.policy' }); },
    server: {
      sendToClient(m) {
        sent.push(m);
        setImmediate(() => {
          if (m.t === T.MEDIA_INDEX) {
            const items = (library[m.album] || []).filter((x) => m.videos || !x.video).slice().reverse();
            backup.onAnswer({ t: T.MEDIA_INDEX, album: m.album, before: m.before, items, more: false, next: '' });
          } else if (m.t === T.MEDIA_BACKUP) {
            const it = Object.values(library).flat().find((x) => x.id === m.id);
            const dir = receiver.expected.get(m.batch);
            if (!it || !dir) return backup.onAnswer({ t: T.MEDIA_BACKUP, batch: m.batch, ok: false, gone: !it });
            const to = path.join(dir, it.name);
            fs.writeFileSync(to, 'x'.repeat(it.size));
            receiver.emit('backup', { batch: m.batch, ok: true, placed: [to] });
          } else if (m.t === T.MEDIA_HAS) {
            const all = new Set(Object.values(library).flat().map((x) => x.key));
            backup.onAnswer({ t: T.MEDIA_HAS, keys: m.keys.filter((k) => all.has(k)) });
          }
        });
      },
    },
  };
  const backup = new PhotoBackup(hub, { file, pictures, receiver: () => receiver, trash: async (p) => { trashed.push(p); fs.rmSync(p); } });
  return { backup, hub, library, sent, trashed };
}
const settle = (b) => new Promise((resolve) => {
  const check = () => (b.running ? setTimeout(check, 5) : resolve());
  setTimeout(check, 5);
});

(async () => {
  // Off: nothing saved, nothing on, the hub wouldn't even load the code.
  assert.strictEqual(PhotoBackup.anyOn(file), false, 'no file: off');
  const a = world();
  a.backup.kick(true);
  await settle(a.backup);
  assert.deepStrictEqual(a.sent.filter((m) => m.t && m.t.startsWith('media.')), [], 'off: the phone is asked nothing');
  assert.strictEqual(a.backup.view.on, false);
  assert.deepStrictEqual(a.backup.view.albums, {}, 'no album picked at first');
  assert.strictEqual(a.backup.view.videos, false);
  assert.strictEqual(a.backup.view.deletes, false);

  // On with one album, photos only: IMG_1 copied into Pictures/TwinDesk/Pixel/Camera, the video not.
  await a.backup.act({ a: 'set', albums: { 10: 'Camera' } });
  await a.backup.act({ a: 'set', on: true });
  await settle(a.backup);
  const cam = path.join(pictures, 'TwinDesk', 'Pixel', 'Camera');
  assert.ok(fs.existsSync(path.join(cam, 'IMG_1.jpg')), 'copied into the album folder');
  assert.ok(!fs.existsSync(path.join(cam, 'VID_2.mp4')), 'videos off: not copied');
  assert.ok(!a.sent.some((m) => m.t === T.MEDIA_INDEX && m.album === '20'), 'an album not picked is never listed');
  assert.strictEqual(a.backup.view.done, 1);
  assert.strictEqual(PhotoBackup.anyOn(file), true, 'saved on');
  assert.ok(a.backup.wanted, 'the phone is told to watch its library');

  // Again: nothing new is asked for.
  const before = a.sent.filter((m) => m.t === T.MEDIA_BACKUP).length;
  a.backup.kick(true);
  await settle(a.backup);
  assert.strictEqual(a.sent.filter((m) => m.t === T.MEDIA_BACKUP).length, before, 'backed up once only');

  // A fresh start (the list lost) with the file there: counted, not downloaded again.
  fs.rmSync(file);
  const b = world();
  await b.backup.act({ a: 'set', on: true, albums: { 10: 'Camera' } });
  await settle(b.backup);
  assert.ok(!b.sent.some((m) => m.t === T.MEDIA_BACKUP), 'same name and size already there: not asked for');
  assert.strictEqual(b.backup.view.done, 1);

  // Removed on the phone, deletes off: the copy stays.
  b.library['10'].shift();
  b.backup.kick(true);
  await settle(b.backup);
  assert.ok(fs.existsSync(path.join(cam, 'IMG_1.jpg')), 'deletes off: the copy stays');
  assert.deepStrictEqual(b.trashed, []);

  // Deletes on: this backup's copy goes to the Trash; a changed one would stay.
  const c = world();
  c.library['10'].shift();
  fs.rmSync(path.join(cam, 'IMG_1.jpg'));
  fs.rmSync(file);
  const c2 = world();
  await c2.backup.act({ a: 'set', on: true, deletes: true, albums: { 10: 'Camera', 20: 'Screenshots' } });
  await settle(c2.backup);
  const shot = path.join(pictures, 'TwinDesk', 'Pixel', 'Screenshots', 'shot.png');
  assert.ok(fs.existsSync(shot), 'the second album too, in its own folder');
  c2.library['20'] = [];
  fs.appendFileSync(path.join(cam, 'IMG_1.jpg'), 'changed here');
  c2.library['10'] = [];
  c2.backup.kick(true);
  await settle(c2.backup);
  assert.deepStrictEqual(c2.trashed, [shot], 'only the unchanged copy goes to the Trash');
  assert.ok(fs.existsSync(path.join(cam, 'IMG_1.jpg')), 'a copy changed here stays');
  void c;

  // Bluetooth, or a phone app that can't: nothing is asked.
  fs.rmSync(file);
  for (const opts of [{ transport: 'ble' }, { backupCap: false }]) {
    const d = world(opts);
    await d.backup.act({ a: 'set', on: true, albums: { 10: 'Camera' } });
    await settle(d.backup);
    assert.ok(!d.sent.some((m) => m.t === T.MEDIA_INDEX), `${JSON.stringify(opts)}: nothing asked`);
  }

  // Folder names: nothing a system refuses.
  assert.strictEqual(folderName('a/b:c*', 'X'), 'a b c');
  assert.strictEqual(folderName('..', 'X'), 'X');
  assert.strictEqual(folderName('CON', 'X'), 'X');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('photo-backup: ok');
})().catch((e) => { console.error(e); process.exit(1); });
