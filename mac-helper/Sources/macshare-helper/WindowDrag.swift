// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// For plugins (shared/plugin-services.js, computer.windowDrag): a window held by its title bar, and where the pointer is
// meanwhile. `deckDragWatch {on}` adds a listen-only tap for the left button's down, drag and up; no tap exists while no
// plugin asks. A click costs nothing: the window is looked up once the pointer has gone a little way with the button down,
// then asked for its place three times at most. One that didn't come along (text being selected, a slider) is left alone
// till the next press.
// Event: winDrag {at: start | move | end, wid, x, y} (global points, top-left origin, like Electron's screen).
import Cocoa

// Does the window go where the pointer goes? It may trail it a little; one that changes size is being resized.
func windowFollows(from a: CGRect, to b: CGRect, by d: CGPoint) -> Bool {
  guard abs(a.width - b.width) < 1, abs(a.height - b.height) < 1 else { return false }
  let far = hypot(d.x, d.y)
  return far >= 8 && hypot(b.minX - a.minX - d.x, b.minY - a.minY - d.y) <= far * 0.6
}

enum WindowDrag {
  private enum Phase { case idle, pressed, looking, dragging }
  private static var tap: CFMachPort?
  private static var source: CFRunLoopSource?
  private static var phase = Phase.idle
  private static var wid = 0, tries = 0
  private static var frame = CGRect.zero, at = CGPoint.zero
  private static var said = 0.0
  private static let step = 12.0, every = 0.06 // points between two looks; seconds between two moves told

  static func set(on: Bool) {
    if on == (tap != nil) { return }
    if !on {
      if phase == .dragging { say("end", at) }
      phase = .idle
      if let t = tap { CGEvent.tapEnable(tap: t, enable: false); CFMachPortInvalidate(t) }
      if let s = source { CFRunLoopRemoveSource(CFRunLoopGetMain(), s, .commonModes) }
      tap = nil
      source = nil
      return
    }
    let mask = (1 << CGEventType.leftMouseDown.rawValue) | (1 << CGEventType.leftMouseDragged.rawValue) | (1 << CGEventType.leftMouseUp.rawValue)
    guard let t = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .listenOnly,
                                    eventsOfInterest: CGEventMask(mask), callback: { _, type, e, _ in
      WindowDrag.on(type, e)
      return Unmanaged.passUnretained(e)
    }, userInfo: nil) else { log("window drag: no event tap (Input Monitoring)"); return }
    tap = t
    source = CFMachPortCreateRunLoopSource(nil, t, 0)
    CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
    CGEvent.tapEnable(tap: t, enable: true)
  }

  private static func on(_ type: CGEventType, _ e: CGEvent) {
    let p = e.location
    switch type {
    case .tapDisabledByTimeout, .tapDisabledByUserInput:
      if phase == .dragging { say("end", at) } // its button may have come up meanwhile
      phase = .idle
      if let t = tap { CGEvent.tapEnable(tap: t, enable: true) }
    case .leftMouseDown:
      phase = .pressed; at = p; tries = 0
    case .leftMouseUp:
      if phase == .dragging { say("end", p) }
      phase = .idle
    case .leftMouseDragged:
      if phase == .idle { return }
      if phase == .dragging {
        at = p
        let now = ProcessInfo.processInfo.systemUptime
        if now - said >= every { said = now; say("move", p) }
        return
      }
      guard hypot(p.x - at.x, p.y - at.y) >= step else { return }
      if phase == .pressed {
        guard let w = under(p) else { phase = .idle; return }
        (wid, frame) = w
        at = p; phase = .looking
        return
      }
      guard let now = place(of: wid) else { phase = .idle; return }
      if windowFollows(from: frame, to: now, by: CGPoint(x: p.x - at.x, y: p.y - at.y)) {
        phase = .dragging; at = p; said = ProcessInfo.processInfo.systemUptime
        say("start", p)
        return
      }
      tries += 1
      if tries >= 3 { phase = .idle; return }
      frame = now; at = p
    default: break
    }
  }

  private static func bounds(_ w: [String: Any]) -> CGRect? {
    guard let b = w[kCGWindowBounds as String] as? NSDictionary else { return nil }
    return CGRect(dictionaryRepresentation: b)
  }
  // The ordinary window in front at that point; nil when something else is there (the menu bar, the Dock, a panel).
  private static func under(_ p: CGPoint) -> (Int, CGRect)? {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    for w in list {
      guard let r = bounds(w), r.contains(p), ((w[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1) > 0,
            let n = (w[kCGWindowNumber as String] as? NSNumber)?.intValue else { continue }
      let layer = (w[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0
      if layer == 0 { return (n, r) }
      if layer < 20 { return nil } // what floats higher may be see-through and as big as the screen: look below it
    }
    return nil
  }
  private static func place(of wid: Int) -> CGRect? {
    guard let id = CGWindowID(exactly: wid) else { return nil }
    let list = CGWindowListCopyWindowInfo([.optionIncludingWindow], id) as? [[String: Any]]
    return list?.first.flatMap(bounds)
  }

  private static func say(_ what: String, _ p: CGPoint) {
    emit(["event": "winDrag", "at": what, "wid": wid, "x": p.x, "y": p.y])
  }
}
