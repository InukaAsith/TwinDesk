'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const P = require('../../shared/protocol.js');
const { Discovery } = require('../discovery');

function beacon(d, extra) {
  const msg = { t: P.T.BEACON, v: P.PROTOCOL_VERSION, id: 'tv1', name: 'Living room', os: P.OS.ANDROID, port: P.PORT, ...extra };
  d._onMessage(Buffer.from(JSON.stringify(msg)), { address: '192.168.1.50', port: P.DISCOVERY_PORT });
}

test('list carries the tv flag from a tv beacon', () => {
  const d = new Discovery({ id: 'self', name: 'Desk' });
  beacon(d, { tv: 1 });
  assert.equal(d.list()[0].tv, true);
});

test('list tv is false for a plain beacon', () => {
  const d = new Discovery({ id: 'self', name: 'Desk' });
  beacon(d, {});
  assert.equal(d.list()[0].tv, false);
});
