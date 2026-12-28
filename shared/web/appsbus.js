// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's apps on a web device: the session the app-window senders expect of another computer
// (windows/pcapps.js and linux/pcapps.js with sender.js: link; mac/appsend.js: server), over the web device's
// socket. One device at a time, as the Deck and Remote: the one that asked for the apps last. The sender is
// made when a device first asks (make), so nothing of it is loaded or runs before.
//   phone → here: papps.list | papp.launch {id} | papp.policy {accept} | papp.focus / papp.close {wid} |
//     papp.size {wid, w, h} | rtc2.answer / rtc2.ice {…, win: 'view'} | in.* {…, wid} | papp.leave (its Apps page closed)
//   here → phone: papps.result {apps, why?} | papp.launched {id, ok, why?} | papp.windows {windows, taken?} |
//     rtc2.offer / rtc2.ice / rtc2.stop {…, win: 'send'}
'use strict';

const { EventEmitter } = require('events');

const MINE = /^(papps?\.|rtc2\.)/;
const FROM_DEVICE = new Set(['papps.list', 'papp.policy', 'papp.launch', 'papp.focus', 'papp.close', 'papp.size', 'rtc2.answer', 'rtc2.ice']);

class AppsBus extends EventEmitter {
  // send(devId, m), may(devId) → whether that device may use this computer's apps now
  constructor({ send, may }) {
    super();
    this.setMaxListeners(40);
    this.sendTo = send;
    this.may = may;
    this.make = null; // (bus, allows) → the platform's sender (webwire o.apps)
    this.unit = null;
    this.dev = null;
    this.current = null; // {id, name, os: 'web', address}
  }

  get status() { return { state: this.dev ? 'connected' : 'off' }; }
  get allowed() { return !!this.dev && this.may(this.dev); }
  send(m) { return !!this.dev && this.sendTo(this.dev, m); }
  sendToClient(m) { return this.send(m); }

  // A message of this device's; true: it was one for here.
  from(dev, m, address) {
    const input = m.t.startsWith('in.') && m.wid != null;
    if (!input && !MINE.test(m.t)) return false;
    if (m.t === 'papp.leave') { this.leave(dev.id); return true; }
    if (!input && !FROM_DEVICE.has(m.t)) return true;
    if (!this.make || !this.may(dev.id)) {
      if (m.t === 'papps.list') this.sendTo(dev.id, { t: 'papps.result', apps: [], why: 'off' });
      return true;
    }
    if (this.dev !== dev.id) {
      if (m.t !== 'papps.list' && m.t !== 'papp.launch') return true; // another device has them: this one asks first
      if (this.dev) { this.sendTo(this.dev, { t: 'papp.windows', windows: [], taken: true }); this.leave(this.dev); }
      if (!this.unit) this.unit = this.make(this, () => this.allowed);
      this.dev = dev.id;
      this.current = { id: dev.id, name: dev.name, os: 'web', address };
      this.emit('client', this.current);
      this.emit('welcome', this.current);
    }
    this.emit(`t:${m.t}`, m);
    this.emit(m.t, m);
    return true;
  }

  // Switched off for it here: its windows close there too.
  end(id) {
    if (!this.dev || this.dev !== id) return;
    this.sendTo(id, { t: 'papp.windows', windows: [] });
    this.leave(id);
  }

  // It left its Apps page, went away, or may no longer: nothing is followed or sent (the apps stay open).
  leave(id) {
    if (!this.dev || (id && this.dev !== id)) return;
    this.dev = null;
    this.current = null;
    this.emit('closed');
  }

  shutdown() {
    this.leave();
    if (this.unit) { try { this.unit.shutdown(); } catch (_) { /* going */ } }
    this.unit = null;
  }
}

module.exports = { AppsBus };
