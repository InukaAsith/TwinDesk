// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A short animation where the pointer crosses between the computers: a glow on the crossing edge and
// a ring at the pointer that spreads out (arriving here) or closes in (leaving). Drawn in a
// click-through overlay per screen; skipped when Reduce Motion is on or Mouse › Crossing animation is off.
// A plugin's animation (setAnim, shared/crossanim.js) is drawn there instead: frames of plain shapes, kept here.
import Cocoa

/// One of a plugin's clips: its frames, each a list of shapes [kind, colour, alpha, width, numbers…].
struct FlashClip {
  let seconds: Double
  let frames: [[[CGFloat]]]

  init?(_ value: Any?) {
    guard let c = value as? [String: Any], let list = c["frames"] as? [[[NSNumber]]], !list.isEmpty, list.count <= 100 else { return nil }
    frames = list.map { frame in
      frame.filter { $0.count >= 7 && $0.count <= 300 }.map { shape in shape.map { CGFloat($0.doubleValue) } }
    }
    seconds = max(0.1, min(1.5, ((c["ms"] as? NSNumber)?.doubleValue ?? 600) / 1000))
  }
}

/// Draws a clip: Core Animation moves `frameIndex`, and each new value draws that frame.
final class FlashClipLayer: CALayer {
  var clip: FlashClip?
  var side: String?
  var accent: CGColor = NSColor.systemBlue.cgColor
  var origin: CGPoint = .zero // where the frames' 0, 0 is, in the layer
  @NSManaged var frameIndex: CGFloat

  override init() { super.init() }
  override init(layer: Any) {
    super.init(layer: layer)
    if let l = layer as? FlashClipLayer { clip = l.clip; side = l.side; accent = l.accent; origin = l.origin }
  }
  required init?(coder: NSCoder) { return nil }

  override class func needsDisplay(forKey key: String) -> Bool {
    return key == "frameIndex" || super.needsDisplay(forKey: key)
  }

  // x in from the edge, y along it from the pointer (down, right); here y grows upward.
  private func place(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
    switch side ?? "" {
    case "left": return CGPoint(x: origin.x + x, y: origin.y - y)
    case "right": return CGPoint(x: origin.x - x, y: origin.y - y)
    case "top": return CGPoint(x: origin.x + y, y: origin.y - x)
    case "bottom": return CGPoint(x: origin.x + y, y: origin.y + x)
    default: return CGPoint(x: origin.x + x, y: origin.y - y)
    }
  }

  override func draw(in ctx: CGContext) {
    guard let clip = clip else { return }
    let i = Int(frameIndex)
    guard i >= 0, i < clip.frames.count else { return }
    ctx.setLineJoin(.round)
    ctx.setLineCap(.round)
    for s in clip.frames[i] {
      let kind = Int(s[0])
      let rgb = Int(s[1])
      let base = s[1] < 0 ? accent : CGColor(srgbRed: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255, blue: CGFloat(rgb & 255) / 255, alpha: 1)
      guard let color = base.copy(alpha: max(0, min(1, s[2]))) else { continue }
      if kind == 0 || kind == 3 {
        let c = place(s[4], s[5])
        let r = s[6]
        if r < 0.3 { continue }
        if kind == 3 {
          guard let clear = base.copy(alpha: 0),
                let g = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: [color, clear] as CFArray, locations: [0, 1]) else { continue }
          ctx.drawRadialGradient(g, startCenter: c, startRadius: 0, endCenter: c, endRadius: r, options: [])
          continue
        }
        ctx.addEllipse(in: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2))
      } else {
        var points: [CGPoint] = []
        for k in stride(from: 4, to: s.count - 1, by: 2) { points.append(place(s[k], s[k + 1])) }
        if points.count < 2 { continue }
        ctx.addLines(between: points)
        if kind == 1 { ctx.closePath() }
      }
      if s[3] <= 0 && kind != 2 {
        ctx.setFillColor(color)
        ctx.fillPath()
      } else {
        ctx.setStrokeColor(color)
        ctx.setLineWidth(max(0.5, s[3]))
        ctx.strokePath()
      }
    }
  }
}

final class Flash {
  static let shared = Flash()
  var enabled = true
  private var anim: [String: FlashClip] = [:] // a plugin's: leave, arrive, leaveSpot, arriveSpot
  private var overlays: [CGDirectDisplayID: NSPanel] = [:]
  private var hideWork: [CGDirectDisplayID: DispatchWorkItem] = [:]

  func setAnim(_ a: [String: Any]?) {
    anim = [:]
    for name in ["leave", "arrive", "leaveSpot", "arriveSpot"] { if let c = FlashClip(a?[name]) { anim[name] = c } }
  }

  /// Create the overlays ahead of time, so the first crossing animates too.
  func prepare() {
    if !enabled { return }
    if NSApp.activationPolicy() == .prohibited { NSApp.setActivationPolicy(.accessory) }
    for screen in NSScreen.screens {
      guard let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID else { continue }
      let w = overlay(for: id, frame: screen.frame)
      w.alphaValue = 0
      w.orderFrontRegardless()
      w.orderOut(nil)
      w.alphaValue = 1
    }
  }

  func arrive(at p: CGPoint, side: String?) { show(at: p, side: side, arriving: true) }
  func leave(at p: CGPoint, side: String?) { show(at: p, side: side, arriving: false) }

  private func show(at cg: CGPoint, side: String?, arriving: Bool) {
    if !enabled || NSWorkspace.shared.accessibilityDisplayShouldReduceMotion { return }
    if NSApp.activationPolicy() == .prohibited { NSApp.setActivationPolicy(.accessory) } // may own windows
    let primaryH = NSScreen.screens.first?.frame.height ?? 0
    let pt = NSPoint(x: cg.x, y: primaryH - cg.y)
    guard let screen = NSScreen.screens.first(where: { NSMouseInRect(pt, $0.frame, false) }) ?? NSScreen.main,
          let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID else { return }
    let panel = overlay(for: id, frame: screen.frame)
    guard let root = panel.contentView?.layer else { return }
    let p = CGPoint(x: pt.x - screen.frame.minX, y: pt.y - screen.frame.minY) // in the overlay
    let accent = NSColor.controlAccentColor.usingColorSpace(.sRGB) ?? .systemBlue

    let clip = anim[(arriving ? "arrive" : "leave") + (side == nil ? "Spot" : "")]
    if let clip = clip {
      root.addSublayer(play(clip, side: side, at: p, size: screen.frame.size, color: accent, scale: screen.backingScaleFactor))
    } else {
      if let side = side { root.addSublayer(glow(side: side, at: p, size: screen.frame.size, color: accent)) }
      root.addSublayer(ring(at: p, color: accent, arriving: arriving))
    }

    panel.orderFrontRegardless()
    hideWork[id]?.cancel()
    let work = DispatchWorkItem { [weak panel] in
      panel?.orderOut(nil)
      panel?.contentView?.layer?.sublayers?.forEach { $0.removeFromSuperlayer() }
    }
    hideWork[id] = work
    DispatchQueue.main.asyncAfter(deadline: .now() + max(0.9, (clip?.seconds ?? 0) + 0.1), execute: work)
  }

  private func overlay(for id: CGDirectDisplayID, frame: NSRect) -> NSPanel {
    if let w = overlays[id] {
      if w.frame != frame { w.setFrame(frame, display: false) }
      return w
    }
    let w = NSPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    w.isOpaque = false
    w.backgroundColor = .clear
    w.hasShadow = false
    w.ignoresMouseEvents = true
    w.level = .screenSaver
    w.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
    w.isReleasedWhenClosed = false
    w.sharingType = .none // never in a screen capture (Monitor 2)
    let v = NSView(frame: NSRect(origin: .zero, size: frame.size))
    v.wantsLayer = true
    w.contentView = v
    w.setFrame(frame, display: false)
    overlays[id] = w
    return w
  }

  private func play(_ clip: FlashClip, side: String?, at p: CGPoint, size: CGSize, color: NSColor, scale: CGFloat) -> CALayer {
    var o = p // on the edge itself
    switch side ?? "" {
    case "left": o.x = 0
    case "right": o.x = size.width
    case "top": o.y = size.height
    case "bottom": o.y = 0
    default: break
    }
    let reach: CGFloat = 200
    let l = FlashClipLayer()
    l.clip = clip
    l.side = side
    l.accent = color.cgColor
    l.origin = CGPoint(x: reach, y: reach)
    l.contentsScale = scale
    l.frame = CGRect(x: o.x - reach, y: o.y - reach, width: reach * 2, height: reach * 2)
    let last = CGFloat(clip.frames.count)
    l.frameIndex = last // past the end: nothing left once it's done
    let a = CABasicAnimation(keyPath: "frameIndex")
    a.fromValue = 0
    a.toValue = last
    a.duration = clip.seconds
    l.add(a, forKey: "clip")
    return l
  }

  /// A soft bar of light along the crossing edge, centred on the pointer.
  private func glow(side: String, at p: CGPoint, size: CGSize, color: NSColor) -> CALayer {
    let len: CGFloat = 360, thick: CGFloat = 22
    let g = CAGradientLayer()
    let c = color.cgColor, clear = color.withAlphaComponent(0).cgColor
    g.colors = [c, clear]
    switch side {
    case "left":
      g.frame = CGRect(x: 0, y: p.y - len / 2, width: thick, height: len)
      g.startPoint = CGPoint(x: 0, y: 0.5); g.endPoint = CGPoint(x: 1, y: 0.5)
    case "right":
      g.frame = CGRect(x: size.width - thick, y: p.y - len / 2, width: thick, height: len)
      g.startPoint = CGPoint(x: 1, y: 0.5); g.endPoint = CGPoint(x: 0, y: 0.5)
    case "top": // Cocoa y grows upward: the top edge is at size.height
      g.frame = CGRect(x: p.x - len / 2, y: size.height - thick, width: len, height: thick)
      g.startPoint = CGPoint(x: 0.5, y: 1); g.endPoint = CGPoint(x: 0.5, y: 0)
    default:
      g.frame = CGRect(x: p.x - len / 2, y: 0, width: len, height: thick)
      g.startPoint = CGPoint(x: 0.5, y: 0); g.endPoint = CGPoint(x: 0.5, y: 1)
    }
    // Fade the bar's ends too, so it reads as light rather than a block.
    let mask = CAGradientLayer()
    mask.frame = g.bounds
    let vertical = side == "left" || side == "right"
    mask.startPoint = vertical ? CGPoint(x: 0.5, y: 0) : CGPoint(x: 0, y: 0.5)
    mask.endPoint = vertical ? CGPoint(x: 0.5, y: 1) : CGPoint(x: 1, y: 0.5)
    mask.colors = [NSColor.clear.cgColor, NSColor.black.cgColor, NSColor.clear.cgColor]
    g.mask = mask
    g.opacity = 0
    let a = CAKeyframeAnimation(keyPath: "opacity")
    a.values = [0, 1, 0]
    a.keyTimes = [0, 0.2, 1]
    a.duration = 0.7
    a.timingFunction = CAMediaTimingFunction(name: .easeOut)
    g.add(a, forKey: "glow")
    return g
  }

  /// A ring at the pointer: spreads out and fades when arriving, closes in when leaving.
  private func ring(at p: CGPoint, color: NSColor, arriving: Bool) -> CALayer {
    let r: CGFloat = 30
    let s = CAShapeLayer()
    s.bounds = CGRect(x: 0, y: 0, width: r * 2, height: r * 2)
    s.position = p
    s.path = CGPath(ellipseIn: s.bounds.insetBy(dx: 1.5, dy: 1.5), transform: nil)
    s.fillColor = color.withAlphaComponent(0.18).cgColor
    s.strokeColor = color.cgColor
    s.lineWidth = 3
    s.opacity = 0
    let scale = CABasicAnimation(keyPath: "transform.scale")
    scale.fromValue = arriving ? 0.35 : 1.5
    scale.toValue = arriving ? 1.35 : 0.25
    let fade = CAKeyframeAnimation(keyPath: "opacity")
    fade.values = arriving ? [0.95, 0.7, 0] : [0, 0.85, 0]
    fade.keyTimes = arriving ? [0, 0.4, 1] : [0, 0.45, 1]
    let group = CAAnimationGroup()
    group.animations = [scale, fade]
    group.duration = arriving ? 0.55 : 0.4
    group.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.8, 0.2, 1)
    s.add(group, forKey: "ring")
    return s
  }
}
