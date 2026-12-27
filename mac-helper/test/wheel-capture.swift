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
    let zeroPixel = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
                            wheel1: 0, wheel2: 0, wheel3: 0)!
    let companion = CGEvent(source: nil)!
    if let field = CGEventField(rawValue: 55) { companion.setIntegerValueField(field, value: Int64(wheelCompanionGestureType)) }

    func action(_ e: CGEvent, session: Bool = true, enabled: Bool = true, mouse: Bool = true) -> WheelAction {
      wheelAction(e, atSession: session, sessionEnabled: enabled, sharingMouse: mouse, injectedMark: 0x4D53)
    }

    // An unfiltered event passes HID and is sent once at session, with original units and DOM sign.
    precondition(action(line, session: false) == .pass)
    precondition(action(line) == .forward(mode: "line", dx: 0.5, dy: -0.25))
    let sent = action(line).message!
    precondition(sent["t"] as? String == "k.wh" && sent["mode"] as? String == "line")
    precondition(sent["dx"] as? Double == 0.5 && sent["dy"] as? Double == -0.25)

    // A filter can suppress the HID event and replace it with session-only pixels.
    precondition(action(pixel) == .forward(mode: "pixel", dx: -2, dy: 3))

    // Zero-delta phase/momentum-end events are swallowed locally without emitting wire noise.
    precondition(action(zeroPixel) == .swallow)
    precondition(action(zeroPixel).message == nil)

    // Session-only companion gesture events (type 29) are swallowed while sharing the mouse.
    precondition(action(companion) == .swallow)
    precondition(action(companion, session: false) == .pass)
    precondition(action(companion, mouse: false) == .pass)

    // Fallback to HID when session tap is unavailable or disabled.
    precondition(action(line, session: false, enabled: false) == .forward(mode: "line", dx: 0.5, dy: -0.25))
    precondition(action(zeroPixel, session: false, enabled: false) == .swallow)

    // Not sharing mouse or non-wheel events pass through.
    precondition(action(line, mouse: false) == .pass)
    precondition(action(CGEvent(source: nil)!) == .pass)

    // Injected events are never recaptured.
    line.setIntegerValueField(.eventSourceUserData, value: 0x4D53)
    precondition(action(line) == .pass && action(line, session: false, enabled: false) == .pass)

    // Momentum drain swallows stale session tail until momentum end, deadline, or local HID cancel.
    var drain = WheelMomentumDrain()
    precondition(!drain.shouldSwallowSession(pixel, now: 10.0, injectedMark: 0x4D53))
    drain.begin(until: 11.5)
    precondition(drain.active)
    precondition(drain.shouldSwallowSession(pixel, now: 10.2, injectedMark: 0x4D53))
    precondition(drain.shouldSwallowSession(companion, now: 10.3, injectedMark: 0x4D53))
    precondition(!drain.shouldSwallowSession(line, now: 10.4, injectedMark: 0x4D53)) // injectedMark passes
    precondition(drain.active)
    zeroPixel.setIntegerValueField(.scrollWheelEventMomentumPhase, value: 3) // .end
    precondition(drain.shouldSwallowSession(zeroPixel, now: 10.5, injectedMark: 0x4D53))
    precondition(!drain.active) // momentum end stops draining
    drain.begin(until: 12.0)
    precondition(!drain.shouldSwallowSession(pixel, now: 12.0, injectedMark: 0x4D53)) // deadline reached
    precondition(!drain.active)
    drain.begin(until: 15.0)
    drain.cancel()
    precondition(!drain.active && !drain.shouldSwallowSession(pixel, now: 13.0, injectedMark: 0x4D53))

    print("wheel capture: ok")
  }
}
