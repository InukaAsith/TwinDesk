// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Failed pairing attempts per address (hostpair.js): after too many, the host refuses new
// pair.starts from that address for a while, so an attacker on the network can't keep asking.
'use strict';

const MAX = 5;
const WINDOW_MS = 10 * 60 * 1000;

// Loopback is our own Bluetooth/wired pipe, not an attacker on the network: 127.0.0.1, ::1, and
// an IPv4 loopback seen through an IPv6 socket (::ffff:127.x).
const loopback = (a) => a === '127.0.0.1' || a === '::1' || /^::ffff:127\./i.test(a || '');

class PairFails {
  constructor() { this.map = new Map(); } // address -> [timestamps within the window]

  fail(address) {
    if (!address || loopback(address)) return;
    this.map.set(address, this._live(address, Date.now()).concat(Date.now()));
  }

  locked(address) {
    if (loopback(address)) return false;
    const list = this._live(address, Date.now());
    if (!list.length) this.map.delete(address);
    return list.length >= MAX;
  }

  clear(address) { this.map.delete(address); }

  _live(address, now) {
    return (this.map.get(address) || []).filter((t) => now - t < WINDOW_MS);
  }
}

module.exports = { PairFails, MAX, WINDOW_MS };
