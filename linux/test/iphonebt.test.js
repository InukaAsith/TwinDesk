// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const test = require('node:test');
const assert = require('assert');
const { missing, script, UNIT } = require('../iphonebt.js');

const v = (data) => ({ type: 'x', data });
const hci = (Class, Powered = true, more = {}) => ({ 'org.bluez.Adapter1': { Class: v(Class), Powered: v(Powered) }, ...more });
const EXP = { 'org.bluez.AdvertisementMonitorManager1': {} };

test('what is missing, on the adapter in use', () => {
  assert.deepStrictEqual(missing({ '/org/bluez/hci0': hci(0x7c010c) }, false), { adapter: 'hci0', need: ['experimental', 'class'] });
  assert.deepStrictEqual(missing({ '/org/bluez/hci0': hci(0x7c0408, true, EXP) }, true), { adapter: 'hci0', need: ['ertm'] });
  assert.deepStrictEqual(missing({ '/org/bluez/hci0': hci(0x10c, false), '/org/bluez/hci1': hci(0x580408, true, EXP), '/org/bluez/hci1/dev_1': {} }, false), { adapter: 'hci1', need: [] });
  assert.deepStrictEqual(missing({}, false), { adapter: '', need: [] });
});

test('only what is missing, and nothing but an adapter’s name in it', () => {
  const s = script(['class'], 'hci1');
  assert.ok(s.includes(UNIT) && s.includes('enable twindesk-btclass@hci1') && !s.includes('--experimental') && !s.includes('restart bluetooth\n'));
  const both = script(['experimental', 'class'], 'hci0');
  assert.ok(both.indexOf('restart bluetooth') < both.indexOf('restart twindesk-btclass'), 'the class after Bluetooth restarted');
  assert.ok(!script(['class'], 'hci0', false).includes('systemctl'));
  assert.throws(() => script(['class'], 'hci0; rm x'));
});
