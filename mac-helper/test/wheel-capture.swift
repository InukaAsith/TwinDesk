// TwinDesk — GPL-3.0, see LICENSE.
import CoreGraphics

@main
struct WheelCaptureTest {
  static func main() {
    // Construct events in memory. No tap, event posting or accessibility grants.
    let line = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 2,
                       wheel1: 1, wheel2: 0, wheel3: 0)!
    line.setDoubleValueField(.scrollWheelEventFixedPtDeltaAxis1, value: 0.25)
    line.setDoubleValueField(.scrollWheelEventFixedPtDeltaAxis2, value: -0.5)
    let pixel = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
                        wheel1: -3, wheel2: 2, wheel3: 0)!
    pixel.setIntegerValueField(.scrollWheelEventScrollPhase, value: 2) // changed
    let zeroPixel = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
                            wheel1: 0, wheel2: 0, wheel3: 0)!

    func makeGesture(hidType: Int64, subtype: Int64 = 0, phase: Int64 = 2) -> CGEvent {
      let g = CGEvent(source: nil)!
      if let f55 = CGEventField(rawValue: 55) { g.setIntegerValueField(f55, value: Int64(wheelCompanionGestureType)) }
      if let f110 = CGEventField(rawValue: 110) { g.setIntegerValueField(f110, value: hidType) }
      if let f117 = CGEventField(rawValue: 117) { g.setIntegerValueField(f117, value: subtype) }
      if let f132 = CGEventField(rawValue: 132) { g.setIntegerValueField(f132, value: phase) }
      return g
    }

    let scrollCompanion = makeGesture(hidType: 6, phase: 2)
    let scrollSeriesStart = makeGesture(hidType: 61, subtype: 6, phase: 1)
    let scrollSeriesEnd = makeGesture(hidType: 62, subtype: 6, phase: 4)
    let pinchZoom = makeGesture(hidType: 8, phase: 2)
    let swipeGesture = makeGesture(hidType: 31, phase: 2)

    func action(_ e: CGEvent, session: Bool = true, enabled: Bool = true, mouse: Bool = true) -> WheelAction {
      wheelAction(e, atSession: session, sessionEnabled: enabled, sharingMouse: mouse, injectedMark: 0x4D53)
    }

    // 1. Unfiltered event passes HID and is sent once at session, with original units and DOM sign.
    precondition(action(line, session: false) == .pass)
    precondition(action(line) == .forward(mode: "line", dx: 0.5, dy: -0.25))
    let sent = action(line).message!
    precondition(sent["t"] as? String == "k.wh" && sent["mode"] as? String == "line")
    precondition(sent["dx"] as? Double == 0.5 && sent["dy"] as? Double == -0.25)

    // 2. Session-only smoothed pixel event is forwarded once.
    precondition(action(pixel) == .forward(mode: "pixel", dx: -2, dy: 3))

    // 3. Zero-delta phase/momentum-end events are swallowed locally without emitting wire noise.
    precondition(action(zeroPixel) == .swallow)
    precondition(action(zeroPixel).message == nil)

    // 4. Only scroll companion type-29 gestures are swallowed; pinch zoom & swipe pass through.
    precondition(isScrollCompanionGesture(scrollCompanion))
    precondition(isScrollCompanionGesture(scrollSeriesStart))
    precondition(isScrollCompanionGesture(scrollSeriesEnd))
    precondition(!isScrollCompanionGesture(pinchZoom))
    precondition(!isScrollCompanionGesture(swipeGesture))
    precondition(action(scrollCompanion) == .swallow)
    precondition(action(scrollSeriesEnd) == .swallow)
    precondition(action(pinchZoom) == .pass)
    precondition(action(swipeGesture) == .pass)
    precondition(action(scrollCompanion, session: false) == .pass)
    precondition(action(scrollCompanion, mouse: false) == .pass)

    // 5. Fallback to HID when session tap is unavailable or disabled.
    precondition(action(line, session: false, enabled: false) == .forward(mode: "line", dx: 0.5, dy: -0.25))
    precondition(action(zeroPixel, session: false, enabled: false) == .swallow)

    // 6. Not sharing mouse or non-wheel events pass through.
    precondition(action(line, mouse: false) == .pass)
    precondition(action(CGEvent(source: nil)!) == .pass)

    // 7. Injected events are never recaptured.
    let marked = line.copy()!
    marked.setIntegerValueField(.eventSourceUserData, value: 0x4D53)
    precondition(action(marked) == .pass && action(marked, session: false, enabled: false) == .pass)

    // 8. Scroll tracker only arms drain for recent, unfinished continuous scrolling.
    var tracker = WheelScrollTracker()
    tracker.observeSessionWheel(line, now: 10.0)
    precondition(!tracker.shouldDrainOnStop(now: 10.05)) // discrete notch never arms drain
    tracker.observeSessionWheel(pixel, now: 10.0)
    precondition(tracker.shouldDrainOnStop(now: 10.2))  // recent continuous arms drain
    precondition(!tracker.shouldDrainOnStop(now: 11.0)) // stale continuous (>350ms) does not arm drain
    let momentumEnd = zeroPixel.copy()!
    momentumEnd.setIntegerValueField(.scrollWheelEventMomentumPhase, value: 3)
    tracker.observeSessionWheel(momentumEnd, now: 10.1)
    precondition(!tracker.shouldDrainOnStop(now: 10.15)) // momentum already ended remotely

    // 9. Fresh HID scroll check distinguishes fresh physical scroll from momentum continuation.
    precondition(isFreshLocalHIDScroll(line))
    let momentumCont = pixel.copy()!
    momentumCont.setIntegerValueField(.scrollWheelEventMomentumPhase, value: 2)
    precondition(!isFreshLocalHIDScroll(momentumCont))

    // 10. Momentum drain swallows stale tail, preserves unrelated gestures, and cancels on fresh scroll.
    var drain = WheelMomentumDrain()
    precondition(!drain.shouldSwallowSession(pixel, now: 10.0, injectedMark: 0x4D53))
    drain.begin(until: 11.5)
    precondition(drain.isActive(now: 10.2))
    precondition(!drain.isActive(now: 11.6))
    precondition(drain.shouldSwallowSession(pixel, now: 10.2, injectedMark: 0x4D53))
    precondition(drain.shouldSwallowSession(scrollCompanion, now: 10.3, injectedMark: 0x4D53))
    precondition(!drain.shouldSwallowSession(pinchZoom, now: 10.35, injectedMark: 0x4D53)) // unrelated gesture passes
    precondition(drain.active)
    precondition(!drain.shouldSwallowSession(marked, now: 10.4, injectedMark: 0x4D53)) // injectedMark passes
    precondition(drain.shouldSwallowSession(momentumEnd, now: 10.5, injectedMark: 0x4D53))
    precondition(!drain.active) // momentum end stops draining

    // Fresh local session gesture start cancels drain even if HID filter ran before TwinDesk.
    drain.begin(until: 12.0)
    let freshBegin = pixel.copy()!
    freshBegin.setIntegerValueField(.scrollWheelEventScrollPhase, value: 1) // began
    precondition(!drain.shouldSwallowSession(freshBegin, now: 11.0, injectedMark: 0x4D53))
    precondition(!drain.active)

    // Fresh scroll-series start (61) cancels drain.
    drain.begin(until: 12.0)
    precondition(!drain.shouldSwallowSession(scrollSeriesStart, now: 11.1, injectedMark: 0x4D53))
    precondition(!drain.active)

    // Fresh discrete notch cancels drain.
    drain.begin(until: 12.0)
    precondition(!drain.shouldSwallowSession(line, now: 11.2, injectedMark: 0x4D53))
    precondition(!drain.active)

    // Deadline expiry stops drain cleanly.
    drain.begin(until: 12.0)
    precondition(!drain.shouldSwallowSession(pixel, now: 12.0, injectedMark: 0x4D53))
    precondition(!drain.active)

    print("wheel capture: ok")
  }
}
