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
console.log('notif-look: ok');
