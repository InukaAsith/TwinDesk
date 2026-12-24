// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One synced folder over the session with a computer (docs/drive.md): shared/drive-link.js from the
// phone's side, message for message, as Android's SyncLink.kt. The computer is always the session's host,
// so this is the guest: it GETs what it downloads and PUTs what the host asks for in drive.want, both over
// the session's port with its fast-files token (SyncTransport; the certificate pinned). The other half,
// asking a guest for a file, is the computer's.
//
// Everything runs on `exec`, one queue per folder; the bytes move beside it. What failed is asked for
// again after 30 s, then half as often each time, six times (half an hour); then not until something
// changes, the next session or Sync now, so a file that can't come costs nothing. No other timers.
import Foundation

// A folder's own serial queue, and what is waiting on it for later.
final class SyncQueue {
    final class Later {
        fileprivate var work: DispatchWorkItem?
        fileprivate var over: () -> Void = {}
        private let lock = NSLock()
        private var ended = false
        var done: Bool { lock.lock(); defer { lock.unlock() }; return ended }
        // True once: whoever ends it first (its time, or cancel).
        fileprivate func end() -> Bool { lock.lock(); let was = ended; ended = true; lock.unlock(); if !was { over() }; return !was }
        func cancel() { if end() { work?.cancel(); work = nil } }
    }
    private let q: DispatchQueue
    @Locked private(set) var waiting = 0 // timers (the tests: none while nothing changes)
    private let lock = NSLock()

    init(_ label: String) { q = DispatchQueue(label: label, qos: .utility) }

    func run(_ f: @escaping () -> Void) { q.async(execute: f) }
    func sync<T>(_ f: () -> T) -> T { q.sync(execute: f) }

    @discardableResult
    func after(_ ms: Int, _ f: @escaping () -> Void) -> Later {
        let l = Later()
        add(1)
        l.over = { [weak self] in self?.add(-1) }
        let w = DispatchWorkItem { if l.end() { l.work = nil; f() } }
        l.work = w
        q.asyncAfter(deadline: .now() + .milliseconds(ms), execute: w)
        return l
    }
    private func add(_ n: Int) { lock.lock(); waiting += n; lock.unlock() }
}

protocol SyncTransport: AnyObject {
    func get(_ pathAndQuery: String, to: String, _ done: @escaping (Bool) -> Void) // written through to the disk
    func put(_ pathAndQuery: String, from: String, _ done: @escaping (Bool) -> Void)
    func cancel()
}

final class SyncLink {
    struct Cursor {
        let e: String, n: Int64
        var json: [String: Any] { ["e": e, "n": n] }
        static func of(_ e: Any?, _ n: Any?) -> Cursor? {
            guard let e = e as? String, e.utf16.count <= 64, let n = SyncRules.int(n), n >= 0 else { return nil }
            return Cursor(e: e, n: n)
        }
        static func of(_ o: Any?) -> Cursor? { let o = o as? [String: Any]; return of(o?["e"], o?["n"]) }
    }
    // Kept per computer and folder while the engine is: where we last had all of its index, its reconnects.
    final class Memory { @Locked var have: Cursor?; var ups: [Date] = [] }
    struct Times { var partGap = 100, stable = 15000, retry = 30000, held = 5000 }

    static let hello = "drive.hello"
    static let index = "drive.index"
    static let update = "drive.update"
    static let want = "drive.want"
    static let gone = "drive.gone"
    static let path = "/twindesk/drive/"
    static let header = "x-twindesk-drive"
    private static let part = 1000
    private static let parallel = 4
    private static let flapSeconds: TimeInterval = 60
    private static let flapCount = 3
    private static let queueMax = 1024 * 1024
    private static let retries = 6
    private static let plain = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~")
    static func q(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: plain) ?? "" }

    private let engine: SyncEngine
    private let folder: String // "" = TwinDesk Drive itself
    private let sendRaw: ([String: Any]) -> Void
    private let transport: SyncTransport
    private let exec: SyncQueue
    private let memory: Memory
    private let peerName: () -> String
    private let queued: () -> Int // bytes waiting on the session's socket
    private let onChange: () -> Void
    private let times: Times

    private var theyHello = false
    private var saidHello = false
    private var theirHave: Cursor?
    private var holding = false
    private var sendGen = 0
    private var candidate: Cursor?
    private var broken = false
    private var queue: [SyncEngine.Pull] = []
    private var queueAt = 0 // where the queue's front is (taking from an array's start moves the rest)
    private var active = 0
    private var fails = 0
    private var retry: SyncQueue.Later?
    private var hold: SyncQueue.Later?
    private var held: SyncEngine.Range? // numbers of our index the computer hasn't been told of
    private var heldLater: SyncQueue.Later?
    @Locked private var closed = false
    @Locked private(set) var moving = 0 // files to come or on their way
    @Locked private(set) var putting = 0
    @Locked private(set) var connected = false // the computer has this folder in sync too
    @Locked private(set) var lastSync: Date? // everything of the computer's was here

    private var ready: Bool { theyHello && !closed }
    private var left: Int { queue.count - queueAt }

    init(engine: SyncEngine, folder: String, send: @escaping ([String: Any]) -> Void, transport: SyncTransport, exec: SyncQueue, memory: Memory,
         peerName: @escaping () -> String = { "" }, queued: @escaping () -> Int = { 0 }, onChange: @escaping () -> Void = {}, times: Times = Times()) {
        self.engine = engine; self.folder = folder; sendRaw = send; self.transport = transport; self.exec = exec; self.memory = memory
        self.peerName = peerName; self.queued = queued; self.onChange = onChange; self.times = times
    }

    // On the engine's queue, from here on.
    private func run(_ f: @escaping () -> Void) { exec.run { if !self.closed { f() } } }

    private func send(_ t: String, _ fields: [String: Any]) {
        var m = fields
        m["t"] = t
        if !folder.isEmpty { m["f"] = folder }
        sendRaw(m)
    }

    // The session is up. heard: its drive.hello, when it came before this link was made.
    func start(_ heard: [String: Any]? = nil) {
        run {
            self.engine.onChanged = { [weak self] list, r in if let s = self, !s.closed { s.changed(list, r) } }
            if let h = heard { self.theyHello = true; self.connected = true; self.theirHave = Cursor.of(h["have"]) }
            let now = Date()
            self.memory.ups = self.memory.ups.filter { now.timeIntervalSince($0) < Self.flapSeconds } + [now]
            if self.memory.ups.count >= Self.flapCount { // a flapping network: once it stayed up
                self.holding = true
                self.hold = self.exec.after(self.times.stable) { if !self.closed { self.holding = false; self.begin(heard != nil) } }
            } else { self.begin(heard != nil) }
        }
    }

    private func begin(_ again: Bool) {
        saidHello = true
        sayHello(again)
        if theyHello { sendIndex() }
        onChange()
    }

    private func sayHello(_ again: Bool) {
        var m: [String: Any] = ["v": 1]
        if let h = memory.have { m["have"] = h.json }
        if again { m["again"] = true }
        send(Self.hello, m)
    }

    // Everything again (Sync now): what failed too.
    func kick() { run { if self.saidHello && !self.holding { self.fails = 0; self.sayHello(true); self.sendIndex() } } }

    // The session ended, or may not be used now: what was on its way comes again next time.
    func stop() {
        if closed { return }
        closed = true
        transport.cancel()
        connected = false
        moving = 0
        exec.run {
            self.retry?.cancel()
            self.hold?.cancel()
            self.letGo()
            self.engine.onChanged = { _, _ in }
            for p in self.queue[self.queueAt...] { self.engine.release(p) }
            self.queue = []
            self.queueAt = 0
        }
    }

    func onMessage(_ m: [String: Any]) {
        run {
            switch (m["t"] as? String) ?? "" {
            case Self.hello:
                let first = !self.theyHello
                self.theyHello = true
                self.connected = true
                self.theirHave = Cursor.of(m["have"])
                if !self.holding && self.saidHello {
                    if !first && !SyncRules.bool(m["again"]) { self.sayHello(true) } // it started again there and knows nothing of us
                    self.sendIndex()
                }
                self.onChange()
            case Self.index:
                if !self.theyHello { return }
                self.broken = false
                self.merge(m)
            case Self.update: if self.theyHello { self.merge(m) }
            case Self.want: if self.theyHello { self.put(m) }
            default: break
            }
        }
    }

    private func sendIndex() {
        if !ready || !saidHello { return }
        let (e, n) = engine.cursor()
        var since: Int64 = -1
        if let h = theirHave, h.e == e, h.n <= n { since = h.n }
        let all = engine.entries(since)
        sendGen += 1
        letGo() // upto says it
        sendPart(all, 0, sendGen, Cursor(e: e, n: n))
    }

    private func sendPart(_ all: [SyncEntry], _ i: Int, _ gen: Int, _ upto: Cursor) {
        if closed || gen != sendGen { return }
        if queued() > Self.queueMax { exec.after(times.partGap) { self.sendPart(all, i, gen, upto) }; return }
        let end = min(i + Self.part, all.count)
        var m: [String: Any] = ["entries": all[i..<end].map { $0.wire() }, "last": end >= all.count]
        if end >= all.count { m["upto"] = upto.json }
        send(Self.index, m)
        if end < all.count { exec.after(times.partGap) { self.sendPart(all, end, gen, upto) } }
    }

    // What came from the computer isn't sent back to it: 5,000 files coming would be 5,000 messages, and a
    // look at its folder for each. Their numbers go with the next change here, or alone once everything came (or no more does).
    private func changed(_ list: [SyncEntry], _ r: SyncEngine.Range) {
        if !ready || !saidHello { return }
        held = SyncEngine.Range(e: r.e, from: held?.from ?? r.from, to: r.to)
        var news = list
        if let echo = engine.echo, echo.from === self { news = list.filter { !echo.paths.contains($0.p) } }
        heldLater?.cancel()
        if news.isEmpty { heldLater = exec.after(times.held) { if self.ready && self.held != nil { self.tell([]) } } }
        else { tell(news) }
    }

    private func tell(_ list: [SyncEntry]) {
        let r = held
        letGo()
        var i = 0
        repeat {
            let end = min(i + Self.part, list.count)
            var m: [String: Any] = ["entries": list[i..<end].map { $0.wire() }]
            if let r = r, end >= list.count { m["r"] = ["e": r.e, "from": r.from, "to": r.to] as [String: Any] }
            send(Self.update, m)
            i = end
        } while i < list.count
    }

    private func letGo() { heldLater?.cancel(); heldLater = nil; held = nil }

    private func mark(_ m: [String: Any]) -> Cursor? {
        if m["t"] as? String == Self.index { return SyncRules.bool(m["last"]) ? Cursor.of(m["upto"]) : nil }
        guard let r = m["r"] as? [String: Any], let to = Cursor.of(r["e"], r["to"]), let from = SyncRules.int(r["from"]),
              let at = candidate ?? memory.have else { return nil }
        return at.e == to.e && at.n == from && to.n >= from ? to : nil
    }

    private func merge(_ m: [String: Any]) {
        if let c = mark(m), !broken { candidate = c }
        let r = engine.merge(SyncRules.entries(m["entries"], max: Self.part), peerName(), from: self)
        if engine.wantAll { // a name freed: what was left out because of it is needed again
            engine.wantAll = false
            memory.have = nil
            missed()
            retryLater()
        }
        if r.deferred { missed(); retryLater() }
        queue += r.pulls
        next()
        settle()
    }

    private func missed() { candidate = nil; broken = true }

    private func settle() {
        guard left == 0, active == 0, let c = candidate, !broken else { return }
        memory.have = c
        candidate = nil
        if held != nil { tell([]) }
        fails = 0
        lastSync = Date()
        onChange()
    }

    private func retryLater() {
        if retry?.done == false || fails >= Self.retries { return }
        let wait = times.retry << fails
        fails += 1
        retry = exec.after(wait) { if self.ready && self.saidHello { self.sayHello(true) } }
    }

    // ---- bytes ----
    private var suffix: String { folder.isEmpty ? "" : "&f=" + Self.q(folder) }

    private func next() {
        while active < Self.parallel, left > 0, ready {
            let p = queue[queueAt]
            queueAt += 1
            if queueAt == queue.count { queue = []; queueAt = 0 }
            if !engine.room(p.s) { engine.release(p); missed(); retryLater(); continue }
            active += 1
            let tmp = engine.tempFile()
            transport.get("\(Self.path)f?p=\(Self.q(p.p))&h=\(p.h)\(suffix)", to: tmp) { ok in
                // Also when this link closed meanwhile: a whole file is worth keeping, and the pull is let go.
                self.exec.run {
                    var r = SyncEngine.Placed.retry
                    if ok { r = self.engine.adopt(p, tmp) } else { SyncDisk.remove(tmp); self.engine.release(p) }
                    self.active -= 1
                    if self.closed { return }
                    if r == .retry { self.missed(); self.retryLater() }
                    self.next()
                    self.settle()
                    self.onChange()
                }
            }
        }
        if left + active != moving { moving = left + active; onChange() }
    }

    // The host asked for a file: PUT it.
    private func put(_ m: [String: Any]) {
        let id = (m["id"] as? String) ?? ""
        let fine = !id.isEmpty && id.utf8.count <= 32 && id.utf8.allSatisfy { ($0 >= 48 && $0 <= 57) || ($0 >= 65 && $0 <= 90) || ($0 >= 97 && $0 <= 122) }
        guard fine, let f = engine.open((m["p"] as? String) ?? "", (m["h"] as? String) ?? "") else { return send(Self.gone, ["id": String(id.prefix(32))]) }
        putting += 1
        onChange()
        transport.put("\(Self.path)u?id=\(id)\(suffix)", from: f) { _ in
            self.exec.run { self.putting -= 1; if !self.closed { self.onChange() } }
        }
    }
}
