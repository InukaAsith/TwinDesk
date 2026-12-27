// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Linux: which of pactl's streams are the phone's call, and the picked device's name (linux/callaudio.js). Run: node <this file>
'use strict';
const assert = require('assert');
const { callStreams, deviceOf } = require('../../linux/callaudio.js');

const list = [
  { index: 1, properties: { 'node.name': 'bluez_input.A1_B2_C3_D4_E5_F6.0', 'api.bluez5.profile': 'headset-audio-gateway' } },
  { index: 2, properties: { 'api.bluez5.address': 'A1:B2:C3:D4:E5:F6', 'api.bluez5.profile': 'a2dp-source' } }, // its music
  { index: 3, properties: { 'application.name': 'Firefox' } },
  { index: 4, properties: { 'api.bluez5.address': 'A1:B2:C3:D4:E5:F6' } },
  null,
];
assert.deepStrictEqual(callStreams(list, 'A1:B2:C3:D4:E5:F6'), [1, 4]);
assert.deepStrictEqual(callStreams(list, ''), []);
const sinks = [{ name: 'alsa_output.usb', description: 'USB Audio (0d8c:0014)' }, { name: 'alsa_output.pci', description: 'Built-in Audio' }];
assert.deepStrictEqual([deviceOf(sinks, 'USB Audio'), deviceOf(sinks, 'Built-in Audio'), deviceOf(sinks, 'Gone'), deviceOf(sinks, '')], ['alsa_output.usb', 'alsa_output.pci', '', '']);
console.log('linux call routes: ok');
