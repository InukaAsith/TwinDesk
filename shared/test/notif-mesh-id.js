// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/notifacts.js in Multi-device: a notification's id is the phone's own (Android's
// StatusBarNotification key, e.g. "0|com.whatsapp|1|null|10123"), so two phones can send the
// same id for different notifications. Each device's copy is its own here: a button, a Reply
// or a dismiss on one goes to that phone only (with the phone's own id), and one phone's
// notif.gone leaves the other phone's copy in the list.
// Run: node shared/test/notif-mesh-id.js
'use strict';

const assert = require('assert');
const { withMeshPhoneActions } = require('../notifacts.js');

class Notifs {
  constructor() {
    this.history = [];
    this.live = new Set();
    this.sent = [];
    this.bus = {
      connectedIds: () => ['PHONE1', 'PHONE2'],
      send: (to, m) => this.sent.push([to, m]),
    };
  }
  changed() {}
}
withMeshPhoneActions(Notifs);

const n = new Notifs();
const KEY = '0|com.whatsapp|1|null|10123'; // the same on both phones
const one = n.remember({ id: KEY, app: 'com.whatsapp', title: 'One', reply: true, actions: ['Mark as read'] },
  { from: 'PHONE1', origin: 'PHONE1', on: 'Phone 1', direct: true });
const two = n.remember({ id: KEY, app: 'com.whatsapp', title: 'Two', reply: true, actions: ['Mark as read'] },
  { from: 'PHONE2', origin: 'PHONE2', on: 'Phone 2', direct: true });
assert.strictEqual(n.history.length, 2, 'both phones\' notifications are kept');
assert.notStrictEqual(one.id, two.id, 'the list tells the two apart');

// The second phone's button and Reply go to the second phone, with its own id.
assert.strictEqual(n.act(two.id, 0), true);
assert.deepStrictEqual(n.sent.pop(), ['PHONE2', { t: 'notif.act', id: KEY, i: 0 }]);
assert.strictEqual(n.reply(two.id, 'hi'), true);
assert.deepStrictEqual(n.sent.pop(), ['PHONE2', { t: 'notif.reply', id: KEY, text: 'hi' }]);

// Gone on the first phone: only its copy leaves; the second phone's stays, buttons and all.
n.gone(KEY, 'PHONE1');
assert.deepStrictEqual(n.history.map((h) => h.title), ['Two'], 'the other phone\'s copy stays');
assert.strictEqual(n.act(two.id, 0), true);
assert.deepStrictEqual(n.sent.pop(), ['PHONE2', { t: 'notif.act', id: KEY, i: 0 }]);

// Dismissing the second sends to the second phone and clears only its copy.
assert.strictEqual(n.dismiss(two.id), true);
assert.deepStrictEqual(n.sent.pop(), ['PHONE2', { t: 'notif.dismiss', id: KEY }]);
assert.strictEqual(n.history.length, 0);

// A long id (Android's has the app's own tag in it) goes too, here and from the phone.
const LONG = `0|com.example|1|${'t'.repeat(170)}|10123`, DEV = 'aaaaaaaa-0000-4000-8000-000000000001';
n.bus.connectedIds = () => [DEV];
const long = () => n.remember({ id: LONG, app: 'com.example', title: 'Long' }, { from: DEV, origin: DEV, on: 'Phone', direct: true });
assert.strictEqual(n.dismiss(long().id), true);
assert.deepStrictEqual(n.sent.pop(), [DEV, { t: 'notif.dismiss', id: LONG }]);
assert.strictEqual(n.history.length, 0, 'dismissed here');
long();
n.gone(LONG, DEV);
assert.strictEqual(n.history.length, 0, 'gone on the phone');

// The phone went away: a button, a Reply and a dismiss reach nobody and say so, and the
// notification stays in the list instead of looking answered or cleared.
const away = n.remember({ id: KEY, app: 'com.whatsapp', title: 'Away', reply: true, actions: ['Mark as read'] },
  { from: 'PHONE1', origin: 'PHONE1', on: 'Phone 1', direct: true });
n.bus.connectedIds = () => [];
assert.strictEqual(n.act(away.id, 0), false, 'a button click with the phone away is not done');
assert.strictEqual(n.reply(away.id, 'hi'), false, 'a reply with the phone away is not sent');
assert.strictEqual(n.dismiss(away.id), false, 'a dismiss with the phone away clears nothing');
assert.strictEqual(n.sent.length, 0, 'nothing was sent');
assert.deepStrictEqual(n.history.map((h) => h.title), ['Away'], 'still in the list');
n.bus.connectedIds = () => ['PHONE1'];
assert.strictEqual(n.act(away.id, 0), true, 'back again: the button goes');
assert.deepStrictEqual(n.sent.pop(), ['PHONE1', { t: 'notif.act', id: KEY, i: 0 }]);

console.log('notif-mesh-id: ok');
