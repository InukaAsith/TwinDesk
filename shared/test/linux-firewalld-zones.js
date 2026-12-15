// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// linux/system.js activeZones: firewall-cmd --get-active-zones' zone names, with or without the
// "(default)" newer firewalld puts after one (#509).
'use strict';
const assert = require('assert');
const { activeZones } = require('../../linux/system.js');

assert.deepStrictEqual(activeZones('FedoraWorkstation\n  interfaces: wlp2s0\n'), ['FedoraWorkstation']);
assert.deepStrictEqual(activeZones('FedoraWorkstation (default)\n  interfaces: wlp2s0\nlibvirt\n  interfaces: virbr0\n'), ['FedoraWorkstation', 'libvirt']);
assert.deepStrictEqual(activeZones('public (default)\r\n  interfaces: eth0\r\n'), ['public']);
assert.deepStrictEqual(activeZones(''), []);
console.log('linux-firewalld-zones: ok');
