// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// twindesk-unlockd: the root service that unlocks the Mac after a phone's yes (docs/mac-unlock.md). Two sockets,
// one JSON line each way, in /var/run/twindesk-unlock:
//   ask.sock  root only: the lock screen add-on (plugin/plugin.m).  {"cmd":"take"} → {"ok":true} or {"ok":false}
//   app.sock  the TwinDesk app of whoever connects, for that person only. Linux's commands and answers
//             (linux/fullkvm/service.js): unlockInfo, unlockReach, unlockChallenge {key}, unlockSign {key,nonce,sig},
//             unlockNo {nonce}; and, for an administrator to say yes to (Keys.swift), unlockEnroll {key,kind,pub,name}
//             and unlockForget {key}, which give a {code}.  ask.sock takes it: {"cmd":"approve","code":…}
// It never sees a password, never reaches the network and runs nothing but itself.
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
#if TD_TEST
if CommandLine.arguments.count == 6, CommandLine.arguments[1] == "--verify" { // test/unit.js: this copy against unlock.js
  let a = CommandLine.arguments
  print(Check.verify(a[2], user: a[3], nonce: a[4], sig: a[5])); exit(0)
}
if CommandLine.arguments.count == 2, CommandLine.arguments[1] == "--rules" { // stdin: [{rule, before?}] → what we make of each
  let list = (try? JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile())) as? [[String: Any]] ?? []
  let out = list.map { c -> [String: Any] in
    let r = c["rule"] as? Rule ?? [:]
    return ["added": Rules.adding(to: r) ?? NSNull(), "removed": Rules.removing(from: r, before: c["before"] as? Rule) ?? NSNull()]
  }
  print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!); exit(0)
}
#endif
guard geteuid() == Place.root else { FileHandle.standardError.write(Data("twindesk-unlockd runs as root\n".utf8)); exit(1) }
umask(0o077)
if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--guard" { Approval.guardMain(CommandLine.arguments[2]) }
if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--approve" { approveMain(CommandLine.arguments[2]) }
// Anything else isn't for us: an old command line must never start a second service.
guard CommandLine.arguments.count == 1 else { FileHandle.standardError.write(Data("twindesk-unlockd [--approve <code>]\n".utf8)); exit(2) }

signal(SIGPIPE, SIG_IGN)
signal(SIGCHLD, SIG_IGN) // the guards' ends
private var stopping: sig_atomic_t = 0
for s in [SIGTERM, SIGINT, SIGHUP] { signal(s) { _ in stopping = 1 } }

// ---- the folders: root's own ----
func folder(_ path: String, _ mode: mode_t) -> Bool {
  if mkdir(path, mode) != 0 && errno != EEXIST { return false }
  var st = stat()
  guard lstat(path, &st) == 0, st.st_mode & S_IFMT == S_IFDIR, ownedSafely(path) else { return false }
  return chmod(path, mode) == 0
}
guard folder(Place.base, 0o755), folder(Place.keys, 0o700), folder(Place.run, 0o755) else { log("a folder isn't root's own: not starting"); exit(1) }
let only = open(Place.run + "/lock", O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0o600)
guard only >= 0, flock(only, LOCK_EX | LOCK_NB) == 0 else { log("already running"); exit(1) }

// Whatever a killed service left is taken out before anything else, and before anyone can ask.
let approval = Approval()
approval.tick()
approval.prepare()

func listen(_ path: String, _ mode: mode_t) -> Int32 {
  unlink(path)
  let fd = socket(AF_UNIX, SOCK_STREAM, 0)
  guard fd >= 0 else { return -1 }
  guard withAddress(path, { bind(fd, $0, $1) }) == 0, chmod(path, mode) == 0, Darwin.listen(fd, 16) == 0 else { close(fd); return -1 }
  _ = fcntl(fd, F_SETFD, FD_CLOEXEC); _ = fcntl(fd, F_SETFL, O_NONBLOCK)
  return fd
}
let askFd = listen(Place.run + "/ask.sock", 0o600)
let appFd = listen(Place.run + "/app.sock", 0o666) // anyone, but each only for themselves (getpeereid)
guard askFd >= 0, appFd >= 0 else { log("no sockets"); exit(1) }

// ---- the people who connect ----
struct Client { let uid: uid_t; let ask: Bool; let since: Int; var buf = Data() }
var clients: [Int32: Client] = [:]
var challenges = Challenges()
var limiter = Limiter()
var enrolment = Enrolment()

func keys(_ uid: uid_t) -> [Check.Key] { KeyFile.read(uid) }

func account(_ uid: uid_t) -> String? {
  guard uid != 0, let pw = getpwuid(uid) else { return nil }
  let name = String(cString: pw.pointee.pw_name)
  return Check.isUser(name) ? name : nil
}

func no(_ why: String) -> [String: Any] { ["ok": false, "error": why] }

func answer(_ m: [String: Any], _ uid: uid_t) -> [String: Any]? {
  guard let user = account(uid) else { return no("no such account") }
  switch m["cmd"] as? String {
  case "unlockInfo":
    // waiting: a yes is there and macOS hasn't asked for it yet, so an unlock attempt now would use it.
    return ["ok": true, "seat": "user", "locked": Sys.isLocked(uid), "waiting": approval.waiting(uid), "keys": keys(uid).map { ["id": $0.id, "name": $0.name, "kind": $0.kind, "added": $0.added * 1000] as [String: Any] }]
  case "unlockChallenge":
    guard let id = m["key"] as? String, keys(uid).contains(where: { $0.id == id }) else { return no("this phone isn’t set up to unlock this computer") }
    if limiter.locked(uid) { return no("Too many tries: wait 15 minutes") }
    guard Sys.isLocked(uid) else { return no("not locked") }
    guard let nonce = challenges.make(uid) else { return no("busy") }
    return ["ok": true, "nonce": nonce, "user": user]
  case "unlockSign":
    if limiter.locked(uid) { return no("Too many tries: wait 15 minutes") }
    let nonce = m["nonce"] as? String ?? ""
    guard challenges.owner(nonce) == uid else { return no("expired") }
    guard let k = keys(uid).first(where: { $0.id == m["key"] as? String }), Check.verify(k.pub, user: user, nonce: nonce, sig: m["sig"] as? String ?? "") else {
      limiter.fail(uid)
      log("a signature that isn't right, for uid \(uid)")
      return no("not verified")
    }
    challenges.take(nonce) // used up, whatever comes next
    limiter.ok(uid)
    guard Sys.isLocked(uid) else { return no("not locked") }
    if approval.busy { return no("busy") }
    return approval.arm(uid) ? ["ok": true, "how": "next"] : no("this Mac can’t be unlocked this way now")
  case "unlockNo": // declined on the phone: its code is no good any more
    let nonce = m["nonce"] as? String ?? ""
    if challenges.owner(nonce) == uid { challenges.take(nonce) }
    return ["ok": true]
  case "unlockReach": return ["ok": true] // which phones are near: Linux's login screen waits for them, this one never asks by itself
  case "unlockEnroll":
    guard let k = Enrolment.key(m) else { return no("The phone’s key isn’t one TwinDesk can use") }
    guard let code = enrolment.ask(uid, .add(k)) else { return no("busy") }
    return ["ok": true, "code": code]
  case "unlockForget":
    guard let id = m["key"] as? String, Check.isKeyId(id), let code = enrolment.ask(uid, .remove(id)) else { return no("no such key") }
    return ["ok": true, "code": code]
  default: return no("unknown")
  }
}

func drop(_ fd: Int32) { close(fd); clients[fd] = nil }

func send(_ fd: Int32, _ o: [String: Any]) {
  guard var d = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]) else { return }
  d.append(10)
  if d.withUnsafeBytes({ write(fd, $0.baseAddress, $0.count) }) != d.count { drop(fd) } // it doesn't read: gone
}

func accept(_ listener: Int32, ask: Bool) {
  while true {
    let fd = Darwin.accept(listener, nil, nil)
    if fd < 0 { return }
    var uid: uid_t = 0, gid: gid_t = 0
    let mine = getpeereid(fd, &uid, &gid) == 0
    let crowd = clients.values.filter { !$0.ask }
    if !mine || (ask && uid != Place.root) || (!ask && (crowd.count >= 32 || crowd.filter { $0.uid == uid }.count >= 4)) { close(fd); continue }
    _ = fcntl(fd, F_SETFD, FD_CLOEXEC); _ = fcntl(fd, F_SETFL, O_NONBLOCK)
    clients[fd] = Client(uid: uid, ask: ask, since: nowMs())
  }
}

func readable(_ fd: Int32) {
  guard var c = clients[fd] else { return }
  var b = [UInt8](repeating: 0, count: 4096)
  let n = read(fd, &b, b.count)
  if n < 0 && (errno == EAGAIN || errno == EINTR) { return }
  if n <= 0 { return drop(fd) }
  c.buf.append(contentsOf: b[0..<n])
  var lines = 0
  while let i = c.buf.firstIndex(of: 10) {
    lines += 1
    if lines > 8 { return drop(fd) } // it asks without waiting for answers: the add-on mustn't wait for it
    let line = c.buf[c.buf.startIndex..<i]
    c.buf = Data(c.buf[(i + 1)...])
    let m = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any]
    if c.ask {
      if m?["cmd"] as? String == "approve" {
        let bad = enrolment.approve(m?["code"] as? String ?? "")
        send(fd, bad.map(no) ?? ["ok": true])
      } else { send(fd, ["ok": m?["cmd"] as? String == "take" && approval.take()]) }
      return drop(fd)
    }
    guard let m, var r = answer(m, c.uid) else { continue }
    if let id = m["id"] as? Int { r["id"] = id }
    send(fd, r)
    if clients[fd] == nil { return }
  }
  if c.buf.count > 4096 { return drop(fd) }
  clients[fd] = c
}

log("started")
while stopping == 0 {
  approval.tick()
  let t = nowMs()
  for (fd, c) in clients where c.ask && t - c.since > 2_000 { drop(fd) }
  // The add-on first: nobody else keeps it waiting.
  let order = [askFd] + clients.filter { $0.value.ask }.keys + clients.filter { !$0.value.ask }.keys + [appFd]
  var p = order.map { pollfd(fd: $0, events: Int16(POLLIN), revents: 0) }
  if poll(&p, nfds_t(p.count), Int32(approval.wait)) <= 0 { continue }
  for x in p where x.revents != 0 {
    approval.tick()
    if x.fd == askFd { accept(askFd, ask: true) } else if x.fd == appFd { accept(appFd, ask: false) } else { readable(x.fd) }
  }
}
approval.clear()
log("stopped")
