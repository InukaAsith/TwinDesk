// TwinDesk — GPL-3.0, see LICENSE.
import CoreGraphics

/// Result of inspecting a wheel or session-level companion gesture event.
enum WheelAction: Equatable {
  case pass
  case swallow
  case forward(mode: String, dx: Double, dy: Double)

  var message: [String: Any]? {
    guard case let .forward(mode, dx, dy) = self else { return nil }
    return ["t": "k.wh", "mode": mode, "dx": dx, "dy": dy]
  }
}

/// Companion gesture event type (NSEventTypeGesture) posted alongside continuous
/// scroll events by session-level smooth scrollers (e.g. LinearMouse with bouncing).
let wheelCompanionGestureType: UInt32 = 29

/// Capture at the session tap after HID wheel filters (e.g. LinearMouse).
/// The original HID tap remains the fallback if the session tap is unavailable.
func wheelAction(_ event: CGEvent, atSession: Bool, sessionEnabled: Bool,
                 sharingMouse: Bool, injectedMark: Int64) -> WheelAction {
  guard sharingMouse, event.getIntegerValueField(.eventSourceUserData) != injectedMark else {
    return .pass
  }
  if atSession {
    guard sessionEnabled else { return .pass }
    if event.type.rawValue == wheelCompanionGestureType { return .swallow }
    guard event.type == .scrollWheel else { return .pass }
    return wheelPayload(event)
  }
  guard event.type == .scrollWheel else { return .pass }
  if sessionEnabled { return .pass }
  return wheelPayload(event)
}

private func wheelPayload(_ event: CGEvent) -> WheelAction {
  let pixel = event.getIntegerValueField(.scrollWheelEventIsContinuous) != 0
  let rawDx = -event.getDoubleValueField(pixel ? .scrollWheelEventPointDeltaAxis2 : .scrollWheelEventFixedPtDeltaAxis2)
  let rawDy = -event.getDoubleValueField(pixel ? .scrollWheelEventPointDeltaAxis1 : .scrollWheelEventFixedPtDeltaAxis1)
  let dx = rawDx == 0 ? 0.0 : rawDx
  let dy = rawDy == 0 ? 0.0 : rawDy
  guard dx != 0 || dy != 0 else { return .swallow }
  return .forward(mode: pixel ? "pixel" : "line", dx: dx, dy: dy)
}

/// Drains leftover synthetic momentum from a session-level smooth scroller when
/// returning home after scrolling remotely. Any physical HID wheel or gesture
/// event at home cancels draining immediately so real local input is never dropped.
struct WheelMomentumDrain {
  private(set) var deadline: Double = 0

  var active: Bool { deadline > 0 }

  mutating func begin(until: Double) {
    deadline = until
  }

  mutating func cancel() {
    deadline = 0
  }

  /// Called at `.cgSessionEventTap` while not capturing. Returns true if the event
  /// is stale synthetic tail and should be swallowed.
  mutating func shouldSwallowSession(_ event: CGEvent, now: Double, injectedMark: Int64) -> Bool {
    guard deadline > 0 else { return false }
    guard now < deadline else {
      deadline = 0
      return false
    }
    guard event.getIntegerValueField(.eventSourceUserData) != injectedMark else { return false }
    if event.type.rawValue == wheelCompanionGestureType { return true }
    guard event.type == .scrollWheel else { return false }
    // CGMomentumScrollPhase.end == 3: swallow the final momentum-end event and stop draining.
    if event.getIntegerValueField(.scrollWheelEventMomentumPhase) == 3 {
      deadline = 0
    }
    return true
  }
}
