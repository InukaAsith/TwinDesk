// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Shake to bring the pointer home: while capturing, a quick left-right shake of this Mac's mouse or
// trackpad emits {"event":"shake"} and Node takes the input back here (kvm.js, kvm.shakeHome).
// Fed after the move has gone (lane or stdout), so it adds nothing in front of it: a few compares,
// no allocation. Same rules in windows-helper Shake.cs and linux-helper shake.c:
// a stroke is STROKE pt one way before it turns; REVERSALS turns within WINDOW s is a shake; a
// pause of GAP s or a short wiggle starts over; after one, COOLDOWN s of the rest doesn't count.
import Foundation

/// One detector's state; Shake.home (while capturing) and ShelfShake's (a file drag here) each own one.
/// The shelf's is gentler (ShelfShake): a file held in a drag is shaken less far and less often.
final class ShakeDetector {
  private let STROKE: Double, REVERSALS: Int, WINDOW: Double, GAP: Double, COOLDOWN = 1.0
  private var dir = 0, run = 0.0, last = 0.0, quiet = 0.0
  private var turns: [Double], nTurns = 0, head = 0

  init(stroke: Double = 80, reversals: Int = 4, window: Double = 0.8, gap: Double = 0.2) {
    STROKE = stroke; REVERSALS = reversals; WINDOW = window; GAP = gap
    turns = [Double](repeating: 0, count: reversals)
  }

  func reset() {
    dir = 0
    run = 0
    nTurns = 0
  }

  /// True once per shake.
  func feed(_ dx: Double, _ dy: Double) -> Bool {
    let now = ProcessInfo.processInfo.systemUptime
    if now < quiet { return false }
    if now - last >= GAP { reset() }
    last = now
    if abs(dx) < 1 || abs(dy) > abs(dx) * 2 { return false } // mostly up or down: not a shake
    let d = dx > 0 ? 1 : -1
    if d == dir {
      run += abs(dx)
      return false
    }
    if dir != 0 && run >= STROKE {
      turns[head] = now // a ring of the last REVERSALS turns
      head = (head + 1) % REVERSALS
      nTurns = min(nTurns + 1, REVERSALS)
    } else if dir != 0 { nTurns = 0 }
    dir = d
    run = abs(dx)
    // full ring: turns[head] is the oldest of the last REVERSALS
    if nTurns == REVERSALS && now - turns[head] <= WINDOW {
      reset()
      quiet = now + COOLDOWN
      return true
    }
    return false
  }
}

enum Shake {
  private static let home = ShakeDetector()
  static func feed(_ dx: Double, _ dy: Double) {
    if home.feed(dx, dy) { emit(["event": "shake"]) }
  }
}
