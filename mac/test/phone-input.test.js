'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PhoneInput } = require('../../shared/phoneinput');
const P = require('../../shared/protocol');

test('PhoneInput encodes bounded touch and key events', () => {
  const sent = [];
  const input = new PhoneInput((message) => sent.push(message));
  input.mouse(0, -10, 999, 100, 200, 1, 1);
  input.mouse(1, 50, 60, 100, 200, 1, 0);
  input.key(0, 29, 2);
  input.key(0, Number.NaN, 0);
  assert.deepEqual(sent, [
    { t: P.T.PHONE_IN, a: 'd', x: 0, y: 199 },
    { t: P.T.PHONE_IN, a: 'u', x: 50, y: 60 },
    { t: P.T.PHONE_IN, a: 'k', d: 1, k: 29, m: 2 },
  ]);
});

test('PhoneInput rate-limits moves and drops malformed coordinates', async () => {
  const sent = [];
  const input = new PhoneInput((message) => sent.push(message));
  input.mouse(2, 10, 20, 100, 100, 0, 1);
  input.mouse(2, 10, 20, 100, 100, 0, 1);
  input.mouse(2, Number.POSITIVE_INFINITY, 20, 100, 100, 0, 1);
  assert.equal(sent.length, 1);
  input.scroll(10, 20, 100, 100, Number.NaN, 1);
  assert.equal(input.scrollAcc, null);
  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.equal(sent.length, 1);
});
