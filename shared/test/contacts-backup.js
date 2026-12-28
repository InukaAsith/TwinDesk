// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Contacts backup (shared/contacts-backup.js) with a pretend phone: pages, what's written, what never
// replaces a backup, once a day, and phones that can't. Run with: node shared/test/contacts-backup.js
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../protocol.js');
const { ContactsBackup, countOf } = require('../contacts-backup.js');
const { PhoneHub } = require('../phonehub.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-contacts-'));
const tick = () => new Promise((r) => setImmediate(r));

// A phone with `people` contacts, answering pages of `size`.
class FakePhone extends EventEmitter {
  constructor(people, size = 3) {
    super();
    Object.assign(this, { people, size, asked: [], error: '', mute: false, total: null, dropAt: -1 });
    this.current = { deviceId: 'pixel', name: 'Pixel', os: P.OS.ANDROID };
  }
  sendToClient(m) {
    if (m.t !== 'contacts.dump') return;
    this.asked.push(m);
    if (this.stamp && m.after === 0 && m.stamp === this.stamp) return setImmediate(() => this.emit('t:contacts.dump', { t: m.t, ref: m.ref, same: true }, this.current));
    if (this.mute) return;
    setImmediate(() => {
      if (this.error) return this.emit('t:contacts.dump', { t: m.t, ref: m.ref, error: this.error }, this.current);
      if (this.dropAt >= 0 && m.after >= this.dropAt) return this.onDrop();
      const items = this.people.filter((p) => p.id > m.after).slice(0, this.size);
      const next = items.length ? items[items.length - 1].id : m.after;
      this.emit('t:contacts.dump', { t: m.t, ref: m.ref, items: items.map((p) => ({ name: p.name })), next, ...(m.after ? {} : { total: this.total === null ? this.people.length : this.total, stamp: this.stamp }), done: !this.people.some((p) => p.id > next) }, this.current);
    });
  }
}
const people = (n, prefix = 'P') => Array.from({ length: n }, (_, i) => ({ id: (i + 1) * 10, name: `${prefix}${i + 1}` }));

let n = 0;
function fixture(count, opts = {}) {
  const dir = path.join(root, String(n++));
  const phone = new FakePhone(people(count), opts.size);
  const hub = { server: phone, get phone() { return phone.current; }, state: { contacts: { on: true, perm: 'ok' } } };
  const clock = { now: Date.UTC(2026, 0, 10) };
  const b = new ContactsBackup(hub, { file: path.join(dir, 'contacts-backup.json'), documents: path.join(dir, 'Documents'), now: () => clock.now, answerMs: opts.answerMs });
  const folder = path.join(dir, 'Documents', 'TwinDesk');
  return { b, phone, hub, clock, folder, file: path.join(folder, 'Pixel contacts.vcf'), files: () => (fs.existsSync(folder) ? fs.readdirSync(folder).sort() : []) };
}

(async () => {
  { // In pages, all of them, one file; nothing left beside it.
    const f = fixture(10);
    const r = await f.b.run();
    assert.deepStrictEqual([r.ok, r.count, r.kept], [true, 10, '']);
    assert.strictEqual(r.file, f.file);
    assert.strictEqual(countOf(f.file), 10);
    assert.strictEqual(f.phone.asked.length, 4);
    assert.deepStrictEqual(f.phone.asked.map((m) => m.after), [0, 30, 60, 90]);
    assert.deepStrictEqual(f.files(), ['Pixel contacts.vcf']);
    assert.ok(fs.readFileSync(f.file, 'utf8').startsWith('BEGIN:VCARD\r\nVERSION:3.0\r\n'));
    assert.strictEqual(f.b.view.last.count, 10);
    // Again, about as many: replaced, no copies pile up.
    f.phone.people = people(9);
    assert.ok((await f.b.run()).ok);
    assert.deepStrictEqual(f.files(), ['Pixel contacts.vcf']);
    // Far fewer: the older one stays beside it.
    f.phone.people = people(2);
    const less = await f.b.run();
    assert.ok(less.ok && less.kept);
    assert.strictEqual(countOf(less.kept), 9);
    assert.strictEqual(countOf(f.file), 2);
    assert.strictEqual(f.files().length, 2);
    // None at all: refused, what's there stays.
    f.phone.people = [];
    const none = await f.b.run();
    assert.strictEqual(none.ok, false);
    assert.strictEqual(countOf(f.file), 2);
    assert.strictEqual(f.files().length, 2, 'no part file left');
    assert.strictEqual(f.b.view.last.count, 2);
  }

  { // A session that ends part way, a phone that stops short, one that doesn't answer.
    const f = fixture(10);
    assert.ok((await f.b.run()).ok);
    f.phone.dropAt = 60;
    f.phone.onDrop = () => { f.phone.current = null; f.b.stop(); };
    const r = await f.b.run();
    assert.deepStrictEqual(r, { ok: false, error: 'The phone went away' });
    assert.strictEqual(countOf(f.file), 10);
    assert.deepStrictEqual(f.files(), ['Pixel contacts.vcf']);

    const g = fixture(3);
    g.phone.total = 500;
    assert.strictEqual((await g.b.run()).ok, false, 'said 500, sent 3');
    assert.deepStrictEqual(g.files(), []);

    const h = fixture(3, { answerMs: 20 });
    h.phone.mute = true;
    assert.deepStrictEqual(await h.b.run(), { ok: false, error: 'The phone didn’t answer' });
    assert.strictEqual(h.phone.listenerCount('t:contacts.dump'), 0);

    const loop = fixture(3);
    loop.phone.sendToClient = (m) => setImmediate(() => loop.phone.emit('t:contacts.dump', { ref: m.ref, items: [{ name: 'x' }], next: 0, total: 9, done: false }));
    assert.strictEqual((await loop.b.run()).ok, false, 'a phone that never moves on ends it');
  }

  { // Not allowed there, or a phone app from before it: said, and nothing asked.
    const f = fixture(3);
    for (const [state, why] of [[null, /update/], [{}, /update/], [{ contacts: { on: false, perm: 'ok' } }, /Allow it on the phone/], [{ contacts: { on: true, perm: 'ask' } }, /Allow Contacts/]]) {
      f.hub.state = state;
      const r = await f.b.run();
      assert.ok(!r.ok && why.test(r.error), r.error);
      assert.ok(why.test(f.b.view.cant));
    }
    f.hub.state = { contacts: { on: true, perm: 'ok' } };
    f.phone.current.transport = 'ble';
    assert.ok(/Bluetooth/.test((await f.b.run()).error));
    f.phone.current.transport = 'lan';
    f.phone.current.os = 'ios';
    assert.ok(/Android/.test((await f.b.run()).error));
    assert.strictEqual(f.phone.asked.length, 0);
    f.phone.current.os = P.OS.ANDROID;
    f.phone.error = 'away';
    assert.ok(/isn’t near/.test((await f.b.run()).error));
  }

  { // Once a day: off at first, then when due.
    const f = fixture(3);
    f.b.kick();
    await tick();
    assert.strictEqual(f.b.timer, null, 'off: no timer');
    assert.strictEqual(f.phone.asked.length, 0);
    const settled = () => new Promise((r) => { const look = () => (f.b.running ? setImmediate(look) : r()); setImmediate(look); });
    f.phone.stamp = '100-3';
    f.b.act({ a: 'auto', on: true });
    await settled();
    assert.strictEqual(f.phone.asked.length, 1);
    const wrote = fs.statSync(f.file).mtimeMs;
    f.clock.now += 23 * 3600000;
    f.b.kick(); await settled();
    assert.strictEqual(f.phone.asked.length, 1, 'not yet');
    f.clock.now += 2 * 3600000;
    f.b.kick(); await settled();
    assert.strictEqual(f.phone.asked.length, 2);
    assert.strictEqual(f.phone.asked[1].stamp, '100-3');
    assert.strictEqual(fs.statSync(f.file).mtimeMs, wrote, 'nothing changed: nothing written');
    assert.strictEqual(f.b.view.last.at, f.clock.now);
    f.phone.stamp = '200-4';
    f.phone.people = people(4);
    f.clock.now += 25 * 3600000;
    f.b.kick(); await settled();
    assert.strictEqual(countOf(f.file), 4, 'changed: backed up');
    f.phone.asked.length = 2;
    f.clock.now += 25 * 3600000;
    f.phone.error = 'read';
    f.b.kick(); await settled();
    f.b.kick(); await settled();
    assert.strictEqual(f.phone.asked.length, 3, 'one that failed isn’t asked again at once');
    f.b.stop();
    assert.strictEqual(f.b.timer, null);
    f.b.act({ a: 'auto', on: false });
    assert.strictEqual(f.b.timer, null);
  }

  { // Two phones of the same name: a file each.
    const f = fixture(3);
    await f.b.run();
    f.phone.current = { ...f.phone.current, deviceId: 'other' };
    await f.b.run();
    assert.deepStrictEqual(f.files(), ['Pixel contacts 2.vcf', 'Pixel contacts.vcf']);
  }

  { // Names that differ only in case, or in how an accent is written, are one file name on Windows
    // and a Mac: a file each here too, or the second phone's backup writes over the first one's.
    const f = fixture(3);
    await f.b.run();
    f.phone.people = people(5);
    f.phone.current = { ...f.phone.current, deviceId: 'other', name: 'pixel' };
    const r = await f.b.run();
    assert.strictEqual(path.basename(r.file), 'pixel contacts 2.vcf');
    assert.strictEqual(countOf(f.file), 3, 'the first phone\'s backup is still its own');
    assert.strictEqual(countOf(r.file), 5);

    const g = fixture(3);
    g.phone.current = { ...g.phone.current, deviceId: 'one', name: 'Caf\u00e9' };
    await g.b.run();
    g.phone.people = people(5);
    g.phone.current = { ...g.phone.current, deviceId: 'two', name: 'cafe\u0301' };
    const s = await g.b.run();
    assert.strictEqual(path.basename(s.file), 'cafe\u0301 contacts 2.vcf');
    assert.strictEqual(countOf(path.join(g.folder, 'Caf\u00e9 contacts.vcf')), 3);
    assert.strictEqual(countOf(s.file), 5);
  }

  { // Names differing only in case: a file each.
    const f = fixture(3);
    await f.b.run();
    f.phone.current = { ...f.phone.current, deviceId: 'other', name: 'pixel' };
    await f.b.run();
    assert.deepStrictEqual(f.files(), ['Pixel contacts.vcf', 'pixel contacts 2.vcf']);
  }

  { // With an accent and without are two names on every system: a file each, no number.
    const f = fixture(3);
    f.phone.current = { ...f.phone.current, deviceId: 'accented', name: 'José' };
    await f.b.run();
    f.phone.current = { ...f.phone.current, deviceId: 'plain', name: 'Jose' };
    await f.b.run();
    assert.deepStrictEqual(f.files(), ['Jose contacts.vcf', 'José contacts.vcf']);
  }

  { // A long name in wide characters: capped in bytes, or the part file's name is too long to open.
    const f = fixture(3);
    f.phone.current = { ...f.phone.current, name: '测'.repeat(80) };
    const r = await f.b.run();
    assert.ok(r.ok, r.error);
    assert.ok(Buffer.byteLength(path.basename(r.file)) <= 200, 'the backup name fits a folder');
    assert.strictEqual(countOf(r.file), 3);
    assert.deepStrictEqual(f.files(), [path.basename(r.file)], 'no part file left');
    // A second phone whose name differs only past the byte cap truncates to the same
    // prefix: the uniqueness suffix still fits and the backups do not collide.
    f.phone.people = people(5);
    f.phone.current = { ...f.phone.current, deviceId: 'other', name: '测'.repeat(60) + '试'.repeat(20) };
    const s = await f.b.run();
    assert.ok(s.ok, s.error);
    assert.notStrictEqual(s.file, r.file);
    assert.ok(path.basename(s.file).endsWith(' contacts 2.vcf'), path.basename(s.file));
    assert.ok(Buffer.byteLength(path.basename(s.file)) + '.12345678.tmp'.length <= 255, 'suffix and part file fit');
    assert.strictEqual(countOf(r.file), 3, 'the first phone\'s backup is still its own');
    assert.strictEqual(countOf(s.file), 5);
    assert.strictEqual(f.files().length, 2);
  }

  { // Through phonehub.js: not loaded until asked for, or once a day is on; an older phone says null.
    const dir = path.join(root, 'hub');
    fs.mkdirSync(dir);
    const server = new FakePhone(people(4));
    const settings = { hub: { calls: false, messages: true, media: false, files: false } };
    const make = () => new PhoneHub({ server, getSettings: () => settings, save: () => {}, backup: { file: path.join(dir, 'photo-backup.json'), documents: dir } });
    const hub = make();
    hub.started();
    assert.strictEqual(hub.contacts, null);
    assert.deepStrictEqual(hub.view.contacts, { loaded: false });
    server.emit('t:hub.state', { messages: { perm: 'ok' } }, server.current);
    assert.strictEqual(hub.state.contacts, null);
    hub.act({ do: 'contacts', a: 'load' });
    assert.ok(/update/.test(hub.view.contacts.cant));
    server.emit('t:hub.state', { messages: { perm: 'ok' }, contacts: { on: true, perm: 'ok' } }, server.current);
    assert.strictEqual(hub.view.contacts.cant, '');
    assert.strictEqual((await hub.act({ do: 'contacts', a: 'now' })).count, 4);
    hub.act({ do: 'contacts', a: 'auto', on: true });
    hub.stopped();
    const again = make();
    again.started();
    assert.ok(again.contacts, 'once a day on: loaded at a connection');
    again.stopped();
  }
  fs.rmSync(root, { recursive: true, force: true });
  console.log('contacts backup ok');
})().catch((e) => { console.error(e); process.exit(1); });
