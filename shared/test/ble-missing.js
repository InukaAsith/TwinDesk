// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows Multi-device: which computers are looked for over Bluetooth while another device's session is up
// (#655): only those last reached that way, away now, and not disconnected by hand. Nobody else costs a scan.
'use strict';
const assert = require('assert');
const { LinkManager } = require('../../windows/mesh/links.js');

const p = (macId, o = {}) => ({ macId, macName: macId, address: '192.0.2.1', port: 47800, fp: 'AA', token: 't', os: 'win', ...o });
const lm = new LinkManager({ device: { id: 'self', name: 'Self' }, storage: { read: () => [p('wifi'), p('near', { ble: true }), p('met', { address: 'ble:AABB' })], write() {} } });
const ids = () => lm.bleMissing().map((l) => l.pairing.macId);
assert.deepStrictEqual(ids(), ['near', 'met']);
lm.get('met').stopped = { why: 'local', message: '' };
assert.deepStrictEqual(ids(), ['near'], 'disconnected by hand: left alone');
lm.inbound.add('near');
assert.deepStrictEqual(ids(), [], 'here through its own link');
lm.inbound.delete('near');
lm.get('near').authed = true;
assert.deepStrictEqual(ids(), []);
assert.strictEqual(lm.bleLive(), false);
Object.assign(lm.get('near'), { transport: 'ble', ws: {} });
assert.strictEqual(lm.bleLive(), true, 'its session is kept while Bluetooth is quiet for another');
console.log('ble-missing: ok');
process.exit(0);
