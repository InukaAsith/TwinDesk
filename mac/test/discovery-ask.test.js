// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Two ask() calls to the same address at once shared one waiter slot: the second
// overwrote the first, so the first timed out with null even though the reply came,
// and its timer could delete the newer waiter. Every waiter for the address now
// resolves on the one reply, and a timeout removes only itself.
// Run with: node --test mac/test/discovery-ask.test.js
'use strict';

const assert = require('assert');
const { test, mock } = require('node:test');
const { Discovery } = require('../discovery.js');
const P = require('../../shared/protocol.js');

const ADDRESS = '192.168.0.89';

function discovery() {
  const d = new Discovery({ macId: 'self', macName: 'Self', fp: 'AA' }, 47800, { rankAddress: () => 1 });
  const probes = [];
  d.probe = (address) => probes.push(address);
  const beacon = () => d._onMessage(Buffer.from(JSON.stringify({
    t: P.T.BEACON, v: P.PROTOCOL_VERSION, id: 'peer-a', name: 'MacBook', port: 47800, fp: 'AA:BB', os: P.OS.MAC,
  })), { address: ADDRESS, port: 47801 });
  return { d, probes, beacon };
}

test('two concurrent asks to one address both resolve on one beacon', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { d, probes, beacon } = discovery();
    const first = d.ask(ADDRESS);
    const second = d.ask(ADDRESS);
    beacon();
    const [a, b] = await Promise.all([first, second]);
    assert.strictEqual(a.address, ADDRESS);
    assert.strictEqual(a.name, 'MacBook');
    assert.deepStrictEqual(b, a);
    assert.strictEqual(d.waiters.size, 0);
    mock.timers.tick(500); // the reprobe check finds nobody waiting
    assert.deepStrictEqual(probes, [ADDRESS, ADDRESS]);
  } finally {
    mock.timers.reset();
  }
});

test('the first ask timing out leaves a later ask to the same address waiting', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { d, beacon } = discovery();
    const first = d.ask(ADDRESS);
    mock.timers.tick(P.PROBE_REPLY_MS - 500);
    const second = d.ask(ADDRESS);
    mock.timers.tick(500); // the first ask times out here, the second is still pending
    assert.strictEqual(await first, null);
    assert.strictEqual(d.waiters.get(ADDRESS).size, 1);
    beacon();
    const b = await second;
    assert.strictEqual(b.address, ADDRESS);
    assert.strictEqual(b.name, 'MacBook');
    assert.strictEqual(d.waiters.size, 0);
  } finally {
    mock.timers.reset();
  }
});
