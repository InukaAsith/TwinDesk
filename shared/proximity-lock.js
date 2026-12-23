// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const P = require('./protocol.js');
const SECOND_MS = 1000;
const COUNTDOWN_MS = 15 * SECOND_MS;

function isAuthenticatedPhone(ctx) {
  return !!ctx && ctx.authed === true && P.isPhoneOs(ctx.os) && typeof ctx.deviceId === 'string' && ctx.deviceId.length > 0;
}

class ProximityLock {
  // awayEnabled, canLockAway: the same two for a phone that moved away with its session still up (phonestate.js).
  constructor({ enabled = () => false, canLock, awayEnabled = () => false, canLockAway = () => false, prompt, lock, now = () => performance.now(), setTimer = setTimeout, clearTimer = clearTimeout }) {
    Object.assign(this, { enabled, canLock, awayEnabled, canLockAway, prompt, lock, now, setTimer, clearTimer });
    this.phones = new Map();
    this.away = new Set(); // phones that moved away, by id
    this.countdown = null;
    this.stopped = false;
  }

  connected(ctx) {
    if (this.stopped || !isAuthenticatedPhone(ctx) || ctx.released === true) return;
    this.phones.set(ctx.deviceId, ctx);
    this.away.delete(ctx.deviceId);
    this.cancel(); // Any paired phone still present keeps a Multi-device Mac unlocked.
  }

  // Away by its signal, still connected: the same prompt. Its Wi-Fi going out of reach next doesn't stop it.
  movedAway(ctx) {
    if (this.stopped || !isAuthenticatedPhone(ctx) || ctx.released === true) return;
    this.away.add(ctx.deviceId);
    if (this.countdown || !this._eligibleAway(ctx)) return;
    this._begin(ctx, true);
  }

  cameBack(deviceId) {
    this.away.delete(deviceId);
    if (this.countdown?.away) this.cancel(); // any phone near keeps it unlocked
  }

  disconnected(ctx, unexpected) {
    if (ctx && this.countdown?.away && this.countdown.ctx.deviceId === ctx.deviceId && unexpected !== true) this.cancel(); // let go on purpose
    if (ctx && !(this.countdown?.away && this.countdown.ctx.deviceId === ctx.deviceId)) this.away.delete(ctx.deviceId);
    if (!ctx || this.phones.get(ctx.deviceId) !== ctx) return;
    this.phones.delete(ctx.deviceId);
    if (unexpected !== true || this.countdown || !this._eligible(ctx)) return;
    this._begin(ctx, false);
  }

  _begin(ctx, away) {
    const pending = { ctx, away, deadline: null, timer: null };
    this.countdown = pending;
    // The user gets 15 seconds from when the Cancel button is visible.
    this.prompt.show({
      seconds: COUNTDOWN_MS / SECOND_MS,
      away,
      cancel: () => { if (this.countdown === pending) this.cancel(); },
      ready: () => {
        if (this.countdown !== pending || pending.deadline !== null) return;
        pending.deadline = this.now() + COUNTDOWN_MS;
        this._tick(pending);
      },
    });
  }

  forget(deviceId) {
    this.phones.delete(deviceId);
    this.away.delete(deviceId);
    if (this.countdown?.ctx.deviceId === deviceId) this.cancel();
  }

  recheck() {
    if (this.countdown && !this._still(this.countdown)) this.cancel();
  }

  cancel() {
    const pending = this.countdown;
    if (!pending) return;
    this.countdown = null;
    if (pending.timer !== null) this.clearTimer(pending.timer);
    this.prompt.hide();
  }

  reset() {
    // A socket left over from before sleep or lock may report its loss after wake or unlock.
    this.phones.clear();
    this.away.clear();
    this.cancel();
  }

  shutdown() {
    this.stopped = true;
    this.reset();
  }

  _eligible(ctx) {
    return !this.stopped && this.phones.size === 0 && ctx.released !== true && this.enabled() === true && this.canLock(ctx);
  }

  _eligibleAway(ctx) {
    return !this.stopped && ctx.released !== true && this.away.has(ctx.deviceId) && this.awayEnabled() === true && this.canLockAway(ctx, this.away);
  }

  _still(pending) { return pending.away ? this._eligibleAway(pending.ctx) : this._eligible(pending.ctx); }

  _tick(pending) {
    if (this.countdown !== pending) return;
    if (!this._still(pending)) return this.cancel();

    const left = pending.deadline - this.now();
    if (left <= 0) {
      this.cancel();
      this.lock();
      return;
    }
    const seconds = Math.ceil(left / SECOND_MS);
    this.prompt.update(seconds);
    pending.timer = this.setTimer(() => this._tick(pending), Math.ceil(left - (seconds - 1) * SECOND_MS));
  }
}

module.exports = { ProximityLock, isAuthenticatedPhone };
