// TwinDesk — GPL-3.0, see LICENSE.
import CoreGraphics

/// Result of inspecting a wheel or session-level scroll companion gesture event.
enum WheelAction: Equatable {
  case pass
  case swallow
  case forward(mode: String, dx: Double, dy: Double)

  var message: [String: Any]? {
    guard case let .forward(mode, dx, dy) = self else { return nil }
    return ["t": "k.wh", "mode": mode, "dx": dx, "dy": dy]
  }
}

/// NSEventTypeGesture raw event type; carries multiple gesture subtypes distinguished by field 110.
let wheelCompanionGestureType: UInt32 = 29

private let wheelGestureHidTypeField = CGEventField(rawValue: 110)!
private let wheelGestureSeriesSubtypeField = CGEventField(rawValue: 117)!
private let wheelGesturePhaseField = CGEventField(rawValue: 132)!

/// True only for scroll-related type-29 companion gestures (scroll gesture = 6, or scroll-series
/// start/end = 61/62 with subtype 6). Unrelated type-29 gestures (pinch zoom = 8, swipes, smart zoom)
/// return false so they are never swallowed by the wheel tap.
func isScrollCompanionGesture(_ event: CGEvent) -> Bool {
  guard event.type.rawValue == wheelCompanionGestureType else { return false }
  let hidType = event.getIntegerValueField(wheelGestureHidTypeField)
  if hidType == 6 { return true }
  if (hidType == 61 || hidType == 62) && event.getIntegerValueField(wheelGestureSeriesSubtypeField) == 6 {
    return true
  }
  return false
}

/// True when a HID scroll event represents fresh user-initiated scrolling rather than momentum tail.
func isFreshLocalHIDScroll(_ event: CGEvent) -> Bool {
  guard event.type == .scrollWheel else { return false }
  let momentum = event.getIntegerValueField(.scrollWheelEventMomentumPhase)
  guard momentum == 0 else { return false }
  let phase = event.getIntegerValueField(.scrollWheelEventScrollPhase)
  return phase == 0 || phase == 1 || phase == 128 // none (discrete), began, mayBegin
}

/// Capture at the session tap after HID wheel filters (e.g. LinearMouse).
/// The original HID tap remains the fallback if the session tap is unavailable.
func wheelAction(_ event: CGEvent, atSession: Bool, sessionEnabled: Bool,
                 sharingMouse: Bool, injectedMark: Int64) -> WheelAction {
  guard sharingMouse, event.getIntegerValueField(.eventSourceUserData) != injectedMark else {
    return .pass
  }
  if atSession {
    guard sessionEnabled else { return .pass }
    if isScrollCompanionGesture(event) { return .swallow }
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

/// Tracks whether a continuous scroll stream is actively in flight during capture so
/// post-crossing drain only arms for recent, unfinished continuous scrolling (never for
/// discrete mouse notches or momentum that already ended remotely).
struct WheelScrollTracker {
  private(set) var lastContinuousAt: Double = 0

  mutating func reset() {
    lastContinuousAt = 0
  }

  mutating func observeSessionWheel(_ event: CGEvent, now: Double) {
    guard event.type == .scrollWheel else { return }
    guard event.getIntegerValueField(.scrollWheelEventIsContinuous) != 0 else { return }
    let momentum = event.getIntegerValueField(.scrollWheelEventMomentumPhase)
    let phase = event.getIntegerValueField(.scrollWheelEventScrollPhase)
    if momentum == 3 || phase == 8 { // CGMomentumScrollPhase.end or CGScrollPhase.cancelled
      lastContinuousAt = 0
    } else {
      lastContinuousAt = now
    }
  }

  func shouldDrainOnStop(now: Double, recency: Double = 0.35) -> Bool {
    lastContinuousAt > 0 && (now - lastContinuousAt) <= recency
  }
}

/// Drains leftover synthetic momentum from a session-level smooth scroller when
/// returning home mid-scroll. Any fresh local HID scroll or fresh session gesture
/// start cancels draining immediately so real local scrolling is never dropped.
struct WheelMomentumDrain {
  private(set) var deadline: Double = 0

  var active: Bool { deadline > 0 }

  func isActive(now: Double) -> Bool {
    deadline > 0 && now < deadline
  }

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
    if event.type.rawValue == wheelCompanionGestureType {
      guard isScrollCompanionGesture(event) else { return false }
      let hidType = event.getIntegerValueField(wheelGestureHidTypeField)
      let phase = event.getIntegerValueField(wheelGesturePhaseField)
      // A fresh gesture begin (phase 1 = began, 128 = mayBegin) or series start (61) means
      // the user started a brand-new local scroll even if a HID filter consumed the HID event first.
      if hidType == 61 || phase == 1 || phase == 128 {
        deadline = 0
        return false
      }
      return true
    }
    guard event.type == .scrollWheel else { return false }
    // A discrete notch or fresh continuous gesture begin is new local scrolling: cancel drain.
    let continuous = event.getIntegerValueField(.scrollWheelEventIsContinuous) != 0
    let phase = event.getIntegerValueField(.scrollWheelEventScrollPhase)
    let momentum = event.getIntegerValueField(.scrollWheelEventMomentumPhase)
    if !continuous || phase == 1 || phase == 128 {
      deadline = 0
      return false
    }
    if momentum == 3 || phase == 8 { // .end or .cancelled
      deadline = 0
    }
    return true
  }
}
