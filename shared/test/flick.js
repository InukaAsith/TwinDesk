// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick (shared/flick.js) without a screen: what's drawn on both sides, what's sent and when, what another device may say, and
// that nothing is drawn with it off. Then the sides kvm.js watches in all six apps. Run: node shared/test/flick.js
'use strict';
const assert = require('assert');
const path = require('path');
const P = require('../protocol.js');
const { Flick, clean, THUMB_MAX } = require('../flick.js');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// Two devices, each with a window that only writes down what it's shown.
function pair() {
  const D = {};
  for (const id of ['a', 'b']) {
    const on = {}, peer = {};
    const d = D[id] = { files: { flick: 'glow', acceptDrops: true }, shown: [], sent: [], closed: (x) => peer.closed(x) };
    const hub = { sessions: new Map(), bus: { on: (t, f) => { on[t] = f; }, onPeer: (t, f) => { peer[t] = f; }, send: (to, m) => { d.sent.push(m); D[to].get(JSON.parse(JSON.stringify(m)), id); } } };
    d.get = (m, from) => on[m.t](m, from);
    d.hub = hub;
    d.flick = new Flick({ hub, settings: () => ({ files: d.files }), why: () => d.why || '', log: () => {} });
    let up = false; // as flick-window.js: what's about nothing shown is dropped
    d.flick.win = { show: async (m) => { const begins = m.do === 'hold' || (m.do === 'go' && !!m.side); if (!begins && !up) return; up = m.do !== 'off'; d.shown.push(m); }, close() {} };
  }
  return D;
}
const dos = (l) => l.map((m) => m.do).filter((x) => x !== 'pics').join();
const find = (side, at) => (at < 0.9 ? { to: 'b', toSide: P.opposite(side), toAt: at / 2 } : null);

(async () => {
  // Thrown at the border: held on both, moved, let go; the files go once.
  let D = pair(), files = [];
  const send = (paths, to) => files.push([paths, to]);
  const hold = { do: 'hold', side: 'right', offset: 0.5, paths: ['/x/one.txt', '/x/two.txt', '/x/3', '/x/4'] };
  D.a.flick.strip(hold, find, send);
  assert.equal(D.a.shown[0].leaving, true);
  assert.equal(D.b.shown[0].leaving, false);
  assert.deepEqual([D.b.shown[0].side, D.b.shown[0].at, D.b.shown[0].count, D.b.shown[0].files.length], ['left', 0.25, 4, 3]);
  assert(!JSON.stringify(D.a.sent).includes('/x/'), 'no paths are told');
  for (let i = 0; i < 20; i++) D.a.flick.strip({ do: 'at', offset: 0.6 }, find, send);
  assert.equal(D.a.sent.filter((m) => m.do === 'at').length, 1, 'not every move is sent');
  D.a.flick.strip({ do: 'at', offset: 0.95 }, find, send); // past that device
  assert.deepEqual(files, []);
  D.a.flick.strip({ do: 'drop' }, find, send);
  assert.deepEqual(files, [[hold.paths, 'b']]);
  assert.equal(D.b.shown.at(-1).do, 'go');
  D.a.flick.strip({ do: 'drop' }, find, send);
  assert.equal(files.length, 1, 'once');

  // Taken back: nothing goes. No device there: nothing at all.
  D = pair(); files = [];
  D.a.flick.strip(hold, find, send); D.a.flick.strip({ do: 'off' }, find, send);
  assert.equal(dos(D.b.shown), 'hold,off');
  D.a.flick.strip({ ...hold, offset: 0.95 }, find, send);
  assert.equal(dos(D.a.shown), 'hold,off');
  assert.deepEqual(files, []);

  // None: nothing drawn, and the files go all the same.
  D = pair(); files = [];
  D.a.files.flick = 'none';
  D.a.flick.strip(hold, find, send); D.a.flick.strip({ do: 'drop' }, find, send);
  assert.equal(D.a.shown.length, 0);
  assert.equal(files.length, 1);
  assert.equal(dos(D.b.shown), 'hold,go', 'the other device has its own choice');
  D = pair(); D.b.files.flick = 'none';
  D.a.flick.strip(hold, find, send);
  assert.equal(D.b.shown.length, 0);
  D = pair(); D.b.files.acceptDrops = false;
  D.a.flick.strip(hold, find, send);
  assert.equal(D.b.shown.length, 0, 'it takes no files');
  D = pair(); D.b.why = 'Wayland';
  D.a.flick.strip(hold, find, send);
  assert.equal(D.b.shown.length, 0, 'it can draw nothing');

  // A drag over the edge with the cursor shared; the device goes while it's held.
  D = pair();
  D.a.flick.cross({ side: 'top', at: 0.3, to: 'b', toSide: 'bottom', toAt: 0.7, paths: ['/x/a'] });
  assert.equal(D.a.shown.length, 0, 'after the crossing itself');
  await tick(20);
  assert.deepEqual([D.b.shown[0].do, D.b.shown[0].side, D.b.shown[0].at, D.b.shown[0].drag], ['go', 'bottom', 0.7, true]);
  D = pair();
  D.a.flick.strip(hold, find, send);
  D.b.closed('a'); D.a.closed('b');
  assert.equal(dos(D.b.shown), 'hold,off');
  assert.equal(dos(D.a.shown), 'hold,off');

  // Over Bluetooth no pictures, and the hand less often.
  D = pair(); D.a.hub.sessions.set('b', { transport: 'ble' });
  D.a.flick._pictures = async () => [{ name: 'a.jpg', dir: false, thumb: 'AAAA' }];
  D.a.flick.strip(hold, find, send); await tick(5);
  assert(!D.a.sent.some((m) => m.do === 'pics') && D.a.shown.some((m) => m.do === 'pics'));

  // What another device may say.
  for (const m of [null, 1, {}, { do: 'x' }, { do: 'hold' }, { do: 'go', side: 'middle' }]) assert.equal(clean(m), null);
  const c = clean({ do: 'go', id: 'i'.repeat(200), side: 'left', at: 9, count: 1e12, drag: 1, files: [{ name: 'a\nb', thumb: 'x"y' }, null, { thumb: 'A'.repeat(THUMB_MAX + 1) }, {}, {}] });
  assert.deepEqual([c.id.length, c.at, c.count, c.drag, c.files.length, c.files[0].name, c.files.some((f) => f.thumb)], [64, 1, 99999, false, 3, 'a b', false]);
  D = pair();
  for (let i = 0; i < 50; i++) D.b.get({ t: P.T.FLICK, do: 'go', id: 'n' + i, side: 'left', at: 0.5 }, 'a');
  assert.equal(D.b.shown.length, 1, 'not one after another');
  D.b.get({ t: P.T.FLICK, do: 'off', id: 'n0' }, 'z');
  assert.equal(D.b.shown.length, 1, 'another device ends nothing');

  // A plugin's scene: the last one set, and only its own is taken back.
  const f = D.a.flick;
  f.setScene('p', { html: 'x.html', data: 1 }); f.setScene('q', null);
  assert.equal(f.scene.id, 'p');
  f.setScene('p', null);
  assert.equal(f.scene, null);

  // The sides watched for a throw: a device's there, the pointer doesn't go there, and it's switched on.
  for (const os of ['windows', 'linux', 'mac']) {
    const Kvm = require(path.join('..', '..', os, 'mesh', 'kvm.js')), K = Kvm.Kvm || Kvm;
    let on = true, connected = true;
    const s = { flickThrow: true, dropToMac: true, dropToWin: true, dropToPeer: true }, set = { get files() { return on ? s : { ...s, flickThrow: false }; } };
    const k = Object.create(K.prototype, { settings: { value: set }, getSettings: { value: () => set }, _connectedTo: { value: () => connected } });
    k.hub = { bus: { has: () => connected, connectedIds: () => (connected ? ['b'] : []) }, peers: () => [{ id: 'b', connected }] };
    k.layoutSync = { edgeConfig: (ok) => ({ sides: ok('b') ? ['left', 'right'] : [] }), cross: (side, at) => (side === 'left' ? { to: 'b', offset: at } : null) };
    assert.deepEqual(k._flickSides(['right']), ['left'], os);
    assert.deepEqual(k.flickTo('left', 0.2), { to: 'b', toSide: 'right', toAt: 0.2 }, os);
    assert.equal(k.flickTo('top', 0.2), null, os);
    on = false; assert.deepEqual(k._flickSides([]), [], os + ': off');
    on = true; connected = false; assert.deepEqual(k._flickSides([]), [], os + ': not connected');
  }
  // Off unless switched on.
  for (const os of ['windows', 'linux']) for (const m of ['', 'mesh/']) {
    const { normalize } = require(`../../${os}/${m}settings.js`);
    assert.deepEqual([normalize({}).files.flickThrow, normalize({}).files.flick, normalize({ files: { flick: 'x', flickThrow: 1 } }).files.flick], [false, 'glow', 'glow'], os);
  }
  console.log('flick: ok');
})().catch((err) => { console.error(err); process.exit(1); });
