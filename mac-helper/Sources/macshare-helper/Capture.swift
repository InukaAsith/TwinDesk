// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Event tap for shared cursor/keyboard: edge push at home, Right-Option double-tap,
// capture (swallow + report as `ev`) per device class, dead-man, return edge while driven.
// Safety rules from Beamer's design: the callback only does cheap work and enqueues output; our
// own injections are skipped; the hotkey stops capture locally first; releases of keys pressed
// remotely are swallowed at home; no crossing during a drag.
import Cocoa
import Darwin

/// A stretch of a side where the pointer may cross (kvmConfig / armReturn zones): side nil = every side.
struct Zone {
  let side: String?
  let range: ClosedRange<Double>
}

private let tapCallback: CGEventTapCallBack = { _, type, event, _ in
  Capture.shared.handle(type, event)
}

private let sessionTapCallback: CGEventTapCallBack = { _, type, event, _ in
  Capture.shared.handleSession(type, event)
}

private let wheelTapCallback: CGEventTapCallBack = { _, type, event, _ in
  Capture.shared.handleWheel(type, event)
}

private func now() -> Double { ProcessInfo.processInfo.systemUptime }

// Hiding the pointer from a background process needs the window server's "SetsCursorInBackground"
// connection property (private; the same call Synergy/Barrier-style tools use).
@_silgen_name("_CGSDefaultConnection") private func _CGSDefaultConnection() -> Int32
@_silgen_name("CGSSetConnectionProperty")
private func CGSSetConnectionProperty(_ cid: Int32, _ target: Int32, _ key: CFString, _ value: CFTypeRef) -> CGError

/// The pointer is hidden on this Mac while it is on the other computer. Balanced: one hide, one show.
enum PointerVisibility {
  private static var hidden = false
  private static var allowed = false

  static func hide() {
    guard !hidden else { return }
    if !allowed {
      let cid = _CGSDefaultConnection()
      _ = CGSSetConnectionProperty(cid, cid, "SetsCursorInBackground" as CFString, kCFBooleanTrue)
      allowed = true
    }
    CGDisplayHideCursor(CGMainDisplayID())
    hidden = true
  }

  static func show() {
    guard hidden else { return }
    CGDisplayShowCursor(CGMainDisplayID())
    hidden = false
  }
}

final class Capture {
  static let shared = Capture()

  private var tap: CFMachPort?
  private var wheelTap: CFMachPort?
  private var wheelTracker = WheelScrollTracker()
  private var wheelDrain = WheelMomentumDrain()
  private var wheelDrainWork: DispatchWorkItem?
  private var sessionTap: CFMachPort?
  private var sessionTapEnabled = false
  private let ownPid = Int32(getpid())
  private var syntheticMods = SyntheticMods()
  private var deferredKeys = Set<UInt16>()
  // kvmConfig. The parts inside #if MULTI are Multi-device's helper (macshare-helper-multi, built with
  // -D MULTI, docs/multi-device.md): several watched edges. The #else parts are the one-to-one helper's.
#if MULTI
  private var sides = ["right"]     // the edges watched (kvmConfig `sides`)
#else
  private var side = "right"
#endif
  private var resistance = 120.0
  private var edgeEnabled = false   // driveOther && mouse && link up (main decides)
  private var cfgKeyboard = true    // capture the keyboard when crossing at the edge
  private var dragFiles = true      // carry file drags across the edge (drag.policy, both sides)
  var crossingModifier = ""         // empty: the normal edge needs no held modifier
  var stayFullscreen = false        // #373: the pointer stays while an app is fullscreen (FullscreenGuard.swift)
  var returnRequiresModifier = false // false for an older driver without modifier-state support
  var remoteCrossingFlags: CGEventFlags = []
  private var crossingWatch = false
  // capture
  private(set) var capturing = false
  private var capMouse = false, capKeyboard = false
  var gestures = true // Send trackpad gestures (k.ge) while capturing
  private var dock: (motion: Int64, progress: Double)? = nil // the dock swipe in progress
  private var pinnedAt: CGPoint?            // where the pointer stays (hidden) while it is on the other computer
  private var leftAt: CGPoint?              // where it left (pinnedAt moves with our own injected pointer)
  private var captureSide: String?          // edge we left through, for the return arrival guard when stopCapture gets no side
  private var lastCommand = 0.0
  private var deadman: Timer?
#if MULTI
  // edge / return edge push, one state per side
  private var edgeBy: [String: (push: Double, at: Double, since: Double)] = [:]
  private var retBy: [String: (push: Double, at: Double, since: Double)] = [:]
  private var returnSides: [String] = []
#else
  // edge / return edge push
  private var edge = (push: 0.0, at: 0.0, since: 0.0)
  private var ret = (push: 0.0, at: 0.0, since: 0.0)
  private var returnSide: String?
#endif
  // The emergency return shortcut (#178), one-to-one and Multi-device.
  var emergencyActive = false
  var emergencyShortcut = EmergencyShortcut(EmergencyShortcut.fallback)
  private var emergencyGate = EmergencyInputGate()
  var allowsRemoteInput: Bool { emergencyGate.allowsInput }

  func setEmergencyActive(_ on: Bool) {
    emergencyActive = on
    emergencyGate.session(active: on)
  }
  private var returnResistance = 120.0
  // Driven (armReturn on): the first input from this Mac's own mouse or trackpad takes the Mac back
  // (`local`): main sends the input home, so the driver gets its own pointer again where it left
  // and the two pointers stay apart. A move counts once it went `localPx` (not a resting palm), and
  // nothing counts in the first `localGrace` after the watch began.
  private var localWatch = false
  private var localSince = 0.0, localAt = 0.0, localAcc = 0.0
  private let localPx = 6.0, localGrace = 0.3
  // kvmConfig takeBack (off with Sync touchpads): our own input never takes the Mac back, the return
  // watch stays on and either mouse crosses.
  var takeBack = true {
    didSet { if !takeBack { localWatch = false } }
  }
  // Where along the side the other computer's monitors touch ours (shared/kvm-geom.js zones, 0–1 of
  // the bounding box, as `offset`): the edge and the way back only cross inside them. nil: anywhere.
  var edgeZones: [Zone]?
  var returnZones: [Zone]?
  // Explicit portals are opt-in (one-to-one and Multi-device). Invalid or disconnected displays are ignored by the callback.
  struct PortalTarget {
    let display: CGDirectDisplayID
    let side: String
    let from: Double, to: Double
  }
  struct Portal {
    let id: String, side: String
    let display: CGDirectDisplayID
    let from: Double, to: Double
    let flags: CGEventFlags
    let key: UInt16?
    let localTarget: PortalTarget?
  }
  struct PortalReturn {
    let display: CGDirectDisplayID
    let side: String
    let from: Double, to: Double
    var modifiers: [String] = [] // held to go back through it (Multi-device, kvm.portalKeys)
  }
  var portalReturn: PortalReturn?
#if MULTI
  // Came in through a portal: every portal from the driver to this Mac is a way back, each to its own place there.
  var portalReturns: [PortalReturn] = []
  // false: come over an ordinary edge, so the edges lead back too, beside the portals
  var portalOnly = true
#endif
  var portals: [Portal] = [] { didSet { portalPush.removeAll(); lastPortalPoint = nil } }
  private var portalPush: [String: (push: Double, at: Double, since: Double)] = [:]
  private var lastPortalPoint: (point: CGPoint, at: Double)?
  // On the edge the pointer arrived through: outbound crossing waits `cooldown` (kvmConfig
  // `cooldownMs`). Inward motion or another edge is unaffected.
  private var cooldown = 0.25
  var guardWindow = 0.5 // kvmConfig `arrivalGuardMs`
  var guardInwardPx = 8.0 // kvmConfig `arrivalGuardPx`
  // A push crosses once it went `resistance` outward and lasted `dwell` (kvmConfig `dwellMs`,
  // KVM_EDGE_DWELL_MS; none with no resistance): the end of a quick flick that reaches the edge
  // is over by then, a push meant to cross goes on.
  var dwell = 0.15
  private var lastCross = 0.0
  private var arrival: PortalArrivalGuard?
  private var dragPbCount = -1             // drag pasteboard changeCount when the left button went down
  // hotkey: a right-hand modifier, double-tapped (kvmConfig `hotkey`; default Right Option, kVK 0x3D, device flag 0x40)
  private var hkStage = 0, hkAt = 0.0
  private var hkKeys: [UInt16: UInt64] = [0x3D: 0x40] // keycode -> device flag ("Alt" = both Option keys)
  // While capturing, a hotkey press waits: sent (k.kd) only if another key or a click follows, so
  // shortcuts with it work on the other computer and a plain tap never reaches it.
  private var hkPending: UInt16?
  // keys
  private var remoteDown = Set<UInt16>()  // pressed while capturing (went to the other machine)
  private var swallowUps = Set<UInt16>()  // their releases, to swallow at home
  private var localDown = Set<UInt16>()   // pressed at home (their releases stay local)

  /// Any command from main counts as a keepalive.
  func touch() { lastCommand = now() }

  func startTap() -> Bool {
    if tap != nil { return true }
    let types: [CGEventType] = [.mouseMoved, .leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp,
                                .otherMouseDown, .otherMouseUp, .leftMouseDragged, .rightMouseDragged,
                                .otherMouseDragged, .scrollWheel, .keyDown, .keyUp, .flagsChanged]
    var mask = types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }
    for raw in Capture.gestureTypes { mask |= CGEventMask(1) << CGEventMask(raw) } // trackpad gestures
    mask |= CGEventMask(1) << CGEventMask(Capture.systemDefined) // volume, brightness, media keys
    guard let t = CGEvent.tapCreate(tap: .cghidEventTap, place: .headInsertEventTap, options: .defaultTap,
                                    eventsOfInterest: mask, callback: tapCallback, userInfo: nil) else {
      log("event tap failed: Accessibility / Input Monitoring not granted?")
      return false
    }
    tap = t
    CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, t, 0), .commonModes)
    CGEvent.tapEnable(tap: t, enable: true)
    log("event tap on")
    return true
  }

  // A separate wheel-only session tap keeps keyboard sharing independent and runs
  // after HID wheel filters (e.g. LinearMouse) that may swallow HID events and post
  // processed pixel streams plus scroll companion gestures directly to the session.
  private func setWheelTapEnabled(_ on: Bool) {
    if let t = wheelTap, !CFMachPortIsValid(t) { wheelTap = nil }
    if on && wheelTap == nil {
      let mask = (CGEventMask(1) << CGEventType.scrollWheel.rawValue)
        | (CGEventMask(1) << CGEventMask(wheelCompanionGestureType))
      guard let t = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .defaultTap,
                                      eventsOfInterest: mask, callback: wheelTapCallback, userInfo: nil) else {
        log("wheel session tap unavailable; using HID")
        return
      }
      wheelTap = t
      CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, t, 0), .commonModes)
    }
    if let t = wheelTap { CGEvent.tapEnable(tap: t, enable: on) }
  }

  private func beginWheelDrain() {
    wheelDrainWork?.cancel()
    wheelDrain.begin(until: now() + 1.5)
    let work = DispatchWorkItem { [weak self] in
      guard let self = self, !(self.capturing && self.capMouse) else { return }
      self.cancelWheelDrain()
    }
    wheelDrainWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5, execute: work)
  }

  private func cancelWheelDrain() {
    wheelDrainWork?.cancel()
    wheelDrainWork = nil
    wheelDrain.cancel()
    if !capturing || !capMouse { setWheelTapEnabled(false) }
  }

  func handleWheel(_ type: CGEventType, _ event: CGEvent) -> Unmanaged<CGEvent>? {
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
      // Not wanted now: leave it off. macOS answers every tapEnable(false) with this notice, even for a
      // tap that is off already, so turning it off again here never ends: the main thread spins, the main
      // tap ends up off, and the pointer stops crossing (mac-helper/dev/wheel-tap-off-test.swift).
      if (capturing && capMouse) || wheelDrain.isActive(now: now()) { setWheelTapEnabled(true) }
      return Unmanaged.passUnretained(event)
    }
    if capturing && capMouse {
      let action = wheelAction(event, atSession: true, sessionEnabled: true,
                               sharingMouse: true, injectedMark: injectedMark)
      if event.type == .scrollWheel && action != .pass {
        wheelTracker.observeSessionWheel(event, now: now())
      }
      if let message = action.message {
        ev(message)
        return nil
      }
      return action == .swallow ? nil : Unmanaged.passUnretained(event)
    }
    if wheelDrain.shouldSwallowSession(event, now: now(), injectedMark: injectedMark) {
      if !wheelDrain.active { cancelWheelDrain() }
      return nil
    }
    if !wheelDrain.active { cancelWheelDrain() }
    return Unmanaged.passUnretained(event)
  }

  private func ensureSessionTap() -> Bool {
    if sessionTap != nil { return true }
    let mask = CGEventMask(1) << CGEventType.keyDown.rawValue | CGEventMask(1) << CGEventType.keyUp.rawValue
    guard let t = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap,
                                    eventsOfInterest: mask, callback: sessionTapCallback, userInfo: nil) else {
      return false
    }
    sessionTap = t
    CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, t, 0), .commonModes)
    CGEvent.tapEnable(tap: t, enable: false)
    return true
  }

  private func setSessionTapEnabled(_ on: Bool) {
    if on {
      sessionTapEnabled = ensureSessionTap()
      if let t = sessionTap { CGEvent.tapEnable(tap: t, enable: sessionTapEnabled) }
    } else {
      sessionTapEnabled = false
      if let t = sessionTap { CGEvent.tapEnable(tap: t, enable: false) }
    }
  }

#if MULTI
  func configure(sides: [String], resistance: Double, edgeEnabled: Bool, keyboard: Bool, dragFiles: Bool, hotkey: String, cooldown: Double) {
    // "AltRight", "AltLeft" or "Alt" (either side); same for Control, Shift, Meta.
    let names = ["Alt", "Control", "Shift", "Meta"].contains(hotkey) ? [hotkey + "Left", hotkey + "Right"] : [hotkey]
    var keys: [UInt16: UInt64] = [:]
    for n in names { if let kc = KeyCodes.toMac[n], let m = KeyCodes.modifiers[n] { keys[kc] = m.device } }
    if !keys.isEmpty && keys != hkKeys {
      hkKeys = keys
      hkStage = 0
      hkPending = nil
    }
    self.dragFiles = dragFiles
    self.sides = sides
    self.resistance = resistance
    self.edgeEnabled = edgeEnabled
    self.cfgKeyboard = keyboard
    self.cooldown = cooldown
    edgeBy.removeAll()
  }
#else
  func configure(side: String, resistance: Double, edgeEnabled: Bool, keyboard: Bool, dragFiles: Bool, hotkey: String, cooldown: Double) {
    // "AltRight", "AltLeft" or "Alt" (either side); same for Control, Shift, Meta.
    let names = ["Alt", "Control", "Shift", "Meta"].contains(hotkey) ? [hotkey + "Left", hotkey + "Right"] : [hotkey]
    var keys: [UInt16: UInt64] = [:]
    for n in names { if let kc = KeyCodes.toMac[n], let m = KeyCodes.modifiers[n] { keys[kc] = m.device } }
    if !keys.isEmpty && keys != hkKeys {
      hkKeys = keys
      hkStage = 0
      hkPending = nil
    }
    self.dragFiles = dragFiles
    self.side = side
    self.resistance = resistance
    self.edgeEnabled = edgeEnabled
    self.cfgKeyboard = keyboard
    self.cooldown = cooldown
    edge.push = 0
  }
#endif

  // MARK: capture

  func startCapture(mouse: Bool, keyboard: Bool, pin: CGPoint? = nil, side: String? = nil) {
    if capturing { stopCapture(side: nil, offset: nil) }
    capturing = true
    capMouse = mouse
    capKeyboard = keyboard
    captureSide = side
    crossingWatch = false
    lastCross = now()
    arrival = nil
    if mouse {
      CGAssociateMouseAndMouseCursorPosition(0) // pointer frozen, deltas still arrive
      if let pin = pin { CGWarpMouseCursorPosition(pin) }
      pinnedAt = pin ?? CGEvent(source: nil)?.location
      leftAt = pinnedAt
      lastPortalPoint = nil
      // Hide it once the leaving animation and a drag hand-off at the edge had their moment.
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { [weak self] in
        if let self = self, self.capturing, self.capMouse { PointerVisibility.hide() }
      }
    }
    touch()
    deadman?.invalidate()
    deadman = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
      guard let self = self, self.capturing, now() - self.lastCommand > 1.5 else { return }
      self.stopCapture(side: nil, offset: nil, allowDrain: false)
      emit(["event": "captureEnded", "reason": "deadman"])
    }
    cancelWheelDrain()
    wheelTracker.reset()
    setWheelTapEnabled(mouse)
    setSessionTapEnabled(keyboard)
  }

  func stopCapture(side: String?, offset: Double?, allowDrain: Bool = true) {
    guard capturing else { return }
    capturing = false
    crossingWatch = false
    hkPending = nil
    let shouldDrain = allowDrain && wheelTap != nil && wheelTracker.shouldDrainOnStop(now: now())
    wheelTracker.reset()
    if shouldDrain {
      beginWheelDrain()
    } else {
      cancelWheelDrain()
    }
    setSessionTapEnabled(false)
    deferredKeys.removeAll()
    for action in syntheticMods.releaseAll(remoteDown: &remoteDown) {
      ev(["t": action.down ? "k.kd" : "k.ku", "code": action.domCode])
    }
    syntheticMods.reset()
    deadman?.invalidate()
    deadman = nil
    if capMouse { CGAssociateMouseAndMouseCursorPosition(1) }
    var moved: CGPoint? = nil // our injected pointer moved the pin: where it left
    if let p = pinnedAt, let l = leftAt, abs(p.x - l.x) > 0.5 || abs(p.y - l.y) > 0.5 { moved = l }
    pinnedAt = nil
    leftAt = nil
    PointerVisibility.show()
    if let side = side, let offset = offset {
      let p = Screens.edgePoint(side: side, offset: offset)
      warp(p)
      Flash.shared.arrive(at: p, side: side) // back on this Mac
    } else if let back = moved {
      warp(back) // our injected pointer moved it (a moved window used over there): back where it left
      Flash.shared.arrive(at: back, side: nil)
    } else {
      Flash.shared.arrive(at: CGEvent(source: nil)?.location ?? .zero, side: nil)
    }
    swallowUps.formUnion(remoteDown)
    remoteDown.removeAll()
    let arriveSide = side ?? captureSide
    captureSide = nil
    arrived(side: arriveSide)
  }

  func watchCrossingFlags() {
    guard capturing && capMouse else { return }
    crossingWatch = true
    ev(["t": "k.mod", "flags": crossingBits(CGEventSource.flagsState(.combinedSessionState))])
  }

  /// Our own injected pointer (a window moved to the other computer, used from its copy there while
  /// this Mac drives it) put the hidden pointer at `p`: it stays there, not warped back to the pin.
  /// Warping back fought every injected move, and each warp held the mouse still for a moment, so
  /// this Mac's pointer couldn't get into that copy.
  func injectedPointer(at p: CGPoint) {
    if capturing && capMouse && pinnedAt != nil { pinnedAt = p }
  }

  /// The pointer came to this computer (back home, or placed by the driver) through `side`, or by
  /// the hotkey (nil). Starts the cooldown and the arrival guard, and clears every push.
  func arrived(side: String?) {
    lastCross = now()
    arrival = side.map { PortalArrivalGuard(side: $0, at: lastCross, inward: 0.0) }
    portalPush.removeAll()
    lastPortalPoint = nil
#if MULTI
    edgeBy.removeAll()
    retBy.removeAll()
#else
    edge.push = 0
    ret.push = 0
#endif
  }

  /// The sides where an injected move must stop at the edge rather than jump onto a display past it.
  /// Read for every injected move: the same array until the side changes, never a new one per move.
#if !MULTI
  private var stopsSide: String?
  private var stopsKnown = false
  private var stopsList: [String] = []
#endif
  var returnStops: [String] {
#if MULTI
    return portalReturns.isEmpty || !portalOnly ? returnSides : []
#else
    if portalReturn != nil { return [] }
    if !stopsKnown || stopsSide != returnSide {
      stopsKnown = true
      stopsSide = returnSide
      stopsList = returnSide.map { [$0] } ?? []
    }
    return stopsList
#endif
  }

  func portalReturnStops(for flags: CGEventFlags) -> [PortalReturnStop] {
#if MULTI
    guard !returnSides.isEmpty || !portalReturns.isEmpty else { return [] }
    return portalReturns.compactMap { portal in
      guard portal.modifiers.allSatisfy({ allowsCrossing(required: $0, flags: flags) }) else { return nil }
      return Capture.stop(portal)
    }
#else
    guard !returnRequiresModifier || allowsCrossing(required: crossingModifier, flags: flags),
          let portal = portalReturn, returnSide != nil, let stop = Capture.stop(portal) else { return [] }
    return [stop]
#endif
  }

  private static func stop(_ portal: PortalReturn) -> PortalReturnStop? {
    guard CGDisplayIsActive(portal.display) != 0 else { return nil }
    return PortalReturnStop(display: CGDisplayBounds(portal.display), side: portal.side, range: portal.from...portal.to)
  }

  func warp(_ p: CGPoint) {
    CGWarpMouseCursorPosition(p)
    CGAssociateMouseAndMouseCursorPosition(1) // also ends the ~0.25 s local-event suppression after a warp
  }

#if MULTI
  func armReturn(on: Bool, sides: [String], resistance: Double) {
    watchLocal(on)
    if !on { portalReturns = [] }
    returnSides = on ? sides : []
    returnResistance = resistance
    retBy.removeAll()
  }

  /// Return-edge check while driven; called for local moves and for injected relative moves.
  /// Any armed side counts: the way back to the driver, or an edge that leads on to another device.
  func checkReturn(_ p: CGPoint, dx: Double, dy: Double, flags: CGEventFlags) {
    if dx != 0 || dy != 0 {
      arrival = portalAdvanceArrival(arrival, now: now(), dx: dx, dy: dy, guardWindow: guardWindow)
    }
    guard !returnSides.isEmpty || !portalReturns.isEmpty else { return }
    if dragFiles, injector.heldButtons.contains(0) { FlickEdge.shared.pull(p, returnSides + portalReturns.map { $0.side }) }
    guard !returnRequiresModifier || allowsCrossing(required: crossingModifier, flags: flags) else { retBy.removeAll(); return }
    // Came in through a portal: the ways back are the portals' ranges only, each with its own keys.
    if !portalReturns.isEmpty {
      var hit: (index: Int, side: String, offset: Double, local: Double)? = nil
      for (i, portal) in portalReturns.enumerated() {
        let key = "portal\(i)"
        guard let stop = Capture.stop(portal), portal.modifiers.allSatisfy({ allowsCrossing(required: $0, flags: flags) }) else {
          retBy[key] = nil
          continue
        }
        let onEdge = portalReturnContains(p, stop: stop)
        var st = retBy[key] ?? (push: 0.0, at: 0.0, since: 0.0)
        // Holding the portal's modifier (or continuing with the crossing modifier still held) crosses without resistance lag.
        let effResistance = (!portal.modifiers.isEmpty || !remoteCrossingFlags.isEmpty) ? 0.0 : returnResistance
        let off = push(&st, p, dx, dy, portal.side, effResistance, nil, edgeOverride: onEdge)
        retBy[key] = st
        if hit == nil, let off = off { hit = (i, portal.side, off, portalLocalOffset(p, stop: stop)) }
      }
      if hit == nil && !portalOnly { return checkEdges(p, dx: dx, dy: dy) }
      guard let portal = hit else { return }
      returnSides = []
      portalReturns = []
      lastCross = now()
      Flash.shared.leave(at: p, side: portal.side)
      var out: [String: Any] = ["event": "return", "side": portal.side, "offset": portal.offset,
                                "portal": portal.index, "portalOffset": portal.local]
      if let d = returnDrag(at: p, portal.side) { out["drag"] = d }
      let moving = WindowGrab.shared.take(keepUp: false)
      if moving != 0 { out["moving"] = moving; out["movingPid"] = WindowGrab.shared.pid }
      emit(out)
      return
    }
    checkEdges(p, dx: dx, dy: dy)
  }

  /// The ordinary return edges: back to the driver, or on to the device behind one.
  private func checkEdges(_ p: CGPoint, dx: Double, dy: Double) {
    let files = carriesFiles(p, returnSides)
    var hit: (side: String, offset: Double)? = nil
    for side in returnSides {
      var st = retBy[side] ?? (push: 0.0, at: 0.0, since: 0.0)
      let off = push(&st, p, dx, dy, side, carried(files, returnResistance), returnZones)
      retBy[side] = st
      if hit == nil, let off = off { hit = (side: side, offset: off) }
    }
    guard let found = hit else { return }
    returnSides = []
    portalReturns = []
    lastCross = now()
    Flash.shared.leave(at: p, side: found.side)
    var out: [String: Any] = ["event": "return", "side": found.side, "offset": found.offset]
    if let d = returnDrag(at: p, found.side) { out["drag"] = d }
    let moving = WindowGrab.shared.take(keepUp: false)
    if moving != 0 { out["moving"] = moving; out["movingPid"] = WindowGrab.shared.pid } // a grabbed window goes along
    emit(out)
  }

  /// The first watched edge the pointer pushed through (its side and offset), if any.
  private func edgeCrossing(_ p: CGPoint, dx: Double, dy: Double, files: Bool = false) -> (side: String, offset: Double)? {
    var hit: (side: String, offset: Double)? = nil
    for side in sides {
      if !portals.isEmpty && portalCovers(p, side: side) { edgeBy[side] = nil; continue } // a portal owns its range
      var st = edgeBy[side] ?? (push: 0.0, at: 0.0, since: 0.0)
      let off = push(&st, p, dx, dy, side, carried(files, resistance), edgeZones)
      edgeBy[side] = st
      if hit == nil, let off = off { hit = (side: side, offset: off) }
    }
    return hit
  }
#else
  func armReturn(on: Bool, side: String, resistance: Double) {
    watchLocal(on)
    if !on { portalReturn = nil }
    returnSide = on ? side : nil
    returnResistance = resistance
    ret.push = 0
  }

  /// Return-edge check while driven; called for local moves and for injected relative moves.
  func checkReturn(_ p: CGPoint, dx: Double, dy: Double, flags: CGEventFlags) {
    if dx != 0 || dy != 0 {
      arrival = portalAdvanceArrival(arrival, now: now(), dx: dx, dy: dy, guardWindow: guardWindow)
    }
    guard !returnRequiresModifier || allowsCrossing(required: crossingModifier, flags: flags) else { ret.push = 0; return }
    if let s = returnSide, dragFiles, injector.heldButtons.contains(0) { FlickEdge.shared.pull(p, [s]) }
    let portalEdge: Bool? = portalReturn == nil ? nil : (portalReturnStops(for: flags).first.map { portalReturnContains(p, stop: $0) } ?? false)
    let effResistance = (portalReturn != nil && !remoteCrossingFlags.isEmpty) || carriesFiles(p, returnSide.map { [$0] } ?? []) ? 0.0 : returnResistance
    guard let side = returnSide, let off = push(&ret, p, dx, dy, side, effResistance, returnZones, edgeOverride: portalEdge) else { return }
    returnSide = nil
    lastCross = now()
    Flash.shared.leave(at: p, side: side)
    var out: [String: Any] = ["event": "return", "offset": off]
    if let d = returnDrag(at: p, side) { out["drag"] = d }
    let moving = WindowGrab.shared.take(keepUp: false)
    if moving != 0 { out["moving"] = moving; out["movingPid"] = WindowGrab.shared.pid } // a grabbed window goes along
    emit(out)
  }
#endif

  private func watchLocal(_ on: Bool) {
    localWatch = on && takeBack
    localSince = now()
    localAcc = 0
  }

  /// This Mac's own mouse or trackpad while driven (injected events never get here): true once it
  /// takes the Mac back. The return watch stops with it, so this same motion can't send a `return`.
  private func noteLocal(_ type: CGEventType, _ dx: Double, _ dy: Double) -> Bool {
    guard localWatch, !capturing else { return false }
    let down = type == .leftMouseDown || type == .rightMouseDown || type == .otherMouseDown
    let moved = type == .mouseMoved || type == .leftMouseDragged || type == .rightMouseDragged || type == .otherMouseDragged
    guard down || moved else { return false }
    let t = now()
    if t - localSince < localGrace { return false }
    if moved {
      if t - localAt > 0.3 { localAcc = 0 }
      localAt = t
      localAcc += abs(dx) + abs(dy)
      if localAcc < localPx { return false }
    }
    localWatch = false
#if MULTI
    returnSides = []
#else
    returnSide = nil
#endif
    emit(["event": "local"])
    return true
  }

  /// The driver's left button still held in a file drag as the pointer goes back: it carries on
  /// there. Our drag in from it (DragIn) comes back (`back`: main cancels it here); a Finder drag
  /// ends on a catcher here and its files go over (`paths`).
  private func returnDrag(at p: CGPoint, _ side: String) -> [String: Any]? {
    guard injector.heldButtons.contains(0) else { return nil }
    if DragIn.shared.active { return ["back": true] }
    guard dragFiles else { return nil }
    let paths = draggedFiles()
    guard !paths.isEmpty else { return nil }
    injector.heldButtons.remove(0) // the catcher's button-up releases it
    DragIn.shared.swallowLocalDrag(at: p)
    log("return: drag through the edge, \(paths.count) file(s) on the drag pasteboard")
    FlickEdge.shared.crossing(side)
    return ["paths": paths]
  }

  /// Driven: the driver's button holds a drag of this Mac's own files at one of these edges. (A drag that came
  /// in with the pointer goes back with a push, as the pointer does: it starts at that very edge.)
  private func carriesFiles(_ p: CGPoint, _ at: [String]) -> Bool {
    dragFiles && injector.heldButtons.contains(0) && !DragIn.shared.active
      && at.contains { Screens.isOuterEdge(p, side: $0) } && !filesNow().isEmpty
  }

  /// The driver pressed the left button here (injected, so the tap doesn't see it): a drag that
  /// starts now is a new one (draggedFiles).
  func injectedLeftDown() {
    FlickEdge.shared.released() // nor pulled away yet
    dragPbCount = NSPasteboard(name: .drag).changeCount
  }

  /// Files carried to an edge cross as they touch it, as on a PC: a quick throw is let go before a push would be through.
  private func carried(_ files: Bool, _ resistance: Double) -> Double { files ? 0 : resistance }

  /// Accumulate outward motion on an outer edge; returns the offset when it went through.
  private func push(_ st: inout (push: Double, at: Double, since: Double), _ p: CGPoint, _ dx: Double, _ dy: Double,
                    _ side: String, _ resistance: Double, _ zones: [Zone]?, edgeOverride: Bool? = nil) -> Double? {
    let out = side == "right" ? dx : side == "left" ? -dx : side == "bottom" ? dy : -dy
    let t = now()
    if t - st.at > 0.3 { st.push = 0 }
    if portalShouldSuppress(now: t, lastCross: lastCross, cooldown: cooldown,
                            arrival: arrival, side: side, guardWindow: guardWindow, minInward: guardInwardPx) {
      st.push = 0
      return nil
    }
    guard out > 0, (edgeOverride ?? Screens.isOuterEdge(p, side: side)),
          zones.map({ z in z.contains { ($0.side == nil || $0.side == side) && $0.range.contains(Screens.offset(p, side: side)) } }) ?? true else {
      st.push = 0
      return nil
    }
    if st.push == 0 { st.since = t }
    st.push += out
    st.at = t
    guard st.push >= resistance, resistance <= 0 || t - st.since >= dwell else { return nil }
    st.push = 0
    return Screens.offset(p, side: side)
  }

  private func portalIsActive(_ portal: Portal) -> Bool {
    guard CGDisplayIsActive(portal.display) != 0 else { return false }
    if let target = portal.localTarget {
      return target.display != portal.display && CGDisplayIsActive(target.display) != 0
    }
    return true
  }

  private func portalCovers(_ p: CGPoint, side: String) -> Bool {
    portals.contains { portal in
      guard portal.side == side, portalIsActive(portal) else { return false }
      let rect = CGDisplayBounds(portal.display)
      guard rect.contains(p) else { return false }
      let vertical = side == "left" || side == "right"
      let length = vertical ? rect.height : rect.width
      guard length > 0 else { return false }
      let offset = Double(((vertical ? p.y : p.x) - (vertical ? rect.minY : rect.minX)) / length)
      return offset >= portal.from && (offset < portal.to || (portal.to == 1 && offset == 1))
    }
  }

  private func portalCrossing(_ event: CGEvent, dx: Double, dy: Double, previous: CGPoint?) -> (id: String, side: String, offset: Double, pin: CGPoint?, sourceRange: ClosedRange<Double>, localTarget: PortalTarget?)? {
    let p = event.location
    for portal in portals {
      guard portalIsActive(portal) else { portalPush.removeValue(forKey: portal.id); continue }
      let rect = CGDisplayBounds(portal.display)
      let vertical = portal.side == "left" || portal.side == "right"
      let coord = vertical ? p.y : p.x
      let origin = vertical ? rect.minY : rect.minX
      let length = vertical ? rect.height : rect.width
      if let previous = previous, (portal.flags.rawValue != 0 || portal.key != nil),
         event.flags.contains(portal.flags), portal.key.map({ localDown.contains($0) }) ?? true,
         !portalShouldSuppress(now: now(), lastCross: lastCross, cooldown: cooldown,
                               arrival: arrival, side: portal.side, guardWindow: guardWindow, minInward: guardInwardPx),
         let hit = portalSharedEdgeHit(from: previous, to: p, display: rect, side: portal.side,
                                       range: portal.from...portal.to, displays: Screens.displays()) {
        portalPush.removeValue(forKey: portal.id)
        return (portal.id, portal.side, hit.offset, hit.pin, portal.from...portal.to, portal.localTarget)
      }
      guard rect.contains(p), length > 0 else { portalPush.removeValue(forKey: portal.id); continue }
      let offset = Double((coord - origin) / length)
      guard offset >= portal.from, (offset < portal.to || (portal.to == 1 && offset == 1)),
            event.flags.contains(portal.flags), portal.key.map({ localDown.contains($0) }) ?? true else {
        portalPush.removeValue(forKey: portal.id)
        continue
      }
      var state = portalPush[portal.id] ?? (push: 0.0, at: 0.0, since: 0.0)
      let portalResistance = (portal.flags.rawValue != 0 || portal.key != nil) ? 0.0 : resistance
      let hit = push(&state, p, dx, dy, portal.side, portalResistance, nil)
      portalPush[portal.id] = state
      if hit != nil { return (portal.id, portal.side, offset, nil, portal.from...portal.to, portal.localTarget) }
    }
    return nil
  }

  private func handlePortalHit(_ hit: (id: String, side: String, offset: Double, pin: CGPoint?,
                                       sourceRange: ClosedRange<Double>, localTarget: PortalTarget?),
                               at location: CGPoint, flags: CGEventFlags) -> Bool {
    if let target = hit.localTarget {
      guard CGDisplayIsActive(target.display) != 0,
            let to = portalLocalDestination(offset: hit.offset, sourceRange: hit.sourceRange,
                                            targetDisplay: CGDisplayBounds(target.display),
                                            targetSide: target.side, targetRange: target.from...target.to) else {
        return false
      }
      Flash.shared.leave(at: hit.pin ?? location, side: hit.side)
      warp(to)
      arrived(side: target.side)
      Flash.shared.arrive(at: to, side: target.side)
      return true
    }
    startCapture(mouse: true, keyboard: cfgKeyboard, pin: hit.pin, side: hit.side)
    Flash.shared.leave(at: hit.pin ?? location, side: hit.side)
    emit(["event": "portal", "id": hit.id, "offset": hit.offset, "crossingFlags": crossingBits(flags)])
    return true
  }

  // MARK: tap callback

  func handle(_ type: CGEventType, _ event: CGEvent) -> Unmanaged<CGEvent>? {
    let pass = Unmanaged.passUnretained(event)
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
      if let t = tap { CGEvent.tapEnable(tap: t, enable: true) }
      return pass
    }
    if event.getIntegerValueField(.eventSourceUserData) == injectedMark { return pass }
    if Capture.gestureTypes.contains(type.rawValue) { return onGesture(event) ? nil : pass }
    if type.rawValue == Capture.systemDefined { return onSystemKey(event) ? nil : pass }
    switch type {
    case .flagsChanged: return onFlags(event) ? nil : pass
    case .keyDown, .keyUp: return onKey(event, down: type == .keyDown) ? nil : pass
    default: return onMouse(type, event) ? nil : pass
    }
  }

  func handleSession(_ type: CGEventType, _ event: CGEvent) -> Unmanaged<CGEvent>? {
    let pass = Unmanaged.passUnretained(event)
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
      if let t = sessionTap, sessionTapEnabled { CGEvent.tapEnable(tap: t, enable: true) }
      return pass
    }
    guard type == .keyDown || type == .keyUp else { return pass }
    guard event.getIntegerValueField(.eventSourceUserData) == deferredMark else { return pass }
    let kc = UInt16(event.getIntegerValueField(.keyboardEventKeycode))
    let down = type == .keyDown
    if !down { deferredKeys.remove(kc) }
    if capturing && capKeyboard {
      _ = forwardCapturedKey(event, keyVK: kc, down: down)
      return nil
    }
    return pass
  }

  private func ev(_ fields: [String: Any]) {
#if TDFAST
    var f = fields
    NativeLane.shared.fence(&f) // a click, key, wheel or gesture: its event number and fence (Lane.swift)
    emit(["event": "ev", "ev": f])
#else
    emit(["event": "ev", "ev": fields])
#endif
  }

  /// Returns true to swallow.
  private func onFlags(_ e: CGEvent) -> Bool {
    if !capturing && edgeEnabled { _ = crossingAllowed(e.flags) }
    if capturing && capMouse && crossingWatch {
      ev(["t": "k.mod", "flags": crossingBits(e.flags)])
    }
    let kc = UInt16(e.getIntegerValueField(.keyboardEventKeycode))
    let flags = e.flags.rawValue
    if let dev = hkKeys[kc] { // the hotkey
      let down = flags & dev != 0
      if hotkeyStep(down: down) {
        hkPending = nil
        if capturing {
          stopCapture(side: nil, offset: nil) // stop locally first, even if main is stuck
          emit(["event": "hotkey", "local": true])
          return true
        }
        emit(["event": "hotkey"])
      }
      guard capturing && capKeyboard, let code = KeyCodes.code(kc, kbType: e.getIntegerValueField(.keyboardEventKeyboardType)) else {
        if down { localDown.insert(kc) } else { localDown.remove(kc); swallowUps.remove(kc) }
        return false
      }
      if down {
        hkPending = kc // wait: a shortcut sends it, a tap doesn't
      } else if remoteDown.remove(kc) != nil {
        localDown.remove(kc) // press reached the other machine: its release follows (#574)
        ev(["t": "k.ku", "code": code])
      } else if localDown.remove(kc) != nil {
        return false // pressed at home: release at home
      } else if hkPending == kc {
        hkPending = nil
      }
      return true
    }
    hkStage = 0
    flushHotkey()
    guard let code = KeyCodes.code(kc, kbType: e.getIntegerValueField(.keyboardEventKeyboardType)) else { return capturing && capKeyboard }
    if kc == 0x39 { // Caps Lock toggles: send a full press
      if capturing && capKeyboard { ev(["t": "k.kd", "code": code]); ev(["t": "k.ku", "code": code]); return true }
      return false
    }
    if code == "Fn" { // 🌐: the other computer switches its layout on a tap of it (Inject.key)
      guard capturing && capKeyboard else { return false }
      ev(["t": e.flags.contains(.maskSecondaryFn) ? "k.kd" : "k.ku", "code": code])
      return true
    }
    guard let m = KeyCodes.modifiers[code] else { return capturing && capKeyboard }
    let down = flags & m.device != 0
    if capturing && capKeyboard {
      if down { syntheticMods.relinquishModifier(vk: kc, remoteDown: &remoteDown) }
      if !down && keyReleaseRoute(keyVK: kc, localDown: localDown, remoteDown: remoteDown) == .local {
        localDown.remove(kc)
        return false // pressed at home only: release at home
      }
      localDown.remove(kc) // the press is (or was) the other machine's now (#574)
      if down { remoteDown.insert(kc) } else { remoteDown.remove(kc) }
      ev(["t": down ? "k.kd" : "k.ku", "code": code])
      return true
    }
    if down { localDown.insert(kc) } else { localDown.remove(kc); swallowUps.remove(kc) }
    return false
  }

  // Trackpad gestures. Event types outside CGEventType: 18 rotate, 19/20 begin/end
  // gesture, 29 gesture (pinch, smart zoom, swipe), 30 dock control (the system's 3/4-finger swipes
  // and pinches: Mission Control, Spaces, App Exposé, Launchpad, Show Desktop), 31 swipe, 32 smart zoom.
  static let gestureTypes: Set<UInt32> = [18, 19, 20, 29, 30, 31, 32]
  static let systemDefined: UInt32 = 14 // NX_SYSDEFINED
  // On macOS 27 a three-finger swipe up ends with a positive progress (#529).
  static let upIsPositive = ProcessInfo.processInfo.operatingSystemVersion.majorVersion >= 27
  // Private gesture fields (as WindowServer fills them for dock swipes).
  private static let fHidType = CGEventField(rawValue: 110)!, fMotion = CGEventField(rawValue: 123)!,
    fProgress = CGEventField(rawValue: 124)!, fPhase = CGEventField(rawValue: 132)!, fExit = CGEventField(rawValue: 129)!

  /// While capturing: send what the gesture means (k.ge) and swallow it, so it doesn't also act on
  /// this Mac. At home: pass it through.
  private func onGesture(_ e: CGEvent) -> Bool {
    guard capturing && capMouse else {
      if wheelDrain.active && !isScrollCompanionGesture(e) { cancelWheelDrain() }
      return false
    }
    guard gestures else { return true }
    if e.getIntegerValueField(Capture.fHidType) == 23 { // dock swipe
      // Streamed as it happens (a Mac on the other side replays it, so Spaces and Mission Control
      // follow the fingers); the end also says what it meant, for a PC (`mean`).
      let ph = e.getIntegerValueField(Capture.fPhase) // 1 began, 2 changed, 4 ended, 8 cancelled
      let motion = e.getIntegerValueField(Capture.fMotion) // 1 horizontal, 2 vertical, 3/4 pinch
      let progress = e.getDoubleValueField(Capture.fProgress)
      if ph == 1 || dock == nil { dock = (motion, 0) }
      let m = dock?.motion ?? motion
      var out: [String: Any] = ["t": "k.ge", "g": "dock", "motion": m, "v": progress,
                                "phase": ph == 1 ? "begin" : ph == 4 ? "end" : ph == 8 ? "cancel" : "change"]
      if ph == 1 || ph == 2 { dock = (m, progress) }
      if ph == 4 || ph == 8 {
        let p = ph == 4 ? progress : 0
        out["exit"] = e.getDoubleValueField(Capture.fExit)
        if ProcessInfo.processInfo.environment["MACSHARE_DEBUG_GESTURES"] != nil { log("dock swipe motion \(m) progress \(p)") }
        if abs(p) > 0.1 {
          out["mean"] = m == 1 ? (p < 0 ? "spaceLeft" : "spaceRight") // sign swapped: the PC went the wrong way
            : m == 2 ? ((p < 0) != Capture.upIsPositive ? "overview" : "appWindows") // up: Mission Control; down: App Exposé
            : (p < 0 ? "launcher" : "desktop") // pinch in: Launchpad; spread: desktop
        }
        dock = nil
      }
      ev(out)
      return true
    }
    guard let n = NSEvent(cgEvent: e) else { return true }
    let phase = n.phase.contains(.began) ? "begin" : n.phase.contains(.ended) || n.phase.contains(.cancelled) ? "end" : "change"
    switch n.type {
    case .magnify: ev(["t": "k.ge", "g": "zoom", "v": Double(n.magnification), "phase": phase])
    case .smartMagnify: ev(["t": "k.ge", "g": "smartZoom"])
    case .rotate: ev(["t": "k.ge", "g": "rotate", "v": Double(n.rotation), "phase": phase])
    case .swipe: if n.deltaX != 0 { ev(["t": "k.ge", "g": n.deltaX > 0 ? "back" : "forward"]) }
    default: break
    }
    return true
  }

  /// The held hotkey turned out to be part of a shortcut: send its press now, before the key.
  private func flushHotkey() {
    guard let kc = hkPending, capturing && capKeyboard, let code = KeyCodes.code(kc) else { hkPending = nil; return }
    hkPending = nil
    remoteDown.insert(kc)
    localDown.remove(kc)
    ev(["t": "k.kd", "code": code])
  }

  @discardableResult
  private func forwardCapturedKey(_ e: CGEvent, keyVK: UInt16, down: Bool) -> Bool {
    let kbType = e.getIntegerValueField(.keyboardEventKeyboardType)
    guard let code = KeyCodes.code(keyVK, kbType: kbType) else { return true }
    let pid = Int32(e.getIntegerValueField(.eventSourceUnixProcessID))
    let repeatFlag = e.getIntegerValueField(.keyboardEventAutorepeat) != 0
    if down {
      if let planned = syntheticMods.planKeyDown(
        sourcePid: pid, ownPid: ownPid, flags: e.flags.rawValue, keyVK: keyVK, keyDom: code,
        isAutorepeat: repeatFlag, remoteDown: remoteDown, localDown: localDown) {
        for action in planned {
          if action.down { remoteDown.insert(action.vk); localDown.remove(action.vk) }
          ev(["t": action.down ? "k.kd" : "k.ku", "code": action.domCode])
        }
        return true
      }
      remoteDown.insert(keyVK)
      localDown.remove(keyVK) // pressed at home, autorepeat crossed over: release follows (#574)
      ev(["t": "k.kd", "code": code])
    } else {
      if let planned = syntheticMods.planKeyUp(
        sourcePid: pid, ownPid: ownPid, keyVK: keyVK, keyDom: code, remoteDown: &remoteDown) {
        for action in planned {
          ev(["t": action.down ? "k.kd" : "k.ku", "code": action.domCode])
        }
        return true
      }
      remoteDown.remove(keyVK)
      ev(["t": "k.ku", "code": code])
    }
    return true
  }

  private func onKey(_ e: CGEvent, down: Bool) -> Bool {
    hkStage = 0
    if down { flushHotkey() }
    let kc = UInt16(e.getIntegerValueField(.keyboardEventKeycode))
    // Stop locally before asking main to release the peer. This still works if main is delayed,
    // provided the event tap and helper are responsive. Never intercept the chord at home.
    if emergencyActive || capturing {
      if emergencyShortcut.matches(keyCode: kc, flags: e.flags, down: down, kbType: e.getIntegerValueField(.keyboardEventKeyboardType)) {
        let wasCapturing = capturing
        emergencyGate.stop()
        if wasCapturing { stopCapture(side: nil, offset: nil, allowDrain: false) }
        else {
          DragIn.shared.cancel() // avoid dropping a file when releasing the injected mouse button
          injector.releaseAll()
        }
#if MULTI
        returnSides = []
        edgeBy.removeAll()
#else
        returnSide = nil
#endif
        localWatch = false
        emergencyActive = false
        edgeEnabled = false
        swallowUps.insert(kc)
        emit(["event": "emergency"])
        return true
      }
    }
    if down && swallowUps.contains(kc) { return true } // suppress autorepeat until the release
    if capturing && capKeyboard {
      if !down {
        // A press that reached the other machine (or is deferred to the session tap) owns
        // its release, even if the key was first pressed at home — else it sticks (#574).
        switch keyReleaseRoute(keyVK: kc, localDown: localDown, remoteDown: remoteDown, deferredKeys: deferredKeys) {
        case .deferred:
          localDown.remove(kc)
          e.setIntegerValueField(.eventSourceUserData, value: deferredMark)
          return false
        case .local:
          localDown.remove(kc)
          return false
        case .remote, nil:
          localDown.remove(kc)
        }
      }
      let pid = Int32(e.getIntegerValueField(.eventSourceUnixProcessID))
      let userData = e.getIntegerValueField(.eventSourceUserData)
      if down,
         shouldDeferSyntheticKeyDown(
           capturing: capturing, capKeyboard: capKeyboard, sessionTapEnabled: sessionTapEnabled,
           sourcePid: pid, ownPid: ownPid, userData: userData, injectedMark: injectedMark,
           blockedByEmergency: false, localKeyRelease: false, flags: e.flags.rawValue) {
        e.setIntegerValueField(.eventSourceUserData, value: deferredMark)
        deferredKeys.insert(kc)
        return false
      }
      return forwardCapturedKey(e, keyVK: kc, down: down)
    }
    if !down && swallowUps.remove(kc) != nil { return true } // pressed on the other machine
    if down { localDown.insert(kc) } else { localDown.remove(kc) }
    return false
  }

  // Volume, brightness and media keys (NX_SYSDEFINED, subtype 8): to the other computer while the
  // keyboard is there, as k.kd / k.ku with their codes (KeyCodes.system). Anything else stays here.
  private func onSystemKey(_ e: CGEvent) -> Bool {
    guard capturing && capKeyboard, let ns = NSEvent(cgEvent: e), ns.subtype.rawValue == 8 else { return false }
    let d = ns.data1
    guard let code = KeyCodes.fromSystem[(d & 0xFFFF0000) >> 16] else { return false }
    let state = (d & 0xFF00) >> 8 // 0x0A down, 0x0B up
    guard state == 0x0A || state == 0x0B else { return false }
    hkStage = 0
    ev(["t": state == 0x0A ? "k.kd" : "k.ku", "code": code])
    return true
  }

  private func crossingAllowed(_ flags: CGEventFlags) -> Bool {
    if stayFullscreen && FullscreenGuard.active() { // an app is fullscreen here: the pointer stays (#373)
#if MULTI
      edgeBy.removeAll()
#else
      edge.push = 0
#endif
      return false
    }
    return crossingModifierGate(required: crossingModifier, flags: flags) {
#if MULTI
      edgeBy.removeAll()
#else
      edge.push = 0
#endif
    }
  }

  private func onMouse(_ type: CGEventType, _ e: CGEvent) -> Bool {
    var type = type
    let dx = e.getDoubleValueField(.mouseEventDeltaX), dy = e.getDoubleValueField(.mouseEventDeltaY)
    // Move windows (Grab.swift): the move key and a click grab a window, never while capturing.
    let grab = WindowGrab.shared
    if type == .leftMouseUp && grab.upPending { _ = grab.up(); return true }
    if !capturing {
      if type == .leftMouseDown && grab.tryGrab(at: e.location, flags: e.flags.rawValue) { return true }
      if grab.grabbing && type == .leftMouseDragged { e.type = .mouseMoved; type = .mouseMoved } // the system never saw the press
      if grab.grabbing && type == .mouseMoved { grab.move(to: e.location) }
    }
    let isDown = type == .leftMouseDown || type == .rightMouseDown || type == .otherMouseDown
    let isUp = type == .leftMouseUp || type == .rightMouseUp || type == .otherMouseUp
    if isDown {
      hkStage = 0
      flushHotkey() // Ctrl/⌘-click with the hotkey key
    }

    if capturing && capMouse {
      // Keep the hidden pointer where it left, even if the freeze lapsed (it moved on its own before).
      if let pin = pinnedAt, abs(e.location.x - pin.x) > 0.5 || abs(e.location.y - pin.y) > 0.5 {
        CGWarpMouseCursorPosition(pin)
        CGAssociateMouseAndMouseCursorPosition(0)
      }
      if isDown || isUp {
        let b = type == .leftMouseDown || type == .leftMouseUp ? 0
          : type == .rightMouseDown || type == .rightMouseUp ? 1 : Int(e.getIntegerValueField(.mouseEventButtonNumber))
        ev(["t": isDown ? "k.md" : "k.mu", "b": b])
      } else if type == .scrollWheel {
        let enabled = wheelTap.map { CFMachPortIsValid($0) && CGEvent.tapIsEnabled(tap: $0) } ?? false
        let action = wheelAction(e, atSession: false, sessionEnabled: enabled,
                                 sharingMouse: true, injectedMark: injectedMark)
        if let message = action.message {
          ev(message)
        } else if action == .pass {
          return false
        }
      } else if dx != 0 || dy != 0 {
#if TDFAST
        if let m = NativeLane.shared.move(dx, dy) { ev(m) } // nil: it went on the input lane (Lane.swift)
#else
        ev(["t": "k.mm", "dx": dx, "dy": dy])
#endif
        Shake.feed(dx, dy) // after it went: shaken, the pointer comes home (Shake.swift)
      }
      return true
    }

    if wheelDrain.active && isFreshLocalHIDScroll(e) { cancelWheelDrain() }

    if noteLocal(type, dx, dy) { return false } // ours again: the event goes on here as it is
    if dx != 0 || dy != 0 {
      arrival = portalAdvanceArrival(arrival, now: now(), dx: dx, dy: dy, guardWindow: guardWindow)
    }
    let allowed = !capturing && edgeEnabled ? crossingAllowed(e.flags) : true
    if type == .leftMouseDown { dragPbCount = NSPasteboard(name: .drag).changeCount }
    if !capturing { // Drag.swift
      if type == .leftMouseDragged {
        if edgeEnabled, dragFiles {
#if MULTI
          FlickEdge.shared.pull(e.location, sides)
#else
          FlickEdge.shared.pull(e.location, [side])
#endif
        }
        if !FlickEdge.shared.sides.isEmpty { FlickEdge.shared.follow(e.location, files: draggedFiles) }
      } else if type == .leftMouseUp { FlickEdge.shared.released() }
    }
    // A file drag pushed through the crossing edge carries the files over.
#if MULTI
    if type == .leftMouseDragged, !capturing, edgeEnabled, dragFiles, allowed,
       let hit = edgeCrossing(e.location, dx: dx, dy: dy, files: true) {
      let paths = filesNow()
      if !paths.isEmpty {
        log("edge: drag through the edge, \(paths.count) file(s) on the drag pasteboard")
        startCapture(mouse: true, keyboard: cfgKeyboard, side: hit.side)
        DragIn.shared.swallowLocalDrag(at: e.location) // Finder's drag ends here, quietly
        Flash.shared.leave(at: e.location, side: hit.side)
        FlickEdge.shared.crossing(hit.side)
        emit(["event": "edge", "side": hit.side, "offset": hit.offset, "crossingFlags": crossingBits(e.flags), "drag": ["paths": paths]])
        return true
      }
    }
#else
    if type == .leftMouseDragged, !capturing, edgeEnabled, dragFiles, allowed, !portalCovers(e.location, side: side),
       let off = push(&edge, e.location, dx, dy, side, 0, edgeZones) {
      let paths = filesNow()
      if !paths.isEmpty {
        log("edge: drag through the edge, \(paths.count) file(s) on the drag pasteboard")
        startCapture(mouse: true, keyboard: cfgKeyboard, side: side)
        DragIn.shared.swallowLocalDrag(at: e.location) // Finder's drag ends here, quietly
        Flash.shared.leave(at: e.location, side: side)
        FlickEdge.shared.crossing(side)
        emit(["event": "edge", "offset": off, "crossingFlags": crossingBits(e.flags), "drag": ["paths": paths]])
        return true
      }
    }
#endif
    if type == .mouseMoved {
      // The system's own button state: counting downs and ups here stuck at 1 when the tap missed
      // an up (disabled by a timeout meanwhile), and nothing crossed again until a restart.
#if MULTI
      let previous = lastPortalPoint.flatMap { now() - $0.at <= 0.25 ? $0.point : nil }
      lastPortalPoint = (e.location, now())
      if !capturing, edgeEnabled, allowed, !portals.isEmpty, NSEvent.pressedMouseButtons == 0,
         let hit = portalCrossing(e, dx: dx, dy: dy, previous: previous) {
        return handlePortalHit(hit, at: e.location, flags: e.flags)
      }
      if !capturing, edgeEnabled, allowed, NSEvent.pressedMouseButtons == 0 || grab.grabbing,
         let hit = edgeCrossing(e.location, dx: dx, dy: dy) {
        startCapture(mouse: true, keyboard: cfgKeyboard, side: hit.side) // capture first, so no motion leaks
        Flash.shared.leave(at: e.location, side: hit.side)
        var out: [String: Any] = ["event": "edge", "side": hit.side, "offset": hit.offset, "crossingFlags": crossingBits(e.flags)]
        let moving = grab.take(keepUp: true)
        if moving != 0 { out["moving"] = moving; out["movingPid"] = WindowGrab.shared.pid } // a grabbed window goes along
        emit(out)
        return true
      }
#else
      let previous = lastPortalPoint.flatMap { now() - $0.at <= 0.25 ? $0.point : nil }
      lastPortalPoint = (e.location, now())
      if !capturing, edgeEnabled, allowed, !portals.isEmpty, NSEvent.pressedMouseButtons == 0,
         let hit = portalCrossing(e, dx: dx, dy: dy, previous: previous) {
        return handlePortalHit(hit, at: e.location, flags: e.flags)
      }
      // A portal owns its range: the automatic path must not bypass its shortcut.
      if portalCovers(e.location, side: side) { checkReturn(e.location, dx: dx, dy: dy, flags: e.flags); return false }
      if !capturing, edgeEnabled, allowed, NSEvent.pressedMouseButtons == 0 || grab.grabbing,
         let off = push(&edge, e.location, dx, dy, side, resistance, edgeZones) {
        startCapture(mouse: true, keyboard: cfgKeyboard, side: side) // capture first, so no motion leaks
        Flash.shared.leave(at: e.location, side: side)
        var out: [String: Any] = ["event": "edge", "offset": off, "crossingFlags": crossingBits(e.flags)]
        let moving = grab.take(keepUp: true)
        if moving != 0 { out["moving"] = moving; out["movingPid"] = WindowGrab.shared.pid } // a grabbed window goes along
        emit(out)
        return true
      }
#endif
      checkReturn(e.location, dx: dx, dy: dy, flags: e.flags)
    }
    return false
  }

  /// Files on the drag pasteboard, if a drag started since the left button went down.
  private func draggedFiles() -> [String] {
    let pb = NSPasteboard(name: .drag)
    guard pb.changeCount != dragPbCount else { return [] }
    let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
    return urls.map { $0.path }
  }

  /// draggedFiles for every move along an edge: a drag found without files is looked at again after 50 ms, not each time.
  private var noFiles = (count: -1, at: 0.0)
  private func filesNow() -> [String] {
    let count = NSPasteboard(name: .drag).changeCount
    if count == noFiles.count, now() - noFiles.at < 0.05 { return [] }
    let paths = draggedFiles()
    if paths.isEmpty { noFiles = (count, now()) }
    return paths
  }

  /// Double-tap: down, up, down, up — each step within the double-tap window.
  private func hotkeyStep(down: Bool) -> Bool {
    let t = now(), win = 0.4
    switch hkStage {
    case 0: if down { hkStage = 1; hkAt = t }
    case 1: if !down { hkStage = t - hkAt < win ? 2 : 0; hkAt = t }
    case 2: if down { if t - hkAt < win { hkStage = 3 } else { hkStage = 1 }; hkAt = t }
    case 3:
      if !down {
        hkStage = 0
        return t - hkAt < win
      }
    default: hkStage = 0
    }
    return false
  }
}
