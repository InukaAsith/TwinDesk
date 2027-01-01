// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/sysapps.js and sysapps.cpp: the same adb arguments, timeouts and page replies.
'use strict';
const assert = require('node:assert/strict'), { spawnSync } = require('node:child_process');
const { SysApps, KEEP } = require('../../../shared/sysapps.js');
const scenes = +process.argv[3] || 500, seed = +process.argv[4] || 1;
let state = seed;
const rand = n => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % n);
const pick = a => a[rand(a.length)];
const pkgs = [...KEEP, 'a.b', 'a.b_c', 'com.maker.SystemUI', 'v.PermissionController', 'org.PackageInstaller',
  'android', 'bad..name', 'bad.', 'a.1', '9.name', 'malformed name', 'a.b;echo', 'a.b\n', 'no', '', 'a._'];
const listing = () => Array.from({ length: 30 }, () => pick(['package:', ' ', ' package:', '']) + pick(pkgs)).join('\r\n');
const script = [];
function add(op, pkg, user, serial = 'device', gone = false) {
  const results = Array.from({ length: 3 }, () => ({
    code: rand(6) ? 0 : -1, err: pick(['', 'first\nlast  ', 'offline']),
    out: op === 'list' ? listing() : pick(['', 'Success', 'not successful', 'one\ntwo', 'Installed FOR USER 0', '  ']),
  }));
  script.push({ op, pkg, user, serial, results, gone });
}
for (const pkg of pkgs) for (const op of ['remove', 'restore']) add(op, pkg, 0);
add('list', '', 0, 'device', true);
for (let i = 0; i < scenes; i++) add(pick(['list', 'remove', 'restore']), pick(pkgs),
  pick([0, 10, -1, 1.5, '1', null, true, 0, 0]), rand(5) ? 'adb-1' : '');
async function check() {
  const child = spawnSync(process.argv[2], [], { input: script.map(x => JSON.stringify(x)).join('\n') + '\n', encoding: 'utf8', maxBuffer: 32 << 20 });
  assert.equal(child.status, 0, child.stderr);
  const got = child.stdout.trim().split('\n').map(s => JSON.parse(s));
  assert.equal(got.length, script.length);
  for (const [i, x] of script.entries()) {
    const calls = [];
    const adb = { run(args, { timeout }) { calls.push([args, timeout]); return Promise.resolve(x.results[calls.length - 1]); } };
    const apps = new SysApps({ adb: () => adb, serial: () => x.serial });
    const result = await apps[x.op](x.pkg, x.user);
    assert.deepEqual(got[i], [calls, x.gone ? null : result], 'step ' + i + ', seed ' + seed);
  }
  console.log(script.length + ' system app scenes the same, seed ' + seed);
}
check().catch(e => { console.error(e); process.exitCode = 1; });
