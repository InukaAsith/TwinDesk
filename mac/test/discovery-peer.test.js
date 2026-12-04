'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Discovery } = require('../discovery.js');

const beacon = (extra = {}) => Buffer.from(JSON.stringify({
  t: 'beacon',
  v: 1,
  id: 'android-1',
  name: 'Phone',
  os: 'android',
  port: 47800,
  fp: '',
  ...extra,
}));

function discovery() {
  return new Discovery({ macId: 'mac-1', macName: 'Mac', fp: '' });
}

test('records an explicitly advertised Android peer endpoint separately', () => {
  const d = discovery();

  d._onMessage(beacon({ ap: 1, phost: 47806 }), { address: '192.0.2.20', port: 47801 });

  assert.equal(d.get('android-1').port, 47800);
  assert.equal(d.get('android-1').peerPort, 47806);
});

test('does not infer a peer endpoint from a legacy Android beacon', () => {
  const d = discovery();

  d._onMessage(beacon(), { address: '192.0.2.20', port: 47801 });

  assert.equal(d.get('android-1').port, 47800);
  assert.equal(d.get('android-1').peerPort, 0);
});
