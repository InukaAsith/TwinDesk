// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The cursor gets to an Android phone (every platform's phone-bridge.js _take): Phone › Wake the phone when
// the cursor reaches it (settings.phone.hopWake, on). The screen comes on; if it's locked, its own PIN pad
// comes up (shared/devadb.js), and the PIN typed on this keyboard goes there as every key does while the
// cursor is on the phone. Never saved, never read here. Without wireless debugging TwinDesk on the phone
// turns the screen on and asks for the unlock itself (phone.wake, Wake.kt), typed on the phone.
//   wake.take(): the cursor arrived. wake.key(code, down) → true while the PIN pad is up: the key is only
//   typed (Enter confirms, rather than sending in the chat app behind the lock).
// Its own fingerprint unlock, when set up, goes before all that (shared/phonekey.js).
// The phone is asked whether it's locked once per crossing, never on a timer.
'use strict';

const { T, OS } = require('./protocol.js');
const { lockState, openPad } = require('./devadb.js');
const { isEnter } = require('./phonechat.js');

const WAKEUP = 224;
const OPEN_MS = 5000; // open a moment ago: not asked again when the cursor goes back and forth
const ENTER = process.platform === 'darwin' ? 'Return' : 'Enter';

class PhoneWake {
  constructor(bridge, { wait = 300, check = 1200, settle = 400 } = {}) {
    this.b = bridge;
    this.wait = wait;
    this.checkMs = check;
    this.settle = settle;
    this.turn = 0;
    this.pad = null; // the crossing whose PIN pad is up
    this.openAt = 0;
  }

  take() {
    const b = this.b;
    this.pad = null;
    clearTimeout(this.timer);
    if ((b.getSettings().phone || {}).hopWake === false) return;
    // With its lock saved for this computer's Touch ID or Windows Hello (shared/phonekey.js), that comes first;
    // cancelled or not possible, it's as without.
    if (b.finger && b.finger.ready) {
      const kvm = b.kvm;
      b.finger.open({ auto: true }).then((r) => { if (!r.ok && b.kvm && b.kvm === kvm) this._wake(); });
      return;
    }
    this._wake();
  }

  _wake() {
    const b = this.b;
    if (b.control && b.ctl === b.control) {
      b.control.tap(WAKEUP); // nothing when it's on already
      if (Date.now() - this.openAt > OPEN_MS) this._ask(b.kvm).catch(() => {});
    } else if (b.ctl && b.ctl === b.input && b.server.current && b.server.current.os === OS.ANDROID) {
      b.server.sendToClient({ t: T.PHONE_WAKE });
    }
  }

  async _ask(kvm) {
    const { adb, serial } = this.b;
    await new Promise((r) => setTimeout(r, this.wait)); // the screen has to be on first
    const s = await lockState(adb, serial);
    if (s && !s.locked) this.openAt = Date.now();
    if (!s || !s.locked || !kvm || this.b.kvm !== kvm) return;
    if (s.secure) this.pad = kvm;
    await openPad(adb, serial);
    if (s.secure && this.b.kvm === kvm) this._say('{phone} is locked. Type its PIN or password and press {key}.');
  }

  key(code, down) {
    if (!this.pad) return false;
    if (this.b.kvm !== this.pad) { this.pad = null; return false; }
    if (down) {
      if (isEnter(code)) this.entered = true;
      this.turn++;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this._check(this.pad).catch(() => {}), this.checkMs);
    }
    return true;
  }

  // Typed and quiet for a moment: open now (some phones open without Enter)? A wrong PIN: asked again.
  async _check(kvm) {
    const entered = this.entered;
    this.entered = false;
    const turn = this.turn;
    const { adb, serial } = this.b;
    // A phone may take a few seconds to open after Enter: "still locked" only when it stays so, as asking
    // again closes the PIN pad it's working on.
    for (let i = 0; ; i++) {
      const s = await lockState(adb, serial);
      if (!kvm || this.pad !== kvm || this.b.kvm !== kvm) return;
      if (!s || !s.locked) { this.pad = null; this.openAt = Date.now(); return; }
      if (!entered || this.turn !== turn) return; // more typed meanwhile: that gets its own look
      if (i >= 5) break;
      await new Promise((r) => setTimeout(r, this.settle));
    }
    await openPad(adb, serial, true);
    this._say('{phone} is still locked. Type its PIN or password again.');
  }

  _say(key) {
    const c = this.b.server.current;
    this.b.emit('popup', 'home', { key, vars: { phone: (c && c.name) || 'Android', key: ENTER } });
  }
}

module.exports = { PhoneWake };
