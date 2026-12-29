// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The size a viewer in full screen asks for. Run with: node shared/test/viewer-size.test.js
'use strict';

const assert = require('assert');
const { fullOf, exactOf } = require('../viewer-size.js');

// The viewer: points times the scale, to the monitor's own even pixels.
assert.deepStrictEqual(fullOf({ size: { width: 1920, height: 1080 }, scaleFactor: 1 }), { width: 1920, height: 1080, scale: 1 });
assert.deepStrictEqual(fullOf({ size: { width: 2607, height: 1091 }, scaleFactor: 1.32 }), { width: 3440, height: 1440, scale: 1.32 }); // Windows' text size at 132%
assert.deepStrictEqual(fullOf({ size: { width: 1920, height: 1080 }, scaleFactor: 2 }), { width: 3840, height: 2160, scale: 2 });
assert.deepStrictEqual(fullOf({ size: { width: 1366, height: 768 } }), { width: 1366, height: 768, scale: 1 });

// The sharer: a pixel per point below 200%, HiDPI from there.
assert.deepStrictEqual(exactOf({ width: 3440, height: 1440, scale: 1.32 }), { width: 3440, height: 1440, exact: true });
assert.deepStrictEqual(exactOf({ width: 3840, height: 2160, scale: 2 }), { width: 3840, height: 2160, exact: false });
assert.deepStrictEqual(exactOf({ width: 1367, height: 769 }), { width: 1366, height: 768, exact: true });

// Not in full screen, an older viewer, or nonsense: no size.
for (const bad of [undefined, null, true, 'x', {}, { width: 0, height: 0 }, { width: 100, height: 100 }, { width: NaN, height: 1440 },
  { width: 99999, height: 1440 }, { width: '3440', height: {} }]) assert.strictEqual(exactOf(bad), null);

console.log('viewer-size: ok');
