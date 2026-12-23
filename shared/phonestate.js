// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What each connected phone says about itself that this computer follows (docs/phone-state.md): Do Not
// Disturb (phone.info dnd) and near or away (Near.kt). The phone decides and enforces both; here they're
// shown, its windows are closed while it's away, and this computer may lock itself (settings.app.
// proximityLockAway, proximity-lock.js). One for the app, a unit for each phone's link:
//   near.want {on, beacon}   from the phone: it measures; beacon: by Bluetooth (near.js, loaded only then)
//   near.key {state, key…}   to it: the beacon's key and state ('none': none asked for)
//   near.state {near, why, hold, screen, lock?: {near, why}}   from it, at each change
//   dnd.follow {on}          to it: this computer follows its Do Not Disturb (settings.notifs.followDnd),
//                            so it says each change at once; never sent while that's off
//   near.lock {on}           to it: this computer locks when it moves away, so it measures for that too
// An older phone app sends none of these and ignores the last two. Nothing runs until a phone asks.
//
// events (one emitter for the whole app, for any other code): 'device.near' and 'device.away', {id, name, why}.
'use strict';

const { EventEmitter } = require('events');
const P = require('./protocol.js');

const events = new EventEmitter();
events.setMaxListeners(50);

const WHY = new Set(['here', 'cable', 'network', 'signal', 'far', 'lost', 'searching', 'othernet', 'btoff', 'permission', 'pcbtoff', 'cant', 'update']);
const why = (v) => (WHY.has(v) ? v : 'searching');
const LEFT = new Set(['far', 'lost']); // it was measured to go: not a radio switched off or a permission taken away
const SHOWS = new Set(['screen', 'app', 'camera']);
const isAndroid = (ctx) => !!ctx && ctx.os === P.OS.ANDROID;

class PhoneState {
  // settings, helper, lock: functions, read at each use. popup(key, vars): said when a window is asked for while away.
  constructor({ settings, helper = () => null, lock = () => null, onChange = () => {}, popup = () => {}, beacon = null }) {
    Object.assign(this, { settings, helper, lock, onChange, popup, makeBeacon: beacon });
    this.units = [];
    this.said = { 'near.lock': this._lockOn, 'dnd.follow': this._dndOn };
    this.beacon = null;
  }

  // One phone's link ('client', 'closed', 't:<type>', sendToClient, current), its phone.js and its windows (phoneview.js).
  add({ link, phone, views = null }) {
    const u = { link, phone, views, want: false, byBeacon: false, state: null };
    this.units.push(u);
    if (views) views.gate = () => this._gate(u);
    link.on('client', (ctx) => { if (isAndroid(ctx)) this._started(u); });
    link.on('closed', (ctx) => { if (isAndroid(ctx)) this._reset(u); });
    link.on('t:near.want', (m, ctx) => { if (isAndroid(ctx)) this._want(u, m); });
    link.on('t:near.state', (m, ctx) => { if (isAndroid(ctx)) this._state(u, m, ctx); });
    if (isAndroid(link.current)) this._started(u);
    return u;
  }

  get _dndOn() { const n = this.settings().notifs; return !!n && n.followDnd === true; }
  get _lockOn() { return this.settings().app.proximityLockAway === true; }

  _started(u) {
    this._reset(u);
    if (this._dndOn) u.link.sendToClient({ t: 'dnd.follow', on: true });
    if (this._lockOn) u.link.sendToClient({ t: 'near.lock', on: true });
  }

  _reset(u) {
    const had = u.want || u.state;
    u.want = false;
    u.byBeacon = false;
    u.state = null;
    this._need();
    if (had) this.onChange();
  }

  _want(u, m) {
    u.want = m.on === true;
    u.byBeacon = u.want && m.beacon === true;
    if (!u.want) u.state = null;
    this._need();
    if (u.want) this._tell(u);
    this.onChange();
  }

  // The beacon runs while any phone measures it.
  _need() {
    const need = this.units.some((u) => u.byBeacon);
    if (need && !this.beacon) {
      const opts = {
        helper: this.helper(), allowed: () => this.settings().net.ble !== false,
        onChange: () => { for (const u of this.units) if (u.byBeacon) this._tell(u); this.onChange(); },
      };
      this.beacon = this.makeBeacon ? this.makeBeacon(opts) : new (require('./near.js').NearBeacon)(opts);
      this.beacon.start();
    } else if (!need && this.beacon) {
      this.beacon.stop();
      this.beacon = null;
    }
  }

  _tell(u) { u.link.sendToClient(u.byBeacon && this.beacon ? this.beacon.message() : { t: 'near.key', state: 'none' }); }

  _state(u, m, ctx) {
    if (!u.want) return;
    const was = u.state;
    const l = m.lock && typeof m.lock === 'object' ? { near: m.lock.near === true, why: why(m.lock.why) } : null;
    const s = u.state = { near: m.near === true, why: why(m.why), hold: m.hold === true, screen: m.screen === true, lock: l };
    // Near or away, for other code: what the phone's own switches go by, else what's measured for the lock.
    const own = (x) => (!x ? false : x.hold || x.screen ? x.near : !!(x.lock && x.lock.near));
    if (own(s) !== own(was)) events.emit(own(s) ? 'device.near' : 'device.away', { id: ctx.deviceId, name: ctx.name, why: s.hold || s.screen || !l ? s.why : l.why });
    if (s.screen && !s.near && (!was || was.near || !was.screen)) this._close(u);
    const lock = this.lock();
    if (lock && lock.movedAway && l) {
      if (l.near) lock.cameBack(ctx.deviceId);
      else if (was && was.lock && was.lock.near && LEFT.has(l.why)) lock.movedAway(ctx);
      else if (!LEFT.has(l.why)) lock.cameBack(ctx.deviceId); // not known any more: no reason to lock
    }
    this.onChange();
  }

  // Its screen, app windows and camera here end (not those of a phone on a cable or on another computer).
  _close(u) {
    const all = u.views && u.views.views instanceof Map ? [...u.views.views.values()] : [];
    for (const v of all) if (SHOWS.has(v.kind) && !v.relay && !v.usb) u.views.close(v.id);
  }

  // phoneview.js, before a window opens: false while the phone doesn't let one (it refuses in any case).
  _gate(u) {
    const s = u.state;
    if (!s || !s.screen || s.near) return true;
    this.popup('{name} isn’t near: its screen stays closed', { name: (u.link.current && u.link.current.name) || 'Phone' });
    return false;
  }

  // Lock when the phone moves away was switched, Follow the phone's Do Not Disturb, or Bluetooth in General.
  apply() {
    if (this.beacon) this.beacon.apply();
    this._tellAll('near.lock', this._lockOn);
    this._tellAll('dnd.follow', this._dndOn);
  }

  // A switch here that phones go by, when it changed (said = what they were told, at the start of the app: the setting).
  _tellAll(t, on) {
    if (on === this.said[t]) return;
    this.said[t] = on;
    for (const u of this.units) if (isAndroid(u.link.current)) u.link.sendToClient({ t, on });
  }

  // A phone forgotten: the key it had is changed.
  forget() { if (this.beacon) this.beacon.newKey(); }

  stop() { for (const u of this.units) u.byBeacon = false; this._need(); }

  // For the pages: every Android phone connected.
  view() {
    const out = [];
    for (const u of this.units) {
      const c = u.link.current;
      if (!isAndroid(c)) continue;
      const info = u.phone && u.phone.info;
      const caps = info && Array.isArray(info.caps) ? info.caps : [];
      const s = u.state;
      out.push({
        id: c.deviceId, name: c.name || '', known: !!info,
        dnd: info && typeof info.dnd === 'boolean' ? info.dnd : null, // null: its app doesn't say
        canNear: caps.includes('near'),
        near: s ? { near: s.near, why: s.why, hold: s.hold, screen: s.screen, lock: s.lock } : null,
      });
    }
    return out;
  }
}

module.exports = { PhoneState, events };
