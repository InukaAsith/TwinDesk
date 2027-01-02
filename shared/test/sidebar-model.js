// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Tests for shared/ui/sidebar-model.js: the sidebar's device tiles and the sections per device kind.
// Run with: node shared/test/sidebar-model.js
'use strict';

const assert = require('assert');
const M = require('../ui/sidebar-model.js');

const peers = [
  { id: 'm', name: 'MacBook', os: 'mac', state: 'connected', connected: true, rtt: 4, selected: false },
  { id: 'p', name: 'Pixel', os: 'android', state: 'connected', connected: true, rtt: 30, selected: true },
  { id: 'w', name: 'Desk PC', os: 'win', state: 'waiting', connected: false, rtt: null, selected: false },
  { id: 'l', name: 'Lab', os: 'linux', state: 'via', connected: false, selected: false, via: ['MacBook', 'Pixel'] },
];

// tiles: computers and phones, the phone is not duplicated when it is also in `phones`
{
  const t = M.buildTiles({ peers, phones: [{ id: 'p', name: 'Pixel', connected: true, sub: '30 ms · 80%' }, { id: 'n', name: 'Nearby', connected: false }], transport: 'Bluetooth' });
  assert.deepStrictEqual(t.map((x) => x.id), ['p', 'm', 'n', 'w', 'l'], 'connected first, via last, no duplicates');
  const byId = Object.fromEntries(t.map((x) => [x.id, x]));
  assert.strictEqual(byId.p.kind, 'phone');
  assert.strictEqual(byId.p.selected, true);
  assert.strictEqual(byId.p.sub, '30 ms · 80%');
  assert.strictEqual(byId.m.kind, 'computer');
  assert.strictEqual(byId.m.selected, false);
  assert.strictEqual(byId.m.action, 'select');
  assert.strictEqual(byId.m.sub, '4 ms', 'transport only on the selected tile');
  assert.strictEqual(byId.n.action, 'connect');
  assert.strictEqual(byId.w.action, 'none');
  assert.strictEqual(byId.w.sub, 'Waiting for it to connect');
  assert.strictEqual(byId.l.state, 'via');
  assert.strictEqual(byId.l.action, 'none', 'via: not clickable');
  assert.strictEqual(byId.l.sub, 'via MacBook, Pixel');
}

// a phone only in peers (not nearby) still gets a tile; transport shows on the selected computer
{
  const ps = peers.map((x) => ({ ...x, selected: x.id === 'm' }));
  const t = M.buildTiles({ peers: ps, phones: [], transport: 'Bluetooth' });
  const byId = Object.fromEntries(t.map((x) => [x.id, x]));
  assert.strictEqual(byId.p.kind, 'phone');
  assert.strictEqual(byId.p.selected, false);
  assert.strictEqual(byId.m.sub, '4 ms · Bluetooth');
  assert.strictEqual(byId.m.selected, true);
}

// a nearby phone that is connected while a computer is selected is not selected
{
  const ps = peers.map((x) => ({ ...x, selected: x.id === 'm' }));
  const t = M.buildTiles({ peers: ps, phones: [{ id: 'p', name: 'Pixel', connected: true }] });
  assert.strictEqual(t.find((x) => x.id === 'p').selected, false);
  assert.strictEqual(t.find((x) => x.id === 'm').selected, true);
}

// dedupe: connected + nearby with the same id: one tile
{
  const t = M.buildTiles({ peers: [], phones: [{ id: 'a', name: 'Pixel', connected: true }, { id: 'a', name: 'Pixel', connected: false }] });
  assert.deepStrictEqual(t.map((x) => x.state), ['connected']);
}

// dedupe: connected + nearby + waiting of one phone under other ids (same name + os, case/space insensitive)
{
  const ps = [
    { id: 'pc', name: 'erdo-pc', os: 'win', state: 'connected', connected: true, rtt: 5, selected: true },
    { id: 's1', name: 'Erdoğan  Yeşil-HUAWEI', os: 'android', state: 'connected', connected: true, rtt: 9, selected: false },
    { id: 'old1', name: 'erdoğan yeşil-huawei ', os: 'android', state: 'waiting', connected: false },
    { id: 'old2', name: 'Kişiye ait', os: 'android', state: 'waiting', connected: false },
    { id: 'old3', name: 'Kişiye ait', os: 'android', state: 'waiting', connected: false },
  ];
  const t = M.buildTiles({ peers: ps, phones: [{ id: 'n1', name: 'Erdoğan Yeşil-HUAWEI', connected: false }, { id: 'n2', name: 'Kişiye ait', connected: false }, { id: 's1', name: 'Erdoğan Yeşil-HUAWEI', connected: true, sub: '9 ms · 50%' }] });
  assert.deepStrictEqual(t.map((x) => x.id), ['s1', 'pc', 'n2'], 'one tile per device; connected data wins; stale ones of a nearby/connected device vanish');
  assert.strictEqual(t[0].sub, '9 ms · 50%');
  assert.strictEqual(t.filter((x) => x.name.startsWith('Erdoğan')).length, 1);
}

// stale pairings: distinct ids with the same name collapse to one tile that forgets all of them; others stay
{
  const ps = [
    { id: 'x1', name: 'Old phone', os: 'android', state: 'waiting', connected: false },
    { id: 'x2', name: 'Old phone', os: 'android', state: 'waiting', connected: false },
    { id: 'x1', name: 'Old phone', os: 'android', state: 'waiting', connected: false },
    { id: 'y1', name: 'Old phone', os: 'win', state: 'waiting', connected: false },
    { id: 'z', name: 'Other', os: 'android', state: 'waiting', connected: false },
  ];
  const t = M.buildTiles({ peers: ps });
  assert.deepStrictEqual(t.map((x) => x.id), ['x1', 'y1', 'z']);
  assert.deepStrictEqual(t[0].forget, ['x1', 'x2']);
  assert.deepStrictEqual(t[2].forget, ['z']);
}

// two connected computers with one name stay two tiles (ids differ); ordering: connected, nearby, offline, via
{
  const ps = [
    { id: 'v', name: 'Far', os: 'win', state: 'via', via: ['A'], connected: false },
    { id: 'o', name: 'Off', os: 'win', state: 'waiting', connected: false },
    { id: 'c1', name: 'PC', os: 'win', state: 'connected', connected: true, selected: true },
    { id: 'c2', name: 'PC', os: 'win', state: 'connected', connected: true },
  ];
  const t = M.buildTiles({ peers: ps, phones: [{ id: 'n', name: 'Ph', connected: false }] });
  assert.deepStrictEqual(t.map((x) => x.id), ['c1', 'c2', 'n', 'o', 'v']);
  assert.deepStrictEqual(t.find((x) => x.id === 'c1').forget, []);
}

// nothing: empty; one device: one selected tile
assert.deepStrictEqual(M.buildTiles({}), []);
{
  const one = M.singlePeer({ id: 'x', name: 'Mac', os: 'mac' }, 'connected', 7);
  const t = M.buildTiles({ peers: one });
  assert.strictEqual(t.length, 1);
  assert.strictEqual(t[0].selected, true);
  assert.strictEqual(t[0].sub, '7 ms');
  assert.deepStrictEqual(M.singlePeer(null, 'connected'), []);
  const off = M.buildTiles({ peers: M.singlePeer({ id: 'x', name: 'Mac', os: 'mac' }, 'reconnecting') });
  assert.strictEqual(off[0].state, 'connecting');
  assert.strictEqual(off[0].selected, false);
}

// kinds and sections
assert.strictEqual(M.selectedKind(peers), 'phone');
assert.strictEqual(M.selectedKind(peers.map((x) => ({ ...x, selected: x.id === 'm' }))), 'computer');
assert.strictEqual(M.selectedKind(peers.map((x) => ({ ...x, selected: x.id === 'w' }))), 'none', 'selected but not connected');
assert.strictEqual(M.selectedKind([]), 'none');
for (const id of ['calls', 'messages', 'media', 'pfiles', 'mount', 'phone', 'mirror', 'papps']) {
  assert.ok(M.sectionVisible(id, 'phone'), id + ' for a phone');
  assert.ok(!M.sectionVisible(id, 'computer'), id + ' not for a computer');
}
for (const id of ['mac-pc', 'receive', 'apps', 'terminal']) {
  assert.ok(!M.sectionVisible(id, 'phone'), id + ' not for a phone');
  assert.ok(M.sectionVisible(id, 'computer'));
}
for (const id of ['overview', 'connection', 'general', 'about', 'files', 'cursor']) assert.ok(M.sectionVisible(id, 'phone') && M.sectionVisible(id, 'computer'), id + ' for both');
// Overview is the selected device's page; Connection is everyone's.
assert.ok(!M.isScoped('general') && !M.isScoped('connection') && M.isScoped('overview') && M.isScoped('files') && M.isScoped('calls'));

// first section / target section: a device's Overview first
const winIds = ['overview', 'connection', 'calls', 'messages', 'media', 'mac-pc', 'pc-mac', 'cursor', 'files', 'phone', 'general'];
assert.strictEqual(M.firstSection('phone', winIds), 'overview');
assert.strictEqual(M.firstSection('computer', winIds), 'overview');
assert.strictEqual(M.firstSection('computer', ['connection', 'receive', 'share']), 'receive', 'the Mac names it receive');
assert.strictEqual(M.firstSection('none', winIds), 'connection');
assert.strictEqual(M.targetSection('files', 'phone', winIds), 'files', 'stays when it exists for the new kind');
assert.strictEqual(M.targetSection('calls', 'computer', winIds), 'overview', 'phone-only section: the computer’s first');
assert.strictEqual(M.targetSection('terminal', 'phone', winIds), 'overview', 'not available: the phone’s first');
assert.strictEqual(M.targetSection('connection', 'phone', winIds), 'overview', 'global: the device’s first');
assert.strictEqual(M.targetSection('overview', 'computer', winIds), 'overview', 'a device’s Overview stays one');
assert.strictEqual(M.targetSection(null, 'computer', ['general']), 'general', 'last resort: whatever exists');


// an iPhone or iPad is a phone: its tile and its sections, not a computer's
assert.strictEqual(M.kindOf('ios'), 'phone');
assert.strictEqual(M.selectedKind([{ id: 'i', os: 'ios', connected: true, selected: true }]), 'phone');
{
  const t = M.buildTiles({ peers: [{ id: 'i', name: 'iPad', os: 'ios', state: 'connected', connected: true, selected: true }], phones: [{ id: 'i', name: 'iPad', os: 'ios', connected: true }] });
  assert.strictEqual(t.length, 1, 'one tile for the iPad');
  assert.strictEqual(t[0].kind, 'phone');
  assert.strictEqual(t[0].os, 'ios');
}

// an iPhone whose screen comes through a USB cable of the mesh: whichever tile stands for it opens it
{
  const cables = [{ id: 'i', name: 'iPhone' }];
  const off = M.buildTiles({ peers: [{ id: 'i', name: 'iPhone', os: 'ios', state: 'offline' }, { id: 'i2', name: 'iPhone', os: 'ios', state: 'via', via: ['Ryzen9'] }], cables });
  assert.strictEqual(off.length, 1, 'one tile');
  assert.strictEqual(off[0].cable, 'i', 'the offline tile (it was connected here once) opens the cable screen');
  const near = M.buildTiles({ phones: [{ id: 'ble', name: 'iPhone', os: 'ios' }], cables });
  assert.strictEqual(near[0].cable, 'i', 'a nearby one by its name');
  const none = M.buildTiles({ cables });
  assert.deepStrictEqual([none.length, none[0].cable, none[0].state], [1, 'i', 'via'], 'none: a tile of its own');
  const on = M.buildTiles({ peers: [{ id: 'i', name: 'iPhone', os: 'ios', state: 'connected', connected: true, selected: true }], cables });
  assert.strictEqual(on[0].cable, undefined, 'connected here: it selects');
}
// fold: offline devices only when expanded; connected, via and the selected one always
{
  const tiles = [{ id: 'a', state: 'connected' }, { id: 'b', state: 'offline' }, { id: 'c', state: 'via' }, { id: 'd', state: 'offline', selected: true }];
  const f = M.fold(tiles, false);
  assert.deepStrictEqual(f.shown.map((x) => x.id), ['a', 'c', 'd']);
  assert.strictEqual(f.hidden, 1);
  assert.strictEqual(M.fold(tiles, true).shown.length, 4);
  // nothing here: the three most recently connected
  const off = ['p', 'q', 'r', 's', 'u'].map((id) => ({ id, state: 'offline' }));
  const g = M.fold(off, false, { s: 50, q: 40, u: 30, p: 10 });
  assert.deepStrictEqual(g.shown.map((x) => x.id), ['q', 's', 'u']);
  assert.strictEqual(g.hidden, 2);
}

// near: a paired device that isn't around is away, however long its link keeps trying; one that is always shows
{
  const list = [
    { id: 'a', name: 'A', os: 'mac', state: 'reconnecting' }, { id: 'b', name: 'B', os: 'mac', state: 'connecting' },
    { id: 'c', name: 'C', os: 'win', state: 'waiting' }, { id: 'd', name: 'D', os: 'win', state: 'waiting' },
    { id: 'e', name: 'E', os: 'mac', state: 'identity_changed' }, { id: 'f', name: 'F', os: 'win', state: 'connected', connected: true },
    { id: 'g', name: 'G', os: 'win', state: 'via', via: ['F'] },
  ];
  const s = { peers: list, found: [{ id: 'b' }, { id: 'd' }], discovery: { on: true } };
  const by = (o) => Object.fromEntries(M.buildTiles(o).map((x) => [x.id, x]));
  const t = by({ peers: list, near: M.nearOf(s) });
  assert.deepStrictEqual(Object.values(t).map((x) => [x.id, x.state, x.away]).sort(), [['a', 'offline', true], ['b', 'connecting', false], ['c', 'offline', true], ['d', 'nearby', false],
    ['e', 'offline', false], ['f', 'connected', false], ['g', 'via', false]]);
  assert.deepStrictEqual([t.a.sub, t.a.forget, t.b.forget, t.d.forget, t.d.action], ['Away', ['a'], [], ['d'], 'none']);
  assert.deepStrictEqual(M.fold(Object.values(t), false).shown.map((x) => x.id).sort(), ['b', 'd', 'f', 'g']);
  assert.strictEqual(M.trying(s), true);
  assert.strictEqual(M.trying({ ...s, found: [] }), false, 'away: tried without saying so');
  // can't look (the port is taken, no Local Network permission): nothing is called away
  for (const discovery of [{ on: false }, { on: true, localNetwork: false }]) assert.strictEqual(M.nearOf({ ...s, discovery }), null);
  assert.strictEqual(M.trying({ ...s, found: [], discovery: { on: false } }), true);
  assert.strictEqual(by({ peers: list }).a.state, 'connecting', 'left out: as before');
}

console.log('sidebar-model: all passed');
