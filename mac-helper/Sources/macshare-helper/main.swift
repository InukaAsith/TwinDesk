// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// macshare-helper: JSON lines on stdin (requests) / stdout (replies + events). Logs go to stderr.
// Request {"id":1,"cmd":"...",...} -> {"id":1,"ok":true,...} | {"id":1,"ok":false,"error":"..."}.
// Requests without "id" get no reply. Events: {"event":"..."}. Exits when stdin closes.
import Cocoa
import IOKit.hid

// One serial queue writes stdout, so lines never interleave.
let writerQueue = DispatchQueue(label: "macshare.writer")

func emit(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj) else {
    log("cannot encode \(obj)")
    return
  }
  writerQueue.async {
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data([0x0A]))
  }
}

func log(_ s: String) {
  FileHandle.standardError.write(Data("[helper] \(s)\n".utf8))
}

func reply(_ id: Any?, _ fields: [String: Any] = [:]) {
  guard let id = id else { return }
  var o = fields
  o["id"] = id
  o["ok"] = true
  emit(o)
}

func replyError(_ id: Any?, _ message: String) {
  if id == nil { log("error: \(message)"); return }
  emit(["id": id!, "ok": false, "error": message])
}

/// Why remote input is paused. Hidden while a switch is still opening stays
/// "overview": that read is not a safe place to send a touch.
func spaceHoldWhy(_ input: PollInput) -> String {
  switch input {
  case .unreadable, .ambiguousHost:
    return "accessibility"
  case .show:
    return "overview"
  }
}

let virtualDisplays = VirtualDisplays()
let injector = Injector()
let pasteboardWatch = PasteboardWatch()

/// kvmConfig / armReturn `zones` (shared/kvm-geom.js zonesText, shared/layout-world.js): "0.1-0.5,0.7-1"
/// (a little wider, for rounding), "none" (nothing crosses), anything else nil (the whole side). An entry
/// may name its side, "top:0.56-0.94" (the Multi-device monitor map, #225): it counts only there.
func zones(_ v: Any?) -> [Zone]? {
  guard let text = v as? String else { return nil }
  if text == "none" { return [] }
  let sides: Set<String> = ["left", "right", "top", "bottom"]
  var out: [Zone] = []
  for part in text.split(separator: ",") {
    var side: String? = nil
    var range = Substring(part)
    if let colon = part.firstIndex(of: ":") {
      let name = String(part[..<colon])
      guard sides.contains(name) else { continue }
      side = name
      range = part[part.index(after: colon)...]
    }
    let ab = range.split(separator: "-").compactMap { Double($0) }
    if ab.count == 2 && ab[0] <= ab[1] { out.append(Zone(side: side, range: (ab[0] - 0.002)...(ab[1] + 0.002))) }
  }
  return out.isEmpty ? nil : out
}

func handle(_ line: String) {
  guard let data = line.data(using: .utf8),
        let msg = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
        let cmd = msg["cmd"] as? String
  else {
    log("bad line: \(line.prefix(200))")
    return
  }
  let id = msg["id"]
  Capture.shared.touch() // every command is a keepalive for the capture dead-man
  let num = { (k: String, d: Double) in (msg[k] as? NSNumber)?.doubleValue ?? d }
  switch cmd {
  case "portalCapabilities":
    reply(id, ["version": 3, "localDisplays": true])
  case "kvmConfig":
    Capture.shared.emergencyShortcut = EmergencyShortcut((msg["emergencyKeys"] as? String) ?? EmergencyShortcut.fallback)
    Capture.shared.edgeZones = zones(msg["zones"])
    Capture.shared.crossingModifier = (msg["crossingModifier"] as? String) ?? ""
    Capture.shared.stayFullscreen = (msg["stayFullscreen"] as? Bool) ?? false // #373
    Capture.shared.takeBack = (msg["takeBack"] as? Bool) ?? true
    Capture.shared.portals = ((msg["portals"] as? [[String: Any]]) ?? []).compactMap { value in
      guard let id = value["id"] as? String, let source = value["source"] as? [String: Any],
            let display = source["display"] as? String, let displayID = UInt32(display),
            let side = source["side"] as? String, ["left", "right", "top", "bottom"].contains(side),
            let from = (source["from"] as? NSNumber)?.doubleValue,
            let to = (source["to"] as? NSNumber)?.doubleValue, from >= 0, to <= 1, from < to,
            let mods = value["modifiers"] as? [String], let key = value["key"] as? String else { return nil }
      var flags: CGEventFlags = []
      for mod in mods {
        switch mod {
        case "Command": flags.insert(.maskCommand)
        case "Control": flags.insert(.maskControl)
        case "Alt": flags.insert(.maskAlternate)
        case "Shift": flags.insert(.maskShift)
        default: return nil
        }
      }
      let vk = key.isEmpty ? nil : KeyCodes.vk(key)
      if !key.isEmpty && vk == nil { return nil }
      var localTarget: Capture.PortalTarget? = nil
      if (value["local"] as? Bool) == true {
        guard let target = value["target"] as? [String: Any],
              let tDisplay = target["display"] as? String, let tDisplayID = UInt32(tDisplay),
              tDisplayID != displayID,
              let tSide = target["side"] as? String, ["left", "right", "top", "bottom"].contains(tSide),
              let tFrom = (target["from"] as? NSNumber)?.doubleValue,
              let tTo = (target["to"] as? NSNumber)?.doubleValue, tFrom >= 0, tTo <= 1, tFrom < tTo else { return nil }
        localTarget = Capture.PortalTarget(display: tDisplayID, side: tSide, from: tFrom, to: tTo)
      }
      return Capture.Portal(id: id, side: side, display: displayID, from: from, to: to, flags: flags, key: vk, localTarget: localTarget)
    }
    guard Capture.shared.startTap() else { return replyError(id, "event tap failed (Accessibility / Input Monitoring)") }
    Flash.shared.enabled = (msg["flash"] as? Bool) ?? true // Mouse › Crossing animation
    Flash.shared.prepare()
#if MULTI
    // `sides` (every edge with a device behind it, Multi-device); `side` alone is one edge.
    let sides = (msg["sides"] as? [String]) ?? [(msg["side"] as? String) ?? "right"]
    Capture.shared.configure(sides: sides, resistance: num("resistancePx", 120),
                             edgeEnabled: (msg["driveOther"] as? Bool) ?? false, keyboard: (msg["keyboard"] as? Bool) ?? true,
                             dragFiles: (msg["dragFiles"] as? Bool) ?? true, hotkey: (msg["hotkey"] as? String) ?? "AltRight",
                             cooldown: num("cooldownMs", 250) / 1000)
#else
    Capture.shared.configure(side: (msg["side"] as? String) ?? "right", resistance: num("resistancePx", 120),
                             edgeEnabled: (msg["driveOther"] as? Bool) ?? false, keyboard: (msg["keyboard"] as? Bool) ?? true,
                             dragFiles: (msg["dragFiles"] as? Bool) ?? true, hotkey: (msg["hotkey"] as? String) ?? "AltRight",
                             cooldown: num("cooldownMs", 250) / 1000)
#endif
    Capture.shared.gestures = (msg["gestures"] as? Bool) ?? true
    Capture.shared.dwell = num("dwellMs", 150) / 1000
    Capture.shared.guardWindow = num("arrivalGuardMs", 500) / 1000
    Capture.shared.guardInwardPx = num("arrivalGuardPx", 8)
    reply(id)
  case "gesture": // A gesture from the other computer, done by macOS itself
    GesturePost.handle(msg)
  case "capture":
    if (msg["on"] as? Bool) == true {
      Capture.shared.startCapture(mouse: (msg["mouse"] as? Bool) ?? true, keyboard: (msg["keyboard"] as? Bool) ?? true)
      let at = CGEvent(source: nil)?.location ?? .zero
      // File Shelf's portal: the files dragged from the shelf go on as a drag there, so the drag here ends quietly.
      if (msg["swallowDrag"] as? Bool) == true { DragIn.shared.swallowLocalDrag(at: at) }
      Flash.shared.leave(at: at, side: nil) // the hotkey
    } else {
      Capture.shared.stopCapture(side: msg["side"] as? String, offset: (msg["offset"] as? NSNumber)?.doubleValue)
    }
    reply(id)
  case "keepalive":
    break
  case "crossAnim": // a plugin's crossing animation (shared/crossanim.js), null: ours
    Flash.shared.setAnim(msg["anim"] as? [String: Any])
  case "crossAnimPlay": // its preview
    let at = CGPoint(x: (msg["x"] as? NSNumber)?.doubleValue ?? 0, y: (msg["y"] as? NSNumber)?.doubleValue ?? 0)
    if (msg["leaving"] as? Bool) ?? true { Flash.shared.leave(at: at, side: msg["side"] as? String) } else { Flash.shared.arrive(at: at, side: msg["side"] as? String) }
  case "crossingWatch":
    Capture.shared.watchCrossingFlags()
  case "crossingFlags":
    Capture.shared.remoteCrossingFlags = crossingFlags((msg["flags"] as? Int) ?? 0)
  case "emergencyActive":
    Capture.shared.setEmergencyActive((msg["on"] as? Bool) ?? false)
    reply(id)
  case "place":
    let center = (msg["center"] as? Bool) == true
    let side = center ? nil : msg["side"] as? String
    let to = Screens.edgePoint(side: side, offset: center ? nil : (msg["offset"] as? NSNumber)?.doubleValue)
    Capture.shared.warp(to)
    Capture.shared.arrived(side: side)
    Flash.shared.arrive(at: to, side: side) // the PC's pointer arrives here
    reply(id)
  case "placePortal":
    guard let display = msg["display"] as? String, let displayID = UInt32(display),
          CGDisplayIsActive(displayID) != 0,
          let side = msg["side"] as? String, ["left", "right", "top", "bottom"].contains(side),
          let deadline = (msg["deadlineMs"] as? NSNumber)?.doubleValue,
          portalPlacementIsFresh(deadlineMs: deadline, nowMs: Date().timeIntervalSince1970 * 1000),
          let offset = (msg["offset"] as? NSNumber)?.doubleValue, offset.isFinite, offset >= 0, offset <= 1 else {
      return replyError(id, "invalid portal destination")
    }
    let rect = CGDisplayBounds(displayID)
    guard let to = portalEntryPoint(display: rect, side: side, offset: offset) else {
      return replyError(id, "display unavailable")
    }
    Capture.shared.warp(to)
    Capture.shared.arrived(side: side)
    Flash.shared.arrive(at: to, side: side)
    reply(id)
  case "armReturn":
    Capture.shared.returnZones = zones(msg["zones"])
    Capture.shared.returnRequiresModifier = (msg["requireModifier"] as? Bool) ?? false
#if MULTI
    // Came in through a portal (kvm.take portal): the ways back are the driver's portals to this Mac (portals,
    // in order; a return names one by its index), or from an older app the one it came through (portal).
    let listed = (msg["portals"] as? [[String: Any]]) ?? (msg["portal"] as? [String: Any]).map { [$0] } ?? []
    Capture.shared.portalReturns = (msg["on"] as? Bool) == true ? listed.compactMap(portalReturn) : []
    Capture.shared.portalOnly = (msg["portalOnly"] as? Bool) ?? true
    let sides = (msg["sides"] as? [String]) ?? [(msg["side"] as? String) ?? "right"]
    Capture.shared.armReturn(on: (msg["on"] as? Bool) ?? false, sides: sides, resistance: num("resistancePx", 120))
#else
    if (msg["on"] as? Bool) == true, let value = msg["portal"] as? [String: Any] {
      guard let display = value["display"] as? String, let displayID = UInt32(display), CGDisplayIsActive(displayID) != 0,
            let side = value["side"] as? String, side == (msg["side"] as? String), ["left", "right", "top", "bottom"].contains(side),
            let from = (value["from"] as? NSNumber)?.doubleValue, let to = (value["to"] as? NSNumber)?.doubleValue,
            from.isFinite, to.isFinite, from >= 0, to <= 1, from < to else {
        Capture.shared.armReturn(on: false, side: "right", resistance: 0)
        return replyError(id, "invalid portal return edge")
      }
      Capture.shared.portalReturn = Capture.PortalReturn(display: displayID, side: side, from: from, to: to)
    } else {
      Capture.shared.portalReturn = nil
    }
    Capture.shared.armReturn(on: (msg["on"] as? Bool) ?? false, side: (msg["side"] as? String) ?? "right",
                             resistance: num("resistancePx", 120))
#endif
    reply(id)
  case "inject":
    if let ev = msg["ev"] as? [String: Any] { injector.injectRel(ev) }
#if TDFAST
  case "lane": // the input lane (Lane.swift, native/tdfast)
    NativeLane.shared.handle(msg, id: id)
#endif
  case "notch": // each display's notch, for a plugin's window around it (shared/plugin-windows.js)
    var notches: [[String: Any]] = []
    if #available(macOS 12.0, *) {
      for s in NSScreen.screens {
        guard let left = s.auxiliaryTopLeftArea, let right = s.auxiliaryTopRightArea,
              let number = s.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else { continue }
        notches.append(["id": number.intValue, "w": Double(s.frame.width - left.width - right.width), "h": Double(s.safeAreaInsets.top)])
      }
    }
    reply(id, ["notch": notches])
  case "ping":
    reply(id)
  case "caps": // Caps Lock, as the other computer's (#131)
    reply(id, ["on": injector.caps(set: msg["set"] as? Bool)])
  case "keyLayout": // what each key types alone and with Shift in the current layout (shared/keylayout.js); type: it takes "type"
    let source = msg["source"] as? String
    var r: [String: Any] = ["layout": KeyLayout.current(sourceID: source), "shift": KeyLayout.current(sourceID: source, shift: true),
                            "type": true, "selectInput": true, "dead": KeyLayout.dead(sourceID: source)]
    if let im = InputSources.currentIM() { r["im"] = im } // typing with an input method: its language
    reply(id, r)
  case "selectInput": // an input method of the other computer's language ({lang}), or back to ours ({restore})
    if (msg["restore"] as? Bool) == true { InputSources.restore(); reply(id) }
    else { reply(id, ["found": InputSources.select(language: (msg["lang"] as? String) ?? "")]) }
  case "type": // text as it is, whatever the layout
    if let text = msg["text"] as? String { injector.type(text) }
  case "permissions":
    reply(id, [
      "accessibility": AXIsProcessTrusted(),
      "inputMonitoring": IOHIDCheckAccess(kIOHIDRequestTypeListenEvent) == kIOHIDAccessTypeGranted,
      "screen": CGPreflightScreenCaptureAccess(),
    ])
  case "shelfWatch": // File Shelf: shake a dragged file to open it (ShelfShake.swift)
    ShelfShake.set(on: (msg["on"] as? Bool) ?? false)
  case "deckDragWatch": // for plugins: a window held by its title bar (WindowDrag.swift)
    WindowDrag.set(on: (msg["on"] as? Bool) ?? false)
    reply(id)
  case "notifWatch":
    NotifWatch.shared.set(on: (msg["on"] as? Bool) ?? false)
    reply(id, ["readable": NotifWatch.shared.readable()])
  case "fileSource":
    // Copy shortcut: who is in front, and the files on the clipboard (if any).
    let pb = NSPasteboard.general
    let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
    reply(id, ["front": NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "",
               "files": urls.map { $0.path }])
  case "requestAccess":
    // Asking registers TwinDesk (our responsible app) in that System Settings list, so the person
    // only flips a switch instead of adding the app with + and a file browser.
    var granted = false
    switch (msg["kind"] as? String) ?? "" {
    case "screen": granted = CGRequestScreenCaptureAccess()
    case "inputMonitoring": granted = IOHIDRequestAccess(kIOHIDRequestTypeListenEvent)
    case "accessibility":
      let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
      granted = AXIsProcessTrustedWithOptions(opts)
    default: break
    }
    reply(id, ["granted": granted])
  case "createDisplay":
    let width = (msg["width"] as? NSNumber)?.intValue ?? 1920
    let height = (msg["height"] as? NSNumber)?.intValue ?? 1080
    let hiDPI = (msg["hiDPI"] as? Bool) ?? false
    let hz = (msg["hz"] as? NSNumber)?.doubleValue ?? 60
    let name = (msg["name"] as? String) ?? "TwinDesk"
    let slot = min(max((msg["slot"] as? NSNumber)?.intValue ?? 0, 0), VirtualDisplays.maxSlot)
    virtualDisplays.at(slot).create(width: width, height: height, hiDPI: hiDPI, hz: hz, name: name) { result in
      switch result {
      case .success(let info): reply(id, info)
      case .failure(let err): replyError(id, err.message)
      }
    }
  case "displayShot":
    // One display. macOS 14 ScreenCaptureKit, or an honest refusal. It does not switch desktops,
    // prompt for Screen Recording, or capture any display other than displayId.
    // The token is taken before the hop, so a cancel that arrives while the screenshot
    // is in flight makes that reply stale instead of a JPEG.
    let shotId = (msg["displayId"] as? NSNumber)?.uint32Value ?? 0
    guard shotId != 0 else { return replyError(id, "display") }
    let shotToken = ShotEpoch.begin()
    Task {
      let shot = await DisplayShot.take(displayId: shotId, token: shotToken)
      if let why = shot["unavailable"] as? String { reply(id, ["unavailable": why]) }
      else { reply(id, shot) }
    }
  case "displayShotCancel":
    // Drops a screenshot that has already left this thread. The capture call itself
    // cannot be aborted; the reply comes back unavailable, with no JPEG.
    ShotEpoch.cancel()
    reply(id)
  case "spacesLook": // read which desktops each display owns; does not move one.
    // A hidden read may resume remote input. An unknown read does not. This
    // command never opens Mission Control or presses a thumbnail.
    // overview is a fresh accessibility read, including when TwinDesk itself is not
    // holding input. inputHeld is not that read: a Mission Control the person opened
    // leaves it false. "unknown" is not hidden.
    SpaceOverview.shared.recoverHidden()
    var looked = MacSpaces.look()
    if let err = looked["error"] as? String { replyError(id, err) } else {
      let held = injector.remoteOverview
      let overview = MissionControlAccess.snapshot()
      looked["ax"] = AXIsProcessTrusted()
      looked["inputHeld"] = held
      looked["overview"] = OverviewReport.token(overview)
      if held { looked["holdWhy"] = spaceHoldWhy(overview) }
      reply(id, looked)
    }
  case "spacesAbort": // before AXPress. A replaced session is this command, not a check after the press.
    SpaceOverview.shared.abort(id: id, token: (msg["token"] as? String) ?? "")
  case "spacesCommit": // next turn presses unless abort already settled it. The reply waits for the postcheck.
    SpaceOverview.shared.commit(id: id, token: (msg["token"] as? String) ?? "")
  case "spacesSwitch": // arms the overview. The reply is phase armed, or a why. It does not press.
    guard let displayId = (msg["displayId"] as? NSNumber)?.uint32Value, displayId != 0,
          let space = msg["spaceId"] as? String, !space.isEmpty, space.allSatisfy({ $0.isNumber }),
          let spaceId = UInt64(space), spaceId != 0,
          let index = (msg["index"] as? NSNumber)?.intValue, index >= 0,
          let count = (msg["count"] as? NSNumber)?.intValue, count > index,
          let token = msg["token"] as? String
    else { return replyError(id, "unavailable") }
    SpaceOverview.shared.begin(id: id, displayId: displayId, spaceId: spaceId, index: index, count: count, token: token)
  case "input":
    guard let ev = msg["ev"] as? [String: Any], let b = msg["bounds"] as? [String: Any],
          let x = (b["x"] as? NSNumber)?.doubleValue, let y = (b["y"] as? NSNumber)?.doubleValue,
          let w = (b["width"] as? NSNumber)?.doubleValue, let h = (b["height"] as? NSNumber)?.doubleValue
    else { return replyError(id, "input needs ev and bounds") }
    injector.input(ev, bounds: CGRect(x: x, y: y, width: w, height: h))
  case "releaseAll":
    DragIn.shared.cancel() // first: its button must not come up as a drop
    injector.releaseAll()
    reply(id)
  case "clipboardWatch":
    pasteboardWatch.set(on: (msg["on"] as? Bool) ?? false)
    reply(id)
  case "frontWatch": // ReZume: the app or window in front changed (FrontWatch.swift), so main looks only then
    reply(id, ["ax": FrontWatch.shared.set(on: (msg["on"] as? Bool) ?? false, who: (msg["who"] as? String) ?? "rezume")])
  case "usbWatch": // a phone with USB debugging plugged in or out (UsbWatch.swift): events, not polling
    reply(id, ["present": UsbWatch.shared.start()])
  case "clipboardInfo":
    reply(id, PasteboardWatch.info())
  case "clipboardText":
    // A Universal Clipboard item is fetched from the other device when it is first read, which can
    // take seconds: read it off the main thread so input and other requests go on meanwhile (#364).
    DispatchQueue.global(qos: .userInitiated).async {
      let pb = NSPasteboard.general
      let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
      reply(id, ["text": pb.string(forType: .string) ?? "", "files": urls.map { $0.path }])
    }
  case "audioCapture":
    AudioCapture.shared.set(on: (msg["on"] as? Bool) ?? false) { err in
      if let err = err { replyError(id, err) } else { reply(id) }
    }
  case "windowAt":
    // Frontmost normal window under a global point (for "drop here"): owner, title, bounds.
    let pt = CGPoint(x: num("x", 0), y: num("y", 0))
    let list = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? []
    for w in list where (w[kCGWindowLayer as String] as? Int) == 0 {
      guard let b = w[kCGWindowBounds as String] as? [String: Double],
            CGRect(x: b["X"] ?? 0, y: b["Y"] ?? 0, width: b["Width"] ?? 0, height: b["Height"] ?? 0).contains(pt) else { continue }
      return reply(id, ["owner": w[kCGWindowOwnerName as String] as? String ?? "", "title": w[kCGWindowName as String] as? String ?? "",
                        "bounds": ["x": b["X"] ?? 0, "y": b["Y"] ?? 0, "width": b["Width"] ?? 0, "height": b["Height"] ?? 0]])
    }
    reply(id, ["owner": ""]) // nothing but the desktop
  case "smbMount":
    Smb.mount(url: (msg["url"] as? String) ?? "", user: (msg["user"] as? String) ?? "", password: (msg["password"] as? String) ?? "") { r in
      switch r {
      case .success(let path): reply(id, ["path": path])
      case .failure(let e): replyError(id, e.message)
      }
    }
  case "smbUnmount":
    if let err = Smb.unmount(path: (msg["path"] as? String) ?? "") { replyError(id, err) } else { reply(id) }
  case "appsList":
    reply(id, ["apps": Apps.list()])
  case "appLaunch":
    Apps.launch(id: (msg["appId"] as? String) ?? "") { r in
      switch r {
      case .success(let pid): reply(id, ["pid": pid])
      case .failure(let e): replyError(id, e.message)
      }
    }
  case "deckAudio", "deckAudioDefault", "deckVolume", "deckBt", "deckBtRadio", "deckBtConnect", "deckBright", "deckBrightSet",
       "deckWins", "deckWinFrame", "deckWinOp", "deckSys", "deckState": // the Deck (Deck.swift)
    Deck.handle(cmd, msg, id)
  case "touchCan", "touchCreate", "touchWrap", "touchSign", "touchDelete": // Biometric unlock from this Mac (Unlock.swift)
    TouchUnlock.handle(cmd, msg, id)
  case "appWindows":
    let pids = Set(((msg["pids"] as? [NSNumber]) ?? []).map { $0.intValue })
    reply(id, ["windows": Apps.windows(pids: pids, popups: (msg["popups"] as? Bool) ?? false)])
  case "appResize":
    reply(id, ["done": Apps.resize(wid: (msg["wid"] as? NSNumber)?.intValue ?? 0,
                                   w: (msg["w"] as? NSNumber)?.doubleValue ?? 0, h: (msg["h"] as? NSNumber)?.doubleValue ?? 0)])
  case "appMove":
    if let b = msg["bounds"] as? [String: NSNumber] {
      Apps.moveOnto(pid: (msg["pid"] as? NSNumber)?.intValue ?? 0,
                    bounds: CGRect(x: b["x"]?.doubleValue ?? 0, y: b["y"]?.doubleValue ?? 0,
                                   width: b["width"]?.doubleValue ?? 0, height: b["height"]?.doubleValue ?? 0))
    }
    reply(id)
  case "appPlace":
    reply(id, ["done": Apps.place(wid: (msg["wid"] as? NSNumber)?.intValue ?? 0,
                                  x: (msg["x"] as? NSNumber)?.doubleValue ?? 0, y: (msg["y"] as? NSNumber)?.doubleValue ?? 0)])
  case "moveWin": // Apps › Move windows: the key held to grab a window, "" = off
    WindowGrab.shared.setKey((msg["key"] as? String) ?? "")
    reply(id)
  case "appFocus":
    reply(id, ["done": Apps.focus(wid: (msg["wid"] as? NSNumber)?.intValue ?? 0)])
  case "appClose":
    reply(id, ["done": Apps.close(wid: (msg["wid"] as? NSNumber)?.intValue ?? 0)])
  case "flickSides": // Drag.swift
    FlickEdge.shared.sides = (msg["sides"] as? [String]) ?? []
    reply(id)
  case "dragStart":
    DragIn.shared.start(drag: (msg["drag"] as? String) ?? "", items: (msg["items"] as? [[String: Any]]) ?? [])
    reply(id)
  case "dragCancel":
    DragIn.shared.cancel()
    reply(id)
  case "dragLocal": // our own files, dragged back home with the button still held: a drag of them here
    DragIn.shared.startLocal(drag: (msg["drag"] as? String) ?? "local", paths: (msg["paths"] as? [String]) ?? [])
    reply(id)
  case "dragWritten":
    DragIn.shared.written(drag: (msg["drag"] as? String) ?? "", index: (msg["index"] as? NSNumber)?.intValue ?? -1,
                          error: msg["error"] as? String)
  case "destroyDisplay":
    virtualDisplays.destroy(min(max((msg["slot"] as? NSNumber)?.intValue ?? 0, 0), VirtualDisplays.maxSlot))
    reply(id)
  case "bleStart":
    BlePeripheral.shared.start(info: Data(((msg["info"] as? String) ?? "{}").utf8))
    reply(id)
  case "bleStop":
    BlePeripheral.shared.stop()
    reply(id)
  case "bleHold":
    BlePeripheral.shared.hold(advertise: (msg["advertise"] as? Bool) ?? false)
    reply(id)
  case "bleNear": // the near beacon (NearBeacon.swift)
    NearBeacon.shared.set(on: (msg["on"] as? Bool) ?? false, token: (msg["token"] as? String) ?? "") { reply(id, ["state": $0]) }
  case "bleSend":
    if let dev = msg["dev"] as? String, let b64 = msg["data"] as? String, let data = Data(base64Encoded: b64) {
      BlePeripheral.shared.send(dev: dev, data: data)
    }
  case "bleCtrl":
    if let dev = msg["dev"] as? String, let text = msg["msg"] as? String { BlePeripheral.shared.ctrl(dev: dev, text: text) }
  case "bleLook":
    BleLook.shared.look((msg["on"] as? Bool) ?? false)
    reply(id)
  case "bleInvite":
    if let dev = msg["dev"] as? String, let text = msg["msg"] as? String { BleLook.shared.invite(dev: dev, text: text) }
    reply(id)
  case "blpScan":
    BlePhones.shared.scan((msg["on"] as? Bool) ?? false)
    reply(id)
  case "blpLink":
    if let dev = msg["dev"] as? String { BlePhones.shared.link(dev: dev, hello: (msg["hello"] as? String) ?? "{}") }
    reply(id)
  case "blpOpen":
    if let dev = msg["dev"] as? String { BlePhones.shared.open(dev: dev, as: (msg["as"] as? String) ?? "") }
    reply(id)
  case "blpEnd":
    if let dev = msg["dev"] as? String { BlePhones.shared.end(dev: dev) }
    reply(id)
  case "blpSend":
    if let dev = msg["dev"] as? String, let b64 = msg["data"] as? String, let data = Data(base64Encoded: b64) {
      BlePhones.shared.send(dev: dev, data: data)
    }
  case "blpDrop":
    if let dev = msg["dev"] as? String { BlePhones.shared.drop(dev: dev) }
    reply(id)
  // An iPhone's notifications, calls, now-playing and battery over Bluetooth (Ancs.swift).
  case "ancsStart":
    Ancs.shared.start(addr: (msg["addr"] as? String) ?? "", notif: (msg["notif"] as? Bool) ?? false, call: (msg["call"] as? Bool) ?? false, media: (msg["media"] as? Bool) ?? false, battery: (msg["battery"] as? Bool) ?? false)
    reply(id)
  case "ancsStop":
    Ancs.shared.stop()
    reply(id)
  case "ancsWrite":
    if let uuid = msg["uuid"] as? String, let b64 = msg["data"] as? String, let data = Data(base64Encoded: b64) { Ancs.shared.write(uuid: uuid, data: data) }
  case "wifiInfo":
    reply(id, WifiCtl.shared.info())
  case "wifiLocation":
    WifiCtl.shared.askLocation()
    reply(id)
  case "wifiJoin":
    WifiCtl.shared.join(ssid: (msg["ssid"] as? String) ?? "", password: (msg["password"] as? String) ?? "") { err in
      if let err = err { replyError(id, err) } else { reply(id) }
    }
  case "wifiLeave":
    WifiCtl.shared.leave { reply(id) }
  default:
    replyError(id, "unknown cmd \(cmd)")
  }
}

// The engine's second helper, beside the one with the mouse (--beside): it waits without AppKit, which takes 3.5 MB, until it's
// told something that isn't known to go without.
let withoutAppKit: Set<Substring> = ["ping", "permissions", "usbWatch", "notifWatch", "touchCan", "bleStart", "bleStop", "bleHold", "bleNear", "bleSend", "bleCtrl",
                                     "blpScan", "blpLink", "blpOpen", "blpEnd", "blpSend", "blpDrop"]
func goesWithoutAppKit(_ line: String) -> Bool {
  guard let r = line.range(of: "\"cmd\":\"", options: .backwards) else { return false } // the engine writes it last
  return withoutAppKit.contains(line[r.upperBound...].prefix { $0 != "\"" })
}
var appKit = !CommandLine.arguments.contains("--beside") // the reader's
var besideRuns = !appKit // the main thread's
func startAppKit() {
  NSApplication.shared.setActivationPolicy(.prohibited)
  besideRuns = false
  log("with AppKit from here")
  CFRunLoopStop(CFRunLoopGetMain())
}

DispatchQueue.global().async {
  while let line = readLine() {
    if line.isEmpty { continue }
    if !appKit && !goesWithoutAppKit(line) {
      appKit = true
      DispatchQueue.main.async { startAppKit() }
    }
    DispatchQueue.main.async { handle(line) }
  }
  DispatchQueue.main.async {
    // The app connection is gone. Drop overview ownership first: close only when a
    // fresh read shows an overview we opened, never toggle on an unknown tree, and
    // leave remote input held unless that read is already a hidden confirmation.
    SpaceOverview.shared.shutdown()
    Capture.shared.stopCapture(side: nil, offset: nil) // also shows the pointer again
    injector.releaseAll()
    virtualDisplays.destroyAll()
    exit(0)
  }
}

// Killed or hung up: never leave the pointer hidden or frozen. A signal has no fresh
// accessibility read, so it does not toggle Mission Control; an unknown tree stays
// untouched. (A crash ends our WindowServer connection, which shows the pointer and
// frees it by itself; main's helper.on('exit') goes home.)
for sig in [SIGTERM, SIGINT, SIGHUP] {
  signal(sig) { _ in
    CGAssociateMouseAndMouseCursorPosition(1)
    PointerVisibility.show()
    exit(0)
  }
}
signal(SIGPIPE, SIG_IGN) // main closed a pipe (e.g. the audio fd): just stop writing
if !besideRuns { NSApplication.shared.setActivationPolicy(.prohibited) }
log("ready")
if besideRuns { DispatchQueue.main.asyncAfter(deadline: .now() + 10) { malloc_zone_pressure_relief(nil, 0) } } // what starting took
while besideRuns { autoreleasepool { _ = CFRunLoopRunInMode(.defaultMode, 600, true) } }
NSApplication.shared.run()

#if MULTI
/// One way back through a portal (armReturn portals): a display's edge range and the keys held to cross it.
func portalReturn(_ value: [String: Any]) -> Capture.PortalReturn? {
  guard let display = value["display"] as? String, let displayID = UInt32(display), CGDisplayIsActive(displayID) != 0,
        let side = value["side"] as? String, ["left", "right", "top", "bottom"].contains(side),
        let from = (value["from"] as? NSNumber)?.doubleValue, let to = (value["to"] as? NSNumber)?.doubleValue,
        from.isFinite, to.isFinite, from >= 0, to <= 1, from < to else { return nil }
  let modifiers = (value["modifiers"] as? [String]) ?? []
  guard modifiers.allSatisfy({ ["Command", "Control", "Alt", "Shift"].contains($0) }) else { return nil }
  return Capture.PortalReturn(display: displayID, side: side, from: from, to: to, modifiers: modifiers)
}
#endif
