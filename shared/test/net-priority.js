// TwinDesk — GPL-3.0, see LICENSE.
// Tests for macOS multi-interface discovery ranking and Link direct-bridge upgrade.
// Run with: node shared/test/net-priority.js
'use strict';

const assert = require('assert');
const P = require('../protocol.js');
const { Discovery } = require('../../mac/discovery.js');
const { Link } = require('../../mac/mesh/link.js');

const RANKS = {
  '10.77.44.2': 4,     // Thunderbolt Bridge
  '192.168.0.89': 3,   // Ethernet
  '192.168.0.90': 3,   // Second Ethernet (same tier)
  '192.168.1.50': 2,   // Wi-Fi
};
const rankAddress = (ip) => RANKS[ip] || 1;

// 1. Discovery prefers higher-ranked address regardless of beacon arrival order.
const disc = new Discovery({ macId: 'self-id', macName: 'Host', fp: 'aa'.repeat(32) }, P.PORT, { rankAddress });
const beacon = Buffer.from(JSON.stringify({
  t: P.T.BEACON, v: P.PROTOCOL_VERSION, id: 'peer-1', name: 'mbair', os: P.OS.MAC, port: P.PORT, fp: 'bb'.repeat(32),
}));

disc._onMessage(beacon, { address: '192.168.1.50', port: P.DISCOVERY_PORT });
assert.strictEqual(disc.get('peer-1').address, '192.168.1.50');

// Higher-ranked TB4 beacon overrides Wi-Fi.
disc._onMessage(beacon, { address: '10.77.44.2', port: P.DISCOVERY_PORT });
assert.strictEqual(disc.get('peer-1').address, '10.77.44.2');

// Subsequent Wi-Fi / Ethernet beacons do NOT demote TB4.
disc._onMessage(beacon, { address: '192.168.0.89', port: P.DISCOVERY_PORT });
disc._onMessage(beacon, { address: '192.168.1.50', port: P.DISCOVERY_PORT });
assert.strictEqual(disc.get('peer-1').address, '10.77.44.2');

// Equal-tier tie keeps current address without flapping.
const disc2 = new Discovery({ macId: 'self-id', macName: 'Host', fp: 'aa'.repeat(32) }, P.PORT, { rankAddress });
disc2._onMessage(beacon, { address: '192.168.0.89', port: P.DISCOVERY_PORT });
disc2._onMessage(beacon, { address: '192.168.0.90', port: P.DISCOVERY_PORT });
assert.strictEqual(disc2.get('peer-1').address, '192.168.0.89');

// Pruning stale TB4 address falls back cleanly to next best fresh address (Ethernet over Wi-Fi).
disc.get('peer-1').addrs.get('10.77.44.2').lastSeen = Date.now() - P.DEVICE_STALE_MS - 1000;
disc._prune();
assert.strictEqual(disc.get('peer-1').address, '192.168.0.89');

// 2. Link.upgradeIfBetter: probes TCP before upgrading, skips while partner is active, applies cooldown on failure.
(async () => {
  let isPartner = true;
  let probeResult = true;
  const dialed = [];
  const link = new Link({
    device: { id: 'self-id', name: 'Host' },
    partner: () => isPartner,
    rankAddress,
    probeTcp: async () => probeResult,
    resolveAddress: () => ({ address: '10.77.44.2', port: P.PORT }),
    store: {
      load: () => ({ macId: 'peer-1', macName: 'mbair', os: P.OS.MAC, address: '192.168.0.89', port: P.PORT, fp: 'bb'.repeat(32), token: 'tok' }),
      save: () => {},
      clear: () => {},
    },
  });
  link.authed = true;
  link.mode = 'session';
  link.ws = { address: '192.168.0.89', port: P.PORT, readyState: 1, close() {}, terminate() {} };
  link._connect = () => { dialed.push({ address: link.dialAt, port: link.dialPort, fromSeen: link.fromSeen }); };

  // Never upgrade while actively sharing cursor/keyboard (partner() === true).
  assert.strictEqual(link.upgradeIfBetter({ address: '10.77.44.2', port: P.PORT }), false);
  assert.strictEqual(dialed.length, 0);

  // Never upgrade to equal or lower rank.
  isPartner = false;
  assert.strictEqual(link.upgradeIfBetter({ address: '192.168.0.90', port: P.PORT }), false);
  assert.strictEqual(link.upgradeIfBetter({ address: '192.168.1.50', port: P.PORT }), false);

  // Unreachable TB4 probe sets cooldown and does NOT drop the working session.
  probeResult = false;
  assert.strictEqual(link.upgradeIfBetter({ address: '10.77.44.2', port: P.PORT }), true);
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(dialed.length, 0);
  assert.strictEqual(link.upgradeIfBetter({ address: '10.77.44.2', port: P.PORT }), false); // on cooldown

  // Once cooldown expires and TCP probe succeeds, upgrades seamlessly to TB4.
  link.upgradeCooldown.clear();
  probeResult = true;
  assert.strictEqual(link.upgradeIfBetter({ address: '10.77.44.2', port: P.PORT }), true);
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(dialed, [{ address: '10.77.44.2', port: P.PORT, fromSeen: true }]);

  // 3. Even with ZERO UDP discovery (resolveAddress -> null), welcome.lan triggers automatic TB4 upgrade.
  const dialed2 = [];
  const link2 = new Link({
    device: { id: 'self-id', name: 'Host' },
    partner: () => false,
    rankAddress,
    probeTcp: async () => true,
    resolveAddress: () => null,
    store: {
      load: () => ({ macId: 'peer-1', macName: 'mbair', os: P.OS.MAC, address: '192.168.0.89', port: P.PORT, fp: 'bb'.repeat(32), token: 'tok' }),
      save: () => {},
      clear: () => {},
    },
  });
  link2.authed = true;
  link2.mode = 'session';
  link2.ws = { address: '192.168.0.89', port: P.PORT, readyState: 1, close() {}, terminate() {} };
  link2.peerLan = ['10.77.44.2', '192.168.0.89'];
  link2.peerLanPort = P.PORT;
  link2._connect = () => { dialed2.push({ address: link2.dialAt, port: link2.dialPort, fromSeen: link2.fromSeen }); };
  assert.strictEqual(link2.upgradeIfBetter(null), true);
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(dialed2, [{ address: '10.77.44.2', port: P.PORT, fromSeen: true }]);

  console.log('net-priority: ok');
})().catch((e) => { console.error(e); process.exit(1); });
