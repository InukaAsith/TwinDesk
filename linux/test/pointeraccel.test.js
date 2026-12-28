// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const test = require('node:test');
const assert = require('assert');
const { parseNiri } = require('../pointeraccel.js');

// KDL nodes may share a line, separated by semicolons, and a whole block may sit on one line:
// the same settings as the one-node-per-line form must read the same.
test('niri config written on one line', () => {
  const oneLine = 'input { touchpad { tap; natural-scroll } mouse { accel-profile "flat"; accel-speed 0.2 } }';
  assert.deepStrictEqual(parseNiri(oneLine), { accelProfile: 'flat', accelSpeed: 0.2, padTap: true, padNatural: true });
});

test('niri nodes separated by semicolons', () => {
  const semis = 'input {\n    touchpad {\n        tap; natural-scroll;\n    }\n    mouse {\n        accel-speed 0.2;\n        accel-profile "flat";\n    }\n}\n';
  assert.deepStrictEqual(parseNiri(semis), { accelProfile: 'flat', accelSpeed: 0.2, padTap: true, padNatural: true });
});

test('niri block opening on the settings line', () => {
  const mixed = 'input {\n    touchpad { tap\n        natural-scroll }\n    mouse { accel-speed -0.5 }\n}\n';
  assert.deepStrictEqual(parseNiri(mixed), { accelProfile: 'adaptive', accelSpeed: -0.5, padTap: true, padNatural: true });
});
