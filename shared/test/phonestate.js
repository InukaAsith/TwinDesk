// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Do Not Disturb and near or away on the computer (shared/phonestate.js): nothing at all while it's off,
// what a phone that asks gets, its windows, the events, the lock, and older phones.
// Run with: node shared/test/phonestate.js
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const P = require('../protocol.js');
const { PhoneState, events } = require('../phonestate.js');
const rules = require('../notifrules.js');

const link = (id, name, os = P.OS.ANDROID) => {
  const l = new EventEmitter();
  Object.assign(l, { sent: [], ctx: { deviceId: id, name, os }, current: null, sendToClient: (m) => l.sent.push(m) });
  l.connect = () => { l.current = l.ctx; l.emit('client', l.ctx); };
  l.drop = () => { l.current = null; l.emit('closed', l.ctx); };
  l.say = (m) => l.emit(`t:${m.t}`, m, l.ctx);
  return l;
};
function fixture() {
  const f = { settings: { app: {}, net: {}, notifs: {} }, changes: 0, popups: [], away: [], back: [], beacons: 0 };
  f.helper = new EventEmitter();
  f.helper.asked = [];
  f.helper.request = (c, a) => { f.helper.asked.push(a); return Promise.resolve({ state: 'on' }); };
  f.ps = new PhoneState({
    settings: () => f.settings, helper: () => f.helper, onChange: () => { f.changes++; }, popup: (k, v) => f.popups.push([k, v.name]),
    lock: () => ({ movedAway: (c) => f.away.push(c.deviceId), cameBack: (id) => f.back.push(id) }),
  });
  return f;
}
const seen = [];
events.on('device.near', (d) => seen.push(['near', d.id, d.why]));
events.on('device.away', (d) => seen.push(['away', d.id, d.why]));

(async () => {
  { // Everything off, a whole session: no message, no beacon, nothing loaded, and the windows open as before.
    const f = fixture();
    const l = link('p1', 'Pixel');
    const views = { views: new Map(), close: () => assert.fail('closed') };
    f.ps.add({ link: l, phone: { info: { caps: ['dnd', 'near'], dnd: false } }, views });
    l.connect();
    f.ps.apply();
    assert.strictEqual(views.gate(), true);
    l.say({ t: 'near.state', near: false, why: 'far', hold: true, screen: true }); // not asked for: nothing
    assert.strictEqual(views.gate(), true);
    l.drop();
    l.connect();
    assert.deepStrictEqual(l.sent, []);
    assert.strictEqual(f.changes, 0);
    assert.strictEqual(f.ps.beacon, null);
    assert.deepStrictEqual(f.helper.asked, []);
    assert.ok(!Object.keys(require.cache).some((k) => /[\\/]shared[\\/]near\.js$/.test(k)), 'near.js isn’t loaded');
    assert.deepStrictEqual(seen, []);
    // Nothing is on by itself: not on a new install, nor after an update.
    assert.strictEqual(rules.saved({}).followDnd, false);
    for (const x of ['windows', 'linux']) assert.ok(fs.readFileSync(path.join(__dirname, '..', '..', x, 'settings.js'), 'utf8').includes('proximityLockAway: appS.proximityLockAway === true'));
    assert.ok(fs.readFileSync(path.join(__dirname, '..', '..', 'mac', 'store.js'), 'utf8').includes('proximityLockAway: false'));
  }

  { // On the same network: answered, and still no Bluetooth.
    const f = fixture();
    const l = link('p1', 'Pixel');
    f.ps.add({ link: l, phone: { info: { caps: ['near'] } } });
    l.connect();
    l.say({ t: 'near.want', on: true, beacon: false });
    assert.deepStrictEqual(l.sent, [{ t: 'near.key', state: 'none' }]);
    assert.strictEqual(f.ps.beacon, null);
    assert.ok(!Object.keys(require.cache).some((k) => /[\\/]shared[\\/]near\.js$/.test(k)));
  }

  { // By Bluetooth, two phones: one beacon while either asks; the windows close and stay closed while away.
    seen.length = 0;
    const f = fixture();
    const a = link('a', 'Pixel');
    const b = link('b', 'Galaxy');
    const closed = [];
    const views = { views: new Map([[1, { id: 1, kind: 'screen' }], [2, { id: 2, kind: 'app' }], [3, { id: 3, kind: 'camera' }], [4, { id: 4, kind: 'mic' }], [5, { id: 5, kind: 'screen', relay: {} }]]), close: (id) => closed.push(id) };
    f.ps.add({ link: a, phone: { info: { caps: ['near', 'dnd'], dnd: true } }, views });
    f.ps.add({ link: b, phone: { info: { caps: [] } } });
    a.connect();
    b.connect();
    a.say({ t: 'near.want', on: true, beacon: true });
    b.say({ t: 'near.want', on: true, beacon: true });
    await new Promise(setImmediate);
    assert.strictEqual(f.helper.asked.length, 1, 'one beacon for both');
    assert.strictEqual(a.sent.at(-1).state, 'on');
    assert.strictEqual(a.sent.at(-1).key, b.sent.at(-1).key);
    a.say({ t: 'near.state', near: true, why: 'signal', hold: true, screen: true, lock: null });
    assert.deepStrictEqual(seen, [['near', 'a', 'signal']]);
    assert.strictEqual(views.gate(), true);
    a.say({ t: 'near.state', near: false, why: 'far', hold: true, screen: true, lock: null });
    assert.deepStrictEqual(closed, [1, 2, 3], 'not the microphone, nor a screen from another computer');
    assert.strictEqual(views.gate(), false);
    assert.deepStrictEqual(f.popups, [['{name} isn’t near: its screen stays closed', 'Pixel']]);
    assert.deepStrictEqual(seen.at(-1), ['away', 'a', 'far']);
    assert.deepStrictEqual(f.away, [], 'no lock asked for');
    const v = f.ps.view();
    assert.deepStrictEqual(v.map((p) => [p.name, p.dnd, p.canNear]), [['Pixel', true, true], ['Galaxy', null, false]]);
    assert.deepStrictEqual(v[0].near, { near: false, why: 'far', hold: true, screen: true, lock: null });
    // Switched off on the phone: as before at once.
    a.say({ t: 'near.want', on: false });
    assert.strictEqual(views.gate(), true);
    assert.strictEqual(f.ps.view()[0].near, null);
    assert.ok(f.ps.beacon, 'the other still asks');
    const key = b.sent.at(-1).key;
    f.ps.forget();
    assert.notStrictEqual(b.sent.at(-1).key, key);
    b.drop();
    assert.strictEqual(f.ps.beacon, null);
    assert.deepStrictEqual(f.helper.asked.at(-1), { on: false });
  }

  { // Lock when the phone moves away: said to the phone, and only a measured going counts.
    const f = fixture();
    const l = link('p', 'Pixel');
    f.ps.add({ link: l, phone: { info: { caps: ['near'] } } });
    l.connect();
    f.settings.app.proximityLockAway = true;
    f.ps.apply();
    f.ps.apply();
    assert.deepStrictEqual(l.sent, [{ t: 'near.lock', on: true }]);
    l.say({ t: 'near.want', on: true, beacon: false });
    const st = (near, why) => l.say({ t: 'near.state', near: false, why: 'othernet', hold: false, screen: false, lock: { near, why } });
    st(false, 'far');
    assert.deepStrictEqual(f.away, [], 'never near: nothing to leave');
    for (const why of ['btoff', 'searching', 'permission', 'pcbtoff', 'nonsense']) { st(true, 'signal'); st(false, why); }
    assert.deepStrictEqual(f.away, [], 'unknown isn’t gone');
    st(true, 'signal'); st(false, 'lost');
    assert.deepStrictEqual(f.away, ['p']);
    st(true, 'signal');
    assert.strictEqual(f.back.at(-1), 'p');
    l.drop(); l.connect();
    assert.deepStrictEqual(l.sent.at(-1), { t: 'near.lock', on: true });
    f.settings.app.proximityLockAway = false;
    f.ps.apply();
    assert.deepStrictEqual(l.sent.at(-1), { t: 'near.lock', on: false });
  }

  { // Follow the phone's Do Not Disturb: each phone is asked while it's on, told when it goes off, once.
    const f = fixture();
    const a = link('a', 'Pixel');
    const b = link('b', 'Galaxy');
    const i = link('i', 'iPhone', 'ios');
    for (const l of [a, b, i]) f.ps.add({ link: l, phone: { info: {} } });
    a.connect(); i.connect();
    f.settings.notifs.followDnd = true;
    f.ps.apply(); f.ps.apply();
    b.connect();
    assert.deepStrictEqual([a.sent, b.sent, i.sent], [[{ t: 'dnd.follow', on: true }], [{ t: 'dnd.follow', on: true }], []]);
    a.drop();
    f.settings.notifs.followDnd = false;
    f.ps.apply();
    a.connect();
    assert.strictEqual(a.sent.length, 1, 'gone, then connected with it off: nothing more');
    assert.deepStrictEqual(b.sent.at(-1), { t: 'dnd.follow', on: false });
  }
  { // On since the last run, switched off: said (the setting at the start counts).
    const st = { app: {}, net: {}, notifs: { followDnd: true } };
    const ps = new PhoneState({ settings: () => st });
    const l = link('a', 'Pixel');
    ps.add({ link: l, phone: null });
    l.connect();
    st.notifs.followDnd = false;
    ps.apply();
    assert.deepStrictEqual(l.sent, [{ t: 'dnd.follow', on: true }, { t: 'dnd.follow', on: false }]);
  }

  { // An iPhone, a computer as the peer: none of this.
    const f = fixture();
    f.settings.app.proximityLockAway = true;
    const l = link('i', 'iPhone', 'ios');
    f.ps.add({ link: l, phone: { info: {} } });
    l.connect();
    l.say({ t: 'near.want', on: true, beacon: true });
    assert.deepStrictEqual([l.sent, f.ps.view(), f.ps.beacon], [[], [], null]);
  }

  { // Notifications (notifrules.js): the phone's Do Not Disturb only when followed, held ones never pop up.
    const m = { app: 'a.b', title: 'x', body: 'y' };
    const off = rules.saved({ style: 'twindesk' });
    const on = rules.saved({ style: 'twindesk', followDnd: true });
    const now = new Date(2026, 0, 1, 12);
    assert.strictEqual(rules.modeOf(off, { ...m, dnd: true }, now), rules.modeOf(off, m, now), 'off: as before');
    assert.strictEqual(rules.modeOf(on, m, now), rules.modeOf(off, m, now));
    assert.strictEqual(rules.modeOf(on, { ...m, dnd: true }, now), 'quiet');
    assert.strictEqual(rules.modeOf(off, { ...m, held: true }, now), 'quiet');
    assert.strictEqual(rules.saved({ followDnd: 'yes' }).followDnd, false);
  }
  { // Calls (phonehub.js): one the phone's Do Not Disturb keeps silent rings here unless it's followed.
    const { PhoneHub } = require('../phonehub.js');
    const l = link('p', 'Pixel');
    const settings = { hub: { calls: true }, notifs: {} };
    const hub = new PhoneHub({ server: l, getSettings: () => settings, save: () => {} });
    hub.started();
    l.connect();
    const ring = (quiet) => l.say({ t: 'call.state', state: 'ringing', number: '1', name: 'A', ...(quiet ? { quiet: true } : {}) });
    ring(true);
    assert.ok(!hub.quietCall, 'off: as before');
    settings.notifs.followDnd = true;
    assert.ok(hub.quietCall);
    ring(false);
    assert.ok(!hub.quietCall, 'a call it lets ring, or an older phone app');
    hub.stopped();
  }
  console.log('phonestate ok');
})().catch((e) => { console.error(e); process.exit(1); });
