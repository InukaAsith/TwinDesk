// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The test build's stand-in for System.swift: files under $TD_ROOT instead of the authorization database, the group,
// the lock screen and the installed add-on. Never in the real service (build.sh).
#if TD_TEST
import Foundation

private let env = ProcessInfo.processInfo.environment
private let top = env["TD_ROOT"] ?? "/nonexistent"
private func ms(_ k: String, _ d: Int) -> Int { env[k].flatMap(Int.init) ?? d }
private func has(_ f: String) -> Bool { FileManager.default.fileExists(atPath: top + "/" + f) }

enum Times {
  static let code = ms("TD_CODE", 60_000), fail = ms("TD_FAIL", 900_000), hold = ms("TD_HOLD", 8_000)
  static let open = ms("TD_OPEN", 1_000), sweep = ms("TD_SWEEP", 30_000), approve = ms("TD_APPROVE", 150_000)
}
enum Place {
  static let run = top + "/run", base = top + "/base", keys = base + "/keys", plugin = top + "/TwinDeskUnlock.bundle"
  static let root = getuid()
}
func log(_ s: String) { FileHandle.standardError.write(Data((s + "\n").utf8)) }

enum Sys {
  static func readRule(_ name: String) -> Rule? {
    guard let d = FileManager.default.contents(atPath: "\(top)/db/\(name).plist") else { return nil }
    return try? PropertyListSerialization.propertyList(from: d, format: nil) as? Rule
  }
  static func writeRule(_ name: String, _ rule: Rule) -> Bool {
    if has("fail-write") { return false }
    var r = rule
    r["modified"] = Date().timeIntervalSinceReferenceDate // as macOS does
    guard let d = try? PropertyListSerialization.data(fromPropertyList: r, format: .xml, options: 0) else { return false }
    return (try? d.write(to: URL(fileURLWithPath: "\(top)/db/\(name).plist"), options: .atomic)) != nil
  }
  static func accountId(_ uid: uid_t) -> String? { env["TD_ACCOUNT"] ?? "TEST-ACCOUNT" }
  static func addMember(_ uid: uid_t) -> Bool { !has("fail-group") && FileManager.default.createFile(atPath: top + "/member", contents: Data("\(uid)".utf8)) }
  static func clearMembers() -> Bool { try? FileManager.default.removeItem(atPath: top + "/member"); return !has("member") }
  static func isLocked(_ uid: uid_t) -> Bool { has("locked") }
  static func rootSession() -> Bool { has("root-session") }
  static func room() -> Bool { !has("full") }
  static func pluginThere() -> Bool { has("TwinDeskUnlock.bundle") }
  static func putPluginAside() { _ = rename(Place.plugin, top + "/aside.bundle") }
  static func pluginFine() -> Bool { has("TwinDeskUnlock.bundle/Contents/MacOS/TwinDeskUnlock") && !has("TwinDeskUnlock.bundle/damaged") }
}
#endif
