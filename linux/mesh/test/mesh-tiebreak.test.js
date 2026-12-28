// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Two computers that hold each other as hosts (each dials the other): exactly one link, the
// smaller device id dials, the larger one waits INBOUND_WAIT_MS before dialling itself.
'use strict';

const assert = require('assert');
const P = require('../../../shared/protocol.js');
const { runTests } = require('./lib/run.js');
const { node, close, waitFor, pair, linked, socketCount } = require('./lib/mesh.js');

const LO = 'aaaaaaaa-0000-4000-8000-000000000001'; // smaller id
const HI = 'bbbbbbbb-0000-4000-8000-000000000002'; // larger id

// Both pairings: LO dials HI, then HI dials LO. Each now holds the other as a host.
async function mutual(opts = {}) {
  const lo = await node('lo', { deviceId: LO, ...opts });
  const hi = await node('hi', { deviceId: HI, ...opts });
  await pair(lo, hi);
  await pair(hi, lo);
  return { lo, hi };
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('two computers holding each other end with exactly one link', async () => {
  const { lo, hi } = await mutual();
  try {
    await waitFor(() => linked(lo, hi), 'the mutual pair to link');
    await new Promise((r) => setTimeout(r, 6000)); // longer than the wait: nothing doubles up
    assert.strictEqual(socketCount(lo, hi), 1, 'exactly one socket between them');
    assert.ok(linked(lo, hi), 'and it is up');
  } finally {
    close(lo, hi);
  }
});

test('when the one link drops, the smaller id dials and the larger one does not add a second socket', async () => {
  const { lo, hi } = await mutual();
  try {
    await waitFor(() => linked(lo, hi) && socketCount(lo, hi) === 1, 'one link');
    // Whichever side holds the socket, drop it. Then the smaller id must be the one to dial.
    const holder = hi.links.get(LO).authed ? hi : lo;
    holder.links.get(holder === hi ? LO : HI).ws.terminate();
    await waitFor(() => !linked(lo, hi), 'the link to go down');
    await waitFor(() => linked(lo, hi), 'the link to come back', 9000);
    await new Promise((r) => setTimeout(r, 5000));
    assert.strictEqual(socketCount(lo, hi), 1, 'one socket after the reconnect, too');
    assert.ok(lo.links.get(HI).authed, 'the smaller id dialled (its link is the one up)');
    assert.strictEqual(hi.links.get(LO).authed, false, 'the larger id did not dial a second socket');
  } finally {
    close(lo, hi);
  }
});

test('the larger id waits INBOUND_WAIT_MS and then dials itself when the smaller one does not dial', async () => {
  const { lo, hi } = await mutual();
  try {
    await waitFor(() => linked(lo, hi), 'the mutual pair to link');
    // lo stops dialling for good and drops the socket hi dialled (its server still answers):
    // hi has to wait, then dial by itself.
    lo.links.close();
    const t0 = Date.now();
    lo.server.clients.get(HI).ws.terminate();
    await waitFor(() => !linked(lo, hi), 'the link to go down');
    await waitFor(() => hi.links.get(LO).authed, 'hi to dial lo', 15000);
    const waited = Date.now() - t0;
    assert.ok(waited >= P.INBOUND_WAIT_MS - 700, `hi waited ${waited} ms, expected about ${P.INBOUND_WAIT_MS} ms`);
    assert.strictEqual(socketCount(lo, hi), 1, 'one socket, dialled by hi');
  } finally {
    close(lo, hi);
  }
});

// One link, and the socket it took the place of is gone on both sides: for a moment after pairing both ways a side
// has the two, and a Disconnect then would go to the one that is closing.
const oneLink = (lo, hi) => linked(lo, hi) && socketCount(lo, hi) === 1
  && [lo.sessions.get(HI), hi.sessions.get(LO)].every((s) => !(s.hostUp && s.linkUp));

// Disconnect as the apps do it: a guest we host is let go, a host we dialled is left.
function disconnect(from, to) {
  const s = from.sessions.get(to.id);
  if (s.hostUp) from.server.release(s.ctx);
  else from.links.get(to.id).disconnect();
}

for (const side of ['the side that dialled', 'the side that was dialled']) {
  test(`Disconnect on ${side} holds until Connect`, async () => {
    const { lo, hi } = await mutual({ inboundWaitMs: 300 });
    try {
      await waitFor(() => oneLink(lo, hi), 'one link');
      const dialler = lo.links.get(HI).authed ? lo : hi;
      const by = (dialler === lo) === (side === 'the side that dialled') ? lo : hi;
      const other = by === lo ? hi : lo;
      disconnect(by, other);
      await waitFor(() => !linked(lo, hi), 'the link to go down');
      await new Promise((r) => setTimeout(r, 2500));
      assert.strictEqual(socketCount(lo, hi), 0, 'nobody dialled again');
      assert.strictEqual(by.links.get(other.id).status.state, 'stopped');
      by.links.get(other.id).connect();
      await waitFor(() => linked(lo, hi), 'Connect to link them again');
      const holder = lo.links.get(HI).authed ? lo : hi;
      holder.links.get(holder === lo ? HI : LO).ws.terminate();
      await waitFor(() => !linked(lo, hi), 'the link to drop');
      await waitFor(() => linked(lo, hi), 'a dropped link to come back by itself');
    } finally {
      close(lo, hi);
    }
  });
}

test('a computer that went to sleep is dialled again once it wakes', async () => {
  const { lo, hi } = await mutual({ inboundWaitMs: 300 });
  try {
    await waitFor(() => linked(lo, hi) && socketCount(lo, hi) === 1, 'one link');
    const host = lo.links.get(HI).authed ? hi : lo;
    host.server.sleep(true);
    await waitFor(() => !linked(lo, hi), 'the link to go down');
    host.server.sleep(false);
    await waitFor(() => linked(lo, hi), 'the link to come back');
  } finally {
    close(lo, hi);
  }
});

test('Connect to a computer that is already connected to us, its socket closing late: we dial it', async () => {
  const { lo, hi } = await mutual({ inboundWaitMs: 300 });
  try {
    await waitFor(() => oneLink(lo, hi), 'one link');
    const dialler = lo.links.get(HI).authed ? lo : hi;
    const host = dialler === lo ? hi : lo;
    const ctx = host.server.clients.get(dialler.id);
    ctx.ws.close = () => {};
    host.server.release(ctx);
    await new Promise((r) => setTimeout(r, 800));
    host.links.get(dialler.id).connect(true);
    await waitFor(() => host.links.get(dialler.id).authed, 'the host to dial');
    assert.strictEqual(socketCount(lo, hi), 1, 'one socket');
  } finally {
    close(lo, hi);
  }
});

for (const by of ['dialler', 'host']) {
  for (const again of ['dialler', 'host']) {
    for (const slow of [false, true]) {
      test(`Disconnect by the ${by}, then Connect by the ${again}${slow ? ', the old socket closing late' : ''}: linked`, async () => {
        const { lo, hi } = await mutual({ inboundWaitMs: 300 });
        try {
          await waitFor(() => oneLink(lo, hi), 'one link');
          const dialler = lo.links.get(HI).authed ? lo : hi;
          const n = { dialler, host: dialler === lo ? hi : lo };
          const ctx = n.host.server.clients.get(dialler.id);
          const ws = by === 'host' ? ctx.ws : dialler.links.get(n.host.id).ws;
          if (slow) ws.close = () => setTimeout(() => ws.terminate(), 1000);
          disconnect(n[by], n[by === 'host' ? 'dialler' : 'host']);
          const link = n[again].links.get(n[again === 'host' ? 'dialler' : 'host'].id);
          await waitFor(() => link.status.state === 'stopped', 'the link to stop');
          link.connect(true);
          await new Promise((r) => setTimeout(r, 1500));
          await waitFor(() => linked(lo, hi), 'Connect to link them');
          assert.strictEqual(socketCount(lo, hi), 1, 'one socket');
          n.host.server.emit('parted', ctx);
          assert.strictEqual(lo.links.get(HI).stopped, null);
          assert.strictEqual(hi.links.get(LO).stopped, null);
        } finally {
          close(lo, hi);
        }
      });
    }
  }
}

runTests(tests);
