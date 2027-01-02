// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// For plugins (shared/plugin-trackpad.js): one finger sliding along an edge of the trackpad, the built-in one or a Magic
// Trackpad. `padEdges {edges, size}` watches those edges ("left,top"); none of them, and nothing is open. The fingers come from
// MultitouchSupport, the framework macOS itself reads trackpads with: it tells of them only while one is on the pad.
//
// A finger counts when it came down in the edge's strip, alone, and then goes along the edge. From there to its end the
// pointer stays where it is. Any other touch is left alone, and all of them while this Mac drives another computer.
// Event: padEdge {at: start | move | end, edge, by, pos}. by: how far it went along the edge, of the pad's side, up and right
// being more; pos: where it is along it, from the bottom or the left.
import Cocoa
import IOKit

enum PadEdges {
  private typealias Device = UnsafeMutableRawPointer
  private typealias Frame = @convention(c) (Device?, UnsafeMutableRawPointer?, Int32, Double, Int32) -> Int32
  private static let lib = dlopen("/System/Library/PrivateFrameworks/MultitouchSupport.framework/MultitouchSupport", RTLD_LAZY)
  private static func f<T>(_ name: String, _ type: T.Type) -> T? { lib.flatMap { dlsym($0, name) }.map { unsafeBitCast($0, to: type) } }
  private static let list = f("MTDeviceCreateList", (@convention(c) () -> Unmanaged<CFArray>?).self)
  private static let listen = f("MTRegisterContactFrameCallback", (@convention(c) (Device, Frame) -> Void).self)
  private static let unlisten = f("MTUnregisterContactFrameCallback", (@convention(c) (Device, Frame) -> Void).self)
  private static let start = f("MTDeviceStart", (@convention(c) (Device, Int32) -> Int32).self)
  private static let stop = f("MTDeviceStop", (@convention(c) (Device) -> Int32).self)
  private static let surface = f("MTDeviceGetSensorSurfaceDimensions", (@convention(c) (Device, UnsafeMutablePointer<Int32>, UnsafeMutablePointer<Int32>) -> Int32).self)

  private enum Phase { case none, landed, on, not }
  private static let q = DispatchQueue(label: "pad.edges", qos: .userInteractive) // all below is its own
  private static var devices: CFArray? // kept: the devices are the list's
  private static var open: [Device] = []
  private static var edges = Set<String>(), size = 0.06
  private static var phase = Phase.none, pad: Device?, who: Int32 = 0
  private static var zone = Set<String>(), edge = ""
  private static var x0 = 0.0, y0 = 0.0, by = 0.0, pos = 0.0, said = 0.0, heard = 0.0
  private static var held = CGPoint.zero
  private static var watchdog: DispatchSourceTimer?
  private static var port: IONotificationPortRef?, found: io_iterator_t = 0, woke: NSObjectProtocol?
  private static let go = 0.03, leave = 0.04, every = 0.012

  // {pads}: the trackpads there are.
  static func set(_ list: String, _ s: Double) -> [String: Any] {
    q.sync {
      let want = Set(list.split(separator: ",").map(String.init)), was = !edges.isEmpty
      size = min(0.2, max(0.02, s))
      edges = want
      if want.isEmpty { close(); let n = trackpads().1.count; return ["pads": n, "denied": false] }
      if !was || open.isEmpty { reopen() }
      return ["pads": open.count, "denied": false]
    }
  }

  // Not a Magic Mouse's back, nor a Touch Bar: what's at least 4 cm deep and wider than it's deep.
  private static func trackpads() -> (CFArray?, [Device]) {
    guard let all = list?()?.takeRetainedValue() else { return (nil, []) }
    var l: [Device] = []
    for i in 0..<CFArrayGetCount(all) {
      guard let p = CFArrayGetValueAtIndex(all, i) else { continue }
      let d = Device(mutating: p)
      var w: Int32 = 0, h: Int32 = 0
      if let surface = surface, surface(d, &w, &h) == 0, w > 0, h < 4000 || w < h { continue } // hundredths of a mm
      l.append(d)
    }
    return (all, l)
  }

  private static let frame: Frame = { d, touches, n, _, _ in
    guard let d = d else { return 0 }
    // A touch is 96 bytes: its finger's number at 16, its state at 20 (3, 4: on the pad), its place at 32 and 36, from the bottom left.
    var on = 0, id: Int32 = 0, x = 0.0, y = 0.0
    for i in 0..<Int(max(0, n)) {
      guard let t = touches?.advanced(by: i * 96) else { break }
      let state = t.load(fromByteOffset: 20, as: Int32.self)
      guard state == 3 || state == 4 else { continue }
      on += 1
      id = t.load(fromByteOffset: 16, as: Int32.self)
      x = Double(t.load(fromByteOffset: 32, as: Float.self))
      y = Double(t.load(fromByteOffset: 36, as: Float.self))
    }
    q.async { PadEdges.touch(d, on, id, x, y) }
    return 0
  }

  private static func reopen() {
    close(quietly: true)
    (devices, open) = trackpads()
    for d in open { listen?(d, frame); _ = start?(d, 0) }
    if port != nil { return }
    // One that comes later (Bluetooth), and all of them after sleep.
    woke = NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: nil) { _ in again(after: 2) }
    port = IONotificationPortCreate(kIOMainPortDefault)
    IONotificationPortSetDispatchQueue(port, q)
    IOServiceAddMatchingNotification(port, kIOFirstMatchNotification, IOServiceMatching("AppleMultitouchDevice"), { _, it in
      if PadEdges.drain(it) > 0 { PadEdges.again(after: 1) }
    }, nil, &found)
    _ = drain(found) // those there already
  }
  private static func drain(_ it: io_iterator_t) -> Int {
    var n = 0
    while case let o = IOIteratorNext(it), o != 0 { IOObjectRelease(o); n += 1 }
    return n
  }
  private static func again(after s: Double) { q.asyncAfter(deadline: .now() + s) { if !edges.isEmpty { reopen() } } }

  private static func close(quietly: Bool = false) {
    done(.none)
    for d in open { unlisten?(d, frame); _ = stop?(d) }
    open = []; devices = nil; pad = nil
    if quietly { return }
    if let w = woke { NSWorkspace.shared.notificationCenter.removeObserver(w); woke = nil }
    if found != 0 { IOObjectRelease(found); found = 0 }
    if let p = port { IONotificationPortDestroy(p); port = nil }
  }

  private static func done(_ next: Phase) {
    if phase == .on {
      say("end")
      watchdog?.cancel(); watchdog = nil
      if !Capture.shared.capturing { CGAssociateMouseAndMouseCursorPosition(1) }
    }
    phase = next
  }

  private static func touch(_ d: Device, _ n: Int, _ id: Int32, _ x: Double, _ up: Double) {
    guard open.contains(d) else { return }
    if pad != nil, pad != d, phase == .on || phase == .landed { return } // the other trackpad meanwhile
    heard = ProcessInfo.processInfo.systemUptime
    if n == 0 { done(.none); pad = nil; return }
    pad = d
    if phase == .not { return }
    if n > 1 || (phase != .none && id != who) || CGEventSource.buttonState(.combinedSessionState, button: .left) { return done(.not) }
    let y = 1 - up
    if phase == .none {
      let t = size * 1.5 // a pad is wider than high: about as much of it above and below
      zone = edges.intersection([(x < size, "left"), (x > 1 - size, "right"), (y < t, "top"), (y > 1 - t, "bottom")].filter { $0.0 }.map { $0.1 })
      if zone.isEmpty || Capture.shared.capturing { phase = .not; return }
      phase = .landed; who = id; x0 = x; y0 = y
      held = CGEvent(source: nil)?.location ?? .zero
      return
    }
    let dx = x - x0, dy = y - y0
    if phase == .landed { // in a corner: whichever way it goes
      if abs(dy) >= go, abs(dy) > abs(dx), let e = zone.first(where: { $0 == "left" || $0 == "right" }) { edge = e }
      else if abs(dx) >= go, abs(dx) > abs(dy), let e = zone.first(where: { $0 == "top" || $0 == "bottom" }) { edge = e }
      else { if abs(dx) > leave || abs(dy) > leave { phase = .not }; return }
      if Capture.shared.capturing { phase = .not; return }
      x0 = x; y0 = y; by = 0
      pos = edge == "left" || edge == "right" ? up : x
      phase = .on
      CGAssociateMouseAndMouseCursorPosition(0)
      CGWarpMouseCursorPosition(held) // where it was before the finger moved it a little
      let w = DispatchSource.makeTimerSource(queue: q) // a trackpad gone meanwhile never says the finger lifted
      w.schedule(deadline: .now() + 1, repeating: 1)
      w.setEventHandler { if ProcessInfo.processInfo.systemUptime - heard > 1 { done(.not) } }
      w.resume()
      watchdog = w
      return say("start")
    }
    if Capture.shared.capturing { return done(.not) }
    let now = edge == "left" || edge == "right" ? -dy : dx
    if abs(now - by) < 0.0005 { return }
    by = now
    pos = edge == "left" || edge == "right" ? up : x
    if heard - said >= every { say("move") }
  }

  private static func say(_ at: String) {
    said = ProcessInfo.processInfo.systemUptime
    emit(["event": "padEdge", "at": at, "edge": edge, "by": (by * 10000).rounded() / 10000, "pos": (pos * 10000).rounded() / 10000])
  }
}

// The light under a Mac's keys (`deckKeyLight`, `deckKeyLightSet {level}`), as the keys for it change it: CoreBrightness, looked up when
// it's asked for. Macs without one have no keyboard in its list.
enum KeyLight {
  private static let client: NSObject? = {
    guard dlopen("/System/Library/PrivateFrameworks/CoreBrightness.framework/CoreBrightness", RTLD_LAZY) != nil, let c = NSClassFromString("KeyboardBrightnessClient") as? NSObject.Type else { return nil }
    return c.init()
  }()
  private static func id() -> UInt64? {
    let s = NSSelectorFromString("copyKeyboardBacklightIDs")
    guard let c = client, c.responds(to: s), let l = c.perform(s)?.takeRetainedValue() as? [NSNumber] else { return nil }
    return l.first?.uint64Value
  }
  static func level() -> Double? {
    let s = NSSelectorFromString("brightnessForKeyboard:")
    guard let c = client, let k = id(), c.responds(to: s), let m = class_getMethodImplementation(type(of: c), s) else { return nil }
    let v = unsafeBitCast(m, to: (@convention(c) (NSObject, Selector, UInt64) -> Float).self)(c, s, k)
    return v.isFinite ? Double(max(0, min(1, v))) : nil
  }
  static func set(_ level: Double) throws {
    let s = NSSelectorFromString("setBrightness:forKeyboard:")
    guard let c = client, let k = id(), c.responds(to: s), let m = class_getMethodImplementation(type(of: c), s) else { throw HelperError(message: "This Mac has no light under its keys") }
    _ = unsafeBitCast(m, to: (@convention(c) (NSObject, Selector, Float, UInt64) -> Bool).self)(c, s, Float(max(0, min(1, level))), k)
  }
}
