// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
'use strict';

const assert = require('assert');
const { NotifGuard, isOwn } = require('../notif-guard');

let t = 1000;
const g = new NotifGuard({ windowMs: 15000, now: () => t });
assert.strictEqual(g.repeat('in', 'app', 'TwinDesk', 'x'), false, 'the first one goes');
for (let i = 0; i < 20; i++) assert.strictEqual(g.repeat('in', 'app', 'TwinDesk', 'x'), true, 'the same text again: dropped');
assert.strictEqual(g.repeat('out', 'app', 'TwinDesk', 'x'), false, 'incoming and outgoing are counted apart');
assert.strictEqual(g.repeat('in', 'app', 'TwinDesk', 'other'), false, 'other text goes');
// Long ones that differ only far in are two notifications, not a repeat of one.
const long = 'x'.repeat(250);
assert.strictEqual(g.repeat('in', 'Mail', 'Subject', `${long} invoice 100`), false, 'a long one goes');
assert.strictEqual(g.repeat('in', 'Mail', 'Subject', `${long} invoice 999`), false, 'the same start, another ending: it goes too');
assert.strictEqual(g.repeat('in', 'Mail', 'Subject', `${long} invoice 100`), true, 'the long one itself again: dropped');
t += 16000;
assert.strictEqual(g.repeat('in', 'app', 'TwinDesk', 'x'), false, 'after the window it goes again');
assert.ok(isOwn('org.macshare.windows') && isOwn('', 'TwinDesk') && !isOwn('com.whatsapp', 'WhatsApp'));
console.log('notif-guard: passed');
