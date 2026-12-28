'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { fields } = require('../wifi');

// nmcli -t escapes ':' and '\' in a field with a backslash.
test('nmcli fields: a backslash in an SSID or connection name survives', () => {
  assert.deepEqual(fields(String.raw`Home\:Net:802-11-wireless:wlan0`), ['Home:Net', '802-11-wireless', 'wlan0']);
  assert.deepEqual(fields(String.raw`Cafe\\WiFi:802-11-wireless:wlan0`), [String.raw`Cafe\WiFi`, '802-11-wireless', 'wlan0']);
  // A name ending in a backslash: the ':' after the escaped backslash is the separator.
  assert.deepEqual(fields(String.raw`Trail\\:802-11-wireless:wlan0`), ['Trail\\', '802-11-wireless', 'wlan0']);
  assert.deepEqual(fields(String.raw`a\\:b\:c`), ['a\\', 'b:c']);
  assert.deepEqual(fields('plain:fields:'), ['plain', 'fields', '']);
});
