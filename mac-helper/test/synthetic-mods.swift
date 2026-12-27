// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: swiftc -o /tmp/synthetic-mods Sources/macshare-helper/SyntheticMods.swift test/synthetic-mods.swift && /tmp/synthetic-mods

private let injectedMark: Int64 = 0x4D53
private let foreignPid: Int32 = 4242
private let ownPid: Int32 = 1000

private func doms(_ actions: [SyntheticKeyAction]) -> [String] {
  actions.map { ($0.down ? "d:" : "u:") + $0.domCode }
}

@main
struct SyntheticModsTest {
  static func main() {
    // 1. Hardware key never synthesizes.
    var sm = SyntheticMods()
  precondition(sm.planKeyDown(sourcePid: 0, ownPid: ownPid, flags: SyntheticModsFlags.control,
                                keyVK: 0x09, keyDom: "KeyV", isAutorepeat: false,
                                remoteDown: [], localDown: []) == nil)

    // 2. Own pid never synthesizes.
  precondition(sm.planKeyDown(sourcePid: ownPid, ownPid: ownPid, flags: SyntheticModsFlags.control,
                                keyVK: 0x09, keyDom: "KeyV", isAutorepeat: false,
                                remoteDown: [], localDown: []) == nil)

    // 3. Synthetic Control adds ControlLeft down before key and up after.
    sm.reset()
    let down3 = sm.planKeyDown(sourcePid: foreignPid, ownPid: ownPid, flags: SyntheticModsFlags.control,
                                 keyVK: 0x09, keyDom: "KeyV", isAutorepeat: false,
                                 remoteDown: [], localDown: [])!
    precondition(doms(down3) == ["d:ControlLeft", "d:KeyV"])
    var remote: Set<UInt16> = [0x3B, 0x09]
    let up3 = sm.planKeyUp(sourcePid: foreignPid, ownPid: ownPid, keyVK: 0x09, keyDom: "KeyV", remoteDown: &remote)!
    precondition(doms(up3) == ["u:KeyV", "u:ControlLeft"])
    precondition(remote.isEmpty)

    // 4. ControlRight in remoteDown -> no ControlLeft synthesis.
    sm.reset()
    let down4 = sm.planKeyDown(sourcePid: foreignPid, ownPid: ownPid, flags: SyntheticModsFlags.control,
                                 keyVK: 0x0C, keyDom: "KeyQ", isAutorepeat: false,
                                 remoteDown: [0x3E], localDown: [])!
    precondition(doms(down4) == ["d:KeyQ"])

    // 5. Control in localDown -> no synthesis.
    sm.reset()
    let down5 = sm.planKeyDown(sourcePid: foreignPid, ownPid: ownPid, flags: SyntheticModsFlags.control,
                                 keyVK: 0x0C, keyDom: "KeyQ", isAutorepeat: false,
                                 remoteDown: [], localDown: [0x3B])!
    precondition(doms(down5) == ["d:KeyQ"])

    // 6. Fn, CapsLock, NumPad, device bits alone -> nothing extra.
    sm.reset()
    for flags: UInt64 in [0x800000, 0x10000, 0x200000, 0x400000, 0x100, 0x20000000] {
      let d = sm.planKeyDown(sourcePid: foreignPid, ownPid: ownPid, flags: flags,
                               keyVK: 0x0E, keyDom: "KeyE", isAutorepeat: false,
                               remoteDown: [], localDown: [])!
      precondition(doms(d) == ["d:KeyE"], "flags \(String(flags, radix: 16))")
    }
    sm.reset()
    let mix = sm.planKeyDown(sourcePid: foreignPid, ownPid: ownPid, flags: 0x800000 | SyntheticModsFlags.control,
                               keyVK: 0x0E, keyDom: "KeyE", isAutorepeat: false,
                               remoteDown: [], localDown: [])!
    precondition(doms(mix) == ["d:ControlLeft", "d:KeyE"])

    // 7. Autorepeat synthesizes nothing extra.
    sm.reset()
    let ar = sm.planKeyDown(sourcePid: foreignPid, ownPid: ownPid, flags: SyntheticModsFlags.command,
                              keyVK: 0x09, keyDom: "KeyV", isAutorepeat: true,
                              remoteDown: [0x37, 0x09], localDown: [])!
    precondition(doms(ar) == ["d:KeyV"])

    // 8. keyUp releases recorded modifiers regardless of flags (planner ignores flags on up).
    sm.reset()
    _ = sm.planKeyDown(sourcePid: foreignPid, ownPid: ownPid, flags: SyntheticModsFlags.shift,
                       keyVK: 0x31, keyDom: "Space", isAutorepeat: false,
                       remoteDown: [], localDown: [])
    remote = [0x38, 0x31]
    let up8 = sm.planKeyUp(sourcePid: foreignPid, ownPid: ownPid, keyVK: 0x31, keyDom: "Space", remoteDown: &remote)!
    precondition(doms(up8) == ["u:Space", "u:ShiftLeft"])

    // 9. Multiple modifiers release in reverse order.
    sm.reset()
    let flags9 = SyntheticModsFlags.shift | SyntheticModsFlags.control | SyntheticModsFlags.command
    let down9 = sm.planKeyDown(sourcePid: foreignPid, ownPid: ownPid, flags: flags9,
                               keyVK: 0x00, keyDom: "KeyA", isAutorepeat: false,
                               remoteDown: [], localDown: [])!
    precondition(doms(down9) == ["d:ShiftLeft", "d:ControlLeft", "d:MetaLeft", "d:KeyA"])
    remote = [0x38, 0x3B, 0x37, 0x00]
    let up9 = sm.planKeyUp(sourcePid: foreignPid, ownPid: ownPid, keyVK: 0x00, keyDom: "KeyA", remoteDown: &remote)!
    precondition(doms(up9) == ["u:KeyA", "u:MetaLeft", "u:ControlLeft", "u:ShiftLeft"])

    // 10. stopCapture / reset clears synthetic state.
    sm.reset()
    _ = sm.planKeyDown(sourcePid: foreignPid, ownPid: ownPid, flags: SyntheticModsFlags.control,
                       keyVK: 0x0D, keyDom: "KeyW", isAutorepeat: false, remoteDown: [], localDown: [])
    remote = [0x3B, 0x0D]
    let rel = sm.releaseAll(remoteDown: &remote)
    precondition(doms(rel) == ["u:ControlLeft"])
    precondition(remote == [0x0D]) // only the synthesized modifier: the key itself goes with stopCapture's own release
    sm.reset()
    remote = []
    precondition(sm.releaseAll(remoteDown: &remote).isEmpty)

    // 11a. ControlRight does not relinquish synthetic ControlLeft (still released on keyUp).
    sm.reset()
    _ = sm.planKeyDown(sourcePid: foreignPid, ownPid: ownPid, flags: SyntheticModsFlags.control,
                       keyVK: 0x0F, keyDom: "KeyR", isAutorepeat: false, remoteDown: [], localDown: [])
    remote = [0x3B, 0x0F]
    sm.relinquishModifier(vk: 0x3E, remoteDown: &remote)
    precondition(remote.contains(0x3B))
    let up11a = sm.planKeyUp(sourcePid: foreignPid, ownPid: ownPid, keyVK: 0x0F, keyDom: "KeyR", remoteDown: &remote)!
    precondition(doms(up11a) == ["u:KeyR", "u:ControlLeft"])

    // 11b. ShiftRight must not wipe physical ShiftLeft in remoteDown.
    sm.reset()
    remote = [0x38]
    sm.relinquishModifier(vk: 0x3C, remoteDown: &remote)
    precondition(remote.contains(0x38))

    // 11c. Physical ControlLeft takes over synthetic ControlLeft without extra release on keyUp.
    sm.reset()
    _ = sm.planKeyDown(sourcePid: foreignPid, ownPid: ownPid, flags: SyntheticModsFlags.control,
                       keyVK: 0x0F, keyDom: "KeyR", isAutorepeat: false, remoteDown: [], localDown: [])
    remote = [0x3B, 0x0F]
    sm.relinquishModifier(vk: 0x3B, remoteDown: &remote)
    precondition(!remote.contains(0x3B))
    let up11c = sm.planKeyUp(sourcePid: foreignPid, ownPid: ownPid, keyVK: 0x0F, keyDom: "KeyR", remoteDown: &remote)!
    precondition(doms(up11c) == ["u:KeyR"])

    // 12. remoteDown already holding flushed hotkey (0x3D AltRight) covers Option.
    sm.reset()
    let down12 = sm.planKeyDown(sourcePid: foreignPid, ownPid: ownPid,
                                flags: SyntheticModsFlags.alternate | SyntheticModsFlags.control,
                                keyVK: 0x24, keyDom: "Enter", isAutorepeat: false,
                                remoteDown: [0x3D], localDown: [])!
    precondition(doms(down12) == ["d:ControlLeft", "d:Enter"])

    // 13. Deferral predicate edge cases.
    let base = (
      capturing: true, capKeyboard: true, sessionTapEnabled: true, sourcePid: foreignPid, ownPid: ownPid,
      userData: Int64(0), injectedMark: injectedMark, blockedByEmergency: false, localKeyRelease: false
    )
    precondition(shouldDeferSyntheticKeyDown(
      capturing: base.capturing, capKeyboard: base.capKeyboard, sessionTapEnabled: base.sessionTapEnabled,
      sourcePid: base.sourcePid, ownPid: base.ownPid, userData: base.userData, injectedMark: base.injectedMark,
      blockedByEmergency: base.blockedByEmergency, localKeyRelease: base.localKeyRelease, flags: 0x800000))
    precondition(!shouldDeferSyntheticKeyDown(
      capturing: base.capturing, capKeyboard: base.capKeyboard, sessionTapEnabled: base.sessionTapEnabled,
      sourcePid: base.sourcePid, ownPid: base.ownPid, userData: base.userData, injectedMark: base.injectedMark,
      blockedByEmergency: base.blockedByEmergency, localKeyRelease: base.localKeyRelease, flags: 0x840000))
    precondition(!shouldDeferSyntheticKeyDown(
      capturing: base.capturing, capKeyboard: base.capKeyboard, sessionTapEnabled: base.sessionTapEnabled,
      sourcePid: 0, ownPid: base.ownPid, userData: base.userData, injectedMark: base.injectedMark,
      blockedByEmergency: base.blockedByEmergency, localKeyRelease: base.localKeyRelease, flags: 0x800000))
    precondition(!shouldDeferSyntheticKeyDown(
      capturing: base.capturing, capKeyboard: base.capKeyboard, sessionTapEnabled: false,
      sourcePid: base.sourcePid, ownPid: base.ownPid, userData: base.userData, injectedMark: base.injectedMark,
      blockedByEmergency: base.blockedByEmergency, localKeyRelease: base.localKeyRelease, flags: 0x800000))

    // 15. Same keyVK: second keyDown with added modifier appends; keyUp releases both.
    sm.reset()
    remote = []
    let down15a = sm.planKeyDown(sourcePid: foreignPid, ownPid: ownPid, flags: SyntheticModsFlags.control,
                                   keyVK: 0x00, keyDom: "KeyA", isAutorepeat: false, remoteDown: remote, localDown: [])!
    precondition(doms(down15a) == ["d:ControlLeft", "d:KeyA"])
    remote = [0x3B, 0x00]
    let down15b = sm.planKeyDown(sourcePid: foreignPid, ownPid: ownPid,
                                   flags: SyntheticModsFlags.control | SyntheticModsFlags.shift,
                                   keyVK: 0x00, keyDom: "KeyA", isAutorepeat: false,
                                   remoteDown: remote, localDown: [])!
    precondition(doms(down15b) == ["d:ShiftLeft", "d:KeyA"])
    let up15 = sm.planKeyUp(sourcePid: foreignPid, ownPid: ownPid, keyVK: 0x00, keyDom: "KeyA", remoteDown: &remote)!
    precondition(doms(up15) == ["u:KeyA", "u:ShiftLeft", "u:ControlLeft"])
    precondition(remote.isEmpty)

    // 14. Missing keyUp: second keyDown then reset does not leak modifiers in planner state.
    sm.reset()
    _ = sm.planKeyDown(sourcePid: foreignPid, ownPid: ownPid, flags: SyntheticModsFlags.command,
                       keyVK: 0x01, keyDom: "KeyS", isAutorepeat: false, remoteDown: [], localDown: [])
    _ = sm.planKeyDown(sourcePid: foreignPid, ownPid: ownPid, flags: SyntheticModsFlags.command,
                       keyVK: 0x02, keyDom: "KeyD", isAutorepeat: false, remoteDown: [0x37, 0x01], localDown: [])
    remote = [0x37, 0x01, 0x37, 0x02]
    let clean = sm.releaseAll(remoteDown: &remote)
    precondition(doms(clean).filter { $0.hasPrefix("u:") }.count >= 1)
    precondition(remote == [0x01, 0x02]) // the keys themselves go with stopCapture's own release
    sm.reset()
    precondition(sm.releaseAll(remoteDown: &remote).isEmpty)

    // 16. Release routing (#574): a press that reached the other machine owns its release,
    // even when the key was first pressed at home and sits in both sets.
    precondition(keyReleaseRoute(keyVK: 0x00, localDown: [0x00], remoteDown: []) == .local)
    precondition(keyReleaseRoute(keyVK: 0x00, localDown: [], remoteDown: [0x00]) == .remote)
    precondition(keyReleaseRoute(keyVK: 0x00, localDown: [0x00], remoteDown: [0x00]) == .remote)
    precondition(keyReleaseRoute(keyVK: 0x00, localDown: [0x00], remoteDown: [], deferredKeys: [0x00]) == .deferred)
    precondition(keyReleaseRoute(keyVK: 0x00, localDown: [0x00], remoteDown: [0x00], deferredKeys: [0x00]) == .deferred)
    precondition(keyReleaseRoute(keyVK: 0x00, localDown: [], remoteDown: []) == nil)
    precondition(keyReleaseRoute(keyVK: 0x00, localDown: [0x01], remoteDown: [0x02], deferredKeys: [0x03]) == nil)

    print("synthetic mods: ok")
  }
}