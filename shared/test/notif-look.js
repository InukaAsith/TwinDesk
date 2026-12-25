// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notifications › Look (#355): TwinDesk's pop-ups as a card (default) or a capsule.
// Run with: node shared/test/notif-look.js
'use strict';
const assert = require('assert');
const { clean, saved } = require('../notifrules.js');

assert.deepStrictEqual(clean({ look: 'capsule' }, {}), { look: 'capsule' });
assert.deepStrictEqual(clean({ look: 'card' }, {}), { look: 'card' });
assert.deepStrictEqual(clean({ look: 'island' }, {}), {});
assert.strictEqual(saved({}).look, 'card');
assert.strictEqual(saved({ look: 'capsule', style: 'twindesk' }).look, 'capsule');
assert.strictEqual(saved({ look: 42 }).look, 'card');
// Where along the top the capsule is (#692): the centre unless asked, kept through a restart.
for (const at of ['left', 'right', '']) assert.deepStrictEqual(clean({ at }, {}), { at });
assert.deepStrictEqual(clean({ at: 'bottom' }, {}), {});
assert.strictEqual(saved({}).at, '');
assert.strictEqual(saved({ at: 'right' }).at, 'right');
const { NotifPop } = require('../notifpop.js');
const area = { x: -1920, y: 0, width: 1920, height: 1040 };
const x = (at) => new NotifPop({ at: () => at })._capsuleX(area);
assert.strictEqual(new NotifPop({})._capsuleX(area), -1140);
assert.strictEqual(x(''), -1140);
assert.strictEqual(x('left'), -1908);
assert.strictEqual(x('right'), -372);
console.log('notif-look: ok');
