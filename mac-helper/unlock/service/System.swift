// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the unlock service touches on the Mac: the authorization database, its private group, whether the screen is
// locked, and the add-on's files. The test build (TD_TEST) has TestSystem.swift instead, which touches none of them.
#if !TD_TEST
import Foundation
import IOKit
import OpenDirectory
import Security
import os

enum Times {
  static let code = 60_000        // a one-time code
  static let fail = 15 * 60_000   // the cool-down after too many failures
  static let hold = 8_000         // an approval waits this long for an unlock attempt
  static let open = 1_000         // the person stays in the group this long once the add-on asked
  static let sweep = 30_000       // look for a left-over entry this often
  static let approve = 150_000    // the administrator prompt for a phone's key waits this long
}

enum Place {
  static let run = "/var/run/twindesk-unlock"
  static let base = "/Library/Application Support/TwinDesk Unlock"
  static let keys = base + "/keys"
  static let plugin = "/Library/Security/SecurityAgentPlugins/TwinDeskUnlock.bundle"
  static let root: uid_t = 0
}

private let logger = Logger(subsystem: "org.twindesk.unlock", category: "service")
func log(_ s: String) { logger.notice("\(s, privacy: .public)") }

enum Sys {
  // ---- the authorization database ----
  static func readRule(_ name: String) -> Rule? {
    var d: CFDictionary?
    guard AuthorizationRightGet(name, &d) == errAuthorizationSuccess else { return nil }
    return d as? Rule
  }

  static func writeRule(_ name: String, _ rule: Rule) -> Bool {
    var a: AuthorizationRef?
    guard AuthorizationCreate(nil, nil, [], &a) == errAuthorizationSuccess, let a else { return false }
    defer { AuthorizationFree(a, []) }
    let s = AuthorizationRightSet(a, name, rule as CFDictionary, nil, nil, nil)
    if s != errAuthorizationSuccess { log("writing \(name): error \(s)") }
    return s == errAuthorizationSuccess
  }

  // ---- the group ----
  // As macOS will see it when it checks the rule.
  private static func isMember(_ uid: uid_t) -> Bool? {
    guard let g = getgrnam(Rules.group) else { return nil }
    var group = [UInt8](repeating: 0, count: 16), person = group
    var yes: Int32 = 0
    guard mbr_gid_to_uuid(g.pointee.gr_gid, &group) == 0, mbr_uid_to_uuid(uid, &person) == 0,
          mbr_check_membership(&person, &group, &yes) == 0 else { return nil }
    return yes != 0
  }

  // The account's GeneratedUID. Its number may come back with another account, this doesn't.
  static func accountId(_ uid: uid_t) -> String? {
    var u = [UInt8](repeating: 0, count: 16), kind: Int32 = -1, back: uid_t = 0
    guard mbr_uid_to_uuid(uid, &u) == 0, mbr_uuid_to_id(u, &back, &kind) == 0, back == uid, kind == ID_TYPE_UID else { return nil }
    return NSUUID(uuidBytes: u).uuidString
  }

  static func addMember(_ uid: uid_t) -> Bool {
    guard let pw = getpwuid(uid), let g = LocalGroup.record(Rules.group), let now = LocalGroup.members(g) else { log("no group \(Rules.group)"); return false }
    var names = now[0].compactMap { $0 as? String }
    names.append(String(cString: pw.pointee.pw_name))
    do { try g.setValue(names, forAttribute: kODAttributeTypeGroupMembership) } catch { log("group: \(error.localizedDescription)"); return false }
    let until = nowMs() + 1_000
    while isMember(uid) != true { if nowMs() > until { log("group: the change isn't seen"); return false }; usleep(20_000) }
    return true
  }

  // Everyone out. True only when the group reads back empty (or isn't there at all).
  static func clearMembers() -> Bool {
    var entry = group(), found: UnsafeMutablePointer<group>?
    var buf = [CChar](repeating: 0, count: 65_536)
    guard getgrnam_r(Rules.group, &entry, &buf, buf.count, &found) == 0 else { return false } // not known isn't "no"
    if found == nil { return true }
    guard let g = LocalGroup.record(Rules.group) else { return false }
    let now = LocalGroup.members(g)
    for (i, attr) in LocalGroup.lists.enumerated() where now?[i].isEmpty != true { try? g.setValue([String](), forAttribute: attr) }
    guard let again = LocalGroup.record(Rules.group) else { return false }
    return LocalGroup.members(again)?.allSatisfy { $0.isEmpty } == true
  }

  // ---- the screen ----
  private static func sessions() -> [[String: Any]] {
    let root = IORegistryGetRootEntry(kIOMainPortDefault)
    defer { IOObjectRelease(root) }
    guard let users = IORegistryEntryCreateCFProperty(root, "IOConsoleUsers" as CFString, nil, 0)?.takeRetainedValue() as? [[String: Any]] else { return [] }
    return users
  }
  static func rootSession() -> Bool { sessions().contains { $0["kCGSSessionUserIDKey"] as? Int == 0 } }
  static func isLocked(_ uid: uid_t) -> Bool {
    sessions().contains { ($0["kCGSSessionUserIDKey"] as? Int).map { $0 == Int(uid) } == true
      && $0["kCGSSessionOnConsoleKey"] as? Bool == true && $0["CGSSessionScreenIsLocked"] as? Bool == true }
  }

  // 50 MB free, so that what goes in can come out.
  static func room() -> Bool {
    var fs = statfs()
    return statfs(Place.base, &fs) == 0 && fs.f_bavail * UInt64(fs.f_bsize) > 50_000_000
  }

  // ---- the add-on: there, root's, and as it was signed ----
  static func pluginThere() -> Bool { access(Place.plugin, F_OK) == 0 }
  static func putPluginAside() { _ = rename(Place.plugin, Place.base + "/damaged-\(UUID().uuidString).bundle") }
  static func pluginFine() -> Bool {
    for p in ["", "/Contents", "/Contents/MacOS", "/Contents/Info.plist", "/Contents/MacOS/TwinDeskUnlock"] where !ownedSafely(Place.plugin + p) { return false }
    var code: SecStaticCode?
    guard SecStaticCodeCreateWithPath(URL(fileURLWithPath: Place.plugin) as CFURL, [], &code) == errSecSuccess, let code else { return false }
    let flags = SecCSFlags(rawValue: kSecCSStrictValidate | kSecCSCheckAllArchitectures).union(.noNetworkAccess)
    return SecStaticCodeCheckValidity(code, flags, nil) == errSecSuccess
  }
}
#endif

import Darwin

// Root's own (the test's own, in the test build), not a link, and nobody else may write it.
func ownedSafely(_ path: String) -> Bool {
  var st = stat()
  return lstat(path, &st) == 0 && st.st_uid == Place.root && st.st_mode & S_IFMT != S_IFLNK && st.st_mode & 0o022 == 0
}

func withAddress(_ path: String, _ body: (UnsafePointer<sockaddr>, socklen_t) -> Int32) -> Int32 {
  var a = sockaddr_un()
  a.sun_family = sa_family_t(AF_UNIX)
  let size = MemoryLayout.size(ofValue: a.sun_path)
  guard path.utf8.count < size else { return -1 }
  withUnsafeMutablePointer(to: &a.sun_path) { $0.withMemoryRebound(to: CChar.self, capacity: size) { _ = strlcpy($0, path, size) } }
  return withUnsafePointer(to: &a) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { body($0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
}
