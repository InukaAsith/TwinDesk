// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Planner for missing modifier keys on synthetic keyboard events (no CoreGraphics in core logic).

/// Standard CGEvent flag bits for Shift, Control, Option, and Command only.
enum SyntheticModsFlags {
  static let shift: UInt64 = 0x20000
  static let control: UInt64 = 0x40000
  static let alternate: UInt64 = 0x80000
  static let command: UInt64 = 0x100000
  static let standard: UInt64 = shift | control | alternate | command

  static func allowed(_ flags: UInt64) -> UInt64 { flags & standard }

  static func hasStandardModifier(_ flags: UInt64) -> Bool { (flags & standard) != 0 }
}

/// Mark for keys deferred from `.cghidEventTap` to `.cgSessionEventTap` (distinct from `injectedMark`).
let deferredMark: Int64 = 0x4D54

struct SyntheticKeyAction: Equatable {
  let domCode: String
  let down: Bool
  /// Virtual key code for `remoteDown` bookkeeping (left variant for synthesized modifiers).
  let vk: UInt16
}

/// Whether a modifier-less synthetic keyDown should pass through HID and finish at the session tap.
func shouldDeferSyntheticKeyDown(
  capturing: Bool,
  capKeyboard: Bool,
  sessionTapEnabled: Bool,
  sourcePid: Int32,
  ownPid: Int32,
  userData: Int64,
  injectedMark: Int64,
  blockedByEmergency: Bool,
  localKeyRelease: Bool,
  flags: UInt64
) -> Bool {
  guard capturing, capKeyboard, sessionTapEnabled else { return false }
  guard sourcePid != 0, sourcePid != ownPid else { return false }
  guard userData != injectedMark else { return false }
  guard !blockedByEmergency, !localKeyRelease else { return false }
  return !SyntheticModsFlags.hasStandardModifier(flags)
}

/// Where a key release belongs. A key can sit in both sets: pressed at home, then capture
/// starts and its autorepeat goes to the other machine. That release must follow the press
/// to the other machine, or the key stays down there (#574) — remote wins over local.
enum KeyReleaseRoute {
  case local    // pressed at home only: release at home
  case deferred // press deferred to the session tap: the release follows it there
  case remote   // press went to the other machine: forward the release
}

func keyReleaseRoute(
  keyVK: UInt16,
  localDown: Set<UInt16>,
  remoteDown: Set<UInt16>,
  deferredKeys: Set<UInt16> = []
) -> KeyReleaseRoute? {
  if deferredKeys.contains(keyVK) { return .deferred }
  if remoteDown.contains(keyVK) { return .remote }
  if localDown.contains(keyVK) { return .local }
  return nil
}

struct SyntheticMods {
  private enum Kind: Int, CaseIterable {
    case shift, control, alternate, command
  }

  private static let shiftVKs: Set<UInt16> = [0x38, 0x3C]
  private static let controlVKs: Set<UInt16> = [0x3B, 0x3E]
  private static let alternateVKs: Set<UInt16> = [0x3A, 0x3D]
  private static let commandVKs: Set<UInt16> = [0x37, 0x36]

  private static let pressOrder: [Kind] = [.shift, .control, .alternate, .command]

  /// Per non-modifier key: synthetic left-modifier DOM codes pressed before it (release in reverse).
  private var activeByKey: [UInt16: [String]] = [:]

  mutating func reset() {
    activeByKey.removeAll()
  }

  /// Key-up / stopCapture: release every recorded synthetic modifier still held (reverse per key, keys in arbitrary order).
  mutating func releaseAll(remoteDown: inout Set<UInt16>) -> [SyntheticKeyAction] {
    var out: [SyntheticKeyAction] = []
    for kc in activeByKey.keys.sorted() {
      guard let mods = activeByKey[kc] else { continue }
      for code in mods.reversed() {
        let vk = Self.vk(forDom: code)
        out.append(SyntheticKeyAction(domCode: code, down: false, vk: vk))
        remoteDown.remove(vk)
      }
    }
    activeByKey.removeAll()
    return out
  }

  /// A real `flagsChanged` down for this modifier: drop synthetic ownership without emitting `k.ku`.
  /// Only the same virtual key (typically the left modifier) can take over a synthetic press.
  mutating func relinquishModifier(vk: UInt16, remoteDown: inout Set<UInt16>) {
    guard let kind = Self.kind(forVK: vk) else { return }
    let leftCode = Self.leftDom(kind)
    let leftVK = Self.vk(forDom: leftCode)
    guard vk == leftVK else { return }
    var removedSynth = false
    for key in activeByKey.keys {
      let before = activeByKey[key]?.count ?? 0
      activeByKey[key]?.removeAll { $0 == leftCode }
      if (activeByKey[key]?.count ?? 0) < before { removedSynth = true }
    }
    activeByKey = activeByKey.filter { !($0.value.isEmpty) }
    if removedSynth { remoteDown.remove(leftVK) }
  }

  /// Returns `nil` when the event is not eligible for synthesis (hardware / own pid); otherwise actions to emit.
  mutating func planKeyDown(
    sourcePid: Int32,
    ownPid: Int32,
    flags: UInt64,
    keyVK: UInt16,
    keyDom: String,
    isAutorepeat: Bool,
    remoteDown: Set<UInt16>,
    localDown: Set<UInt16>
  ) -> [SyntheticKeyAction]? {
    guard sourcePid != 0, sourcePid != ownPid else { return nil }
    if isAutorepeat { return [SyntheticKeyAction(domCode: keyDom, down: true, vk: keyVK)] }
    var actions: [SyntheticKeyAction] = []
    var recorded: [String] = []
    let mods = SyntheticModsFlags.allowed(flags)
    for kind in Self.pressOrder {
      guard Self.flagSet(mods, kind) else { continue }
      guard !Self.kindCovered(kind, remoteDown: remoteDown, localDown: localDown) else { continue }
      let code = Self.leftDom(kind)
      let vk = Self.vk(forDom: code)
      actions.append(SyntheticKeyAction(domCode: code, down: true, vk: vk))
      recorded.append(code)
    }
    actions.append(SyntheticKeyAction(domCode: keyDom, down: true, vk: keyVK))
    if !recorded.isEmpty { activeByKey[keyVK, default: []].append(contentsOf: recorded) }
    return actions
  }

  mutating func planKeyUp(
    sourcePid: Int32,
    ownPid: Int32,
    keyVK: UInt16,
    keyDom: String,
    remoteDown: inout Set<UInt16>
  ) -> [SyntheticKeyAction]? {
    guard sourcePid != 0, sourcePid != ownPid else { return nil }
    var actions: [SyntheticKeyAction] = []
    actions.append(SyntheticKeyAction(domCode: keyDom, down: false, vk: keyVK))
    remoteDown.remove(keyVK)
    if let mods = activeByKey.removeValue(forKey: keyVK) {
      for code in mods.reversed() {
        let vk = Self.vk(forDom: code)
        actions.append(SyntheticKeyAction(domCode: code, down: false, vk: vk))
        remoteDown.remove(vk)
      }
    }
    return actions
  }

  private static func flagSet(_ mods: UInt64, _ kind: Kind) -> Bool {
    switch kind {
    case .shift: return (mods & SyntheticModsFlags.shift) != 0
    case .control: return (mods & SyntheticModsFlags.control) != 0
    case .alternate: return (mods & SyntheticModsFlags.alternate) != 0
    case .command: return (mods & SyntheticModsFlags.command) != 0
    }
  }

  private static func kindCovered(_ kind: Kind, remoteDown: Set<UInt16>, localDown: Set<UInt16>) -> Bool {
    let vks: Set<UInt16>
    switch kind {
    case .shift: vks = shiftVKs
    case .control: vks = controlVKs
    case .alternate: vks = alternateVKs
    case .command: vks = commandVKs
    }
    return !vks.isDisjoint(with: remoteDown) || !vks.isDisjoint(with: localDown)
  }

  private static func kind(forVK vk: UInt16) -> Kind? {
    if shiftVKs.contains(vk) { return .shift }
    if controlVKs.contains(vk) { return .control }
    if alternateVKs.contains(vk) { return .alternate }
    if commandVKs.contains(vk) { return .command }
    return nil
  }

  private static func leftDom(_ kind: Kind) -> String {
    switch kind {
    case .shift: return "ShiftLeft"
    case .control: return "ControlLeft"
    case .alternate: return "AltLeft"
    case .command: return "MetaLeft"
    }
  }

  static func vk(forDom code: String) -> UInt16 {
    switch code {
    case "ShiftLeft": return 0x38
    case "ShiftRight": return 0x3C
    case "ControlLeft": return 0x3B
    case "ControlRight": return 0x3E
    case "AltLeft": return 0x3A
    case "AltRight": return 0x3D
    case "MetaLeft": return 0x37
    case "MetaRight": return 0x36
    default: return 0
    }
  }
}