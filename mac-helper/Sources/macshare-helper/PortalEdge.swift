// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// Pure geometry for a shortcut-gated portal on a shared local-display edge.
import CoreGraphics

struct PortalEdgeHit {
  let offset: Double
  let pin: CGPoint
}

struct PortalReturnStop {
  let display: CGRect
  let side: String
  let range: ClosedRange<Double>
}

struct PortalArrivalGuard {
  let side: String
  let at: Double
  var inward: Double
}

/// Accumulates inward motion away from the arrival edge on every pointer move, even during
/// cooldown or while modifiers are released, so an intentional reversal back to the same portal
/// is not blocked for the full guard window.
func portalAdvanceArrival(_ arrival: PortalArrivalGuard?, now t: Double, dx: Double, dy: Double,
                          guardWindow: Double) -> PortalArrivalGuard? {
  guard var a = arrival else { return nil }
  if t - a.at >= guardWindow { return nil }
  let inward: Double
  switch a.side {
  case "left": inward = dx
  case "right": inward = -dx
  case "top": inward = dy
  case "bottom": inward = -dy
  default: return nil
  }
  if inward > 0 { a.inward += inward }
  return a
}

/// True while the arrival edge still suppresses an outbound crossing through `side`.
/// Other edges are never suppressed. Once the pointer has moved at least `minInward` pt inward on
/// the arrival edge, returning there is allowed after a brief settle floor (`min(cooldown, 0.04)` s)
/// instead of the full cooldown when `cooldown` > 0.
func portalShouldSuppress(now t: Double, lastCross: Double, cooldown: Double,
                          arrival: PortalArrivalGuard?, side: String, guardWindow: Double,
                          minInward: Double = 8) -> Bool {
  guard let a = arrival, a.side == side else { return false }
  let elapsed = t - lastCross
  if minInward > 0 && a.inward >= minInward {
    return cooldown > 0 && elapsed < min(cooldown, 0.04)
  }
  if cooldown > 0 && elapsed < cooldown { return true }
  if guardWindow > 0 && t - a.at < guardWindow { return true }
  return false
}

/// Maps a display-local offset from `source` range onto `target` range (matches shared/cursor-portals.js mapOffset).
func portalMapOffset(_ offset: Double, from source: ClosedRange<Double>, to target: ClosedRange<Double>) -> Double? {
  guard offset.isFinite, source.lowerBound.isFinite, source.upperBound.isFinite,
        target.lowerBound.isFinite, target.upperBound.isFinite,
        source.upperBound > source.lowerBound, target.upperBound > target.lowerBound else { return nil }
  let t = min(max((offset - source.lowerBound) / (source.upperBound - source.lowerBound), 0), 1)
  return target.lowerBound + t * (target.upperBound - target.lowerBound)
}

/// Exact destination 2 pt inside `side` of `display` at `offset` (matches shared/cursor-portals.js entryPoint).
func portalEntryPoint(display d: CGRect, side: String, offset: Double) -> CGPoint? {
  guard d.width >= 4, d.height >= 4, offset.isFinite else { return nil }
  let t = CGFloat(min(max(offset, 0), 1))
  let x = min(max(d.minX + t * d.width, d.minX + 2), d.maxX - 2)
  let y = min(max(d.minY + t * d.height, d.minY + 2), d.maxY - 2)
  switch side {
  case "top": return CGPoint(x: x, y: d.minY + 2)
  case "bottom": return CGPoint(x: x, y: d.maxY - 2)
  case "left": return CGPoint(x: d.minX + 2, y: y)
  case "right": return CGPoint(x: d.maxX - 2, y: y)
  default: return nil
  }
}

/// Maps a local portal hit along `sourceRange` to its destination point on `targetDisplay`.
func portalLocalDestination(offset: Double, sourceRange: ClosedRange<Double>,
                            targetDisplay: CGRect, targetSide: String,
                            targetRange: ClosedRange<Double>) -> CGPoint? {
  guard let mapped = portalMapOffset(offset, from: sourceRange, to: targetRange) else { return nil }
  return portalEntryPoint(display: targetDisplay, side: targetSide, offset: mapped)
}

// Tests the selected display and interval, not every outer edge on the same desktop side.
func portalReturnContains(_ p: CGPoint, stop: PortalReturnStop) -> Bool {
  let d = stop.display
  guard d.width >= 4, d.height >= 4, d.contains(p) else { return false }
  let vertical = stop.side == "left" || stop.side == "right"
  let edge: Bool
  switch stop.side {
  case "left": edge = p.x <= d.minX + 0.5
  case "right": edge = p.x >= d.maxX - 1.5
  case "top": edge = p.y <= d.minY + 0.5
  case "bottom": edge = p.y >= d.maxY - 1.5
  default: return false
  }
  let offset = Double(((vertical ? p.y : p.x) - (vertical ? d.minY : d.minX)) / (vertical ? d.height : d.width))
  return edge && offset >= stop.range.lowerBound && offset <= stop.range.upperBound
}

// Where along the stop's display edge p is, 0-1 of that display (the driver maps it back onto its own portal).
func portalLocalOffset(_ p: CGPoint, stop: PortalReturnStop) -> Double {
  let d = stop.display
  let vertical = stop.side == "left" || stop.side == "right"
  let t = vertical ? (p.y - d.minY) / max(1, d.height) : (p.x - d.minX) / max(1, d.width)
  return min(max(Double(t), 0), 1)
}

func portalSharedEdgeHit(from start: CGPoint, to end: CGPoint, display: CGRect, side: String,
                         range: ClosedRange<Double>, displays: [CGRect]) -> PortalEdgeHit? {
  guard display.width >= 4, display.height >= 4, display.contains(start),
        [start.x, start.y, end.x, end.y].allSatisfy({ $0.isFinite }) else { return nil }
  let dx = end.x - start.x, dy = end.y - start.y
  let t: CGFloat
  switch side {
  case "left": guard dx < 0, end.x < display.minX else { return nil }; t = (display.minX - start.x) / dx
  case "right": guard dx > 0, end.x >= display.maxX else { return nil }; t = (display.maxX - start.x) / dx
  case "top": guard dy < 0, end.y < display.minY else { return nil }; t = (display.minY - start.y) / dy
  case "bottom": guard dy > 0, end.y >= display.maxY else { return nil }; t = (display.maxY - start.y) / dy
  default: return nil
  }
  guard t >= 0, t <= 1 else { return nil }
  let hit = CGPoint(x: start.x + dx * t, y: start.y + dy * t)
  let vertical = side == "left" || side == "right"
  let pos = vertical ? hit.y : hit.x, lo = vertical ? display.minY : display.minX
  let len = vertical ? display.height : display.width
  let offset = Double((pos - lo) / len)
  guard offset >= range.lowerBound, (offset < range.upperBound || (range.upperBound == 1 && offset == 1)) else { return nil }
  let probe: CGPoint
  switch side {
  case "left": probe = CGPoint(x: display.minX - 0.5, y: hit.y)
  case "right": probe = CGPoint(x: display.maxX + 0.5, y: hit.y)
  case "top": probe = CGPoint(x: hit.x, y: display.minY - 0.5)
  default: probe = CGPoint(x: hit.x, y: display.maxY + 0.5)
  }
  guard displays.contains(where: { $0 != display && $0.contains(probe) }) else { return nil }
  let x = min(max(hit.x, display.minX + 2), display.maxX - 2)
  let y = min(max(hit.y, display.minY + 2), display.maxY - 2)
  return PortalEdgeHit(offset: offset, pin: CGPoint(x: x, y: y))
}
