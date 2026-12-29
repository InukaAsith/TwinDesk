// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Tests for windows/mesh/phones.js: inviting one phone keeps waiting for that phone when another
// phone connects by itself in the meantime.
// Run with: node --test windows/mesh/test/phones-connecting.test.js
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const P = require('../../../shared/protocol.js');
const { PhoneSet } = require('../phones.js');

function fixture() {
  const link = new EventEmitter();
  link.scoped = () => ({ id: null, current: null, bind(id) { this.id = id; } });
  const invites = [];
  const set = new PhoneSet({
    hub: {}, link, raw: {},
    discovery: {
      list: () => [],
      get: (id) => ({ id, name: 'Phone ' + id, address: '192.0.2.1', os: P.OS.ANDROID }),
      invite: (address) => invites.push(address),
    },
    pairing: { list: () => [] },
    make: () => ({ phone: new EventEmitter(), bridge: {}, views: {} }),
  });
  return { link, set, invites };
}

test('another phone connecting does not cancel the invite', (t) => {
  const { link, set } = fixture();
  t.after(() => clearTimeout(set.connecting && set.connecting.timer));
  set.connect('a');
  assert.equal(set.connecting.id, 'a');
  link.emit('client', { deviceId: 'b', os: P.OS.ANDROID }); // b connects by itself
  assert.equal(set.connecting && set.connecting.id, 'a', 'still waiting for a');
  link.emit('client', { deviceId: 'b', os: P.OS.ANDROID }); // b again: still not a
  assert.equal(set.connecting && set.connecting.id, 'a');
  link.emit('client', { deviceId: 'a', os: P.OS.ANDROID }); // the invited phone answers
  assert.equal(set.connecting, null);
});
