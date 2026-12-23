// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Drive and Shared folders with a phone that can keep a folder in sync (docs/drive.md): phone.info
// caps 'drive' gives it a link in Multi-device and one to one; a phone without it hears nothing of Drive.
// And the engine never takes for deleted what it couldn't read.
// Run: node shared/test/drive-phone.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Drive } = require('../drive.js');
const { create, createMesh } = require('../drive-host.js');
const { foldersHost } = require('../folders-host.js');
const P = require('../protocol.js');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drivephone-'));
const wait = async (fn, what) => {
  const end = Date.now() + 8000;
  while (Date.now() < end) { if (await fn()) return; await new Promise((r) => setTimeout(r, 20)); }
  throw new Error('not in time: ' + what);
};
const types = (l) => l.map((m) => m.t);
const session = (id) => ({ host: true, token: 'f'.repeat(32), address: '127.0.0.1', transport: 'ip', id });

async function mesh() {
  const sent = { new: [], old: [], pc: [] };
  const bus = new Map();
  const peers = { welcome: [], closed: [], transport: [] };
  const connected = new Set();
  const on = (t, fn) => { if (!bus.has(t)) bus.set(t, []); bus.get(t).push(fn); };
  const say = (id, m) => { for (const fn of bus.get(m.t) || []) fn(m, id); };
  const hub = {
    on, onPeer: (ev, fn) => peers[ev].push(fn), send: (id, m) => { sent[id].push(m); return true; },
    session: (id) => (connected.has(id) ? session(id) : null), peerName: (id) => id, isComputer: (id) => id === 'pc',
    connectedIds: () => [...connected], setRequest: () => {},
  };
  const settings = { drive: { on: false, folder: path.join(base, 'mesh') } };
  const D = createMesh({ settings, save: () => {}, me: 'A', meName: 'A', userData: base, trash: async (p) => fs.rmSync(p), mesh: hub });
  const devices = () => [{ id: 'new', os: 'android' }, { id: 'old', os: 'android' }, { id: 'pc', os: 'mac' }];
  const F = foldersHost({ settings: () => settings, save: () => {}, push: () => {}, getDrive: () => D, loadDrive: () => D, devices, on });
  await D.setOn(true);
  const up = (id) => { connected.add(id); for (const fn of peers.welcome) fn(id); };
  up('old'); up('new');
  say('old', { t: P.T.PHONE_INFO, caps: ['mirror.native'] });
  assert.deepStrictEqual([sent.old, sent.new], [[], []], 'not until it says it can');
  say('new', { t: P.T.PHONE_INFO, caps: ['drive'] });
  assert.deepStrictEqual(settings.drive.phones, ['new']);
  assert.deepStrictEqual(types(sent.new), ['drive.folders', P.T.DRIVE_HELLO]);
  say('new', { t: P.T.PHONE_INFO, caps: ['drive'] });
  assert.strictEqual(sent.new.length, 2, 'said again: nothing new');
  const devs = Object.fromEntries(F.view().devices.map((d) => [d.id, d.syncs]));
  assert.deepStrictEqual(devs, { new: true, old: false, pc: undefined });
  // Drive's hello from the phone: the index goes to it, and only to it.
  say('new', { t: P.T.DRIVE_HELLO, v: 1 });
  await wait(() => types(sent.new).includes(P.T.DRIVE_INDEX), 'the index');
  // A folder shared with both: the older one isn't told.
  const f = await D.addFolder({ name: 'Camera', path: path.join(base, 'cam'), devices: ['new', 'old'] });
  assert.deepStrictEqual(sent.new.filter((m) => m.t === 'drive.folders').pop().list, [{ f, name: 'Camera' }]);
  assert.ok(!sent.new.some((m) => m.f === f), 'its link not before the phone lists it');
  say('new', { t: 'drive.folders', v: 1, list: [{ f, name: 'Camera' }] });
  await wait(() => sent.new.some((m) => m.f === f && m.t === P.T.DRIVE_HELLO), 'the folder');
  say('old', { t: 'drive.folders', list: [{ f, name: 'Camera' }] });
  assert.deepStrictEqual(sent.old, [], 'a phone that never said it can gets nothing');
  // A folder the phone shares is offered here.
  say('new', { t: 'drive.folders', v: 1, list: [{ f, name: 'Camera' }, { f: 'ab'.repeat(8), name: 'Docs' }] });
  assert.ok(JSON.stringify(D.view().offers).includes('Docs'));
  // An older app installed over it: no more.
  say('new', { t: P.T.PHONE_INFO, caps: [] });
  assert.deepStrictEqual(settings.drive.phones, []);
  await D.setOn(false);
}

// Drive off: a phone that can loads nothing, unless a folder is already shared with it.
async function off() {
  let loads = 0;
  const bus = {};
  const settings = { drive: { on: false, folders: [] } };
  const F = foldersHost({ settings: () => settings, save: () => {}, push: () => {}, getDrive: () => null, loadDrive: () => { loads++; return { phoneReady() {} }; }, devices: () => [{ id: 'p', os: 'android', connected: true }], on: (t, fn) => { bus[t] = fn; } });
  bus[P.T.PHONE_INFO]({ caps: ['drive'] });
  assert.deepStrictEqual([settings.drive.phones, loads], [['p'], 0]);
  assert.strictEqual(F.view().devices[0].syncs, true);
  settings.drive.phones = [];
  settings.drive.folders = [{ id: 'ab'.repeat(8), name: 'x', path: '', devices: ['p'] }];
  bus[P.T.PHONE_INFO]({ caps: ['drive'] });
  assert.strictEqual(loads, 1);
}

// One to one: a phone in the session gets a link only when it can.
async function solo() {
  for (const phones of [[], ['p']]) {
    const sent = [];
    const h = {};
    const settings = { drive: { on: false, folder: path.join(base, 'solo'), phones } };
    let up = true;
    const D = create({ settings, save: () => {}, me: 'A', meName: 'A', userData: path.join(base), trash: async (p) => fs.rmSync(p), adapter: {
      on: () => {}, onUp: (fn) => { h.up = fn; }, onDown: (fn) => { h.down = fn; }, onMoved: () => {}, send: (m) => { sent.push(m); return true; },
      session: () => (up ? session('p') : null), peerName: () => 'Phone', peerId: () => (up ? 'p' : ''), isComputer: () => false, setRequest: () => {},
    } });
    await D.setOn(true);
    assert.deepStrictEqual(types(sent), phones.length ? ['drive.folders', P.T.DRIVE_HELLO] : []);
    up = false; h.down();
    up = true; h.up();
    assert.strictEqual(sent.length, phones.length ? 4 : 0, 'the next session starts anew');
    await D.setOn(false);
  }
}

// What can't be read isn't deleted.
async function unread() {
  const folder = path.join(base, 'u');
  fs.mkdirSync(path.join(folder, 'sub'), { recursive: true });
  const old = new Date(Date.now() - 10000);
  for (const f of ['a', 'sub/b']) { fs.writeFileSync(path.join(folder, f), f); fs.utimesSync(path.join(folder, f), old, old); }
  const d = new Drive({ me: 'A', meName: 'A', folder: () => folder, indexFile: path.join(base, 'u.json'), watch: false, trash: async (p) => fs.rmSync(p) });
  await d.start();
  const live = () => [...d.index.values()].filter((e) => !e.d).map((e) => e.p).sort();
  assert.deepStrictEqual(live(), ['a', 'sub/b']);
  const real = fs.promises.readdir;
  const fail = (bad, code) => { fs.promises.readdir = (p, o) => (p === bad ? Promise.reject(Object.assign(new Error(code), { code })) : real(p, o)); };
  try {
    fail(path.join(folder, 'sub'), 'EACCES'); await d.scan();
    assert.deepStrictEqual(live(), ['a', 'sub/b'], 'a folder without access');
    fail(folder, 'EIO'); await d.scan();
    assert.deepStrictEqual(live(), ['a', 'sub/b'], 'the disk away');
  } finally { fs.promises.readdir = real; }
  fs.rmSync(path.join(folder, 'sub'), { recursive: true }); await d.scan();
  assert.deepStrictEqual(live(), ['a'], 'really deleted');
  await d.stop();
}

(async () => {
  await mesh(); await off(); await solo(); await unread();
  fs.rmSync(base, { recursive: true, force: true });
  console.log('drive-phone: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
