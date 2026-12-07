// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The shared layout (windows/layout-sync.js, shared/layout.js) on real sockets: every node has a real
// Server, Pairing, LinkManager, Mesh, Hub and LayoutSync, paired with the real pairing protocol.
// Run with: node windows/test/layout-sync.test.js  (NODE_PATH and ELECTRON_OVERRIDE_DIST_PATH as in CI)
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { LocalApi } = require('../../../shared/localapi.js');
const { createMeshLayoutApi } = require('../../../shared/mesh-layout-api.js');
const P = require('../../../shared/protocol.js');
const L = require('../../../shared/layout.js');
const { Mesh } = require('../../../shared/mesh.js');
const { Server } = require('../server.js');
const { Pairing } = require('../hostpair.js');
const { LinkManager } = require('../links.js');
const { Hub } = require('../hub.js');
const LayoutSync = require('../layout-sync.js');
const { runTests } = require('./lib/run.js');
const { loadTestCert } = require('./lib/testcert.js');
const { close, waitFor, pair, memoryStorage } = require('./lib/mesh.js');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('BAD_TOKEN closes the forgotten link lane and prevents reconnect', async () => {
  const entry = { macId: 'host', macName: 'Host', address: '127.0.0.1', port: 1, fp: 'fixture', token: 'fixture' };
  let entries = [entry];
  const manager = new LinkManager({
    device: { id: 'guest', name: 'Guest' },
    storage: { read: () => entries, write: (_file, value) => { entries = value; } },
  });
  const [link] = manager.list();
  if (link.ilLane) { await link.ilLane._binding; link.ilLane.close(); } // the real lane, once its socket is bound
  let closes = 0;
  link.ilLane = { close: () => { closes++; } };
  const events = [];
  manager.on('remove', (id) => events.push(['remove', id]));
  manager.on('change', (changed) => events.push(['change', changed.status.state, changed.status.message]));
  link.mode = 'session';
  let socketCloses = 0;
  link.ws = { readyState: 1, close: () => { socketCloses++; } };
  const reconnect = setTimeout(() => assert.fail('forgotten link retried'), 1000);
  link.timers.reconnect = reconnect;
  try {
    link._onError({ code: P.E.BAD_TOKEN });
    assert.strictEqual(closes, 1, 'the dropped link closes its lane');
    assert.strictEqual(socketCloses, 1);
    assert.strictEqual(link.ws, null);
    assert.deepStrictEqual(manager.list(), []);
    assert.deepStrictEqual(entries, []);
    assert.deepStrictEqual(events, [
      ['remove', 'host'],
      ['change', 'not_paired', ''],
      ['change', 'not_paired', 'Your Mac forgot {me}. Pair again.'],
    ]);
    link._scheduleReconnect();
    assert.strictEqual(link.timers.reconnect, reconnect, 'no new reconnect timer');
    link.blocked = () => assert.fail('forgotten link attempted to connect');
    link._connect('session');
    link.destroy();
    assert.strictEqual(closes, 1, 'destroy is safe twice');
  } finally {
    link.destroy();
    manager.close();
  }
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A computer with the layout. Its settings.layout is kept in n.settings (as main.js keeps it).
// knownIds: default is the paired devices plus n.extra (a test can add ids without a link).
async function node(name) {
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
  const n = { name, id, port: server.port, server, pairing, links, mesh, hub, extra: [], changes: 0, saved: 0 };
  n.settings = { layout: null };
  n.ls = new LayoutSync({
    bus: hub.bus,
    mesh,
    selfId: id,
    storage: {
      get: () => n.settings.layout,
      set: (l) => { n.settings.layout = l; n.saved++; },
    },
    knownIds: () => [...hub.peers().map((p) => p.id), ...n.extra],
    onChange: () => { n.changes++; },
    myDisplays: () => n.disp || [],
    online: (x) => (n.offline || []).every((o) => o.id !== x),
  });
  return n;
}

async function world(names, pairs) {
  const N = {};
  for (const name of names) N[name] = await node(name);
  for (const [a, b] of pairs) await pair(N[a], N[b]);
  const up = (a, b) => { const s = a.hub.sessions.get(b.id); return !!s && s.connected; };
  await waitFor(() => pairs.every(([a, b]) => up(N[a], N[b]) && up(N[b], N[a])), 'every pair linked on both sides');
  return N;
}

const all = (N) => Object.values(N);
const closeAll = (N) => close(...all(N));
const full = (names) => {
  const out = [];
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) out.push([names[i], names[j]]);
  return out;
};

// The same view on every node (the arrangement the user sees).
const viewOf = (n) => JSON.stringify(n.ls.view());
const sameView = (N) => {
  const first = viewOf(all(N)[0]);
  return all(N).every((n) => viewOf(n) === first);
};
const sameStored = (N) => {
  const first = L.canonical(all(N)[0].ls.get());
  return all(N).every((n) => L.canonical(n.ls.get()) === first);
};
const fresh = (n) => n.ls.pool.stats().fresh;
const dups = (n) => n.ls.pool.stats().droppedDup;

test('an edit on A reaches B and C once, and every node shows the same view (3 computers)', async () => {
  const N = await world(['A', 'B', 'C'], full(['A', 'B', 'C']));
  try {
    const { A, B, C } = N;
    assert.strictEqual(A.ls.place(A.id, 0, 0), true);
    assert.strictEqual(A.ls.place(B.id, 1, 0), true);
    assert.strictEqual(A.ls.place(C.id, 2, 0), true);
    await waitFor(() => sameView(N) && sameStored(N) && B.ls.get().rev === 3, 'every node has the layout');
    assert.strictEqual(B.ls.get().by, A.id, 'the editing device is recorded');
    assert.deepStrictEqual(B.ls.view().cells[C.id], { x: 2, y: 0 });
    // Each edit arrived once at each of B and C, with no duplicate: nothing is relayed in a full mesh.
    assert.strictEqual(fresh(B), 3, 'B applied three items from A');
    assert.strictEqual(fresh(C), 3, 'C applied three items from A');
    assert.strictEqual(dups(B), 0);
    assert.strictEqual(dups(C), 0);
    assert.deepStrictEqual(B.ls.neighbors(), { left: A.id, right: C.id, top: null, bottom: null }, 'B: A on the left, C on the right');
    assert.deepStrictEqual(A.ls.neighbors(), { left: null, right: B.id, top: null, bottom: null });
    assert.strictEqual(C.ls.across('left'), B.id, 'C: left leads to B');
    assert.strictEqual(C.ls.across('right'), null);
    assert.ok(B.changes >= 1, 'B was told the layout changed');
  } finally {
    closeAll(N);
  }
});

test('an edit made on B is seen the same way everywhere: Windows leftmost, the Mac right of it, the phone right of the Mac', async () => {
  const N = await world(['A', 'B', 'C'], full(['A', 'B', 'C']));
  try {
    const { A, B, C } = N;
    B.ls.place(A.id, 0, 0);
    B.ls.place(B.id, 1, 0);
    B.ls.place(C.id, 2, 0);
    await waitFor(() => sameView(N) && sameStored(N), 'the same view everywhere');
    for (const n of [A, B, C]) {
      const v = n.ls.view().cells;
      assert.ok(v[A.id].x < v[B.id].x && v[B.id].x < v[C.id].x, `${n.name} sees A, B, C left to right`);
    }
  } finally {
    closeAll(N);
  }
});

test('a late joiner converges: it gets the stored layout when it connects', async () => {
  const N = await world(['A', 'B', 'C'], full(['A', 'B', 'C']));
  try {
    const { A, B, C } = N;
    A.ls.place(A.id, 0, 0);
    A.ls.place(B.id, 1, 0);
    A.ls.place(C.id, 2, 0);
    await waitFor(() => sameStored(N), 'the three have the layout');
    const D = await node('D');
    N.D = D; // closed with the others
    await pair(D, A); // D is paired with A, then with B and C
    await pair(D, B);
    await pair(D, C);
    await waitFor(() => [A, B, C].every((n) => n.hub.sessions.get(D.id) && n.hub.sessions.get(D.id).connected), 'D is connected to all');
    await waitFor(() => L.canonical(D.ls.get()) === L.canonical(A.ls.get()), 'D gets the stored layout');
    await waitFor(() => sameView(N), 'the same view on all four');
    assert.strictEqual(D.ls.get().rev, 3);
    assert.strictEqual(D.ls.neighbors(B.id).left, A.id, 'from D: B has A on its left');
    assert.strictEqual(D.ls.neighbors(B.id).right, C.id);
  } finally {
    closeAll(N);
  }
});

test('concurrent edits on two nodes at the same rev: one winner everywhere (the larger editor id)', async () => {
  const N = await world(['A', 'B', 'C'], full(['A', 'B', 'C']));
  try {
    const { A, B, C } = N;
    A.ls.place(A.id, 0, 0);
    A.ls.place(B.id, 1, 0);
    A.ls.place(C.id, 2, 0);
    await waitFor(() => sameStored(N) && A.ls.get().rev === 3, 'base layout');
    // Both edit at rev 4 before either one hears of the other.
    assert.strictEqual(A.ls.place(B.id, 0, 1), true);
    assert.strictEqual(C.ls.place(C.id, 1, -1), true); // above B (a device goes next to another one)
    assert.strictEqual(A.ls.get().rev, 4);
    assert.strictEqual(C.ls.get().rev, 4);
    const winner = [A, C].sort((x, y) => (x.id > y.id ? -1 : 1))[0];
    await waitFor(() => sameStored(N) && sameView(N), 'every node agrees');
    assert.strictEqual(B.ls.get().by, winner.id, 'the larger editor id wins at the same rev');
    assert.strictEqual(A.ls.get().by, winner.id);
    assert.strictEqual(C.ls.get().by, winner.id);
  } finally {
    closeAll(N);
  }
});

test('a partial mesh (A and C have no direct link) still converges, through B', async () => {
  // A-B and B-C are linked; A and C are paired (A and C know each other), but there is no link between them.
  const N = await world(['A', 'B', 'C'], [['A', 'B'], ['B', 'C']]);
  try {
    const { A, B, C } = N;
    A.extra = [C.id];
    C.extra = [A.id];
    A.ls.place(A.id, 0, 0);
    A.ls.place(B.id, 1, 0);
    A.ls.place(C.id, 2, 0);
    await waitFor(() => sameStored(N), 'C has the layout through B');
    assert.strictEqual(C.ls.get().rev, 3);
    assert.strictEqual(fresh(C), 3, 'C got each of the three edits once, through B');
    assert.strictEqual(dups(C), 0);
    assert.ok(B.ls.pool.stats().relayed >= 3, 'B relayed the items to C');
    const sA = A.hub.sessions.get(C.id);
    assert.ok(!sA || !sA.connected, 'there is no direct A-C link');
  } finally {
    closeAll(N);
  }
});

test('a chain A-B-C-D linked side by side only: A draws C (known through B) as blocked, and an edit on A keeps D, which only the others know', async () => {
  const N = await world(['A', 'B', 'C', 'D'], [['A', 'B'], ['B', 'C'], ['C', 'D']]);
  try {
    const { A, B, C, D } = N;
    for (const n of all(N)) {
      n.ls.knownIds = () => n.hub.peers({ indirect: true }).map((p) => p.id); // as main.js has it
      n.ls.canDrive = (id) => { const s = n.hub.sessions.get(id); return !!s && s.connected; };
    }
    await waitFor(() => A.ls.view().cells[C.id] && B.ls.view().cells[D.id], 'A knows C through B, B knows D through C');
    B.ls.place(A.id, 0, 0);
    B.ls.place(B.id, 1, 0);
    B.ls.place(C.id, 2, 0);
    B.ls.place(D.id, 3, 0);
    await waitFor(() => all(N).every((n) => n.ls.get() && n.ls.get().rev === 4), 'every node has the row');
    const r = A.ls.state().reach;
    assert.deepStrictEqual([r[A.id], r[B.id], r[C.id], r[D.id]], ['self', 'reached', 'blocked', undefined], 'two hops away, D is not known to A');
    assert.strictEqual(A.ls.across('right', B.id), C.id, "A sees what B's right edge leads to");
    assert.strictEqual(A.ls.place(A.id, 1, 1), true); // A moves under B
    await waitFor(() => all(N).every((n) => n.ls.get().rev === 5), 'the edit reaches every node');
    assert.ok(A.ls.get().cells[C.id] && A.ls.get().cells[D.id], "A's edit keeps C, and D that only the others know");
    assert.deepStrictEqual(D.ls.view().cells[D.id], { x: 3, y: 0 }, 'D is where it was');
  } finally {
    closeAll(N);
  }
});

test('a device that is forgotten leaves the view of the device that forgot it; the others keep it', async () => {
  const N = await world(['A', 'B', 'C'], full(['A', 'B', 'C']));
  try {
    const { A, B, C } = N;
    A.ls.place(A.id, 0, 0);
    A.ls.place(B.id, 1, 0);
    A.ls.place(C.id, 2, 0);
    await waitFor(() => sameStored(N), 'the layout everywhere');
    A.hub.forgetPeer(C.id);
    await waitFor(() => !A.ls.view().cells[C.id], 'C left A\'s view');
    assert.deepStrictEqual(A.ls.neighbors(), { left: null, right: B.id, top: null, bottom: null });
    assert.ok(B.ls.view().cells[C.id], 'B still has C');
    // A's own edit takes C off the stored layout too (a forgotten device still has its cell to remove).
    assert.strictEqual(A.ls.remove(C.id), true);
    assert.strictEqual(A.ls.get().cells[C.id], undefined);
    await waitFor(() => !B.ls.get().cells[C.id] && B.ls.get().rev === A.ls.get().rev, 'B takes the removal');
    assert.strictEqual(A.ls.remove(C.id), false, 'removing a device that is not there changes nothing');
    assert.strictEqual(A.ls.remove(crypto.randomUUID()), false);
  } finally {
    closeAll(N);
  }
});

test('a device that drops its link is still in the layout; when it is back the layout is unchanged', async () => {
  const N = await world(['A', 'B'], [['A', 'B']]);
  try {
    const { A, B } = N;
    A.ls.place(A.id, 0, 0);
    A.ls.place(B.id, 1, 0);
    await waitFor(() => sameStored(N), 'layout on both');
    const before = viewOf(A);
    A.links.get(B.id).ws.terminate();
    await waitFor(() => !A.hub.sessions.get(B.id).connected, 'B dropped on A');
    assert.strictEqual(viewOf(A), before, 'the view does not change while B is away');
    await waitFor(() => A.hub.sessions.get(B.id).connected && B.hub.sessions.get(A.id).connected, 'B is back', 20000);
    assert.strictEqual(viewOf(A), before);
    assert.strictEqual(A.ls.get().rev, 2, 'no edit was made by the drop');
  } finally {
    closeAll(N);
  }
});

test('garbage layouts from a device are ignored as a whole: the view and the stored layout do not change', async () => {
  const N = await world(['A', 'B'], [['A', 'B']]);
  try {
    const { A, B } = N;
    A.ls.place(A.id, 0, 0);
    A.ls.place(B.id, 1, 0);
    await waitFor(() => sameStored(N), 'the layout');
    const before = L.canonical(A.ls.get());
    const garbage = [
      undefined, null, 'layout', 42, [], {}, { rev: 'a', cells: {} },
      { rev: 0, cells: { [B.id]: { x: 9, y: 9 } } }, // rev 0 is never an edit
      { rev: -4, cells: { [B.id]: { x: 9, y: 9 } } },
      { rev: 7, cells: 'nope' },
      { rev: 7, cells: {} }, // no device at all
      { rev: 7, cells: { [B.id]: { x: 1.5, y: 0 } } }, // one bad cell makes the whole layout bad
      { rev: 7, cells: { [B.id]: { x: 'a', y: 0 } } },
      { rev: 7, cells: { [B.id]: null } },
      { rev: 7, cells: { [B.id]: { x: 1e9, y: 0 } } },
      { rev: 2 ** 41, cells: { [B.id]: { x: 1, y: 0 } } },
      { rev: 7, cells: { [B.id]: { x: 0, y: 0 }, [A.id]: { x: 0, y: 0 } } }, // two devices on one cell
    ];
    // Stamped as a mesh device stamps its items (origin B, its own sequence numbers), so they are fresh.
    garbage.forEach((g, i) => B.hub.bus.send(A.id, { t: 'layout', layout: g, o: B.id, s: 1000 + i, d: [], h: 0 }));
    await sleep(300);
    assert.strictEqual(L.canonical(A.ls.get()), before, 'A kept its layout');
    assert.deepStrictEqual(A.ls.view().cells[B.id], { x: 1, y: 0 });
    // A real edit of B still arrives after the garbage.
    assert.strictEqual(B.ls.place(B.id, 0, 1), true); // under A
    await waitFor(() => A.ls.view().cells[B.id] && A.ls.view().cells[B.id].y === 1, 'the next real edit arrives');
  } finally {
    closeAll(N);
  }
});

test('an older layout never replaces a newer one', async () => {
  const N = await world(['A', 'B'], [['A', 'B']]);
  try {
    const { A, B } = N;
    A.ls.place(A.id, 0, 0);
    A.ls.place(B.id, 1, 0);
    A.ls.place(B.id, 0, 1); // rev 3: B under A
    await waitFor(() => sameStored(N), 'rev 3 on both');
    B.hub.bus.send(A.id, { t: 'layout', layout: { rev: 2, by: A.id, cells: { [A.id]: { x: 5, y: 5 } } } });
    await sleep(200);
    assert.strictEqual(A.ls.get().rev, 3);
    assert.deepStrictEqual(A.ls.view().cells[B.id], { x: 0, y: 1 });
  } finally {
    closeAll(N);
  }
});

test('edits are refused for ids that are not in the mesh and for bad coordinates', async () => {
  const N = await world(['A', 'B'], [['A', 'B']]);
  try {
    const { A } = N;
    assert.strictEqual(A.ls.place(crypto.randomUUID(), 0, 0), false, 'an unknown device');
    assert.strictEqual(A.ls.place(A.id, 0.5, 0), false, 'not an integer');
    assert.strictEqual(A.ls.place(A.id, 1000, 0), false, 'out of range');
    assert.strictEqual(A.ls.place('', 0, 0), false);
    assert.strictEqual(A.ls.get(), null, 'nothing stored');
    assert.strictEqual(A.saved, 0);
  } finally {
    closeAll(N);
  }
});

test('settings from before the layout: kvm edges become a layout once; a stored layout is kept', async () => {
  const X = await node('X');
  const otherId = crypto.randomUUID();
  try {
    const mk = (storage, legacyEdges) => new LayoutSync({
      bus: X.hub.bus,
      mesh: X.mesh,
      selfId: X.id,
      storage,
      knownIds: () => [otherId],
      legacyEdges,
      onChange: () => {},
    });
    const store = { v: null, saved: 0 };
    const ls = mk({ get: () => store.v, set: (l) => { store.v = l; store.saved++; } }, () => ({ left: null, right: otherId, top: null, bottom: null }));
    assert.deepStrictEqual(ls.view().cells[otherId], { x: 1, y: 0 }, 'the other device is on the right, as the edge said');
    assert.strictEqual(ls.neighbors().right, otherId);
    assert.strictEqual(store.saved, 1, 'stored once');
    assert.strictEqual(store.v.rev, 1);

    const again = mk({ get: () => store.v, set: () => { store.saved++; } }, () => ({ left: otherId, right: null, top: null, bottom: null }));
    assert.strictEqual(again.neighbors().right, otherId, 'the stored layout wins over the old edges');
    assert.strictEqual(store.saved, 1);

    // No edges at all: nothing is stored (the first edit or a peer's layout sets it).
    const empty = { v: null, saved: 0 };
    const none = mk({ get: () => empty.v, set: (l) => { empty.v = l; empty.saved++; } }, () => ({ left: null, right: null, top: null, bottom: null }));
    assert.strictEqual(empty.saved, 0);
    assert.strictEqual(none.get(), null);
  } finally {
    close(X);
  }
});

test('the same arrangement on five computers, a full mesh: each edit arrives once everywhere', async () => {
  const names = ['A', 'B', 'C', 'D', 'E'];
  const N = await world(names, full(names));
  try {
    const A = N.A;
    names.forEach((x, i) => A.ls.place(N[x].id, i, 0));
    await waitFor(() => sameStored(N) && sameView(N), 'five nodes agree');
    for (const x of names.slice(1)) {
      assert.strictEqual(fresh(N[x]), 5, `${x} applied five items`);
      assert.strictEqual(dups(N[x]), 0, `${x} dropped no duplicate`);
    }
    assert.deepStrictEqual(N.C.ls.neighbors(), { left: N.B.id, right: N.D.id, top: null, bottom: null });
    assert.strictEqual(N.E.ls.across('left'), N.D.id);
  } finally {
    closeAll(N);
  }
});

test('POST /v1/layout over LocalApi updates the mesh live (no restart)', async () => {
  const N = await world(['A', 'B'], [['A', 'B']]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-layout-api-'));
  try {
    const { A, B } = N;
    A.ls.place(A.id, 0, 0);
    A.ls.place(B.id, 1, 0);
    await waitFor(() => sameStored(N), 'initial layout');
    const rev0 = A.ls.layout.rev;
    const consent = { get: () => true, set: () => true };
    const api = new LocalApi({
      dir,
      actions: {
        status: () => ({ connected: true, device: B.name }),
        send: () => null,
        clipboard: () => {},
        layout: createMeshLayoutApi({
          layoutSync: () => A.ls,
          consent: () => consent,
          hub: A.hub,
          syncAction: () => {},
          selfId: A.id,
          knownIds: () => [A.id, B.id],
        }),
      },
    });
    await api.start();
    const info = JSON.parse(fs.readFileSync(api.file, 'utf8'));
    const req = (method, route, body) => new Promise((resolve, reject) => {
      const data = body ? Buffer.from(JSON.stringify(body)) : null;
      const r = http.request({
        host: '127.0.0.1', port: api.port, path: route, method,
        headers: {
          authorization: `Bearer ${info.key}`,
          host: `127.0.0.1:${api.port}`,
          ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}),
        },
      }, (res) => {
        let s = '';
        res.on('data', (c) => { s += c; });
        res.on('end', () => resolve({ code: res.statusCode, body: s ? JSON.parse(s) : null }));
      });
      r.on('error', reject);
      if (data) r.write(data);
      r.end();
    });
    assert.strictEqual((await req('GET', '/v1/layout')).body.rev, rev0);
    const posted = await req('POST', '/v1/layout', { cells: [{ id: A.id, x: 0, y: 0 }, { id: B.id, x: 0, y: 1 }] });
    assert.strictEqual(posted.code, 200);
    assert.ok(posted.body.rev > rev0);
    await waitFor(() => B.ls.view().cells[B.id].y === 1, 'peer layout after POST');
    await api.stop();
  } finally {
    closeAll(N);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('setCells applies a bulk edit and syncs across the mesh (Local API path)', async () => {
  const N = await world(['A', 'B', 'C'], full(['A', 'B', 'C']));
  try {
    const { A, B } = N;
    A.ls.place(A.id, 0, 0);
    A.ls.place(B.id, 1, 0);
    A.ls.place(N.C.id, 2, 0);
    await waitFor(() => sameStored(N), 'initial line');
    const rev0 = A.ls.layout.rev;
    const r = A.ls.setCells({ [A.id]: { x: 0, y: 0 }, [B.id]: { x: 0, y: 1 }, [N.C.id]: { x: 1, y: 0 } });
    assert.strictEqual(r.ok, true);
    assert.ok(A.ls.layout.rev > rev0);
    await waitFor(() => sameStored(N) && B.ls.view().cells[B.id].y === 1, 'bulk move on every node');
  } finally {
    closeAll(N);
  }
});

test('importIfNewer adopts a newer stored layout and publishes to peers', async () => {
  const N = await world(['A', 'B'], full(['A', 'B']));
  try {
    const { A, B } = N;
    A.ls.place(A.id, 0, 0);
    A.ls.place(B.id, 1, 0);
    await waitFor(() => sameStored(N), 'paired');
    const external = { ...A.ls.get(), rev: A.ls.layout.rev + 5, by: B.id, cells: { [A.id]: { x: 0, y: 1 }, [B.id]: { x: 0, y: 0 } } };
    assert.strictEqual(A.ls.importIfNewer(external), true);
    await waitFor(() => B.ls.layout.rev === external.rev, 'peer got the external layout');
    assert.strictEqual(A.ls.importIfNewer({ ...external, rev: external.rev - 1 }), false, 'older rev ignored');
  } finally {
    closeAll(N);
  }
});

test('the monitor map (#225): every device gets the others\' monitors, an arrangement syncs, crossings follow it and pass an offline device', async () => {
  const N = await world(['A', 'B', 'C'], full(['A', 'B', 'C']));
  try {
    const { A, B, C } = N;
    A.disp = [{ id: '1', x: 0, y: 0, w: 1920, h: 1080 }, { id: '2', x: 1920, y: 0, w: 1920, h: 1080 }];
    B.disp = [{ id: '1', x: 0, y: 0, w: 1440, h: 900 }];
    C.disp = [{ id: '1', x: 0, y: 0, w: 1000, h: 800 }];
    for (const n of [A, B, C]) n.ls.displaysChanged();
    await waitFor(() => [A, B, C].every((n) => Object.keys(n.ls.displays).length === 2), 'everyone has the others\' monitors');
    assert.strictEqual(B.ls.allDisplays()[A.id].length, 2);
    // B above A's second monitor, C at A's right.
    const r = L.arrange(A.ls.view(), { [A.id]: { x: 0, y: 0 }, [B.id]: { x: 1920, y: -900 }, [C.id]: { x: 3840, y: 0 } }, A.id);
    A.ls._commit(r.layout);
    const at = A.ls.move(B.id, 1920 + 200, -880);
    assert.deepStrictEqual(at, { x: 2160, y: -900 }, 'dropped near: touching, centred over the second monitor (snap)');
    await waitFor(() => sameStored(N), 'the arrangement everywhere');
    assert.ok(B.ls.get().world, 'world kept in the stored layout');
    // A's top: only over its second monitor; its right: C.
    const e = A.ls.edgeConfig();
    assert.deepStrictEqual(e.sides, ['right', 'top']);
    assert.match(e.zones, /^right:0\.0000-0\.7407,top:0\.5625-0\.9375$/);
    assert.strictEqual(A.ls.cross('top', 0.75).to, B.id);
    assert.strictEqual(C.ls.cross('left', 0.5).to, A.id, 'computed the same on C');
    const back = B.ls.cross('bottom', 0.5);
    assert.strictEqual(back.to, A.id);
    assert.ok(Math.abs(back.offset - (2160 + 720) / 3840) < 0.001);
    // Only what the caller allows: a paused device is left out.
    assert.deepStrictEqual(A.ls.edgeConfig((dev) => dev !== C.id).sides, ['top']);
    // C offline: B's right… nothing; A's right edge has nothing beyond C either.
    A.offline = [C];
    assert.strictEqual(A.ls.cross('right', 0.5), null);
    assert.ok(A.ls.state().map.monitors.length === 4 && A.ls.state().map.online[C.id] === false);
    A.offline = [];
    assert.ok(A.ls.resetWorld());
    await waitFor(() => sameStored(N) && !C.ls.get().world, 'back to the grid everywhere');
  } finally {
    closeAll(N);
  }
});

runTests(tests);
