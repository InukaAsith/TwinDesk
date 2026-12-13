// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// */mesh/layout-sync.js: a device that reports no displays (its screen off, or not arrived yet) keeps
// the ones it had, so it doesn't move on the Multi-device map (#472, #490), and nothing is saved or
// redrawn for it. Mac, Windows and Linux.
// Run with: node shared/test/layout-displays-empty.js
'use strict';

const assert = require('assert');
const path = require('path');

for (const os of ['mac', 'windows', 'linux']) {
  const LayoutSync = require(path.join(__dirname, '..', '..', os, 'mesh', 'layout-sync.js'));
  const ls = Object.create(LayoutSync.prototype);
  let saves = 0, changes = 0;
  Object.assign(ls, {
    selfId: 'A', displays: {},
    dpool: { receive: (from, m) => ({ fresh: true, msg: { o: m.o } }) },
    displaysStorage: { set: () => { saves++; } },
    onChange: () => { changes++; },
    _isPhone: () => false,
  });
  const screen = [{ id: '1', x: 0, y: 0, w: 2560, h: 1440, scale: 2 }];
  ls._onDisplays({ o: 'B', displays: screen }, 'B');
  assert.strictEqual(ls.displays.B.length, 1, `${os}: B's display is kept`);
  assert.deepStrictEqual([saves, changes], [1, 1], os);
  // B's screen goes off: it reports none
  ls._onDisplays({ o: 'B', displays: [] }, 'B');
  assert.strictEqual(ls.displays.B.length, 1, `${os}: still its last known display`);
  assert.strictEqual(ls.displays.B[0].w, 2560, os);
  assert.deepStrictEqual([saves, changes], [1, 1], `${os}: nothing saved or redrawn`);
  // back on with another monitor: taken
  ls._onDisplays({ o: 'B', displays: [...screen, { id: '2', x: 2560, y: 0, w: 1920, h: 1080 }] }, 'B');
  assert.strictEqual(ls.displays.B.length, 2, os);
  assert.deepStrictEqual([saves, changes], [2, 2], os);
}
console.log('layout-displays-empty: ok');
