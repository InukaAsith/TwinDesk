// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notifications' disconnect alerts (shared/plugins/notifications/disconnect.js): one notification when a phone drops and stays away; nothing for a blip,
// for a session ended on purpose, or with the setting off; the phone coming back takes it away.
// Run: node shared/test/disconnect-alerts.js
'use strict';

const assert = require('assert');
const { createDisconnectWatch, showDisconnectNotification } = require('../plugins/notifications/disconnect.js');

const timers = [];
const setTimer = (fn) => { const t = { fn, on: true }; timers.push(t); return t; };
const clearTimer = (t) => { t.on = false; };
const fire = () => { for (const t of timers.splice(0)) if (t.on) t.fn(); };

let on = true;
const shown = [];
const w = createDisconnectWatch({
  getEnabled: () => on, setTimer, clearTimer,
  notify: (a) => { const n = { a, closed: false, close() { this.closed = true; } }; shown.push(n); return n; },
});
const phone = (extra = {}) => ({ deviceId: 'P1', name: 'Pixel', authed: true, ...extra });

// Drops and stays away: one notification, with its name.
w.begin(phone());
w.end(phone());
fire();
assert.strictEqual(shown.length, 1);
assert.deepStrictEqual(shown[0].a, { deviceId: 'P1', name: 'Pixel' });
// Back: the notification goes.
w.begin(phone());
assert.strictEqual(shown[0].closed, true);

// A blip: back before the delay, nothing said.
w.end(phone());
w.begin(phone());
fire();
assert.strictEqual(shown.length, 1);

// Ended on purpose (Disconnect, sleep), never authenticated, or the setting off: nothing.
w.end(phone({ expectedClose: true }));
w.end(phone({ released: true }));
w.end(phone({ authed: false }));
on = false;
w.end(phone());
fire();
assert.strictEqual(shown.length, 1);
// Turned off while waiting: nothing either.
on = true;
w.end(phone());
on = false;
fire();
assert.strictEqual(shown.length, 1);
// reset() (quitting) cancels what waits.
on = true;
w.end(phone());
w.reset();
fire();
assert.strictEqual(shown.length, 1);

// The notification: title with the name; none where notifications aren't supported.
class N { constructor(o) { this.o = o; } static isSupported() { return true; } on() {} show() { N.shown = this; } close() {} }
const h = showDisconnectNotification({ name: 'Pixel' }, { Notification: N, t: (s, v) => s.replace('{name}', v ? v.name : '') });
assert.ok(h && typeof h.close === 'function');
assert.strictEqual(N.shown.o.title, 'Pixel disconnected');
assert.strictEqual(showDisconnectNotification({ name: 'x' }, { Notification: { isSupported: () => false } }), null);
console.log('disconnect-alerts: ok');
