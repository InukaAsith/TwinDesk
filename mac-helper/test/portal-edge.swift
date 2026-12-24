// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
import CoreGraphics

@main
struct PortalEdgeTest {
  static func main() {
    let source = CGRect(x: 100, y: 100, width: 100, height: 100)
    let left = CGRect(x: 0, y: 100, width: 100, height: 100)
    let right = CGRect(x: 200, y: 100, width: 100, height: 100)
    let top = CGRect(x: 100, y: 0, width: 100, height: 100)
    let bottom = CGRect(x: 100, y: 200, width: 100, height: 100)
    let displays = [source, left, right, top, bottom]
    func hit(_ from: CGPoint, _ to: CGPoint, _ side: String, _ range: ClosedRange<Double> = 0...1,
             _ neighbors: [CGRect]? = nil) -> PortalEdgeHit? {
      portalSharedEdgeHit(from: from, to: to, display: source, side: side, range: range, displays: neighbors ?? displays)
    }
    let l = hit(CGPoint(x: 120, y: 150), CGPoint(x: 70, y: 150), "left")!
    precondition(l.offset == 0.5 && l.pin == CGPoint(x: 102, y: 150))
    let r = hit(CGPoint(x: 180, y: 150), CGPoint(x: 220, y: 150), "right")!
    precondition(r.offset == 0.5 && r.pin == CGPoint(x: 198, y: 150))
    let t = hit(CGPoint(x: 150, y: 130), CGPoint(x: 150, y: 40), "top")!
    precondition(t.offset == 0.5 && t.pin == CGPoint(x: 150, y: 102))
    let b = hit(CGPoint(x: 150, y: 190), CGPoint(x: 150, y: 230), "bottom")!
    precondition(b.offset == 0.5 && b.pin == CGPoint(x: 150, y: 198))
    precondition(hit(CGPoint(x: 120, y: 150), CGPoint(x: 70, y: 150), "left", 0...0.5) == nil)
    precondition(hit(CGPoint(x: 120, y: 150), CGPoint(x: 70, y: 150), "left", 0.5...1) != nil)
    precondition(hit(CGPoint(x: 120, y: 150), CGPoint(x: 110, y: 150), "left") == nil)
    precondition(hit(CGPoint(x: 70, y: 150), CGPoint(x: 120, y: 150), "left") == nil)
    precondition(hit(CGPoint(x: 120, y: 150), CGPoint(x: 70, y: 150), "left", 0...1, [source]) == nil)
    precondition(hit(CGPoint(x: 150, y: 150), CGPoint(x: 500, y: 250), "right") != nil, "fast diagonal crosses")
    let stop = PortalReturnStop(display: source, side: "bottom", range: 0.25...0.75)
    precondition(portalReturnContains(CGPoint(x: 150, y: 199), stop: stop), "return stops at the shared destination edge")
    precondition(!portalReturnContains(CGPoint(x: 110, y: 199), stop: stop), "outside the destination range stays local")
    precondition(!portalReturnContains(CGPoint(x: 150, y: 198), stop: stop), "not yet at the edge")
    precondition(!portalReturnContains(CGPoint(x: 150, y: 200), stop: stop), "not on the selected display")
    let start = CGPoint(x: 150, y: 180), toNeighbor = CGPoint(x: 150, y: 250)
    precondition(Screens.walk(from: start, to: toNeighbor, stops: [], portalStops: [stop], displays: displays) == CGPoint(x: 150, y: 199),
                 "injected movement stops at the selected occupied edge for a shortcut-free return")
    precondition(Screens.walk(from: start, to: toNeighbor, stops: [], displays: displays) == toNeighbor,
                 "without an active portal the same move goes to the local display")
    let outsideStart = CGPoint(x: 110, y: 180), outsideTarget = CGPoint(x: 110, y: 250)
    precondition(Screens.walk(from: outsideStart, to: outsideTarget, stops: [], portalStops: [stop], displays: displays) == outsideTarget,
                 "outside the configured interval movement reaches the local display")
    precondition(abs(portalLocalOffset(CGPoint(x: 125, y: 199), stop: stop) - 0.25) < 0.0001, "a quarter along the display, for the driver")
    let otherStop = PortalReturnStop(display: left, side: "bottom", range: 0...1)
    precondition(Screens.walk(from: start, to: toNeighbor, stops: [], portalStops: [otherStop], displays: displays) == toNeighbor,
                 "a portal on another display must not stop this one")

    // Local portal destination mapping: left monitor outer left edge -> right monitor outer right edge.
    let extLeft = CGRect(x: -1920, y: 0, width: 1920, height: 1080)
    let extRight = CGRect(x: 1512, y: 0, width: 1920, height: 1080)
    let dest = portalLocalDestination(offset: 0.4, sourceRange: 0...1, targetDisplay: extRight, targetSide: "right", targetRange: 0...1)!
    precondition(abs(dest.x - 3430) < 0.001 && abs(dest.y - 432) < 0.001, "maps outer left edge to outer right edge preserving offset")
    let mapped = portalMapOffset(0.5, from: 0.25...0.75, to: 0.5...1.0)!
    precondition(abs(mapped - 0.75) < 0.0001, "sub-range offset mapping")
    precondition(portalLocalDestination(offset: Double.nan, sourceRange: 0...1, targetDisplay: extLeft, targetSide: "left", targetRange: 0...1) == nil)
    precondition(portalEntryPoint(display: CGRect(x: 0, y: 0, width: 2, height: 2), side: "left", offset: 0.5) == nil)

    // Arrival guard and cooldown prevent immediate re-triggering (no ping-pong after a local warp).
    let guardAt = PortalArrivalGuard(side: "right", at: 10.0, inward: 0.0)
    precondition(portalShouldSuppress(now: 10.05, lastCross: 10.0, cooldown: 0.25, arrival: guardAt, side: "right", guardWindow: 0.5),
                 "suppressed during cooldown on destination edge")
    precondition(!portalShouldSuppress(now: 10.05, lastCross: 10.0, cooldown: 0.25, arrival: guardAt, side: "left", guardWindow: 0.5),
                 "other edges allowed during arrival-edge cooldown")
    precondition(portalShouldSuppress(now: 10.30, lastCross: 10.0, cooldown: 0.25, arrival: guardAt, side: "right", guardWindow: 0.5),
                 "still suppressed on arrival side within guard window before moving inward")
    precondition(!portalShouldSuppress(now: 10.30, lastCross: 10.0, cooldown: 0.25, arrival: guardAt, side: "left", guardWindow: 0.5),
                 "other sides allowed once cooldown passes")
    let movedIn = PortalArrivalGuard(side: "right", at: 10.0, inward: 8.0)
    precondition(!portalShouldSuppress(now: 10.30, lastCross: 10.0, cooldown: 0.25, arrival: movedIn, side: "right", guardWindow: 0.5),
                 "allowed on arrival side once pointer moved at least 8 pt inward")
    precondition(!portalShouldSuppress(now: 10.60, lastCross: 10.0, cooldown: 0.25, arrival: guardAt, side: "right", guardWindow: 0.5),
                 "allowed once guard window expires")

    // Hold-key / local portal fluidity: inward movement during cooldown lets the user return
    // straight back without waiting 250–500 ms, while residual outward flicks still cannot ping-pong.
    var localArr: PortalArrivalGuard? = PortalArrivalGuard(side: "left", at: 20.0, inward: 0.0)
    // Outward residual motion toward the arrival edge ("left": dx < 0) does not advance inward distance.
    localArr = portalAdvanceArrival(localArr, now: 20.02, dx: -15, dy: 0, guardWindow: 0.5)
    precondition(localArr?.inward == 0.0, "outward motion must not unlock arrival guard")
    precondition(portalShouldSuppress(now: 20.08, lastCross: 20.0, cooldown: 0.25, arrival: localArr, side: "left", guardWindow: 0.5),
                 "no ping-pong without inward motion")
    // Inward motion during the first 50 ms (still inside the 250 ms cooldown) IS recorded.
    localArr = portalAdvanceArrival(localArr, now: 20.03, dx: 10, dy: 0, guardWindow: 0.5)
    precondition(localArr?.inward == 10.0, "inward motion is tracked during cooldown")
    precondition(portalShouldSuppress(now: 20.02, lastCross: 20.0, cooldown: 0.25, arrival: localArr, side: "left", guardWindow: 0.5),
                 "brief settle floor still suppresses same-frame events")
    precondition(!portalShouldSuppress(now: 20.08, lastCross: 20.0, cooldown: 0.25, arrival: localArr, side: "left", guardWindow: 0.5),
                 "immediate reversal back through arrival edge succeeds without felt cooldown")
    precondition(!portalShouldSuppress(now: 20.08, lastCross: 20.0, cooldown: 0.25, arrival: localArr, side: "right", guardWindow: 0.5),
                 "other edges are not blocked by arrival cooldown")
    precondition(portalAdvanceArrival(localArr, now: 20.6, dx: 0, dy: 0, guardWindow: 0.5) == nil,
                 "arrival guard clears after guardWindow")
    print("shared-edge portal geometry: ok")
  }
}
