// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/mesh-layout-api.js: POST /v1/layout's cursor map, as the mesh main.js files wire it (consent
// is a getter). The selected device's switch goes through syncAction, any other device's through
// consent().set (it threw "consent.set is not a function", #482).
// Run with: node shared/test/mesh-layout-api.js
'use strict';

const assert = require('assert');
const { createMeshLayoutApi } = require('../mesh-layout-api.js');

const sets = [], actions = [];
const consent = { get: () => true, set: (...a) => sets.push(a) };
const syncCursor = createMeshLayoutApi({
  layoutSync: () => null, consent: () => consent, hub: { selectedId: 'sel' },
  syncAction: (...a) => actions.push(a), selfId: 'me', knownIds: () => ['me', 'sel', 'other'],
});
// postLayout needs a real layout; the cursor path is reached through its syncCursor, so call it as postLayout does.
const LAPI = require('../layout-api.js');
const orig = LAPI.postLayout;
let captured = null;
LAPI.postLayout = (body, o) => { captured = o.syncCursor; return {}; };
syncCursor.post({});
LAPI.postLayout = orig;

captured('other', false);
assert.deepStrictEqual(sets, [['other', 'cursor', 'out', false], ['other', 'cursor', 'in', false]], 'another device: through consent()');
captured('sel', true);
assert.deepStrictEqual(actions, [['cursor', 'out', true], ['cursor', 'in', true]], 'the selected device: through syncAction');
assert.strictEqual(sets.length, 2);
console.log('mesh-layout-api: ok');
