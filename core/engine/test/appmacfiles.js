// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const cp = require('child_process'), assert = require('assert'), Module = require('module');
let current;
const load = Module._load;
Module._load = function (name, ...args) {
  if (name === 'electron') return {};
  if (name === 'os') return { ...load.call(this, name, ...args), homedir: () => '/home/me' };
  if (name === 'fs') return { ...load.call(this, name, ...args), existsSync: (p) => p === '/a,b/é/' };
  if (name === 'child_process') return { ...cp, execFile: (_, a, opts, cb) => cb(!current.finder, current.finder) };
  return load.call(this, name, ...args);
};
const { Drop } = require('../../../mac/drop.js'), { Displays } = require('../../../mac/displays.js');
Module._load = load;
(async () => {
  const cases = [], want = [];
  let seed = 17;
  const pick = (a) => a[(seed = (seed * 48271) % 2147483647) % a.length];
  for (let i = 0; i < 1200; i++) {
    const list = [1, 2].map((id) => ({ id, virtual: id === 2, primary: id === 1, bounds: { x: id === 1 ? 0 : -1600, y: 50, width: 1600, height: 900 } }));
    const apps = pick([true, false]), file = { sharing: { displayId: pick([1, 2, 3, null]) }, virtual: { enabled: pick([true, false]) } };
    const window = pick([{}, null, { owner: 'Mail' }, { owner: 'Finder', bounds: { x: pick([0, 5, 6]), y: pick([0, 29, 30]), width: 300 } }]);
    const finder = pick(['', '0,0,300,900,/gone/', '0,0,300,900,/a,b/é/\n']);
    current = { list: i % 23 ? list : [], file, apps, window, finder, offer: { x: pick([0, 0.5, 1, null]), y: 0.25 } };
    cases.push(current);
    let at = null;
    const displays = { target: Displays.prototype.target, list: () => current.list, getSettings: () => file, holds: new Set(apps ? ['apps-open'] : []) };
    const drop = { displays, cfg: { folder: '/received' }, _destAt: Drop.prototype._destAt, helper: { request: async (cmd, p) => { assert.strictEqual(cmd, 'windowAt'); at = p; return window; } } };
    const dir = await Drop.prototype._destination.call(drop, current.offer);
    want.push([at, dir]);
  }
  const r = cp.spawnSync(process.argv[2], { input: cases.map(x => JSON.stringify(x)).join('\n'), encoding: 'utf8', timeout: 30000 });
  assert.strictEqual(r.status, 0, r.stderr);
  const got = r.stdout.trim().split('\n').map(x => JSON.parse(x));
  assert.strictEqual(got.length, want.length);
  got.forEach((x, i) => assert.deepStrictEqual(x, want[i], JSON.stringify(cases[i])));
  console.log('Mac drop destinations matched', got.length);
})();
