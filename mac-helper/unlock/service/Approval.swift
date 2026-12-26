// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One approval, from a checked yes to the entry being gone again (docs/mac-unlock.md):
//   arm    the phone's yes was right: the entry goes in, for Times.hold
//   take   the add-on asked: once only, the person is in the group for Times.open
//   clear  the entry and the person out again: after either, when the service starts or stops, and every Times.sweep
// The guard is a second process, started before the entry goes in, that clears too if the service was killed.
import Foundation

final class Approval {
  private struct Live { let id: String, uid: uid_t; var until: Int; var taken = false }
  private struct Saved: Codable { let id: String; let before: Data }
  private var live: Live?
  private var dirty = true // something may be left over: nothing new until a clear worked

  private static let saved = Place.base + "/state.plist"
  private static let lockFile = Place.base + "/state.lock"

  // ---- the saved rule ----
  private static func load() -> Saved? {
    guard ownedSafely(saved), let d = FileManager.default.contents(atPath: saved) else { return nil }
    return try? PropertyListDecoder().decode(Saved.self, from: d)
  }
  private static func before(_ s: Saved?) -> Rule? {
    s.flatMap { try? PropertyListSerialization.propertyList(from: $0.before, format: nil) as? Rule }
  }
  private static func save(_ s: Saved) -> Bool {
    guard let d = try? PropertyListEncoder().encode(s) else { return false }
    let tmp = saved + ".new"
    unlink(tmp)
    let fd = open(tmp, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
    guard fd >= 0 else { return false }
    let wrote = d.withUnsafeBytes { write(fd, $0.baseAddress, $0.count) } == d.count && fsync(fd) == 0
    close(fd)
    return wrote && rename(tmp, saved) == 0
  }

  // The service and the guard one at a time. A holder that hangs doesn't stop the other for more than 3 s.
  private static func locked<T>(_ body: () -> T) -> T {
    let fd = open(lockFile, O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0o600)
    defer { if fd >= 0 { close(fd) } }
    let until = nowMs() + 3_000
    while fd >= 0, flock(fd, LOCK_EX | LOCK_NB) != 0, nowMs() < until { usleep(20_000) }
    return body()
  }

  // ---- clear ----
  // True only when the rule reads back without our entry and the group reads back empty.
  private static func clearNow() -> Bool {
    let s = load()
    var ok = Sys.clearMembers() // first: with nobody in it, the entry opens nothing
    if !ok { log("the group isn't empty") }
    if let r = Sys.readRule(Rules.right) {
      if let clean = Rules.removing(from: r, before: before(s)) {
        _ = Sys.writeRule(Rules.right, clean)
        let gone = Sys.readRule(Rules.right).map { Rules.same($0, clean) } ?? false
        log(gone ? "the entry is out" : "the entry could NOT be taken out")
        ok = ok && gone
      }
    } else { log("the rule can't be read"); ok = false }
    // A damaged add-on can keep macOS trying to load it, and the password waiting, even with the entry gone. A
    // missing one can't, and opens nothing either (Rule.swift).
    if ok, Sys.pluginThere(), !Sys.pluginFine() { log("the add-on is damaged: put aside"); Sys.putPluginAside() }
    if ok, s != nil { ok = unlink(saved) == 0 }
    return ok
  }

  func clear() {
    live = nil
    dirty = !Approval.locked(Approval.clearNow)
  }

  // ---- arm ----
  func arm(_ uid: uid_t) -> Bool {
    if dirty { clear() }
    guard !dirty, live == nil else { return false }
    guard !Sys.rootSession() else { log("root is logged in on the screen: no unlocking"); return false } // macOS counts root in any group
    guard Sys.room() else { log("the disk is full: no unlocking"); return false } // the entry must come out again
    guard Sys.pluginFine() else { log("the add-on is missing or not as it was signed: no unlocking"); return false }
    let id = UUID().uuidString
    let done = Approval.locked { () -> Bool in
      guard let r = Sys.readRule(Rules.right), let added = Rules.adding(to: r) else { log("the lock screen's rule isn't one we know: left alone"); return false }
      Approval.writeHelpers()
      guard let d = try? PropertyListSerialization.data(fromPropertyList: Rules.plain(r), format: .xml, options: 0),
            Approval.save(Saved(id: id, before: d)) else { log("the rule can't be saved"); return false }
      dirty = true // from here on there is something to clear
      guard Approval.startGuard(id) else { log("the guard didn't start"); return false }
      // Checked last, all three together: a helper that isn't exactly ours is never pointed at.
      guard Rules.helpers.allSatisfy({ h in Sys.readRule(h.name).map { Rules.isHelper($0, h.rule) } == true }) else { log("a helper rule isn't ours"); return false }
      // Another app may have changed the rule meanwhile: its change must not be lost.
      guard Sys.readRule(Rules.right).map({ Rules.same($0, r) }) == true else { log("the rule changed meanwhile: left alone"); return false }
      return Sys.writeRule(Rules.right, added) && Sys.readRule(Rules.right).map { Rules.same($0, added) } == true
    }
    guard done else { if dirty { clear() }; return false }
    live = Live(id: id, uid: uid, until: nowMs() + Times.hold)
    log("the entry is in, for uid \(uid)")
    return true
  }

  // ---- take ----
  func take() -> Bool {
    guard let l = live, !l.taken, nowMs() < l.until, Sys.isLocked(l.uid) else { return false }
    live!.taken = true // once, whatever comes next
    // macOS may still run a copy it loaded before the file was changed or removed: that one gets no yes either.
    guard Sys.pluginFine() else { log("the add-on asked, but its file is missing or damaged: no"); clear(); return false }
    guard Sys.addMember(l.uid) else { clear(); return false }
    live!.until = nowMs() + Times.open
    log("the add-on asked: yes, for uid \(l.uid)")
    return true
  }

  var busy: Bool { live != nil }
  func waiting(_ uid: uid_t) -> Bool { live.map { $0.uid == uid && !$0.taken && nowMs() < $0.until } ?? false }

  // At the start: the helper rules' names are ours from now on. arm() still reads each of them every time.
  func prepare() { Approval.locked { Approval.writeHelpers() } }
  private static func writeHelpers() {
    for h in Rules.helpers where Sys.readRule(h.name).map({ Rules.isHelper($0, h.rule) }) != true { _ = Sys.writeRule(h.name, h.rule) }
  }

  // Called often: clears what is over, tries again what didn't work, and looks for left-overs.
  private var nextSweep = 0
  private var nextLook = 0
  func tick() {
    let t = nowMs()
    if let l = live {
      // Over when its time is, and at once when the screen was unlocked: a yes is for this lock, not the next.
      var over = t >= l.until || !Sys.isLocked(l.uid)
      if !over, t >= nextLook { nextLook = t + 1_000; over = Sys.pluginThere() && !Sys.pluginFine() }
      if over { clear(); nextSweep = t + Times.sweep }
    }
    else if dirty || t >= nextSweep { clear(); nextSweep = t + (dirty ? 500 : Times.sweep) }
  }
  // How long the service may sleep.
  var wait: Int { max(0, min(live?.until ?? nextSweep, nowMs() + (live == nil ? 1_000 : 100)) - nowMs()) }

  // ---- the guard ----
  private static func startGuard(_ id: String) -> Bool {
    var size = UInt32(PATH_MAX)
    var path = [CChar](repeating: 0, count: Int(size))
    guard _NSGetExecutablePath(&path, &size) == 0 else { return false }
    var attr: posix_spawnattr_t?
    posix_spawnattr_init(&attr)
    defer { posix_spawnattr_destroy(&attr) }
    // Its own session, so that what ends the service doesn't end it, and none of the service's files.
    posix_spawnattr_setflags(&attr, Int16(POSIX_SPAWN_SETSID | POSIX_SPAWN_CLOEXEC_DEFAULT))
    var argv: [UnsafeMutablePointer<CChar>?] = [strdup(path), strdup("--guard"), strdup(id), nil]
    defer { argv.forEach { free($0) } }
    var files: posix_spawn_file_actions_t?
    posix_spawn_file_actions_init(&files)
    defer { posix_spawn_file_actions_destroy(&files) }
    for fd: Int32 in 0...2 { posix_spawn_file_actions_addopen(&files, fd, "/dev/null", O_RDWR, 0) }
    var pid: pid_t = 0
    return posix_spawn(&pid, path, &files, &attr, &argv, environ) == 0
  }

  // The guard's whole life: wait until the approval must be over, then clear it if it is still there.
  static func guardMain(_ id: String) -> Never {
    let until = nowMs() + Times.hold + Times.open + 1_000
    while nowMs() < until { usleep(100_000); if load()?.id != id { exit(0) } }
    for _ in 0..<60 {
      if locked({ load()?.id != id || clearNow() }) { exit(0) }
      usleep(500_000)
    }
    exit(1)
  }
}
