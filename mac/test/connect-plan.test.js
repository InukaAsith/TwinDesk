'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../shared/protocol');
const { ANDROID_PORT, validAddress, validPort, planConnect } = require('../connect-plan');

test('client mode uses the Android plan and default port', () => {
  const plan = planConnect({ address: 'tablet.local', mode: 'client' });
  assert.equal(plan.action, 'android');
  assert.equal(plan.port, ANDROID_PORT);
  assert.equal(plan.allowAndroid, true);
});

test('legacy mode keeps the regular pairing plan', () => {
  assert.equal(planConnect({ address: 'tablet.local', mode: 'legacy' }).action, 'pair');
});

test('discovered Android uses the client plan only in client mode', () => {
  const dev = { id: 'phone', os: P.OS.ANDROID, address: '192.168.1.20', port: 47806, name: 'Tablet' };
  assert.equal(planConnect({ dev, mode: 'client' }).action, 'android');
  assert.equal(planConnect({ dev, mode: 'legacy' }).action, 'invite');
});

test('address and port validation rejects malformed endpoints', () => {
  assert.equal(validAddress(''), false);
  assert.equal(validAddress('256.1.1.1'), false);
  assert.equal(validAddress('tablet.local'), true);
  assert.equal(validAddress('bad host'), false);
  assert.equal(validPort(1), true);
  assert.equal(validPort(65535), true);
  assert.equal(validPort(0), false);
  assert.equal(validPort(65536), false);
  assert.equal(validPort('47806'), true);
});
