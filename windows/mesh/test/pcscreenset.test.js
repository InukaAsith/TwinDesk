// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Share screen to several devices: every connected device gets a PcScreen of its own on a link scoped to
// it (hub.scoped); the stream table enforces one virtual display. The PcScreen here is a fake.
// Run with: node windows/test/pcscreenset.test.js  (NODE_PATH as in CI)
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const P = require('../../../shared/protocol.js');
const { Mesh } = require('../../../shared/mesh.js');
const { Server } = require('../server.js');
const { Pairing } = require('../hostpair.js');
const { LinkManager } = require('../links.js');
const { Hub } = require('../hub.js');
const { PcScreenSet } = require('../../../shared/pcscreen-set.js');
const { runTests } = require('./lib/run.js');
const { loadTestCert } = require('./lib/testcert.js');
const { close, waitFor, pairPhone, helloPhone, memoryStorage } = require('./lib/mesh.js');

const T = P.T;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

async function hubNode(name) {
  const cert = loadTestCert();
  const id = crypto.randomUUID();
  const server = new Server({ pfx: cert.pfx, passphrase: cert.passphrase, port: 0 });
  await new Promise((resolve) => server.once('listening', resolve));
  const storage = memoryStorage();
  const pairing = new Pairing(server, { id, name, fp: cert.fp }, { storage });
  const links = new LinkManager({ device: { id, name }, storage, hostPairing: pairing });
  links.bindServer(server);
  const mesh = new Mesh({ selfId: id });
  const hub = new Hub({ device: { id, name }, links, server, pairing, mesh });
  return { name, id, port: server.port, fp: cert.fp, server, pairing, links, mesh, hub };
}

// This PC: the main display and two to its left (x = -1920), as the OS reports them.
const MODEL = () => [
  { id: '1', name: 'Main', x: 0, y: 0, w: 2560, h: 1440, scale: 1, primary: true },
  { id: '2', name: 'Left', x: -1920, y: 0, w: 1920, h: 1080, scale: 1, primary: false },
  { id: '3', name: 'Far left', x: -3840, y: 0, w: 1920, h: 1080, scale: 1, primary: false },
];

function fakePc(log) {
  return (link, extendFree) => {
    const pc = {
      mode: 'off', monitorId: null, busy: false, status: { status: 'off', error: '' }, welcomed: 0, got: [],
      welcome() { pc.welcomed++; },
      async setMode(m) {
        if (m === 'extend' && !extendFree()) { pc.status.error = 'taken'; return; }
        pc.mode = m;
      },
      applyInput() {}, apply() { log.push('apply'); }, sizeExtend() {}, sendState() {}, shutdown() {},
      _extendSize: () => [1920, 1080],
      view: () => ({ mode: pc.mode }),
    };
    link.on(T.SCREEN_POLICY, (m) => pc.got.push(m));
    return pc;
  };
}

test('one unit per device, each on its own scoped link', async () => {
  const A = await hubNode('A');
  const clients = [];
  try {
    const log = [];
    const set = new PcScreenSet({ hub: A.hub, make: fakePc(log), model: MODEL });
    assert.strictEqual(set.all.length, 1, 'one waits before any device');
    assert.ok(set.view().displays.length === 3, 'the display model is in the view');

    const p1 = await pairPhone(A, { name: 'One' });
    const p2 = await pairPhone(A, { name: 'Two' });
    clients.push(p1.client, p2.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'device one has its unit');
    await helloPhone(p2.client, { id: p2.id, name: 'Two', token: p2.token });
    await waitFor(() => set.byId.has(p2.id), 'device two has its unit');
    assert.strictEqual(set.all.length, 2);
    assert.strictEqual(set.first, set.byId.get(p1.id), 'the first device took the waiting unit');
    assert.strictEqual(set.byId.get(p2.id).welcomed, 1);

    // what a device sends reaches only its own unit
    p2.client.send({ t: T.SCREEN_POLICY, accept: true });
    await waitFor(() => set.byId.get(p2.id).got.length === 1, 'unit two heard it');
    assert.strictEqual(set.byId.get(p1.id).got.length, 0, 'unit one did not');

    const detailReceived = [];
    const scoped = set.byId.get(p2.id).link;
    scoped.on('rtc.detail', (m, ws) => detailReceived.push({m, ws}));
    p2.client.send({ t: 'rtc.detail', session: 9, height: 1440 });
    await waitFor(() => detailReceived.length === 1, 'unit two received detail with its socket');
    assert.strictEqual(detailReceived[0].ws, A.hub.sessions.get(p2.id).ctx.ws);
    assert.strictEqual(detailReceived[0].ws, scoped.outbound());

    // the scoped link sends to its device only
    const heard = [];
    p1.client.on && p1.client.on('message', (m) => heard.push(m));
    assert.strictEqual(set.byId.get(p2.id).link.send({ t: T.SCREEN_STATE, on: false }), true);

    // targets: each its own choice; one virtual display
    assert.strictEqual((await set.setTarget(p1.id, { mode: 'mirror', displayId: '2' })).ok, true);
    assert.strictEqual(set.byId.get(p1.id).mode, 'mirror');
    assert.strictEqual(set.byId.get(p1.id).monitorId, '2');
    assert.strictEqual((await set.setTarget(p2.id, { mode: 'extend' })).ok, true);
    assert.strictEqual(set.byId.get(p2.id).mode, 'extend');
    const r = await set.setTarget(p1.id, { mode: 'extend' });
    assert.strictEqual(r.ok, false, 'the virtual display is taken');
    assert.strictEqual(r.error, 'virtual-limit');
    assert.strictEqual(set.byId.get(p1.id).mode, 'mirror', 'and the target kept what it had');
    assert.strictEqual((await set.setTarget(p1.id, { mode: 'mirror', displayId: '99' })).ok, false, 'unknown display');
    const v = set.view();
    assert.deepStrictEqual(v.targets.map((t) => t.mode).sort(), ['extend', 'mirror']);

    // the single-peer API follows the selection
    A.hub.select(p2.id);
    assert.strictEqual(set.active, set.byId.get(p2.id));
    await set.setMode('off');
    assert.strictEqual(set.byId.get(p2.id).mode, 'off');
    assert.strictEqual(set.byId.get(p1.id).mode, 'mirror', 'the other target is untouched');

    // #256: the tray's and the Mode's target is the device being shared to, else the one watching, not the
    // selection (it follows the pointer's last crossing).
    await set.setTarget(p1.id, { mode: 'off' });
    A.hub.select(p1.id); // the pointer visited One last
    set.byId.get(p2.id).mac = { accept: true, told: true }; // Two's Monitor 2 is open
    assert.strictEqual(set.active, set.byId.get(p2.id), 'the device watching');
    await set.setMode('extend');
    assert.strictEqual(set.byId.get(p2.id).mode, 'extend', 'Extend went to the device watching');
    assert.strictEqual(set.byId.get(p1.id).mode, 'off', 'not to the selected one');
    set.byId.get(p2.id).mac = { accept: false, told: true };
    assert.strictEqual(set.active, set.byId.get(p2.id), 'still sharing to it: Off from the tray turns that off');
    await set.setMode('off');
    assert.strictEqual(set.active, set.byId.get(p1.id), 'nothing shared or watched: the selected device');
    set.byId.get(p1.id).mac = { accept: true, told: true };
    set.byId.get(p2.id).mac = { accept: true, told: true };
    assert.strictEqual(set.active, set.byId.get(p1.id), 'both watching: the selected one');

    // More screens to one device (shared/screen-ch.js): only when its viewer takes them and stream 0 shares.
    const one = set.byId.get(p1.id);
    await set.setTarget(p1.id, { mode: 'mirror', displayId: '1' });
    assert.strictEqual((await set.setTarget(p1.id, { add: true, mode: 'mirror', displayId: '3' })).error, 'multi', 'an older viewer: no extra stream');
    one.mac = { accept: true, told: true, multi: true };
    const before = set.all.length;
    const r1 = await set.setTarget(p1.id, { add: true, mode: 'mirror', displayId: '3', place: 'm2' });
    assert.deepStrictEqual([r1.ok, r1.ch], [true, 1]);
    const extra = set.extras.get(p1.id).get(1);
    assert.strictEqual(set.all.length, before + 1);
    assert.deepStrictEqual([extra.mode, extra.monitorId, extra.place, extra.link.ch, extra.welcomed], ['mirror', '3', 'm2', 1, 1]);
    assert.strictEqual(one.mode, 'mirror', 'stream 0 untouched');
    assert.strictEqual(one.monitorId, '1');
    // what the device sends with ch 1 reaches the extra stream only; without ch, stream 0 only
    const n0 = one.got.length;
    p1.client.send({ t: T.SCREEN_POLICY, accept: true, ch: 1 });
    await waitFor(() => extra.got.length === 1, 'the extra stream heard ch 1');
    p1.client.send({ t: T.SCREEN_POLICY, accept: true });
    await waitFor(() => one.got.length === n0 + 1, 'stream 0 heard its own');
    assert.strictEqual(extra.got.length, 1, 'and the extra one did not');
    assert.strictEqual(one.got.length, n0 + 1, 'stream 0 did not hear ch 1');
    assert.deepStrictEqual(set.view().targets.find((x) => x.id === p1.id).more.map((x) => [x.ch, x.monitor, x.place]), [[1, '3', 'm2']]);
    // moved to another monitor, then off; made again it's the same unit
    await set.setTarget(p1.id, { ch: 1, mode: 'mirror', displayId: '3', place: 'm1' });
    assert.strictEqual(extra.place, 'm1');
    await set.setTarget(p1.id, { ch: 1, mode: 'off' });
    assert.strictEqual(extra.mode, 'off');
    assert.deepStrictEqual(set.view().targets.find((x) => x.id === p1.id).more, []);
    await set.setTarget(p1.id, { add: true, mode: 'mirror', displayId: '2' });
    assert.strictEqual(set.extras.get(p1.id).get(1), extra, 'reused');
    assert.strictEqual(set.all.length, before + 1);
    assert.strictEqual((await set.setTarget(p1.id, { add: true, mode: 'mirror', displayId: '99' })).error, 'display');

    // one leaves: its choice is dropped, the other stays
    p2.client.close();
    await waitFor(() => !A.hub.sessions.get(p2.id).connected, 'device two is gone');
    assert.ok(!set.table[p2.id]);
    assert.strictEqual(set.view().targets.length, 1);
  } finally {
    for (const c of clients) { try { c.close(); } catch (_) { /* already */ } }
    close(A);
  }
});

runTests(tests);
