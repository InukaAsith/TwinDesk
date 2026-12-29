// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows Multi-device: pairing a computer that is only near over Bluetooth (#923). The id discovery lists it
// under goes all the way to BleGuest, which opens the pipe by id; through the network it changes nothing.
'use strict';
const assert = require('assert');
const { LinkManager } = require('../../windows/mesh/links.js');

function manager(near) {
  const calls = [];
  const lm = new LinkManager({ device: { id: 'self', name: 'Self' }, storage: { read: () => [], write() {} } });
  lm.setBle({
    get: (id) => { calls.push(['get', id]); return near.includes(id) ? { id } : null; },
    open: (id) => { calls.push(['open', id]); return new Promise(() => {}); }, // stops at the pipe: no radio, no socket
  });
  return { lm, calls };
}
const state = (lm) => { const { id, phase, error } = lm.pairState(); return { id, phase, error }; };

{ // near over Bluetooth: its pipe is opened
  const { lm, calls } = manager(['peer']);
  assert.strictEqual(lm.startPairing({ id: 'peer', address: 'ble:AABB', macName: 'Peer' }), true);
  assert.deepStrictEqual(state(lm), { id: 'peer', phase: 'connecting', error: '' });
  assert.deepStrictEqual(calls, [['get', 'peer'], ['open', 'peer']]);
  lm.cancelPair();
}
{ // gone meanwhile: that is what the message is for, and trying again works once it is back
  const near = [];
  const { lm, calls } = manager(near);
  lm.startPairing({ id: 'peer', address: 'ble:AABB', macName: 'Peer' });
  assert.deepStrictEqual(state(lm), { id: 'peer', phase: 'failed', error: '{Name} isn’t nearby any more.' });
  assert.ok(!calls.some(([m]) => m === 'open'));
  near.push('peer');
  assert.strictEqual(lm.startPairing({ id: 'peer', address: 'ble:AABB', macName: 'Peer' }), true);
  assert.strictEqual(state(lm).phase, 'connecting');
  assert.deepStrictEqual(calls.at(-1), ['open', 'peer']);
  lm.cancelPair();
}
{ // on the network: its address is dialled, also when it is near over Bluetooth too
  const { lm, calls } = manager(['peer']);
  lm.startPairing({ id: 'peer', address: '127.0.0.1', port: 9, macName: 'Peer' });
  assert.strictEqual(lm.pairLink.ws.transport, 'ip');
  assert.ok(!calls.some(([m]) => m === 'open'));
  lm.cancelPair();
}
console.log('ble-pairing-id: ok');
process.exit(0);
