// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/sound-route.js (Audio › the mixer): the receiver keeps each sender's route and plays it, the
// sender's pick reaches it as audio.route, what plays goes back as audio.outs, Keep speakers in sync;
// and linux/loopback.js's sorting of the sound server's streams (no loop, no feedback).
// Run: node shared/test/sound-route.test.js
'use strict';

const assert = require('assert');
const { Routes, normOuts, normRoutes, normList, SYNC_MS } = require('../sound-route.js');
const P = require('../protocol.js');
const lb = require('../../linux/loopback.js')._test;

const T = P.T;

// ---- normalising ----
assert.deepStrictEqual(normOuts([{ id: 'a', vol: 0.704 }, { id: 'a', vol: 1 }, { id: 'b', vol: 7 }, null, { id: 'c', vol: -1 }]),
  [{ id: 'a', vol: 0.7 }, { id: 'b', vol: 1 }, { id: 'c', vol: 0 }], 'clamped, rounded, de-duplicated');
assert.strictEqual(normOuts('x'), null, 'not a route');
assert.deepStrictEqual(normOuts([]), [], 'no speakers is a route (silent)');
assert.strictEqual(normOuts(Array.from({ length: 20 }, (_, i) => ({ id: 'o' + i, vol: 1 }))).length, 8, 'eight speakers at most');
assert.deepStrictEqual(normRoutes({ A: [{ id: 'x', vol: 1 }], B: 'bad', '': [] }), { A: [{ id: 'x', vol: 1 }] });
assert.deepStrictEqual(normList([{ id: 'x', name: 'HDMI', def: 1 }, { id: 3 }]), [{ id: 'x', name: 'HDMI', def: true }]);

// ---- one edge, both ends ----
function end(id, peer) {
  const cfg = { volume: 0.8, routes: {} };
  const sent = [], win = [];
  let saved = 0, receiving = false;
  const r = new Routes({
    send: (m) => sent.push(m), toWin: (m) => win.push(m), peerId: () => peer, cfg: () => cfg,
    save: () => saved++, receiving: () => receiving,
  });
  return { r, cfg, sent, win, saves: () => saved, play: (on) => { receiving = on; } };
}

// The receiver B plays A's sound; its window lists its speakers.
const B = end('B', 'A');
B.play(true);
B.r.onWin({ outs: [{ id: 'hdmi', name: 'Sonos Beam (HDMI)', def: true }, { id: 'usb', name: 'Headphones (USB)' }], lat: 24 });
let told = B.sent.filter((m) => m.t === T.AUDIO_OUTS).pop();
assert.ok(told, 'its speakers go to the sender');
assert.deepStrictEqual(told.route, [{ id: 'hdmi', vol: 0.8 }], 'no route: the default speaker at the Volume, as it plays');
assert.strictEqual(told.lat, 24);

// The sender A picks two of B's speakers.
const A = end('A', 'B');
A.r.onOuts(told);
assert.strictEqual(A.r.view().remote.outs.length, 2, 'the sender sees the receiver’s speakers');
A.r.setRemote([{ id: 'hdmi', vol: 0.7 }, { id: 'usb', vol: 0.35 }]);
const pick = A.sent.pop();
assert.strictEqual(pick.t, T.AUDIO_ROUTE);
assert.deepStrictEqual(A.r.view().remote.route, [{ id: 'hdmi', vol: 0.7 }, { id: 'usb', vol: 0.35 }], 'shown at once');

// B keeps it (its settings, by the sender's id), plays it and says so.
B.sent.length = 0;
B.r.onRoute(pick);
assert.deepStrictEqual(B.cfg.routes.A, [{ id: 'hdmi', vol: 0.7 }, { id: 'usb', vol: 0.35 }], 'kept by the receiver');
assert.strictEqual(B.saves(), 1, 'saved');
assert.deepStrictEqual(B.win.pop(), { t: 'route', outs: [{ id: 'hdmi', vol: 0.7 }, { id: 'usb', vol: 0.35 }], sync: 0, buffer: 0, volume: 0.8 }, 'played');
assert.strictEqual(B.sent.length, 1, 'told once');
assert.deepStrictEqual(B.sent[0].route, B.cfg.routes.A);

// B's own page changes one; the sender hears it.
B.sent.length = 0;
assert.ok(B.r.setLocal([{ id: 'usb', vol: 0.5 }]));
assert.deepStrictEqual(B.sent[0].route, [{ id: 'usb', vol: 0.5 }]);

// A garbled route changes nothing.
B.r.onRoute({ t: T.AUDIO_ROUTE, outs: 'all' });
assert.deepStrictEqual(B.cfg.routes.A, [{ id: 'usb', vol: 0.5 }]);

// Keep speakers in sync: the sender says it, the receiver's window holds to it.
A.r.sayingSync(true);
assert.deepStrictEqual(A.sent.pop(), { t: T.AUDIO_ROUTE, sync: SYNC_MS });
B.r.onRoute({ t: T.AUDIO_ROUTE, sync: SYNC_MS });
assert.strictEqual(B.win.pop().sync, SYNC_MS);
assert.deepStrictEqual(B.cfg.routes.A, [{ id: 'usb', vol: 0.5 }], 'sync alone leaves the route');

// Not playing: its speakers are still told (the sender's mixer lists them before any sound plays), with no delay.
B.play(false);
B.sent.length = 0;
B.r.onWin({ outs: [{ id: 'usb', name: 'Headphones (USB)' }], lat: 0 });
assert.strictEqual(B.sent.length, 1, 'told while its sound doesn’t play here');
assert.strictEqual(B.sent[0].lat, 0);

// Before any sound window: the settings window's list stands in; a speaker's delay is kept in the route.
const D = end('D', 'A');
D.r.setOwn([{ id: 'hdmi', name: 'TV (HDMI)', def: true }, { id: 'bt', name: 'Speaker (Bluetooth)' }]);
assert.deepStrictEqual(D.sent.pop().outs.map((o) => o.id), ['hdmi', 'bt'], 'its speakers, without playing');
assert.deepStrictEqual(D.r.view().local.outs.map((o) => o.id), ['hdmi', 'bt']);
D.r.setLocal([{ id: 'bt', vol: 0.8, delay: 180 }, { id: 'hdmi', vol: 1 }]);
assert.deepStrictEqual(D.cfg.routes.A, [{ id: 'bt', vol: 0.8, delay: 180 }, { id: 'hdmi', vol: 1 }], 'a delay per speaker');
assert.strictEqual(D.r.view().local.custom, true, 'Choose devices');
assert.strictEqual(D.sent[D.sent.length - 1].custom, true, 'said to the sender');

// System default again: the sender clears it (an older receiver takes the default speaker instead).
const E = end('E', 'D');
E.r.onOuts({ t: T.AUDIO_OUTS, outs: [{ id: 'hdmi', name: 'TV (HDMI)', def: true }, { id: 'bt', name: 'Speaker' }], route: [{ id: 'bt', vol: 1 }], custom: true });
assert.strictEqual(E.r.view().remote.custom, true);
E.r.clearRemote();
assert.deepStrictEqual(E.sent.pop(), { t: T.AUDIO_ROUTE, clear: true, outs: [{ id: 'hdmi', vol: 1 }] });
assert.strictEqual(E.r.view().remote.custom, false);
D.r.onRoute({ t: T.AUDIO_ROUTE, clear: true, outs: [{ id: 'hdmi', vol: 1 }] });
assert.strictEqual(D.cfg.routes.A, undefined, 'no route: the system default');
assert.strictEqual(D.r.view().local.custom, false);

// The delay jitters by a millisecond: not said again.
const C = end('C', 'A');
C.play(true);
C.r.onWin({ outs: [{ id: 'x', name: 'X', def: true }], lat: 30 });
const n = C.sent.length;
C.r.onWin({ outs: [{ id: 'x', name: 'X', def: true }], lat: 31 });
assert.strictEqual(C.sent.length, n, 'under 3 ms: not sent');
C.r.onWin({ outs: [{ id: 'x', name: 'X', def: true }], lat: 40 });
assert.strictEqual(C.sent.length, n + 1);

// A link that went: what the peer said is forgotten.
A.r.reset();
assert.strictEqual(A.r.view().remote, null);

// ---- linux/loopback.js: where each stream goes while sending ----
const list = lb.parseInputs([
  'Sink Input #10', '\tOwner Module: n/a', '\tProperties:', '\t\tapplication.name = "Firefox"', '\t\tapplication.process.id = "500"',
  '', 'Sink Input #11', '\tOwner Module: n/a', '\tProperties:', '\t\tapplication.name = "TwinDesk"', '\t\tapplication.process.id = "42"',
  '', 'Sink Input #12', '\tOwner Module: 77', '\tProperties:', '\t\tmedia.name = "Loopback from TwinDesk-Capture"',
  '', 'Sink Input #13', '\tOwner Module: n/a', '\tProperties:', '\t\tnode.name = "output.loopback-1234"', '\t\tapplication.process.id = "900"',
  '', 'Sink Input #14', '\tOwner Module: n/a', '\tProperties:', '\t\tmedia.name = "event"',
].join('\n'));
assert.deepStrictEqual(list.map((i) => i.id), ['10', '11', '12', '13', '14']);
const mods = { play: '77', remap: '78', cap: '76' };
const pids = new Set([42]);
const where = list.map((i) => lb.whereTo(i, mods, pids, 'alsa_output.speakers'));
assert.deepStrictEqual(where, [lb.CAP, 'alsa_output.speakers', null, null, null],
  'other apps into our sink, TwinDesk to the speakers, loopbacks and pid-less streams left alone');

// Sound buffer (#501): one of the three, said to the window that plays.
const { normBuffer } = require('../sound-route.js');
assert.deepStrictEqual([0, 100, 250, 99, '100', undefined].map(normBuffer), [0, 100, 250, 0, 0, 0]);

// ---- one Bluetooth headset on both devices (#764): it has our sound already, so no second copy ----
{
  const phone = (type, name, more = {}) => ({ outs: [{ id: `android:${type}:7`, name, def: true }, { id: 'android:2:2', name: 'Speaker' }], route: [{ id: `android:${type}:7`, vol: 1 }], ...more });
  const at = (name, m, mute = false) => { const e = end('H', 'x'); e.cfg.muteLocal = mute; e.r.onWin({ outs: [{ id: 'd', name, def: true }, { id: 'o', name: 'Other (Bluetooth)' }], lat: 0 }); e.r.onOuts(m); return e.r.duplicateSend(); };
  const XM = 'Headphones (WH-1000XM5) (Bluetooth)', desk = (name, more) => ({ outs: [{ id: 'q', name, def: true }], route: [{ id: 'q', vol: 1 }], custom: false, ...more });
  assert.ok(at(XM, phone(8, 'WH-1000XM5')));
  assert.ok(at('WH-1000XM5', phone(8, 'WH-1000XM5')), 'Linux doesn’t say Bluetooth, the phone does');
  assert.ok(at('Headset (گوشی من) (Bluetooth)', phone(8, 'گوشی من')), 'any script');
  assert.ok(at(XM, desk('WH-1000XM5 (Bluetooth)')));
  assert.ok(!at(XM, phone(8, 'WH-1000XM5'), true), 'muted here: the copy is the one heard');
  assert.ok(!at(XM, desk('WH-1000XM5 (Bluetooth)', { custom: true })), 'picked there: sent');
  assert.ok(!at(XM, phone(8, 'WH-1000XM5', { route: [{ id: 'android:2:2', vol: 1 }] })), 'another speaker there');
  assert.ok(!at(XM, phone(8, 'WH-1000XM4')));
  // The same name on two computers, and not one thing.
  for (const n of ['Headphones (Realtek(R) Audio)', 'External Headphones (Built-in)', 'Speakers (27GL850 (NVIDIA High Definition Audio))', 'MacBook Pro Speakers (Built-in)', 'Headset (Bluetooth)']) assert.ok(!at(n, desk(n)), n);
  // The settings window's old list alone decides nothing; the sound class hears each change once.
  let heard = 0;
  const r = new Routes({ send() {}, toWin() {}, peerId: () => 'x', cfg: () => ({}), onShared: () => { heard++; } });
  r.setOwn([{ id: 'd', name: XM, def: true }]); r.onOuts(phone(8, 'WH-1000XM5')); assert.deepStrictEqual([r.duplicateSend(), heard], [false, 0]);
  const live = (def) => r.onWin({ outs: [{ id: 'd', name: XM, def: def === 'd' }, { id: 's', name: 'Speakers', def: def === 's' }], lat: 0 });
  live('d'); live('d'); assert.strictEqual(heard, 1); live('s'); assert.deepStrictEqual([r.duplicateSend(), heard], [false, 2], 'the headset gone: sent again'); live('d'); r.reset(); assert.ok(!r.duplicateSend());
}

console.log('sound-route: all passed');
