// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The bytes of a stream waiting to be parsed, in the pieces they came in. Joining every piece to the
// ones before it (Buffer.concat on each 'data') copies a big frame again and again while it arrives:
// a 1 MB keyframe in 64 KB pieces moved 8 MB. Here its bytes are copied once, when they're all in.
//   push(chunk); length; take(n) → the first n bytes (a view of a piece when they're in one, so only
//   for reading now); own(n) → the same in memory of their own (kept, or sent to a window: a view
//   would take the whole piece with it). Never ask for more than length.
'use strict';

class ByteQueue {
  constructor() {
    this.list = [];
    this.length = 0;
  }

  push(chunk) {
    if (!chunk.length) return;
    this.list.push(chunk);
    this.length += chunk.length;
  }

  take(n) {
    const first = this.list[0];
    if (!first || first.length < n) return this.own(n);
    this.length -= n;
    if (first.length === n) this.list.shift();
    else this.list[0] = first.subarray(n);
    return first.subarray(0, n);
  }

  own(n) {
    if (n > this.length) throw new RangeError(`${n} bytes of ${this.length}`);
    const out = Buffer.allocUnsafeSlow(n); // exactly n: not a slice of Node's shared 8 KB pool
    let at = 0, used = 0;
    while (at < n) {
      const piece = this.list[used];
      const left = n - at;
      if (piece.length <= left) {
        out.set(piece, at);
        at += piece.length;
        used++;
      } else {
        out.set(piece.subarray(0, left), at);
        this.list[used] = piece.subarray(left);
        at = n;
      }
    }
    if (used) this.list.splice(0, used);
    this.length -= n;
    return out;
  }
}

module.exports = { ByteQueue };
