// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's accessibility API for the plugins (capability `accessibility`, shared/plugin-input.js helperUi):
// the same commands and shapes as the Windows helper's UI Automation (windows-helper/src/Uia.cs), so a
// plugin reads and uses an app's controls the same way on both.
//   uiaTree {pid?, depth, max} -> {wid, title, app, elements: [{rid, role, name, aid, cls, x, y, w, h, enabled,
//            focused, focusable, offscreen, password, actions, value?, toggled?, expanded?, selected?, parent,
//            depth}], truncated}       (the focused window of the app in front, or of pid; breadth first)
//   uiaAt {x, y} -> {element, path: [{role, name}]}
//   uiaAct {rid, action, value?} -> {element}   (invoke | toggle: AXPress; set_value; focus; select;
//            expand | collapse: AXExpanded; scroll_into_view: AXScrollToVisible)
// Points, the Mac's own (what Electron's screen module calls DIPs). rid: "ax<n>", only for an element this
// helper read. A secure text field's value is never read. Needs TwinDesk's Accessibility permission.
import Cocoa
import ApplicationServices

enum Ax {
  private static let gate = NSLock()
  private static var known: [String: AXUIElement] = [:]
  private static var seq = 0
  private static let knownMax = 20000

  private static func remember(_ el: AXUIElement) -> String {
    gate.lock(); defer { gate.unlock() }
    if known.count >= knownMax { known.removeAll() }
    seq += 1
    let rid = "ax\(seq)"
    known[rid] = el
    return rid
  }

  private static func attr(_ el: AXUIElement, _ name: String) -> AnyObject? {
    var v: AnyObject?
    return AXUIElementCopyAttributeValue(el, name as CFString, &v) == .success ? v : nil
  }

  private static func str(_ el: AXUIElement, _ name: String) -> String { (attr(el, name) as? String) ?? "" }

  private static func element(_ v: AnyObject?) -> AXUIElement? {
    guard let v = v, CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }
    return (v as! AXUIElement)
  }

  private static func settable(_ el: AXUIElement, _ name: String) -> Bool {
    var b: DarwinBoolean = false
    return AXUIElementIsAttributeSettable(el, name as CFString, &b) == .success && b.boolValue
  }

  private static func frame(_ el: AXUIElement) -> CGRect? {
    guard let p = attr(el, kAXPositionAttribute), let s = attr(el, kAXSizeAttribute),
          CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
    var point = CGPoint.zero
    var size = CGSize.zero
    AXValueGetValue(p as! AXValue, .cgPoint, &point)
    AXValueGetValue(s as! AXValue, .cgSize, &size)
    return CGRect(origin: point, size: size)
  }

  private static func actionNames(_ el: AXUIElement) -> [String] {
    var names: CFArray?
    return AXUIElementCopyActionNames(el, &names) == .success ? (names as? [String] ?? []) : []
  }

  private static func clip(_ s: String, _ n: Int) -> String { s.count > n ? String(s.prefix(n)) : s }

  // AXButton -> Button; a few as Windows names them, so a plugin's filters work on both.
  private static func niceRole(_ role: String, _ sub: String) -> String {
    switch role {
    case "AXStaticText": return "Text"
    case "AXTextField", "AXTextArea", "AXSearchField", "AXComboBox": return sub == "AXSearchField" ? "Edit" : role == "AXComboBox" ? "ComboBox" : "Edit"
    case "AXLink": return "Hyperlink"
    case "AXRow", "AXCell": return "ListItem"
    case "AXTabGroup": return "Tab"
    default: return role.hasPrefix("AX") ? String(role.dropFirst(2)) : role
    }
  }

  static func describe(_ el: AXUIElement) -> [String: Any] {
    let role = str(el, kAXRoleAttribute)
    let sub = str(el, kAXSubroleAttribute)
    var name = str(el, kAXTitleAttribute)
    if name.isEmpty { name = str(el, kAXDescriptionAttribute) }
    if name.isEmpty, let t = element(attr(el, kAXTitleUIElementAttribute)) { name = str(t, kAXValueAttribute) }
    if name.isEmpty { name = str(el, kAXHelpAttribute) }
    var d: [String: Any] = ["rid": remember(el), "role": niceRole(role, sub), "name": clip(name, 300),
                            "aid": clip(str(el, "AXIdentifier"), 120), "cls": role]
    if let f = frame(el) {
      d["x"] = Int(f.origin.x.rounded()); d["y"] = Int(f.origin.y.rounded())
      d["w"] = Int(f.size.width.rounded()); d["h"] = Int(f.size.height.rounded())
    }
    d["enabled"] = (attr(el, kAXEnabledAttribute) as? Bool) ?? true
    d["focused"] = (attr(el, kAXFocusedAttribute) as? Bool) ?? false
    let focusable = settable(el, kAXFocusedAttribute)
    d["focusable"] = focusable
    d["offscreen"] = false
    let secure = sub == "AXSecureTextField"
    d["password"] = secure
    var acts: [String] = []
    let names = actionNames(el)
    let togglish = role == "AXCheckBox" || role == "AXRadioButton" || sub == "AXSwitch" || sub == "AXToggle"
    if names.contains("AXPress") { acts.append("invoke"); if togglish { acts.append("toggle") } }
    if settable(el, kAXValueAttribute) && !togglish { acts.append("set_value") }
    if !secure, let v = attr(el, kAXValueAttribute) {
      if let s = v as? String { d["value"] = clip(s, 500) }
      else if let n = v as? NSNumber { if togglish { d["toggled"] = n.intValue == 1 ? "on" : n.intValue == 2 ? "indeterminate" : "off" } else { d["value"] = n.stringValue } }
    }
    if settable(el, kAXSelectedAttribute) { acts.append("select"); d["selected"] = (attr(el, kAXSelectedAttribute) as? Bool) ?? false }
    if let e = attr(el, kAXExpandedAttribute) as? Bool {
      d["expanded"] = e
      if settable(el, kAXExpandedAttribute) { acts.append("expand"); acts.append("collapse") }
    }
    if names.contains("AXScrollToVisible") { acts.append("scroll_into_view") }
    if focusable { acts.append("focus") }
    d["actions"] = acts
    return d
  }

  private static func trusted(_ id: Any?) -> Bool {
    if AXIsProcessTrusted() { return true }
    replyError(id, "Accessibility isn’t allowed for TwinDesk (System Settings › Privacy & Security › Accessibility)")
    return false
  }

  static func tree(_ msg: [String: Any], id: Any?) {
    DispatchQueue.global(qos: .userInitiated).async {
      guard trusted(id) else { return }
      let front = NSWorkspace.shared.frontmostApplication
      let pid = (msg["pid"] as? NSNumber)?.int32Value ?? front?.processIdentifier ?? 0
      guard pid > 0 else { replyError(id, "no app in front"); return }
      let app = AXUIElementCreateApplication(pid)
      AXUIElementSetMessagingTimeout(app, 2.0)
      var win = element(attr(app, kAXFocusedWindowAttribute)) ?? element(attr(app, kAXMainWindowAttribute))
      if win == nil, let all = attr(app, kAXWindowsAttribute) as? [AXUIElement] { win = all.first }
      guard let root = win else { replyError(id, "that app has no window"); return }
      let maxDepth = max(1, min(30, Int((msg["depth"] as? NSNumber)?.intValue ?? 12)))
      let maxCount = max(1, min(3000, Int((msg["max"] as? NSNumber)?.intValue ?? 800)))
      var list: [[String: Any]] = []
      var queue: [(AXUIElement, Int, Int)] = [(root, 0, -1)]
      var head = 0
      while head < queue.count && list.count < maxCount {
        let (el, depth, parent) = queue[head]
        head += 1
        var d = describe(el)
        d["parent"] = parent
        d["depth"] = depth
        let index = list.count
        list.append(d)
        if depth >= maxDepth { continue }
        if let kids = attr(el, kAXChildrenAttribute) as? [AXUIElement] {
          for k in kids.prefix(500) { queue.append((k, depth + 1, index)) }
        }
      }
      let appName = NSRunningApplication(processIdentifier: pid)?.localizedName ?? ""
      reply(id, ["wid": "\(pid)", "title": str(root, kAXTitleAttribute), "app": appName, "elements": list, "truncated": head < queue.count])
    }
  }

  static func at(_ msg: [String: Any], id: Any?) {
    DispatchQueue.global(qos: .userInitiated).async {
      guard trusted(id) else { return }
      let x = Float((msg["x"] as? NSNumber)?.doubleValue ?? 0), y = Float((msg["y"] as? NSNumber)?.doubleValue ?? 0)
      let sys = AXUIElementCreateSystemWide()
      AXUIElementSetMessagingTimeout(sys, 2.0)
      var hit: AXUIElement?
      guard AXUIElementCopyElementAtPosition(sys, x, y, &hit) == .success, let el = hit else { replyError(id, "nothing there"); return }
      var path: [[String: Any]] = []
      var up = element(attr(el, kAXParentAttribute))
      while let u = up, path.count < 12 {
        path.append(["role": niceRole(str(u, kAXRoleAttribute), str(u, kAXSubroleAttribute)), "name": clip(str(u, kAXTitleAttribute), 120)])
        up = element(attr(u, kAXParentAttribute))
      }
      reply(id, ["element": describe(el), "path": path])
    }
  }

  static func act(_ msg: [String: Any], id: Any?) {
    DispatchQueue.global(qos: .userInitiated).async {
      guard trusted(id) else { return }
      let rid = (msg["rid"] as? String) ?? ""
      gate.lock(); let found = known[rid]; gate.unlock()
      guard let el = found else { replyError(id, "stale: read the window again"); return }
      let action = (msg["action"] as? String) ?? ""
      var r: AXError
      switch action {
      case "invoke", "toggle": r = AXUIElementPerformAction(el, kAXPressAction as CFString)
      case "set_value": r = AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, ((msg["value"] as? String) ?? "") as CFString)
      case "focus": r = AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
      case "select": r = AXUIElementSetAttributeValue(el, kAXSelectedAttribute as CFString, kCFBooleanTrue)
      case "expand", "collapse": r = AXUIElementSetAttributeValue(el, kAXExpandedAttribute as CFString, action == "expand" ? kCFBooleanTrue : kCFBooleanFalse)
      case "scroll_into_view": r = AXUIElementPerformAction(el, "AXScrollToVisible" as CFString)
      default: replyError(id, "action: invoke, toggle, expand, collapse, select, set_value, focus or scroll_into_view"); return
      }
      if r == .invalidUIElement { replyError(id, "stale: it's gone"); return }
      if r != .success { replyError(id, "\(action) failed (AXError \(r.rawValue))"); return }
      reply(id, ["element": str(el, kAXRoleAttribute).isEmpty ? NSNull() : describe(el)])
    }
  }
}
