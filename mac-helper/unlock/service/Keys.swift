// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phones that may unlock (docs/mac-unlock.md): <uid>.keys, one line each, as Linux's install.sh writes them.
// Nobody but root changes them, in two steps:
//   1. The app of the person asks on app.sock (unlockEnroll, unlockForget). Whose key it is comes from the kernel (the
//      socket's peer), never from what the app says. Nothing changes yet: the app gets a one-time code.
//   2. root says yes to that code on ask.sock: `twindesk-unlockd --approve <code>`, run by the administrator prompt.
// The file's first line names the account by macOS's own id for it ("account <GeneratedUID>"): macOS gives a deleted
// account's number to the next new one, and that person's Mac isn't to open with the last one's phone.
// So the prompt runs only this program, from root's own folder, and the code stands for exactly what was asked.
import Foundation
import Security

enum KeyFile {
  static func path(_ uid: uid_t) -> String { "\(Place.keys)/\(uid).keys" }

  static func read(_ uid: uid_t) -> [Check.Key] { text(uid).map { keys($0, uid) } ?? [] }

  private static func head(_ uid: uid_t) -> String? { Sys.accountId(uid).map { "account \($0)" } }
  private static func keys(_ text: String, _ uid: uid_t) -> [Check.Key] {
    if text.isEmpty { return [] }
    guard let head = head(uid), text.split(separator: "\n", maxSplits: 1).first.map(String.init) == head else { log("the key file of uid \(uid) is another account's: not used"); return [] }
    return Check.parseKeys(text)
  }

  // nil: there is a file, but not one to trust or change. No file is an empty one.
  static func text(_ uid: uid_t) -> String? {
    let fd = open(path(uid), O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK)
    guard fd >= 0 else { return errno == ENOENT ? "" : nil }
    defer { close(fd) }
    var st = stat()
    guard fstat(fd, &st) == 0, st.st_mode & S_IFMT == S_IFREG, st.st_uid == Place.root, st.st_mode & 0o022 == 0, st.st_size <= 65_536 else {
      log("the key file isn't root's own: not used"); return nil
    }
    var b = [UInt8](repeating: 0, count: 65_536)
    let n = Darwin.read(fd, &b, b.count)
    return n >= 0 ? String(decoding: b[0..<n], as: UTF8.self) : nil
  }

  static func line(_ k: Check.Key) -> String { "\(k.id) \(k.kind) \(k.added) \(k.pub) \(k.name)\n" }

  // The whole file at once, or not at all.
  private static func write(_ uid: uid_t, _ keys: [Check.Key]) -> Bool {
    let to = path(uid), tmp = to + ".new"
    if keys.isEmpty { return unlink(to) == 0 || errno == ENOENT }
    guard let head = head(uid) else { return false }
    unlink(tmp)
    let fd = open(tmp, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
    guard fd >= 0 else { return false }
    let d = Data((head + "\n" + keys.map(line).joined()).utf8)
    let wrote = d.withUnsafeBytes { Darwin.write(fd, $0.baseAddress, $0.count) } == d.count && fchmod(fd, 0o600) == 0 && fsync(fd) == 0
    close(fd)
    guard wrote, rename(tmp, to) == 0 else { unlink(tmp); return false }
    return true
  }

  static func add(_ uid: uid_t, _ k: Check.Key) -> String? {
    guard let now = text(uid) else { return "the key file can’t be used" }
    let rest = keys(now, uid).filter { $0.id != k.id }
    if rest.count >= Check.maxKeys { return "10 phones at most" }
    return write(uid, rest + [k]) ? nil : "the key couldn’t be saved"
  }

  static func remove(_ uid: uid_t, _ id: String) -> String? {
    guard let now = text(uid) else { return "the key file can’t be used" }
    let mine = keys(now, uid)
    if !mine.contains(where: { $0.id == id }) { return nil }
    return write(uid, mine.filter { $0.id != id }) ? nil : "the key couldn’t be removed"
  }
}

// What waits for the administrator: one thing for each person, for Times.approve.
struct Enrolment {
  enum What { case add(Check.Key), remove(String) }
  private var waiting: [uid_t: (code: String, what: What, until: Int)] = [:]
  static let kinds: Set<String> = ["fingerprint", "face", "touch"] // phones; computers are for later

  // A key as the app sent it, or nil when it isn't one to keep.
  static func key(_ m: [String: Any]) -> Check.Key? {
    guard let id = m["key"] as? String, Check.isKeyId(id), let kind = m["kind"] as? String, kinds.contains(kind),
          let pub = m["pub"] as? String, Check.matches(pub, 80...1000, "+/="), Check.publicKey(pub) != nil else { return nil }
    let name = String((m["name"] as? String ?? "").filter { $0.isASCII && ($0.isLetter || $0.isNumber || " ._()-".contains($0)) }.prefix(64)).trimmingCharacters(in: .whitespaces)
    return Check.Key(id: id, kind: kind, added: Int(Date().timeIntervalSince1970), pub: pub, name: name.isEmpty ? "Phone" : name)
  }

  mutating func ask(_ uid: uid_t, _ what: What) -> String? {
    guard let code = oneTimeCode() else { return nil }
    waiting[uid] = (code, what, nowMs() + Times.approve)
    return code
  }

  // The administrator said yes to this code: done once, whatever comes of it.
  mutating func approve(_ code: String) -> String? {
    let t = nowMs()
    waiting = waiting.filter { $0.value.until > t }
    guard Check.isNonce(code), let (uid, w) = waiting.first(where: { $0.value.code == code }) else { return "nothing waits for this code any more" }
    waiting[uid] = nil
    let bad: String?
    switch w.what {
    case .add(let k): bad = KeyFile.add(uid, k)
    case .remove(let id): bad = KeyFile.remove(uid, id)
    }
    log(bad.map { "keys of uid \(uid): \($0)" } ?? "keys of uid \(uid): changed")
    return bad
  }
}

// `twindesk-unlockd --approve <code>`: tells the running service, and says how it went.
func approveMain(_ code: String) -> Never {
  func end(_ why: String?) -> Never {
    FileHandle.standardError.write(Data(((why ?? "done") + "\n").utf8)); exit(why == nil ? 0 : 1)
  }
  guard Check.isNonce(code) else { end("not a code") }
  let path = Place.run + "/ask.sock"
  guard ownedSafely(Place.run), ownedSafely(path) else { end("the unlock service isn’t running") }
  let fd = socket(AF_UNIX, SOCK_STREAM, 0)
  var wait = timeval(tv_sec: 5, tv_usec: 0)
  setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &wait, socklen_t(MemoryLayout<timeval>.size))
  var uid: uid_t = 0, gid: gid_t = 0
  guard fd >= 0, withAddress(path, { connect(fd, $0, $1) }) == 0, getpeereid(fd, &uid, &gid) == 0, uid == Place.root else { end("the unlock service isn’t running") }
  let q = Data("{\"cmd\":\"approve\",\"code\":\"\(code)\"}\n".utf8)
  guard q.withUnsafeBytes({ write(fd, $0.baseAddress, $0.count) }) == q.count else { end("the unlock service didn’t answer") }
  var got = Data(), b = [UInt8](repeating: 0, count: 1024)
  while !got.contains(10), got.count < 4096 { let n = read(fd, &b, b.count); if n <= 0 { break }; got.append(contentsOf: b[0..<n]) }
  guard let m = (try? JSONSerialization.jsonObject(with: got)) as? [String: Any] else { end("the unlock service didn’t answer") }
  end(m["ok"] as? Bool == true ? nil : m["error"] as? String ?? "refused")
}
