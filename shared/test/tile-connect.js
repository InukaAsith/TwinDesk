// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone nearby connects when its tile is clicked, also with its screen on a USB cable of the mesh (the tile opened that
// screen while its line said Click to connect); a right-click opens the screen. One that can't connect still opens it.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const M = require('../ui/sidebar-model.js');

const cables = [{ id: 'i', name: 'iPhone', os: 'ios' }];
const near = M.buildTiles({ phones: [{ id: 'i', name: 'iPhone', os: 'ios' }], cables })[0];
assert.deepStrictEqual([near.action, near.cable, near.sub], ['connect', 'i', 'Nearby · Click to connect']);
const only = M.buildTiles({ cables })[0];
assert.deepStrictEqual([only.action, only.cable], ['none', 'i']);

for (const f of ['linux/mesh/app.js', 'windows/mesh/app.js', 'mac/mesh/ui-start.js']) {
  const src = fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');
  const body = src.slice(src.indexOf('  function pick(t) {'), src.indexOf("    if (t.action !== 'select') return;"));
  const did = [];
  const api = { iosScreen: (id) => did.push('screen ' + id), connectPhone: (id) => did.push('connect ' + id) };
  const pick = new Function('api', `let connectWant = null;\n${body}}\nreturn pick;`)(api);
  pick(near);
  pick({ id: 'j', action: 'connect' });
  pick(only);
  pick({ id: 'l', action: 'none' });
  assert.deepStrictEqual(did, ['connect i', 'connect j', 'screen i'], `${f}: what a click does`);
  assert.ok(/(\w+)\.cable && \1\.action === 'connect'\) b\.oncontextmenu = [^\n]*api\.iosScreen\(\1\.cable\)/.test(src), `${f}: a right-click opens the screen`);
  assert.ok(/\.forget, \w+\.cable\]\)/.test(src), `${f}: drawn again when the cable comes or goes`);
}
console.log('tile-connect: ok');
