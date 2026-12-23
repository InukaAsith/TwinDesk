// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the tests need around the engine: the two things it takes from Proto.swift, checks, a computer
// (android/app/src/test/js/drive-peer.js: the real shared/drive.js) and a phone.
import Foundation
import CryptoKit

enum Proto {
    static func randomHex(_ bytes: Int) -> String { Data((0..<bytes).map { _ in UInt8.random(in: 0...255) }).hex }
}
extension Data { var hex: String { map { String(format: "%02x", $0) }.joined() } }

func sha(_ s: String) -> String { var h = SHA256(); h.update(data: Data(s.utf8)); return Data(h.finalize()).hex }

struct Failed: Error { let why: String }
func check(_ ok: Bool, _ why: @autoclosure () -> String = "", line: UInt = #line) throws { if !ok { throw Failed(why: "line \(line): \(why())") } }
func equal<T: Equatable>(_ a: T, _ b: T, _ why: String = "", line: UInt = #line) throws { try check(a == b, "\(why) wanted \(a), got \(b)", line: line) }

let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../..").standardizedFileURL.path
let tmpRoot = (ProcessInfo.processInfo.environment["TD_TMP"] ?? NSTemporaryDirectory()) + "/td-drive-\(Proto.randomHex(4))"
func newDir(_ name: String = "") -> String {
    let d = tmpRoot + "/" + name + Proto.randomHex(4)
    try! FileManager.default.createDirectory(atPath: d, withIntermediateDirectories: true)
    return d
}
let caselessDisk: Bool = { let d = newDir(); try! Data().write(to: URL(fileURLWithPath: d + "/a")); return SyncDisk.exists(d + "/A") }()

func clockMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
func put(_ path: String, _ text: String, at: Int64) {
    try! FileManager.default.createDirectory(atPath: (path as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
    try! Data(text.utf8).write(to: URL(fileURLWithPath: path))
    SyncDisk.setTime(path, at)
}
func text(_ path: String) -> String? { SyncDisk.isFile(path) ? SyncDisk.read(path) : nil }
func tree(_ dir: String, _ rel: String = "") -> [String: String] {
    var o: [String: String] = [:]
    for n in ((try? SyncDisk.list(dir)) ?? nil) ?? [] where n != ".twindesk" {
        let p = dir + "/" + n, r = SyncRules.nfc(SyncPath.join(rel, n))
        if SyncDisk.isDir(p) { o.merge(tree(p, r)) { $1 } } else if let t = SyncDisk.read(p) { o[r] = t.utf8.count > 200 ? sha(t) : t }
    }
    return o
}

@discardableResult
func shell(_ args: [String]) -> Int32 {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    p.arguments = args
    p.standardOutput = FileHandle.nullDevice
    p.standardError = FileHandle.nullDevice
    do { try p.run() } catch { return -1 }
    p.waitUntilExit()
    return p.terminationStatus
}

final class Pc {
    let base: String
    private let p = Process()
    private let input = Pipe(), output = Pipe()
    private let cond = NSCondition()
    private var answers: [Int: [String: Any]] = [:]
    private var n = 0
    private var buf = Data()
    private(set) var ready: [String: Any]?
    @Locked var toPhone: ([String: Any]) -> Void = { _ in }

    init(_ id: String = "pc", f: String = "") {
        base = newDir("pc-\(id)-")
        let k = base + "/k"
        shell(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=td", "-days", "2", "-keyout", k + ".pem", "-out", k + ".crt"])
        shell(["openssl", "pkcs12", "-export", "-inkey", k + ".pem", "-in", k + ".crt", "-out", k + ".p12", "-passout", "pass:secret1"])
        FileManager.default.createFile(atPath: base + "/err.txt", contents: nil)
        p.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        p.arguments = ["node", repo + "/android/app/src/test/js/drive-peer.js", base, k + ".p12", "secret1", id, f]
        p.standardInput = input
        p.standardOutput = output
        p.standardError = FileHandle(forWritingAtPath: base + "/err.txt")
        try! p.run()
        let h = output.fileHandleForReading
        Thread.detachNewThread { [weak self] in while true { let d = h.availableData; if d.isEmpty { return }; self?.got(d) } }
        wait { self.ready != nil }
    }
    private func got(_ d: Data) {
        buf.append(d)
        while let i = buf.firstIndex(of: 10) {
            let o = (try? JSONSerialization.jsonObject(with: Data(buf[buf.startIndex..<i]))) as? [String: Any] ?? [:]
            buf = Data(buf[(i + 1)...])
            if let m = o["m"] as? [String: Any] { toPhone(m); continue }
            cond.lock()
            if let r = o["ready"] as? [String: Any] { ready = r } else if let r = o["r"] as? Int { answers[r] = o }
            cond.broadcast()
            cond.unlock()
        }
    }
    private func wait(_ ok: () -> Bool) {
        cond.lock()
        defer { cond.unlock() }
        let end = Date().addingTimeInterval(60)
        while !ok() { if !cond.wait(until: end) { fatalError("the computer didn’t answer: \(SyncDisk.read(base + "/err.txt") ?? "")") } }
    }
    private let writing = NSLock()
    func line(_ o: [String: Any]) {
        let d = try! JSONSerialization.data(withJSONObject: o)
        writing.lock()
        input.fileHandleForWriting.write(d + Data([10]))
        writing.unlock()
    }
    @discardableResult
    func ask(_ c: String, _ a: [String: Any] = [:]) -> [String: Any] {
        n += 1
        let id = n
        var o = a
        o["c"] = c
        o["id"] = id
        line(o)
        var r: [String: Any]?
        wait { r = answers.removeValue(forKey: id); return r != nil }
        if let e = r!["error"] as? String, !e.isEmpty { fatalError(e) }
        return r!
    }
    func files() -> [String: String] { ask("state")["files"] as? [String: String] ?? [:] }
    func trash() -> [String] { Array((ask("state")["trash"] as? [String: String] ?? [:]).values) }
    func write(_ rel: String, _ text: String, _ ago: Int = 10000) { ask("write", ["rel": rel, "text": text, "ago": ago]) }
    func kill() { p.terminate() }
}

// The bytes with curl: URLSession's pinning is the app's own (Link.swift), and not on Linux.
final class Curl: SyncTransport {
    private let base: String, token: String
    private let q = DispatchQueue(label: "curl", attributes: .concurrent)
    @Locked private var off = false
    init(_ port: Int, _ token: String) { base = "https://127.0.0.1:\(port)"; self.token = token }
    func get(_ path: String, to: String, _ done: @escaping (Bool) -> Void) {
        q.async { done(!self.off && shell(["curl", "-skf", "-H", "\(SyncLink.header): \(self.token)", "-o", to, self.base + path]) == 0) }
    }
    func put(_ path: String, from: String, _ done: @escaping (Bool) -> Void) {
        q.async { done(!self.off && shell(["curl", "-skf", "-H", "\(SyncLink.header): \(self.token)", "-T", from, self.base + path]) == 0) }
    }
    func cancel() { off = true }
}

final class Phone {
    var pc: Pc
    let folder: String
    let engine: SyncEngine
    let exec = SyncQueue("phone")
    let memory = SyncLink.Memory()
    let f: String
    private(set) var link: SyncLink?
    @Locked var cut = Int.max // messages from the computer until the session "drops"
    @Locked var entriesIn = 0
    @Locked var said = 0
    static func now() -> Int64 { clockMs() + 60000 }

    init(_ pc: Pc, _ mode: SyncMode = .both, removes: Bool = true, patterns: String = "", f: String = "") {
        self.pc = pc
        self.f = f
        let dir = newDir("phone-")
        folder = dir + "/Drive"
        engine = SyncEngine(me: "fone", meName: { "iPhone" }, folder: folder, key: "k", indexFile: dir + "/i", mode: mode, removes: removes, patterns: patterns, caseless: caselessDisk, now: Phone.now)
        exec.sync { precondition(engine.start()); engine.scan() }
    }
    func up() {
        let r = pc.ready!
        scan()
        let t = Curl((r["port"] as! NSNumber).intValue, r["token"] as! String)
        var times = SyncLink.Times()
        times.partGap = 20; times.stable = 50; times.retry = 300; times.held = 200
        let to = pc
        let l = SyncLink(engine: engine, folder: f, send: { m in self.said += 1; to.line(["c": "m", "m": m]) }, transport: t, exec: exec, memory: memory, peerName: { "pc" }, times: times)
        link = l
        pc.toPhone = { m in
            if m["t"] as? String == "drive.index" { self.entriesIn += (m["entries"] as! [Any]).count }
            self.cut -= 1
            if self.cut >= 0 { l.onMessage(m) }
        }
        pc.ask("up")
        l.start()
    }
    func down() { link?.stop(); link = nil; pc.toPhone = { _ in }; pc.ask("down"); exec.sync {} }
    func write(_ rel: String, _ t: String, _ ago: Int64 = 10000) { put(folder + "/" + rel, t, at: Phone.now() - ago) }
    func rm(_ rel: String) { try! FileManager.default.removeItem(atPath: folder + "/" + rel) }
    func mv(_ a: String, _ b: String) { try! FileManager.default.moveItem(atPath: folder + "/" + a, toPath: folder + "/" + b) }
    func scan() { exec.sync { _ = engine.scan() } }
    func files() -> [String: String] { tree(folder) }
    func trash() -> [String] { exec.sync { engine.trashed() }.compactMap { text($0.path) } }
}

func until(_ what: String, _ seconds: Double = 25, line: UInt = #line, _ ok: () -> Bool) throws {
    let end = Date().addingTimeInterval(seconds)
    while Date() < end { if ok() { return }; usleep(40000) }
    throw Failed(why: "line \(line): not in time: \(what)")
}
func same(_ ph: Phone, _ pc: Pc, line: UInt = #line) throws {
    do { try until("the same on both", line: line) { ph.scan(); return ph.files() == pc.files() } }
    catch { throw Failed(why: "\(error) phone \(ph.files().prefix(9)) pc \(pc.files().prefix(9)) \(ph.engine.status)") }
}
