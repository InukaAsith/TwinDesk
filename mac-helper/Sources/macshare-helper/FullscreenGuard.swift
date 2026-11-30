// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Keep the pointer here while an app is fullscreen (kvmConfig stayFullscreen, #373): a game, a video
// or a presentation in front doesn't lose the pointer at the screen's edge. Looked at only when the
// pointer pushes on an edge (crossingAllowed), at most every 0.3 s, never in a loop. The front app
// has a window covering a whole display (a full-screen Space, a game, Keynote playing); a zoomed
// window leaves the menu bar, so it doesn't count. The hotkey still switches.
import AppKit

enum FullscreenGuard {
  private static var last: (at: TimeInterval, value: Bool) = (0, false)

  static func active() -> Bool {
    let now = ProcessInfo.processInfo.systemUptime
    if now - last.at < 0.3 { return last.value }
    let v = compute()
    last = (now, v)
    return v
  }

  private static func compute() -> Bool {
    guard let app = NSWorkspace.shared.frontmostApplication, app.bundleIdentifier != "com.apple.finder" else { return false }
    let pid = app.processIdentifier
    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return false }
    var ids = [CGDirectDisplayID](repeating: 0, count: 16)
    var count: UInt32 = 0
    guard CGGetActiveDisplayList(16, &ids, &count) == .success else { return false }
    let screens = ids.prefix(Int(count)).map { CGDisplayBounds($0) }
    for w in list {
      guard (w[kCGWindowOwnerPID as String] as? Int32) == pid, (w[kCGWindowLayer as String] as? Int) == 0,
            let dict = w[kCGWindowBounds as String] as? NSDictionary,
            let r = CGRect(dictionaryRepresentation: dict as CFDictionary) else { continue }
      if screens.contains(where: { r.minX <= $0.minX && r.minY <= $0.minY && r.maxX >= $0.maxX && r.maxY >= $0.maxY }) { return true }
    }
    return false
  }
}
