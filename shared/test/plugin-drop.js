// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Drop as a plugin (shared/plugins/drop, Wave 4): two computers with the plugin and a TwinDesk without
// plugins (its own DropRoom on the bus, as before) in one room over a stand-in mesh; the devices from
// ctx.devices (connected, and every one the mesh knows); onUp for devices already there at attach; its
// folder and settings taken over; a module that was off staying off. Run: node shared/test/plugin-drop.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PluginHost } = require('../plugin-host.js');
const { DropRoom, T } = require('../plugins/drop/room.js');
const main = require('../plugins/drop/main.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drop-plugin-'));
const quiet = () => {};
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
// Only Drop, as shared/plugins/drop is laid out (it requires ../../protocol.js).
const BUNDLED = path.join(tmp, 'shared', 'plugins');
fs.cpSync(path.join(__dirname, '..', 'plugins', 'drop'), path.join(BUNDLED, 'drop'), { recursive: true });
fs.symlinkSync(path.join(__dirname, '..', 'protocol.js'), path.join(tmp, 'shared', 'protocol.js'));

function fakeMesh() {
  const nodes = new Map();
  const node = (id, osName) => {
    const n = { id, os: osName, handlers: new Map(), peer: new Map(), connected: new Set() };
    nodes.set(id, n);
    n.hub = {
      bus: {
        on: (t, fn) => { if (!n.handlers.has(t)) n.handlers.set(t, []); n.handlers.get(t).push(fn); },
        onPeer: (e, fn) => { if (!n.peer.has(e)) n.peer.set(e, []); n.peer.get(e).push(fn); },
        send: (to, m) => {
          if (!n.connected.has(to)) return false;
          const json = JSON.stringify(m);
          setImmediate(() => { for (const fn of nodes.get(to).handlers.get(m.t) || []) fn(JSON.parse(json), id); });
          return true;
        },
        connectedIds: () => [...n.connected],
      },
      peers: () => [...nodes.values()].filter((x) => x.id !== id).map((x) => ({ id: x.id, name: x.id.toUpperCase(), os: x.os, connected: n.connected.has(x.id), state: n.connected.has(x.id) ? 'connected' : 'waiting' })),
    };
    return n;
  };
  const connect = (a, b) => {
    a.connected.add(b.id); b.connected.add(a.id);
    for (const fn of a.peer.get('welcome') || []) fn(b.id);
    for (const fn of b.peer.get('welcome') || []) fn(a.id);
  };
  return { node, connect };
}

const notified = [];
const electron = {
  dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
  shell: { openPath: () => {}, showItemInFolder: () => {} },
  app: { getPath: () => tmp },
  BrowserWindow: { getAllWindows: () => [] },
};

function host(name, legacy) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  const h = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: BUNDLED, dataDir: dir, log: quiet, push: () => {},
    services: { electron, notify: (t, b) => notified.push([name, t, b]), id: () => name, name: () => name.toUpperCase(), legacy: () => legacy } });
  return h;
}

async function roomTest() {
  const net = fakeMesh();
  const a = net.node('aa', 'linux'), b = net.node('bb', 'win'), c = net.node('cc', 'mac'), far = net.node('ff', 'win');
  // A had Drop on, with its conversation in the app's folder (drop/), and B too.
  fs.mkdirSync(path.join(tmp, 'aa', 'drop'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'aa', 'drop', 'keep.txt'), 'old');
  const A = host('aa', { drop: { on: true, blocked: {} } });
  const B = host('bb', { drop: { on: true } });
  // C runs a TwinDesk without plugins: its own room on its bus, as every app had before.
  const C = new DropRoom({ selfId: 'cc', name: () => 'CC', os: 'mac', dir: path.join(tmp, 'cc'), settings: () => ({ drop: { on: true } }), save() {},
    neighbors: () => c.hub.bus.connectedIds(), send: (id, m) => c.hub.bus.send(id, m), isLeaf: () => false, members: () => [], onChange() {} });
  for (const t of Object.values(T)) c.hub.bus.on(t, (m, from) => C.heard(t, m, from));
  c.hub.bus.onPeer('welcome', (id) => C.up(id));

  net.connect(a, c); // A's links start before its plugins (the Mac's Multi-device main)
  A.start(); A.attach({ hub: a.hub });
  B.start(); B.attach({ hub: b.hub });
  net.connect(a, b);
  await tick(30);
  assert.ok(fs.existsSync(path.join(tmp, 'aa', 'plugin-data', 'drop', 'drop', 'keep.txt')), 'its folder moved into the plugin’s');
  const view = (h) => h.view().list.find((p) => p.id === 'drop');
  assert.ok(view(A).running, view(A).error);
  assert.strictEqual(A.view().state.drop.on, true, 'its switch taken from settings.drop');

  // A posts to everyone: B (plugin) and C (no plugins) get it.
  const r = await A.act({ do: 'call', id: 'drop', op: 'act', args: { do: 'send', text: 'hello room' } });
  assert.ok(r.ok, JSON.stringify(r));
  await tick(30);
  const vb = (await B.act({ do: 'call', id: 'drop', op: 'act', args: { do: 'view' } })).value;
  assert.ok(vb.items.some((x) => x.text === 'hello room'), 'B has it');
  assert.ok(C.view().items.some((x) => x.text === 'hello room'), 'a TwinDesk without plugins has it');
  assert.ok(notified.some(([who, , body]) => who === 'bb' && body === 'hello room'), 'a pop-up on B');
  // C answers: A and B hear it (B through A).
  C.post({ text: 'from C' });
  await tick(40);
  const va = (await A.act({ do: 'call', id: 'drop', op: 'act', args: { do: 'view' } })).value;
  assert.ok(va.items.some((x) => x.text === 'from C'));
  // Members: every device the mesh knows, the one not connected too.
  assert.ok(va.members.some((m) => m.id === 'ff' && m.online === false), 'a device the mesh knows, not connected');
  assert.ok(B.view().state.drop.unread > 0);
  void far;
  A.stopAll(); B.stopAll();
}

function migrateTest() {
  assert.deepStrictEqual(main.migrate({ modules: { off: ['drop'] } }, {}), { $enabled: false });
  const app = path.join(tmp, 'mig');
  const data = path.join(app, 'plugin-data', 'drop');
  fs.mkdirSync(data, { recursive: true });
  assert.deepStrictEqual(main.migrate({ drop: { on: true, blocked: { 'aaaaaaaa-1111-2222-3333-444444444444': 'Old PC', 'not an id!': 'x' } } }, { dataDir: () => data, appDir: app }), {});
  const kept = JSON.parse(fs.readFileSync(path.join(data, 'drop.json'), 'utf8'));
  assert.strictEqual(kept.on, true);
  assert.deepStrictEqual(Object.keys(kept.blocked), ['aaaaaaaa-1111-2222-3333-444444444444'], 'checked as settings.js did');
}

(async () => {
  await roomTest();
  migrateTest();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-drop: ok');
})().catch((e) => { console.error(e); process.exit(1); });
