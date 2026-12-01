// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Shelf (shared/file-shelf.js): shaking a file being dragged here opens the shelf under the
// pointer. `shelfWatch {on}` adds a listen-only tap for the left button's down, drag and up only, so
// nothing runs while the button is up and no tap exists while the shelf is off. The same detector
// as Shake.swift; a shake counts only when the drag pasteboard holds files from this drag.
// Event: shelfShake {x, y} (global points, top-left origin, like Electron's screen).
import Cocoa

enum ShelfShake {
  private static var tap: CFMachPort?
  private static var source: CFRunLoopSource?
  private static let detector = ShakeDetector(stroke: 120, reversals: 4, window: 0.75, gap: 0.18)
  private static var pbCount = -1

  static func set(on: Bool) {
    if on == (tap != nil) { return }
    if !on {
      if let t = tap { CGEvent.tapEnable(tap: t, enable: false) }
      if let s = source { CFRunLoopRemoveSource(CFRunLoopGetMain(), s, .commonModes) }
      tap = nil
      source = nil
      return
    }
    let mask = (1 << CGEventType.leftMouseDown.rawValue) | (1 << CGEventType.leftMouseDragged.rawValue) | (1 << CGEventType.leftMouseUp.rawValue)
    guard let t = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .listenOnly,
                                    eventsOfInterest: CGEventMask(mask), callback: { _, type, e, _ in
      ShelfShake.on(type, e)
      return Unmanaged.passUnretained(e)
    }, userInfo: nil) else { log("shelf: no event tap (Input Monitoring)"); return }
    tap = t
    source = CFMachPortCreateRunLoopSource(nil, t, 0)
    CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
    CGEvent.tapEnable(tap: t, enable: true)
  }

  private static func on(_ type: CGEventType, _ e: CGEvent) {
    switch type {
    case .tapDisabledByTimeout, .tapDisabledByUserInput:
      if let t = tap { CGEvent.tapEnable(tap: t, enable: true) }
    case .leftMouseDown:
      pbCount = NSPasteboard(name: .drag).changeCount
      detector.reset()
    case .leftMouseDragged:
      let dx = e.getDoubleValueField(.mouseEventDeltaX), dy = e.getDoubleValueField(.mouseEventDeltaY)
      guard detector.feed(dx, dy) else { return }
      let pb = NSPasteboard(name: .drag)
      guard pb.changeCount != pbCount, pb.canReadObject(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) else { return }
      emit(["event": "shelfShake", "x": e.location.x, "y": e.location.y])
    default: break
    }
  }
}
