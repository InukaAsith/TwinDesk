// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/ancsmanager.js: it starts the helper bridge only when a signal is on AND an iPhone address is
// known, routes the helper's ancs.* events into the feed, sends the feed's writes back to the helper,
// hands finished signals to the sinks, and restarts the bridge when the helper is restarted.
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const A = require('../ancs.js');
const { Ancs } = require('../ancsmanager.js');

const uid4 = (u) => [u & 0xff, (u >>> 8) & 0xff, (u >>> 16) & 0xff, (u >>> 24) & 0xff];
const b64 = (arr) => Buffer.from(arr).toString('base64');

function mk(ancsSettings) {
  const helper = new EventEmitter();
  helper.sent = [];
  helper.send = (cmd, args) => helper.sent.push({ cmd, args });
  const settings = { ancs: ancsSettings || {} };
  const emitted = [];
  const sink = (k) => (p) => emitted.push([k, p]);
  const mgr = new Ancs({ helper, getSettings: () => settings, sinks: { notif: sink('notif'), call: sink('call'), media: sink('media'), battery: sink('battery') } });
  return { helper, settings, emitted, mgr };
}
const starts = (h) => h.sent.filter((s) => s.cmd === 'ancsStart');
const stops = (h) => h.sent.filter((s) => s.cmd === 'ancsStop');
const writes = (h) => h.sent.filter((s) => s.cmd === 'ancsWrite');

// Nothing on → no bridge even with a device.
{
  const { helper, mgr } = mk({});
  mgr.setDevice('aabbccddeeff');
  assert.strictEqual(starts(helper).length, 0, 'no start when every signal is off');
  assert.strictEqual(mgr.running, false);
}

// A device without a signal, then a signal without a device: still nothing; both → start.
{
  const { helper, settings, mgr } = mk({ notif: true });
  assert.strictEqual(starts(helper).length, 0, 'no start without an address');
  mgr.setDevice('AABB'); // normalised to lower-case
  const s = starts(helper);
  assert.strictEqual(s.length, 1, 'start once both hold');
  assert.strictEqual(s[0].args.addr, 'aabb');
  assert.strictEqual(s[0].args.notif, true);
  assert.strictEqual(s[0].args.media, false);
  assert.ok(mgr.running);
}

// macOS addresses a peripheral by a CBPeripheral UUID (hex with dashes): it must pass through unchanged
// (lower-cased), not be rejected like the Windows/Linux MAC. Garbage with other characters is still dropped.
{
  const { helper, mgr } = mk({ notif: true });
  mgr.setDevice('A1B2C3D4-5E6F-7089-ABCD-EF0123456789');
  const s = starts(helper);
  assert.strictEqual(s.length, 1, 'macOS UUID address starts the bridge');
  assert.strictEqual(s[0].args.addr, 'a1b2c3d4-5e6f-7089-abcd-ef0123456789', 'UUID kept, only lower-cased');
  mgr.setDevice('nope; rm -rf /'); // not hex/dashes → cleared, bridge stops
  assert.strictEqual(mgr.running, false, 'a non-address stops it');
}

// End-to-end: a notification flows helper → feed → control-point write → data reply → notif sink.
{
  const { helper, mgr, emitted } = mk({ notif: true });
  mgr.setDevice('aabb');
  helper.emit('event', 'ancs.ready');
  helper.emit('event', 'ancs.data', { uuid: A.UUID.notificationSource, data: b64([A.EVENT.ADDED, 0, A.CATEGORY.SOCIAL, 1, ...uid4(7)]) });
  const w = writes(helper).find((x) => x.args.uuid === A.UUID.controlPoint);
  assert.ok(w, 'a control-point request was sent to the helper');
  const reqBytes = Buffer.from(w.args.data, 'base64');
  assert.strictEqual(reqBytes[0], A.CP_CMD.GET_NOTIF_ATTRS);
  // The attributes come back.
  const title = Buffer.from('hello', 'utf8');
  const ds = [A.CP_CMD.GET_NOTIF_ATTRS, ...uid4(7), A.ATTR.APP_ID, 3, 0, 0x61, 0x61, 0x61, A.ATTR.TITLE, title.length, 0, ...title];
  helper.emit('event', 'ancs.data', { uuid: A.UUID.dataSource, data: b64(ds) });
  const n = emitted.find((e) => e[0] === 'notif');
  assert.ok(n, 'notif sink fired');
  assert.strictEqual(n[1].title, 'hello');
}

// Battery routes to the battery sink.
{
  const { helper, mgr, emitted } = mk({ battery: true });
  mgr.setDevice('aabb');
  helper.emit('event', 'ancs.ready');
  helper.emit('event', 'ancs.data', { uuid: A.UUID.batteryLevel, data: b64([77]) });
  assert.deepStrictEqual(emitted.find((e) => e[0] === 'battery')[1], { level: 77 });
}

// Turning everything off stops the bridge.
{
  const { helper, settings, mgr } = mk({ notif: true });
  mgr.setDevice('aabb');
  assert.ok(mgr.running);
  settings.ancs = { notif: false };
  mgr.applySettings();
  assert.strictEqual(stops(helper).length, 1, 'stop sent when the last signal is turned off');
  assert.strictEqual(mgr.running, false);
}

// Changing the iPhone restarts the bridge on the new address.
{
  const { helper, mgr } = mk({ notif: true });
  mgr.setDevice('aa');
  mgr.setDevice('bb');
  assert.strictEqual(stops(helper).length, 1, 'stopped the old one');
  const s = starts(helper);
  assert.strictEqual(s.length, 2, 'started twice');
  assert.strictEqual(s[1].args.addr, 'bb');
}

// A restarted helper (its 'ready' event) starts the bridge again.
{
  const { helper, mgr } = mk({ media: true });
  mgr.setDevice('aabb');
  assert.strictEqual(starts(helper).length, 1);
  helper.emit('ready'); // the helper restarted
  assert.strictEqual(starts(helper).length, 2, 're-sent ancsStart after a helper restart');
}

// The three modes and the signals keep in step; older settings (no mode) stay as they were.
{
  const { clean, merge } = require('../ancsmanager.js');
  assert.strictEqual(clean({}).mode, 'app');
  assert.strictEqual(clean({ call: true }).mode, 'hybrid');
  const all = merge({}, { mode: 'ancs' });
  assert.deepStrictEqual([all.notif, all.call, all.media, all.battery, all.mode], [true, true, true, true, 'ancs']);
  assert.strictEqual(merge(all, { mode: 'app' }).notif, true, 'what was on is remembered');
  assert.strictEqual(merge({}, { battery: true }).mode, 'hybrid');
  assert.strictEqual(merge({ battery: true }, { battery: false }).mode, 'app');
  assert.strictEqual(clean({ dev: { addr: 'x; rm', name: 'n' } }).dev, null);
  const { helper, mgr } = mk({ notif: true, mode: 'app' });
  mgr.setDevice('aabbccddeeff');
  assert.strictEqual(starts(helper).length, 0, 'the TwinDesk app only: no Bluetooth link');
}

// The view says what is really there; it's gone with the link, which is then tried again.
{
  const { helper, mgr } = mk({ notif: true, battery: true });
  mgr.setDevice('aabbccddeeff');
  assert.strictEqual(mgr.view().running, false, 'asked for is not connected');
  helper.emit('event', 'ancs.ready', { addr: 'aabbccddeeff', name: 'My iPhone' });
  helper.emit('event', 'ancs.data', { uuid: A.UUID.batteryLevel, data: b64([55]) });
  const v = mgr.view();
  assert.deepStrictEqual([v.running, v.name, v.level, v.battery], [true, 'My iPhone', 55, true]);
  helper.emit('event', 'ancs.closed', { why: 'disconnected' });
  assert.deepStrictEqual([mgr.view().running, mgr.view().level], [false, null]);
  assert.ok(mgr.timer, 'tried again later');
  clearTimeout(mgr.timer);
}

// Media stands in only when the app says nothing.
{
  const { helper, mgr } = mk({ call: true, media: true });
  mgr.setDevice('aabbccddeeff');
  mgr.media = { title: 'Song', artist: 'X', album: '', appName: 'Music', playing: true, position: 2, duration: 100, positionAt: 1 };
  assert.strictEqual(mgr.phoneMedia(null).now.duration, 100000);
  const own = { on: true, now: { title: 'App' } };
  assert.strictEqual(mgr.phoneMedia(own), own);
  assert.strictEqual(mgr.mediaButton(own, 'next'), false);
}

// Pairing from TwinDesk itself: one key for the code, the session and the helper; done, that iPhone is the one used.
{
  const { helper, mgr } = mk({ notif: true });
  const told = [];
  const p = mgr.bond('My PC', { tell: (m) => told.push(m) });
  const key = new URL(p.url).searchParams.get('k');
  assert.match(key, /^[0-9a-f]{16}$/);
  assert.deepStrictEqual(told, [{ k: key, n: 'My PC' }]);
  assert.ok(JSON.stringify(helper.sent).includes(key));
  assert.strictEqual(mgr.bond('My PC').url, p.url, 'asked again: the same code');
  mgr.setDevice('aabbccddeeff');
  assert.strictEqual(starts(helper).length, 0, 'nothing else takes the iPhone while it pairs');
  helper.emit('event', 'ancs.bond', { state: 'pairing', name: 'Phone', pin: '1234' });
  assert.strictEqual(mgr.view().bond.pin, '001234');
  helper.emit('event', 'ancs.bond', { state: 'done', name: 'Phone', addr: 'A1B2C3D4E5F6' });
  assert.deepStrictEqual([mgr.view().bond.state, mgr.addr], ['done', 'a1b2c3d4e5f6']);
  assert.ok(JSON.stringify(starts(helper).pop()).includes('a1b2c3d4e5f6'), 'the link starts with it');
  mgr.bondStop();
  assert.strictEqual(mgr.view().bond, null);
  helper.emit('event', 'ancs.bond', { state: 'done', addr: '000000000001' });
  assert.strictEqual(mgr.addr, 'a1b2c3d4e5f6', 'nothing asked for: ignored');
}

{ // the media card on the iPhone's own Home: its song and its buttons, whatever another phone plays
  const { mgr } = mk({ media: true, mode: 'ancs' });
  const sent = [];
  mgr.mediaControl = (a) => sent.push(a);
  mgr.act({ do: 'media', a: 'next' });
  assert.deepStrictEqual([mgr.view().nowPlaying, sent], [null, []]);
  mgr._emit('media', { title: 'Song', artist: 'Ana', album: '', appName: 'Music', playing: true, duration: 200, position: 5, positionAt: 1 });
  const n = mgr.view().nowPlaying;
  assert.deepStrictEqual([n.title, n.duration, n.position, n.playing], ['Song', 200000, 5000, true]);
  mgr.act({ do: 'media', a: 'next' });
  assert.deepStrictEqual(sent, ['next']);
  const other = { on: true, why: '', now: { title: 'Other' } };
  assert.strictEqual(mgr.phoneMedia(other), other);
  // Hybrid with the app's own media controls off (the default), or with nothing from them: this, and its buttons
  for (const v of [null, { on: false, why: '', now: null }, { on: true, why: 'listener', now: null }]) {
    const m = mgr.phoneMedia(v);
    assert.deepStrictEqual([m.now.title, m.ancs, mgr.mediaButton(v, 'toggle')], ['Song', true, true]);
  }
}
{ // Disconnect keeps the iPhone and what's on, Connect or a mode picked links again; Unlink forgets it
  const { merge } = require('../ancsmanager.js');
  const dev = { addr: 'a1b2c3d4e5f6', name: 'iPhone' };
  const on = merge({}, { mode: 'hybrid', dev });
  const off = merge(on, { off: true });
  assert.deepStrictEqual([off.off, off.dev, off.mode, off.notif], [true, dev, 'hybrid', true]);
  assert.deepStrictEqual([merge(off, { call: true }).off, merge(off, { off: false }).off, merge(off, { mode: 'ancs' }).off], [true, false, false]);
  const gone = merge(on, { mode: 'app', dev: null, book: false, off: false });
  assert.deepStrictEqual([gone.dev, gone.mode, gone.off], [null, 'app', false]);
}
console.log('ancs manager: ok');
