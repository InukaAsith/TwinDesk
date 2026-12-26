// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// UnlockStart.press with stand-ins: it sends no key. Run: swiftc -parse-as-library Sources/macshare-helper/UnlockStart.swift test/unlock-start.swift -o /tmp/t && /tmp/t
@main
struct UnlockStartTest {
  static func run(lockedFor: Int) -> (Bool, [String]) {
    var sent: [String] = [], looks = 0
    let done = UnlockStart.press(locked: { looks += 1; return looks <= lockedFor }, key: { sent.append("\($0)\($1 ? "v" : "^")") }, pause: {})
    return (done, sent)
  }
  static func main() {
    var r = run(lockedFor: 9)
    precondition(r.0 && r.1 == ["18v", "18^", "36v", "36^"])
    r = run(lockedFor: 0) // not locked: nothing at all
    precondition(!r.0 && r.1.isEmpty)
    r = run(lockedFor: 1) // unlocked in between: no Return into an app
    precondition(!r.0 && r.1 == ["18v", "18^"])
    print("unlock start: ok")
  }
}
