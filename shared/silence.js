// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// How long the other computer has been silent while input is shared (every kvm.js, its 250 ms watch).
// Counted from the crossing (a link idle at home was last heard a while ago), then from each look that
// finds something new was heard. Only whether lastRx changed matters, not what it says, and the time is
// the monotonic clock's: the computer's clock set back or forward (a time sync) changes nothing.
'use strict';

const { performance } = require('perf_hooks');

class Silence {
  constructor(now = () => performance.now()) {
    this.now = now;
    this.start();
  }

  // Input is shared from now on.
  start() {
    this.at = this.now();
    this.rx = null; // not looked at yet
  }

  // lastRx: when the other computer was last heard, on any clock.
  ms(lastRx) {
    if (this.rx !== null && lastRx !== this.rx) this.at = this.now();
    this.rx = lastRx;
    return this.now() - this.at;
  }
}

module.exports = { Silence };
