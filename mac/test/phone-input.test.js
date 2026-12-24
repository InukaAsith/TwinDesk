// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with: node --test mac/test/phone-input.test.js
'use strict';

const assert = require('assert');
const { test } = require('node:test');
const { PhoneInput } = require('../../shared/phoneinput.js');

test('system actions go as phone.in g, and unknown names are ignored', () => {
  const sent = [];
  const input = new PhoneInput((m) => sent.push(m));
  input.system('recents');
  input.system('prevApp');
  input.system('rm -rf');
  assert.deepStrictEqual(sent.map((m) => [m.a, m.n]), [['g', 'recents'], ['g', 'prevApp']]);
});

test('keys with non-finite values are dropped', () => {
  const sent = [];
  const input = new PhoneInput((m) => sent.push(m));
  input.key(1, NaN);
  assert.strictEqual(sent.length, 0);
});
