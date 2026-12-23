// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ctx.control's devices, connections, places, sharing, pointer lock and plugins (shared/plugin-control.js), on the three
// systems, one-to-one and in Multi-device, with the window's calls made up. Run with: node shared/test/plugin-control.js
'use strict';

const assert = require('assert');
const { PluginServices, SETTINGS } = require('../plugin-services.js');

const screen = { getAllDisplays: () => [{ id: 1, label: 'Dell', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }, { id: 2, label: 'LG', bounds: { x: 1920, y: 0, width: 1280, height: 720 }, scaleFactor: 2 }], getPrimaryDisplay: () => ({ id: 1 }) };

// What the window's calls were, and an app whose state they change.
function make({ system, mesh = false, state = {}, settings = {}, up = [], actions = {}, plugins }) {
  const calls = [];
  const wrap = (n, fn) => (...a) => { calls.push([n, ...a]); return fn ? fn(...a) : undefined; };
  const names = ['connectAgain', 'connectGuest', 'connectPhone', 'pairWith', 'disconnect', 'disconnectPhone', 'setActivePeer', 'selectPeer', 'setKvm', 'moveKvm', 'resetMap', 'setMapSkip', 'setLayoutCell', 'moveOnMap', 'setPcScreen', 'setPcScreenMode', 'setPcScreenTarget', 'setSharing', 'setDisplayMode', 'selectDisplay', 'setStreamTarget'];
  const acts = Object.fromEntries(names.map((n) => [n, wrap(n, actions[n])]));
  if (system !== 'mac') acts.getState = () => state;
  const net = { mesh, ids: () => up.map((x) => x.id), info: (id) => up.find((x) => x.id === id) || { name: '', os: '' }, on() {}, onUp() {}, onDown() {}, send() {} };
  const links = new Map();
  const S = new PluginServices({ system, net: () => net, log() {}, electron: { screen }, plugins,
    deps: () => ({ settings: { kvm: { speed: 1, pcSide: 'left' }, keys: { hotkey: 'AltRight' }, ...settings }, actions: acts, ...(system === 'mac' ? { state: () => state } : {}), ...(mesh ? { mesh: { links } } : {}) }) });
  return { c: S.v2('control', {}), calls, links, state };
}

(async () => {
  // ---- devices and connections, one-to-one ----
  const win = { paired: { macId: 'mac1', macName: 'Mac', os: 'mac', address: '10.0.0.2', token: 'SECRET' }, guests: [{ id: 'pc2', name: 'Two', os: 'win' }, { id: 'ph', name: 'Pixel', os: 'android' }], found: [{ id: 'pc2', name: 'Two', os: 'win' }, { id: 'new', name: 'New', os: 'linux' }] };
  {
    const { c, calls } = make({ system: 'win', state: win });
    const list = c.devices();
    assert.deepStrictEqual(list.map((d) => [d.id, d.paired, d.nearby, d.dial, d.phone]), [['mac1', true, false, true, false], ['pc2', true, true, false, false], ['ph', true, false, false, true], ['new', false, true, false, false]]);
    assert.ok(!/SECRET|10\.0/.test(JSON.stringify(list)), 'no token, no address');
    c.connect('mac1'); c.connect('pc2'); c.connect('ph');
    assert.deepStrictEqual(calls.filter((x) => x[0] !== 'getState'), [['connectAgain'], ['connectGuest', 'pc2'], ['connectPhone', 'ph']]);
    assert.throws(() => c.connect('new'), /Pair it/, 'never pairs');
    assert.throws(() => c.connect('nope'), /No such device/);
    assert.throws(() => c.connect('__proto__'), /No such device/);
  }
  {
    const { c, calls } = make({ system: 'linux', state: { ...win, found: [] }, up: [{ id: 'mac1', name: 'Mac', os: 'mac' }] });
    assert.strictEqual(c.connect('mac1'), true);
    assert.throws(() => c.connect('pc2'), /nearby/);
    c.disconnect('pc2');
    assert.deepStrictEqual(calls, [], 'what is so already asks nothing');
    c.disconnect('mac1');
    assert.deepStrictEqual(calls, [['disconnect']]);
  }
  {
    const { c, calls } = make({ system: 'mac', state: { paired: [{ id: 'pc', name: 'PC', os: 'win' }], guest: { hosts: [{ id: 'mac2', name: 'M2', os: 'mac' }] }, found: [{ id: 'pc', name: 'PC', os: 'win' }] } });
    c.connect('pc'); c.connect('mac2');
    assert.deepStrictEqual(calls, [['pairWith', 'pc'], ['connectAgain']]);
  }

  // ---- Multi-device: any device by its id, the selected one or not ----
  const peers = [{ id: 'a', name: 'A', os: 'win', connected: true, selected: true, role: 'guest', state: 'connected' }, { id: 'b', name: 'B', os: 'linux', connected: true, selected: false, role: 'host', state: 'connected' }, { id: 'c', name: 'C', os: 'mac', connected: false, role: 'guest', state: 'stopped' }, { id: 'd', name: 'D', os: 'win', connected: false, state: 'via', via: ['a'] }, { id: 'p', name: 'P', os: 'android', connected: true, selected: false, role: 'host', state: 'connected' }];
  for (const [system, pick] of [['win', 'setActivePeer'], ['linux', 'setActivePeer'], ['mac', 'selectPeer']]) {
    const mine = system === 'mac' ? peers.map((p) => ({ ...p, role: p.role === 'guest' ? 'host' : 'guest' })) : peers;
    const { c, calls, links } = make({ system, mesh: true, state: { peers: mine }, up: peers.filter((p) => p.connected) });
    const took = [];
    links.set('c', { connect: (x) => took.push(x) });
    c.connect('c');
    assert.deepStrictEqual(took, [true], `${system}: its own link`);
    assert.throws(() => c.connect('d'), /Pair it/, 'known through another one only');
    c.disconnect('a'); c.disconnect('b'); c.disconnect('p');
    assert.deepStrictEqual(calls, [['disconnect'], [pick, 'b'], ['disconnect'], [pick, 'p'], ['disconnectPhone']]);
  }

  // ---- the layout ----
  for (const [system, stored] of [['win', 'right'], ['linux', 'right'], ['mac', 'left']]) {
    const settings = { kvm: { pcSide: stored, along: 40 } };
    const { c, calls } = make({ system, settings, actions: { setKvm: (v) => Object.assign(settings.kvm, v) } });
    assert.deepStrictEqual(c.layout.get(), { side: 'left', along: 40 }, `${system}: where the other one is`);
    assert.ok((await c.layout.set({ side: 'top' })).ok);
    assert.strictEqual(c.layout.get().side, 'top');
    assert.ok((await c.layout.move({ side: 'left', along: 12.4 })).ok);
    assert.deepStrictEqual(calls.pop(), ['moveKvm', { side: 'left', along: 12 }]);
    assert.strictEqual((await c.layout.move({ side: 'up', along: 1 })).ok, false);
    assert.strictEqual(c.layout.map(), null);
  }
  for (const system of ['win', 'mac']) {
    const state = { layout: { rev: 1, cells: { me: { x: 0, y: 0 }, a: { x: 1, y: 0 } }, map: { arranged: true, skip: true, world: { a: { x: 9, y: 0 } }, monitors: [{ dev: 'a', id: '1', x: 9, y: 0, w: 10, h: 10 }] } } };
    const { c, calls } = make({ system, mesh: true, state, actions: { setLayoutCell: (id, x) => { if ((system === 'mac' ? id.x : x) < 5) state.layout.rev++; } } });
    assert.deepStrictEqual(await c.layout.move({ id: 'a', cell: { x: 0, y: 1 } }), { ok: true });
    assert.deepStrictEqual(calls.pop(), system === 'mac' ? ['setLayoutCell', { id: 'a', x: 0, y: 1 }] : ['setLayoutCell', 'a', 0, 1]);
    assert.match((await c.layout.move({ id: 'a', cell: { x: 9, y: 9 } })).why, /next to/);
    calls.length = 0;
    await c.layout.move({ id: 'a', x: 100, y: -5 }); await c.layout.move({ reset: true }); await c.layout.move({ skip: false });
    assert.deepStrictEqual(calls, [system === 'mac' ? ['moveOnMap', { id: 'a', x: 100, y: -5 }] : ['moveOnMap', 'a', 100, -5], ['resetMap'], ['setMapSkip', false]]);
    await c.layout.move({ id: 'a', x: 1, y: 2, snap: 0 });
    assert.deepStrictEqual(calls.pop(), system === 'mac' ? ['moveOnMap', { id: 'a', x: 1, y: 2, snap: 0 }] : ['moveOnMap', 'a', 1, 2, 0]);
    assert.strictEqual((await c.layout.move({ id: 'zz', x: 1, y: 1 })).ok, false);
    assert.deepStrictEqual(c.layout.map().monitors, [{ device: 'a', id: '1', x: 9, y: 0, width: 10, height: 10 }]);
  }

  // ---- settings: what each app keeps ----
  assert.ok(['keys.hotkey', 'kvm.scrollSpeed', 'kvm.shakeLevel', 'kvm.syncPads', 'kvm.ble', 'kvm.crossingModifier'].every((p) => SETTINGS.some((s) => s[0] === p)));
  for (const [system, max] of [['win', 3], ['linux', 3], ['mac', 4]]) assert.strictEqual(make({ system }).c.list().find((s) => s.path === 'kvm.speed').max, max);
  assert.deepStrictEqual(await make({ system: 'win' }).c.set('kvm.speed', 3.5), { ok: false, why: 'Not a value for it', value: 1 });

  // ---- monitors, the pointer lock ----
  {
    const { c, calls } = make({ system: 'win', up: [{ id: 'mac1', name: 'Mac', os: 'mac' }], state: { kvmState: { locked: true, map: { theirs: [{ id: 'x', x: 0, y: 0, w: 800, h: 600 }] } } } });
    assert.deepStrictEqual(c.monitors().map((m) => [m.device, m.id, m.width, m.primary]), [['', '1', 1920, true], ['', '2', 1280, false], ['mac1', 'x', 800, false]]);
    assert.strictEqual(c.kvm.locked(), true);
    assert.ok((await c.kvm.lock(false)).ok);
    assert.deepStrictEqual(calls.pop(), ['setKvm', { locked: false }]);
    assert.strictEqual((await make({ system: 'win' }).c.kvm.lock(true)).ok, false, 'nobody there to be locked from');
  }

  // ---- sharing this screen ----
  {
    const state = { pcScreen: { mode: 'off' } };
    const x = make({ system: 'win', state, up: [{ id: 'mac1', name: 'Mac', os: 'mac' }], actions: { setPcScreenMode: (m) => { state.pcScreen.mode = m; } } });
    assert.strictEqual(x.c.share.get().on, false);
    assert.ok((await x.c.share.start({ mode: 'mirror', monitor: '2' })).ok);
    assert.deepStrictEqual(x.calls, [['setPcScreen', { monitor: '2' }], ['setPcScreenMode', 'mirror']]);
    assert.strictEqual((await x.c.share.start({ monitor: '7' })).why, 'No such monitor');
    assert.strictEqual((await x.c.share.start({ mode: 'all' })).ok, false);
    assert.strictEqual((await x.c.share.stop()).value.on, false);
    assert.strictEqual((await make({ system: 'win', state }).c.share.start({})).why, 'No device is connected');
  }
  {
    const state = { pcScreen: { mode: 'off', targets: [{ id: 'a', name: 'A', mode: 'none' }, { id: 'b', name: 'B', mode: 'none' }] } };
    const x = make({ system: 'linux', mesh: true, state, up: peers.slice(0, 2), actions: { setPcScreenTarget: (id, o) => { state.pcScreen.targets.find((t) => t.id === id).mode = { extend: 'virtual', off: 'none' }[o.mode] || o.mode; return { ok: true }; } } });
    const r = await x.c.share.start({ mode: 'extend', device: 'b' });
    assert.deepStrictEqual([r.ok, r.value.targets.map((t) => t.mode)], [true, ['off', 'extend']]);
    assert.strictEqual((await x.c.share.stop()).value.on, false);
  }
  {
    const state = { sharing: { on: false }, displayMode: 'mirror', stream: { targets: [{ id: 'a', name: 'A', mode: 'default' }, { id: 'b', name: 'B', mode: 'default' }] } };
    const x = make({ system: 'mac', mesh: true, state, up: peers.slice(0, 2), actions: { setStreamTarget: ({ id, choice }) => { state.stream.targets.find((t) => t.id === id).mode = choice.mode; return { ok: true }; }, setSharing: (on) => { state.sharing.on = on; } } });
    const r = await x.c.share.start({ mode: 'extend', device: 'b' });
    assert.deepStrictEqual(r.value.targets.map((t) => [t.device, t.mode]), [['a', 'off'], ['b', 'extend']], 'only the one that was named');
  }

  // ---- the plugins ----
  {
    const did = [];
    const x = make({ system: 'win', plugins: () => ({ list: () => [{ id: 'p' }], set: (...a) => { did.push(a); return { ok: true }; } }) });
    assert.deepStrictEqual([x.c.plugins.list(), x.c.plugins.set('p', 1), did], [[{ id: 'p' }], { ok: true }, [['p', false]]]);
  }
  console.log('plugin-control: ok');
})().catch((e) => { console.error(e); process.exit(1); });
