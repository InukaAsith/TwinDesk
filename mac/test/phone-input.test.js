// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with: node --test mac/test/phone-input.test.js
'use strict';

const assert = require('assert');
const { test } = require('node:test');
const { PhoneInput } = require('../../shared/phoneinput.js');

test('keys with non-finite values are dropped', () => {
  const sent = [];
  const input = new PhoneInput((m) => sent.push(m));
  input.key(1, NaN);
  assert.strictEqual(sent.length, 0);
});
