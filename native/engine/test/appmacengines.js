// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Engines in use as the Mac's app says it, next to shared/engines.js: every way a session can be.
//   node native/engine/test/appmacengines.js out/appmacpage-test
'use strict';
const cp = require('child_process'), path = require('path'), assert = require('assert');
const IL = require('../../../shared/inputlane.js'), { snapshot } = require('../../../shared/engines.js');
const all = [];
for (const ble of [false, true]) for (const address of ['192.168.1.5', '::ffff:10.0.0.2', 'ble:x', ''])
  for (const lane of [undefined, -2, -1, 0, 12]) for (const tcp of [false, true])
    for (const net of [{}, { onGroup: true, kind: 'hotspot' }, { onGroup: true, kind: 'group' }, { onGroup: false, kind: 'hotspot' }])
      for (const screen of [null, {}, { codec: 'h265', encoder: 'TdStream' }, { encoder: 'TdStream' }]) all.push({ ble, address, lane, tcp, net, screen, lan: net.kind ? '' : 'Wi-Fi', files: { next: 'fx2', why: '', plain: false, last: null }, engine: 'running' });
const want = all.map((m) => {
  IL.setLaneProtocol(m.tcp ? 'tcp' : 'udp');
  return snapshot({ current: { transport: m.ble ? 'ble' : 'ip', address: m.address }, lane: m.lane === undefined ? null : { native: true, up: m.lane !== -2, rttMs: m.lane >= 0 ? m.lane : null }, fx: { describe: () => m.files }, fx2: { state: m.engine }, net: m.net, lan: m.lan, screen: m.screen });
});
const got = cp.execFileSync(path.resolve(process.argv[2]), ['engines'], { input: all.map((m) => JSON.stringify(m) + '\n').join(''), encoding: 'utf8', timeout: 20000 }).trim().split('\n').map((l) => JSON.parse(l));
assert.deepStrictEqual(got, want);
console.log(`Engines in use: ${all.length} the same`);
