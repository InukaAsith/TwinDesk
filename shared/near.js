// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's near beacon (docs/phone-state.md): a small Bluetooth LE announcement an Android phone
// measures to tell whether it's near (Near.kt; it decides, not this computer). It says nothing about
// this computer: 16 bytes that change every 5 minutes, the start of HMAC-SHA256(key, 'twindesk-near' +
// counter), with a key made anew each time and given only to paired phones, through their session.
//
// Loaded and announcing only while a connected phone asks for it (phonestate.js). Its own command to
// the helper (bleNear {on, token}), beside what Bluetooth connects with (blepipe.js), which it never
// touches. The helper answers {state: 'on' | 'btoff' | 'cant'} and says later changes with ble.near.
//   const b = new NearBeacon({ helper, allowed: () => settings.net.ble !== false, onChange });
//   b.start(); b.message() → {t: 'near.key', state, key?, n?, left?, step?}; b.newKey(); b.stop()
'use strict';

const crypto = require('crypto');

const STEP_MS = 5 * 60000;
const RETRY_MS = 60000; // a radio that's off, tried again; otherwise only at each change
const ASK_MS = 8000;

function token(key, n) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return crypto.createHmac('sha256', key).update('twindesk-near').update(b).digest().subarray(0, 16);
}

class NearBeacon {
  constructor({ helper, allowed = () => true, onChange = () => {}, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
    Object.assign(this, { helper, allowed, onChange, now, setTimer, clearTimer });
    this.on = false;
    this.state = 'off'; // starting | on | off (Bluetooth is off in TwinDesk) | btoff (the radio) | cant
    this.key = null;
    this.sent = -1; // the counter being announced
    this.gen = 0;
    this.timer = null;
    this._ready = () => { if (this.on) { this.sent = -1; this._look(); } }; // a helper that restarted forgot it
    this._event = (name, m) => {
      if (name !== 'ble.near' || !this.on || !m || this.state === 'off') return;
      this._say(m.state === 'on' || m.state === 'btoff' ? m.state : 'cant');
    };
  }

  start() {
    if (this.on) return;
    this.on = true;
    this.key = crypto.randomBytes(32);
    this.state = 'starting';
    if (this.helper) {
      this.helper.on('ready', this._ready);
      this.helper.on('event', this._event);
    }
    this._look();
  }

  stop() {
    if (!this.on) return;
    this.on = false;
    this.gen++;
    this.clearTimer(this.timer);
    this.timer = null;
    if (this.helper) {
      this.helper.removeListener('ready', this._ready);
      this.helper.removeListener('event', this._event);
    }
    this._quiet();
    this.key = null;
    this.state = 'off';
  }

  // A phone was forgotten: what it knew is worth nothing from now on.
  newKey() {
    if (!this.on) return;
    this.key = crypto.randomBytes(32);
    this.sent = -1;
    this._look();
    this.onChange();
  }

  message() {
    const n = this.now();
    const m = { t: 'near.key', state: this.on ? this.state : 'off' };
    if (this.on && this.key) Object.assign(m, { key: this.key.toString('base64'), n: Math.floor(n / STEP_MS), left: STEP_MS - (n % STEP_MS), step: STEP_MS });
    return m;
  }

  _quiet() {
    if (this.sent !== -1 && this.helper) this.helper.request('bleNear', { on: false }, ASK_MS).catch(() => {});
    this.sent = -1;
  }

  _say(state) {
    if (state === this.state) return;
    this.state = state;
    if (state === 'btoff') this._later();
    this.onChange();
  }

  // Announce what's due; look again at the next change, or sooner.
  _look() {
    if (!this.on) return;
    const now = this.now();
    const n = Math.floor(now / STEP_MS);
    if (!this.allowed()) {
      this._quiet();
      this._say('off');
    } else if (n !== this.sent || this.state !== 'on') {
      const turned = n !== this.sent && this.state === 'on';
      this.sent = n;
      if (this.state === 'off') this._say('starting');
      const gen = ++this.gen;
      const ask = this.helper ? this.helper.request('bleNear', { on: true, token: token(this.key, n).toString('hex') }, ASK_MS) : Promise.reject(new Error('no helper'));
      ask.then((r) => (r && (r.state === 'btoff' || r.state === 'cant') ? r.state : 'on'), () => 'cant') // an older helper, or none
        .then((s) => { if (this.on && gen === this.gen) this._say(s); });
      if (turned) this.onChange(); // the phone's clock set again with it
    }
    this._later();
  }

  _later() {
    this.clearTimer(this.timer);
    const now = this.now();
    this.timer = this.setTimer(() => this._look(), Math.min(this.state === 'btoff' ? RETRY_MS : STEP_MS, STEP_MS - (now % STEP_MS) + 5));
    if (this.timer && this.timer.unref) this.timer.unref();
  }

  // The setting changed (General › Bluetooth).
  apply() { this._look(); }
}

module.exports = { NearBeacon, token, STEP_MS };
