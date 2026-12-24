// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One synced folder on this iPhone (docs/drive.md): the index, scanning, merging what a computer has and
// placing what comes. Android's SyncEngine.kt, line for line, which does it as shared/drive.js does, with
// what a phone needs besides:
//   - Nothing here is ever taken for deleted unless the folder is there and was read: access taken away, a
//     USB stick out, the folder gone (its .twindesk/here isn't the one the index knows), a part that couldn't
//     be read or a file that is only in the cloud stop the deletions, not the files.
//   - What a computer replaces or deletes moves to .twindesk/trash/ in the folder first, kept 30 days.
//     Without that move nothing is replaced. .twindesk/journal says which file is between the two moves,
//     so an iPhone that dies there finds it again.
//   - A folder can send only or receive only (SyncMode), with or without deletions, and leave names out
//     (SyncIgnore). Nothing is deleted anywhere because a pattern or a direction changed.
//   - caseless: storage that doesn't tell "a.txt" from "A.txt" (a USB stick; the iPhone's own does): the
//     second is left out, and a folder whose name changed only in case stays the same folder.
// Unlike Android's: the index knows its folder by `key`, not by its path (iOS moves an app's folder on an
// update), and what replaces or removes a file is wrapped in `around` (NSFileCoordinator: an app with the
// file open hears of it).
// No timers and no polling: SyncLink and PhoneDrive say when to scan. One thread at a time (SyncLink's).
// Only Foundation here, so ios/tests/drive runs it against the real shared/drive.js on a computer.
import Foundation

final class SyncEngine {
    struct Pull { let p: String, h: String, s: Int64, m: Int64, v: [String: Int64], by: String; let from: AnyObject?; let echo: Bool }
    // What of a change came from that link just as it is now, so it needn't hear it again.
    struct Echo { let from: AnyObject?; let paths: Set<String> }
    struct Merged { let pulls: [Pull]; let deferred: Bool }
    enum Placed { case ok, skipped, retry }
    struct Range { let e: String; let from: Int64; let to: Int64 }
    struct Status: Equatable { var files = 0, bytes: Int64 = 0, skipped = 0, conflicts = 0, scanning = false, error = "" }
    struct Trashed { let path: String, rel: String, at: Int64, size: Int64 }
    private final class Changes { var list: [SyncEntry] = []; func add(_ e: SyncEntry) { list.append(e) } }

    static let settleMs: Int64 = 2000
    static let trashMs: Int64 = 30 * 86_400_000
    static let gone = "gone" // the folder isn't the one the index knows: nothing runs until startOver()
    static let access = "access"
    static let full = "full"
    static let many = "many" // more than maxFiles

    let folder: String
    let mode: SyncMode
    private let me: String
    private let meName: () -> String
    private let key: String
    private let indexFile: String
    private let removes: Bool // a one-way folder: deletions go across too
    private let patterns: String
    private let ignore: SyncIgnore
    private let caseless: Bool
    private let now: () -> Int64
    // The next count of this device's own changes to a file. The app adds the clock, so an index that was
    // lost or not saved in time never gives two different contents the same version.
    private let count: (Int64) -> Int64
    private let allowed: () -> Bool
    private let around: (String, () throws -> Void) throws -> Void

    private(set) var echo: Echo? // while onChanged runs
    var onChanged: ([SyncEntry], Range) -> Void = { _, _ in }
    var onSave: () -> Void = {} // something to write to the index file: save() soon

    private var index: [String: SyncEntry] = [:]
    private var lower: [String: String] = [:] // caseless: a live path in lower case -> itself
    private var disk: [String: String] = [:] // rel -> its path on disk, when that isn't rel
    private var skipped = Set<String>()
    private var pending: [String: Int] = [:]
    private var theirM: [String: Int64] = [:] // send: the mtime of the computer's own version of a path
    private var seqOf: [String: Int64] = [:]
    private var epoch = Proto.randomHex(8)
    private var seq: Int64 = 0
    private var mark = ""
    private var liveFiles = 0
    private var liveBytes: Int64 = 0
    private var copies = 0
    private var dirty = false
    private var complete = false // the folder was read once since start(): what isn't there is known
    private var scanning = false
    private(set) var started = false
    @Locked var stopping = false // a long scan ends early, and changes nothing after
    private(set) var error = ""
    @Locked private(set) var status = Status()
    // The folders the last scan saw (SyncWatch), and those with a file still being written.
    private(set) var dirs: [String] = []
    private(set) var busyDirs = Set<String>()
    // A name left out because another differed only in case went: the whole index is needed again.
    var wantAll = false

    private var own: String { folder + "/" + SyncRules.tmpDir }
    private var here: String { own + "/here" }
    private var journal: String { own + "/journal" }
    var trash: String { own + "/trash" }

    init(me: String, meName: @escaping () -> String, folder: String, key: String, indexFile: String, mode: SyncMode = .both, removes: Bool = true,
         patterns: String = "", caseless: Bool = false, now: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) },
         count: @escaping (Int64) -> Int64 = { $0 + 1 }, allowed: @escaping () -> Bool = { true },
         around: @escaping (String, () throws -> Void) throws -> Void = { _, f in try f() }) {
        self.me = me; self.meName = meName; self.folder = folder; self.key = key; self.indexFile = indexFile; self.mode = mode
        self.removes = removes; self.patterns = patterns; self.caseless = caseless; self.now = now; self.count = count
        self.allowed = allowed; self.around = around
        ignore = SyncIgnore(patterns)
    }

    private func publish() {
        let s = Status(files: liveFiles, bytes: liveBytes, skipped: skipped.count, conflicts: copies, scanning: scanning, error: error)
        if s != status { status = s }
    }

    // ---- the index ----
    private func put(_ e: SyncEntry) {
        drop(e.p)
        index[e.p] = e
        if e.live {
            liveFiles += 1; liveBytes += e.s
            if SyncRules.isConflictCopy(e.p) { copies += 1 }
            if caseless { lower[e.p.lowercased()] = e.p }
        }
        dirty = true
    }

    private func drop(_ p: String) {
        guard let o = index[p] else { return }
        if o.live {
            liveFiles -= 1; liveBytes -= o.s
            if SyncRules.isConflictCopy(p) { copies -= 1 }
            if caseless, lower[p.lowercased()] == p { lower[p.lowercased()] = nil }
        }
        index[p] = nil
        dirty = true
    }

    func get(_ p: String) -> SyncEntry? { index[p] }

    // Opens the folder. False: error says why (gone: the folder isn't there any more or is another one).
    func start() -> Bool {
        if started { return true }
        stopping = false
        error = ""
        if !allowed() { return fail(Self.access) }
        clear()
        complete = false
        let was = load()
        if was != nil, index.values.contains(where: { $0.live }), readHere() != mark { return fail(Self.gone) }
        if !SyncDisk.makeDirs(own) { return fail(Self.access) }
        if mark.isEmpty || readHere() != mark {
            mark = Proto.randomHex(8)
            do { try SyncDisk.write(here, mark) } catch { return fail(Self.access) }
        }
        recover()
        for n in ((try? SyncDisk.list(own)) ?? nil) ?? [] where n.hasPrefix("dl-") { SyncDisk.remove(own + "/" + n) }
        pruneTrash()
        if let w = was { changedRules(w) }
        epoch = Proto.randomHex(8)
        seq = 0
        started = true
        dirty = true
        publish()
        return true
    }

    private func clear() {
        index = [:]; lower = [:]; disk = [:]; skipped = []; pending = [:]; theirM = [:]; seqOf = [:]
        liveFiles = 0; liveBytes = 0; copies = 0
    }

    private func fail(_ why: String) -> Bool { error = why; publish(); return false }

    // Closed: what is known is written.
    func stop() {
        stopping = true
        if started { save() }
        started = false
        scanning = false
        publish()
    }

    // The folder was gone and the person goes on: a new start, as with a new folder (nothing is deleted
    // anywhere: what the computers have comes, what is here goes).
    func startOver() { SyncDisk.remove(indexFile); error = ""; mark = ""; started = false }

    private func readHere() -> String { (SyncDisk.read(here) ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
    private func healthy() -> Bool {
        if !allowed() { error = Self.access; return false }
        if readHere() != mark { error = Self.gone; return false }
        if error == Self.access || error == Self.gone { error = "" }
        return true
    }

    private struct Was { let mode: SyncMode; let patterns: String }
    private func load() -> Was? {
        mark = ""
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: indexFile)) else { return nil }
        let obj = { (d: Data) in (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] }
        let lines = data.split(separator: UInt8(ascii: "\n"))
        guard let first = lines.first, let o = obj(first), SyncRules.int(o["v"]) == 1, o["folder"] as? String == key else { return nil } // another folder: start over
        var n: Int64 = 0
        for l in lines.dropFirst() {
            let ok: Bool = SyncDisk.pooled {
                guard let e = obj(l) else { return false }
                if let s = SyncEntry.stored(e) { put(s); n += 1 }
                return true
            }
            if !ok { clear(); return nil } // cut short
        }
        guard n == SyncRules.int(o["n"]) else { clear(); return nil }
        mark = (o["here"] as? String) ?? ""
        return Was(mode: SyncMode(rawValue: (o["mode"] as? String) ?? "") ?? .both, patterns: (o["ignore"] as? String) ?? "")
    }

    // One line per entry; a new file, then renamed over the old one.
    func save() {
        if !dirty { return }
        do {
            _ = SyncDisk.makeDirs((indexFile as NSString).deletingLastPathComponent)
            var out = Data()
            let head: [String: Any] = ["v": 1, "folder": key, "here": mark, "mode": mode.rawValue, "ignore": patterns, "n": index.count]
            out.append(try JSONSerialization.data(withJSONObject: head))
            out.append(UInt8(ascii: "\n"))
            for e in index.values {
                out.append(try SyncDisk.pooled { try JSONSerialization.data(withJSONObject: e.stored()) })
                out.append(UInt8(ascii: "\n"))
            }
            let tmp = indexFile + ".tmp"
            try out.write(to: URL(fileURLWithPath: tmp))
            _ = SyncDisk.flush(tmp)
            if rename(tmp, indexFile) != 0 { throw SyncError.os("index") }
            dirty = false
        } catch { self.error = "\(error)" }
    }

    // The direction or the patterns changed since the index was written.
    private func changedRules(_ was: Was) {
        let old = SyncIgnore(was.patterns)
        let changed = was.patterns != patterns
        for e in Array(index.values) {
            // Left out until now: whatever happened to it meanwhile wasn't a deletion.
            if changed, !e.d, old.matches(e.p), !left(e.p), missing(e.p) { put(e.with { $0.x = true; $0.u = false }) }
            if was.mode == mode { continue }
            guard let c = index[e.p] else { continue }
            if mode == .receive { if c.x { drop(c.p) } } // comes back, as everything the computer has
            else if c.u && !c.x { put(bumped(c)) } // a change here nobody was told: now they are
        }
        if mode == .receive, changed { for e in Array(index.values) where e.x && old.matches(e.p) { drop(e.p) } }
    }

    private func bump(_ v: [String: Int64]) -> [String: Int64] { var o = v; o[me] = count(v[me] ?? 0); return o }
    private func bumped(_ e: SyncEntry) -> SyncEntry { e.with { $0.v = bump(e.v); $0.by = me; $0.u = false; $0.x = false } }
    private func left(_ rel: String) -> Bool { ignore.matches(rel) }

    // ---- files ----
    func file(_ rel: String) -> String { folder + "/" + (disk[rel] ?? rel) }
    private func same(_ a: SyncDisk.Stat, _ e: SyncEntry) -> Bool { a.size == e.s && a.m == e.m }

    // Not there itself, but iCloud's stand-in for it is: the file exists, elsewhere.
    private func inCloud(_ path: String) -> Bool {
        SyncDisk.exists((path as NSString).deletingLastPathComponent + "/." + SyncPath.name(path) + ".icloud")
    }

    // Really not there (not: couldn't look).
    private func missing(_ rel: String) -> Bool {
        let f = file(rel)
        do { return try SyncDisk.stat(f) == nil && !inCloud(f) } catch { return false }
    }

    // Every part of rel is a folder or file of its own, not a link that leads somewhere else.
    private func within(_ rel: String) -> Bool {
        var at = folder
        for part in SyncPath.parts(disk[rel] ?? rel) {
            at += "/" + part
            do {
                guard let a = try SyncDisk.stat(at) else { return true }
                if a.kind == .link { return false }
            } catch { return false }
        }
        return true
    }

    private func hash(_ f: String) throws -> String { try SyncDisk.hash(f, stop: { self.stopping }) }

    private enum Look { case ok, busy, odd }

    // What is at rel now, taken into the index. busy: still being written, look again later.
    private func look(_ rel: String, _ f: String, _ a: SyncDisk.Stat, _ changed: Changes) -> Look {
        if a.kind != .file { return .odd }
        let L = index[rel]
        if let l = L, l.live, same(a, l) { return .ok }
        if a.cloudOnly || abs(now() - a.m) < Self.settleMs { return .busy }
        let h: String
        do {
            h = try hash(f)
            guard let b = try SyncDisk.stat(f), b.size == a.size, b.m == a.m else { return .busy } // written meanwhile
        } catch { return .busy }
        if let l = L, !l.d, l.h == h { put(l.with { $0.s = a.size; $0.m = a.m; $0.x = false }); return .ok } // touched, or back as it was
        let e = SyncEntry(p: rel, s: a.size, m: a.m, h: h, d: false, v: L?.v ?? [:], by: me, u: true)
        if mode == .receive { put(e); return .ok } // stays here
        let t = theirM[rel] ?? 0
        let out = bumped(e).with { $0.pm = mode == .send && t >= a.m ? t + 1 : 0 }
        put(out)
        changed.add(out)
        return .ok
    }

    // A file of the index that isn't there any more.
    private func wentAway(_ L: SyncEntry, _ changed: Changes) {
        if mode == .receive || (mode == .send && !removes) { return put(L.with { $0.x = true; $0.u = false }) }
        let e = SyncEntry(p: L.p, s: 0, m: now(), h: "", d: true, v: bump(L.v), by: me)
        put(e)
        changed.add(e)
        freed(L.p)
    }

    private func freed(_ rel: String) {
        if !caseless || skipped.isEmpty { return }
        let l = rel.lowercased()
        let back = skipped.filter { $0 != rel && $0.lowercased() == l }
        if !back.isEmpty { skipped.subtract(back); wantAll = true }
    }

    // The path the index knows a file on disk by.
    private func relOf(_ relDisk: String) -> String {
        let rel = SyncRules.nfc(relDisk)
        if !caseless || index[rel]?.live == true { return rel }
        guard let other = lower[rel.lowercased()] else { return rel }
        // Only the folder's name changed its case: the same file. The file's own name: a rename.
        return SyncPath.name(other) == SyncPath.name(rel) ? other : rel
    }

    // Where a path on disk is in the folder; nil: not in it.
    private func relDisk(_ path: String) -> String? { SyncPath.starts(path, folder + "/") ? SyncPath.drop(path, folder + "/") : nil }

    // ---- scanning: what changed here ----
    // Size and time first; only a file that differs from the index is read. only: just these folders (an
    // event named them) and folders new in them; nil: the whole folder (a computer connected, Sync now).
    // Whatever is left out of a part of it is never taken for deleted. True when something was still being
    // written (busyDirs): scan those again in a while.
    @discardableResult
    func scan(_ only: [String]? = nil) -> Bool {
        if !started || !healthy() { publish(); return false }
        let whole = only == nil || !complete // the first time all of it
        var at: [(dir: String, rel: String)] = []
        if whole { at = [(folder, "")] } else {
            for d in only! {
                if d == folder { if !at.contains(where: { $0.rel.isEmpty }) { at.append((folder, "")) }; continue }
                guard let rel = relDisk(d), !at.contains(where: { $0.rel == rel }), !SyncPath.parts(rel).contains(where: { $0 == ".." || SyncRules.ignored($0) }),
                      !ignore.matches(rel, dir: true), within(rel) else { continue }
                at.append((d, rel))
            }
        }
        if at.isEmpty { return false }
        let known = whole ? Set<String>() : Set(dirs)
        busyDirs = []
        scanning = true
        if error != Self.full { error = "" }
        publish()
        let changed = Changes()
        var busy = Set<String>()
        defer { scanning = false; tell(changed.list) }

        struct Found { let rel: String, relDisk: String, f: String; let a: SyncDisk.Stat }
        var walked = Set<String>() // the folders read, as the index may name them
        var listed = Set<String>()
        var unread: [String] = []
        var seenDirs: [String] = []
        var files: [Found] = []
        var partial = false
        func walk(_ dir: String, _ relDir: String, _ depth: Int) {
            if depth > SyncRules.maxDepth || partial || !walked.insert(dirKey(SyncRules.nfc(relDir))).inserted { return }
            seenDirs.append(dir)
            var subs: [(String, String)] = []
            do {
                guard let names = try SyncDisk.list(dir) else {
                    if relDir.isEmpty { partial = true } // (another: gone, its files with it)
                    return
                }
                for name in names {
                    if stopping { partial = true; return }
                    if let real = SyncRules.placeholder(name) { unread.append(SyncRules.nfc(SyncPath.join(relDir, real))); continue }
                    if SyncRules.ignored(name) { continue }
                    let f = dir + "/" + name, rd = SyncPath.join(relDir, name), rel = SyncRules.nfc(rd)
                    let a: SyncDisk.Stat
                    do { guard let s = try SyncDisk.stat(f) else { continue }; a = s } catch { unread.append(rel); continue }
                    if a.kind == .dir {
                        listed.insert(dirKey(rel))
                        if a.cloudOnly { unread.append(rel) }
                        else if !ignore.matches(rel, dir: true), !known.contains(f) { subs.append((f, rd)) }
                    } else if a.kind == .file {
                        if files.count >= SyncRules.maxFiles { partial = true; error = Self.many; return }
                        files.append(Found(rel: relOf(rd), relDisk: rd, f: f, a: a))
                    }
                }
            } catch { unread.append(SyncRules.nfc(relDir)) }
            for (f, r) in subs { walk(f, r, depth + 1) }
        }
        for (d, rel) in at { walk(d, rel, rel.isEmpty ? 1 : SyncPath.depth(rel) + 2) }
        if unread.contains("") { partial = true }
        let seen = Set(files.map { $0.rel })
        // Deletions first: the others then see a name whose case changed as gone, then new.
        if !partial && healthy() {
            var seenLower: Set<String>? // whether a file seen on disk has this path in another case
            for L in Array(index.values) {
                if !L.live || seen.contains(L.p) || pending[L.p] != nil || (!whole && !covered(L.p, walked, listed)) || left(L.p) { continue }
                if unread.contains(where: { L.p == $0 || SyncPath.starts(L.p, $0 + "/") }) { continue }
                var there = false
                if caseless && !files.isEmpty {
                    if seenLower == nil { seenLower = Set(seen.map { $0.lowercased() }) }
                    there = seenLower!.contains(L.p.lowercased())
                }
                if !there && !missing(L.p) { continue }
                wentAway(L, changed)
            }
        }
        for x in files {
            if stopping { break }
            if SyncRules.cleanRel(x.rel) == nil || left(x.rel) || pending[x.rel] != nil { continue }
            disk[x.rel] = SyncPath.same(x.rel, x.relDisk) ? nil : x.relDisk
            if look(x.rel, x.f, x.a, changed) == .busy, !x.a.cloudOnly { busy.insert((x.f as NSString).deletingLastPathComponent) }
        }
        if whole { dirs = seenDirs }
        else { let new = seenDirs.filter { !known.contains($0) }; if !new.isEmpty { dirs += new } }
        busyDirs = busy
        if !stopping && (!partial || error == Self.many) { complete = true }
        return !busy.isEmpty && !stopping
    }

    // f is as the index has it: an event about it (this engine's own work, mostly) means nothing to do.
    func unchanged(_ f: String) -> Bool {
        guard let rd = relDisk(f) else { return false }
        let L = index[relOf(rd)]
        do {
            guard let a = try SyncDisk.stat(f) else { return L?.live != true && !dirs.contains(f) }
            guard let l = L else { return false }
            return a.kind == .file && l.live && same(a, l)
        } catch { return false }
    }

    private func dirKey(_ rel: String) -> String { caseless ? rel.lowercased() : rel }

    // Whether a scan of these folders can tell that rel went: its own folder was read, or a folder above it
    // was and no longer has the next one on the way. (missing() still looks at the file itself first.)
    private func covered(_ rel: String, _ walked: Set<String>, _ listed: Set<String>) -> Bool {
        var d = SyncPath.parent(dirKey(rel))
        if walked.contains(d) { return true }
        while !d.isEmpty {
            let up = SyncPath.parent(d)
            if walked.contains(up) { return !listed.contains(d) }
            d = up
        }
        return false
    }

    private func tell(_ changed: [SyncEntry], _ from: Echo? = nil) {
        if dirty { onSave() }
        if !changed.isEmpty && mode != .receive {
            let n = seq
            for e in changed { seq += 1; seqOf[e.p] = seq }
            echo = from
            onChanged(changed, Range(e: epoch, from: n, to: seq))
            echo = nil
        }
        publish()
    }

    // ---- for a computer that connects ----
    func cursor() -> (String, Int64) { (epoch, seq) }
    private func shown(_ e: SyncEntry) -> Bool { mode != .receive && !e.u && !e.x && !skipped.contains(e.p) && !left(e.p) }
    func entries(_ since: Int64 = -1) -> [SyncEntry] {
        let l = index.values.filter { shown($0) && (since < 0 || (seqOf[$0.p] ?? 0) > since) }
        return l.filter { $0.d } + l.filter { !$0.d }
    }

    // ---- merging: what a computer has ----
    private var merging: AnyObject? // the link whose entries these are
    func merge(_ remote: [SyncEntry], _ peerName: String = "", from: AnyObject? = nil) -> Merged {
        if remote.isEmpty { return Merged(pulls: [], deferred: !started || !complete) }
        if !started || !complete || !healthy() { publish(); return Merged(pulls: [], deferred: true) }
        merging = from
        var pulls: [Pull] = []
        let changed = Changes()
        var deferred = false
        for R in caseless ? remote.filter({ $0.d }) + remote.filter({ !$0.d }) : remote {
            if stopping { deferred = true; break }
            do { if try !one(R, &pulls, changed) { deferred = true } } catch {
                self.error = "\(error)"
                deferred = true
            }
        }
        merging = nil
        var paths = Set<String>()
        if !changed.list.isEmpty {
            let told = Dictionary(remote.map { ($0.p, $0.v) }, uniquingKeysWith: { $1 })
            for e in changed.list where told[e.p] == e.v { paths.insert(e.p) }
        }
        tell(changed.list, Echo(from: from, paths: paths))
        return Merged(pulls: pulls, deferred: deferred)
    }

    // False: left for later.
    private func one(_ R: SyncEntry, _ pulls: inout [Pull], _ changed: Changes) throws -> Bool {
        let p = R.p
        if left(p) { return true }
        if !SyncRules.holdable(p) { if !R.d { skipped.insert(p) }; return true }
        if let l = index[p] {
            let c = SyncRules.cmp(R.v, l.v)
            if (c == .eq || c == .lt) && !(l.x && mode == .both) { return true }
        }
        // What is here first, so that a change made a moment ago counts.
        if pending[p] == nil {
            let f = file(p)
            if let a = try SyncDisk.stat(f) {
                if index[p]?.live != true, caseless, let o = lower[p.lowercased()], o != p, !R.d { skipped.insert(p); return true } // the same name in another case is here
                switch look(p, f, a, changed) {
                case .busy: return mode == .send // nothing comes in anyway
                case .odd: if !R.d { skipped.insert(p) }; return true
                case .ok: break
                }
            } else if inCloud(f) { return mode == .send } // here, but not its bytes
            else if let l = index[p], l.live { wentAway(l, changed) }
        }
        let L = index[p]
        if !R.d { theirM[p] = R.m }
        switch mode {
        case .send: send(R, L, changed)
        case .receive: try receive(R, L, &pulls)
        case .both: try both(R, L, &pulls, changed)
        }
        return true
    }

    // As shared/drive.js _merge.
    private func both(_ R: SyncEntry, _ L: SyncEntry?, _ pulls: inout [Pull], _ changed: Changes) throws {
        func set(_ e: SyncEntry) { put(e); changed.add(e) }
        guard let L = L else { if R.d { set(R) } else { pulls.append(pull(R, R.v)) }; return }
        let both = SyncRules.merge(L.v, R.v)
        if L.x { if R.d { set(R.with { $0.v = both }) } else { pulls.append(pull(R, both)) }; return } // not here, nobody was told: it comes back
        switch SyncRules.cmp(R.v, L.v) {
        case .eq, .lt: return
        case .gt:
            if R.d { if !L.d { try toTrash(R.p) }; set(R) }
            else if !L.d && L.h == R.h { set(R.with { $0.s = L.s; $0.m = L.m }) }
            else { pulls.append(pull(R, R.v)) }
        case .cc: // a conflict: both changed it
            if R.d && L.d { set(L.with { $0.v = both }) }
            else if R.d { set(L.with { $0.v = bump(both); $0.by = me }) } // deleted there, edited here: the edit stays, and now it's newer
            else if L.d { pulls.append(pull(R, both)) } // deleted here, edited there: theirs comes back
            else if L.h == R.h { set(L.with { $0.v = both }) }
            else if SyncRules.wins(R.m, R.by, L.told, L.by) { try keepAsConflict(R.p, changed); pulls.append(pull(R, both)) }
            // ours wins: the other device keeps its copy as the conflict and takes ours
        }
    }

    // This device to computer only: nothing of theirs changes a file here.
    private func send(_ R: SyncEntry, _ L: SyncEntry?, _ changed: Changes) {
        guard let L = L, !L.x else { return }
        let c = SyncRules.cmp(R.v, L.v)
        if c == .eq || c == .lt { return }
        let both = SyncRules.merge(L.v, R.v)
        if R.d && L.d { put(L.with { $0.v = both }) }
        // Removed there: it stays here, and isn't sent back until it changes (or the folder goes both ways).
        else if R.d && c == .gt { put(L.with { $0.v = both; $0.u = true }) }
        else if R.d { let e = bumped(L.with { $0.v = both }); put(e); changed.add(e) } // removed there, edited here: the edit goes
        else if L.d { return } // removed here, edited there: theirs stays there
        else if L.h == R.h { put(L.with { $0.v = both; $0.u = false; $0.pm = 0 }) }
        else if c == .gt || L.u { return } // edited there: stays there
        // Both edited, and theirs would win: ours is told as the later one, so the computer keeps its
        // own as the conflict copy and takes ours.
        else if SyncRules.wins(R.m, R.by, L.told, L.by) { let e = L.with { $0.pm = R.m + 1 }; put(e); changed.add(e) }
    }

    // Computer to this device only: nothing here is told, and what was changed here is kept beside theirs.
    private func receive(_ R: SyncEntry, _ L: SyncEntry?, _ pulls: inout [Pull]) throws {
        guard let L = L else { if R.d { put(R) } else { pulls.append(pull(R, R.v)) }; return }
        let c = SyncRules.cmp(R.v, L.v)
        if c == .eq || c == .lt { return }
        let both = SyncRules.merge(L.v, R.v)
        if R.d && !L.live { put(R.with { $0.v = both }) }
        else if R.d {
            if removes && !L.u && c == .gt { try toTrash(R.p); put(R) } else { put(L.with { $0.v = both; $0.u = true }) } // kept here
        }
        else if !L.live { pulls.append(pull(R, both)) }
        else if L.h == R.h { put(L.with { $0.v = both; $0.u = false }) }
        else if L.u || c == .cc {
            if !L.u && !SyncRules.wins(R.m, R.by, L.m, L.by) { return } // two computers disagree: the winner is here
            try keepAsConflict(R.p, nil)
            pulls.append(pull(R, both))
        }
        else { pulls.append(pull(R, both)) }
    }

    private func pull(_ R: SyncEntry, _ v: [String: Int64]) -> Pull {
        pending[R.p, default: 0] += 1
        return Pull(p: R.p, h: R.h, s: R.s, m: R.m, v: v, by: R.by, from: merging, echo: v == R.v)
    }

    // A download that won't come: the file may be looked at again.
    func release(_ x: Pull) {
        let n = (pending[x.p] ?? 0) - 1
        pending[x.p] = n > 0 ? n : nil
    }

    // ---- the trash ----
    private var trashN = 0
    private func trashPlace(_ rel: String) -> String { trashN += 1; return "\(trash)/\(now())-\(trashN)-\(Proto.randomHex(2))/\(rel)" }

    private func moveToTrash(_ rel: String, _ to: String) throws {
        if !SyncDisk.makeDirs((to as NSString).deletingLastPathComponent) { throw SyncError("no trash") }
        try SyncDisk.move(file(rel), to)
    }

    private func toTrash(_ rel: String) throws {
        if !within(rel) { return }
        let f = file(rel)
        if try SyncDisk.stat(f) == nil { return }
        try around(f) { try moveToTrash(rel, trashPlace(rel)) }
        freed(rel)
        prune((f as NSString).deletingLastPathComponent)
    }

    // Folders a deletion emptied go too (never the synced folder itself).
    private func prune(_ from: String) {
        var d = from
        while SyncPath.starts(d, folder + "/") {
            guard let left = (try? SyncDisk.list(d)) ?? nil, !left.contains(where: { $0 != ".DS_Store" }) else { return }
            if !left.isEmpty { SyncDisk.remove(d + "/.DS_Store") }
            if rmdir(d) != 0 { return }
            d = (d as NSString).deletingLastPathComponent
        }
    }

    private func filesIn(_ dir: String, _ rel: String = "") -> [(String, SyncDisk.Stat)] {
        var out: [(String, SyncDisk.Stat)] = []
        for n in ((try? SyncDisk.list(dir)) ?? nil) ?? [] {
            guard let a = (try? SyncDisk.stat(dir + "/" + n)) ?? nil else { continue }
            if a.kind == .dir { out += filesIn(dir + "/" + n, SyncPath.join(rel, n)) } else if a.kind == .file { out.append((SyncPath.join(rel, n), a)) }
        }
        return out
    }
    private func boxTime(_ box: String) -> (Int64, Int) {
        let p = box.split(separator: "-")
        return (p.first.flatMap { Int64($0) } ?? 0, p.count > 1 ? Int(p[1]) ?? 0 : 0)
    }

    // Newest first.
    func trashed() -> [Trashed] {
        (((try? SyncDisk.list(trash)) ?? nil) ?? []).sorted { boxTime($0) > boxTime($1) }.flatMap { box in
            filesIn(trash + "/" + box).map { Trashed(path: "\(trash)/\(box)/\($0.0)", rel: $0.0, at: boxTime(box).0, size: $0.1.size) }
        }
    }

    // Back where it was; beside what is there now under another name.
    func restore(_ t: Trashed) -> Bool {
        if !healthy() || !SyncDisk.isFile(t.path) { return false }
        let (stem, ext) = SyncPath.stem(SyncPath.name(t.rel))
        let dir = SyncPath.parent(t.rel).isEmpty ? folder : folder + "/" + SyncPath.parent(t.rel)
        var to = folder + "/" + t.rel
        var i = 1
        while SyncDisk.exists(to) { to = "\(dir)/\(stem) (restored\(i > 1 ? " \(i)" : ""))\(ext)"; i += 1 }
        do {
            _ = SyncDisk.makeDirs(dir)
            try SyncDisk.move(t.path, to)
        } catch { return false }
        // Newer than what replaced it: a file taken back is a change made here now.
        SyncDisk.setTime(to, now() - Self.settleMs)
        let box = trash + "/" + (SyncPath.parts(SyncPath.drop(t.path, trash + "/")).first ?? "")
        if box != trash + "/", filesIn(box).isEmpty { SyncDisk.remove(box) }
        return true
    }

    func emptyTrash() { SyncDisk.remove(trash) }
    private func pruneTrash() {
        for b in ((try? SyncDisk.list(trash)) ?? nil) ?? [] {
            let at = boxTime(b).0
            if at > 0, now() - at > Self.trashMs { SyncDisk.remove(trash + "/" + b) }
        }
    }

    private func keepAsConflict(_ rel: String, _ changed: Changes?) throws {
        if !within(rel) { throw SyncError("a link") }
        var name = SyncRules.conflictName(rel, meName(), now())
        var i = 2
        while SyncDisk.exists(folder + "/" + name) { name = SyncRules.conflictName(rel, "\(meName()) \(i)", now()); i += 1 }
        let L = index[rel]
        let to = folder + "/" + name, f = file(rel)
        if !SyncDisk.makeDirs((to as NSString).deletingLastPathComponent) { throw SyncError("no folder") }
        try around(f) { try SyncDisk.move(f, to) }
        // A new file here: the others hear of it now (a folder that only receives keeps it to itself).
        guard let a = try SyncDisk.stat(to), let l = L, l.live, same(a, l) else { return }
        let e = SyncEntry(p: SyncRules.nfc(name), s: a.size, m: a.m, h: l.h, d: false, v: [:], by: me, u: true)
        if let c = changed { let b = bumped(e); put(b); c.add(b) } else { put(e) }
    }

    // ---- downloads ----
    func tempFile() -> String { own + "/dl-" + Proto.randomHex(8) }

    // A download finished at tmp (its bytes on the disk): checked and put in place, or thrown away.
    func adopt(_ x: Pull, _ tmp: String) -> Placed {
        defer { release(x); SyncDisk.remove(tmp); publish() } // (moved away when it was placed)
        do { return try place(x, tmp) } catch {
            self.error = "\(error)"
            return .retry
        }
    }

    private func place(_ x: Pull, _ tmp: String) throws -> Placed {
        if !started || stopping || !healthy() { return .retry }
        if try hash(tmp) != x.h { return .retry }
        let L = index[x.p]
        if let l = L {
            let c = SyncRules.cmp(x.v, l.v)
            if c == .lt || (c == .eq && !l.x) { return .ok } // something as new came in meanwhile
            if c == .cc { return .retry } // changed here meanwhile: merged again
        }
        if !within(x.p) { skipped.insert(x.p); return .skipped }
        let f = file(x.p)
        // A file there that isn't the one the index knows: written here and not looked at yet.
        let known = { (st: SyncDisk.Stat?) -> Bool in
            guard let s = st else { return !self.inCloud(f) }
            guard let l = L else { return false }
            return l.live && !l.u && s.kind == .file && self.same(s, l)
        }
        if !known(try SyncDisk.stat(f)) { return .retry }
        if clash(x.p, f) { skipped.insert(x.p); return .skipped }
        if !SyncDisk.makeDirs((f as NSString).deletingLastPathComponent) { return .retry }
        if x.m > 0 { SyncDisk.setTime(tmp, x.m) }
        var ours = true
        try around(f) {
            // Looked at again: an app with the file open may have saved it when it was asked to let go.
            let st = try SyncDisk.stat(f)
            if !known(st) { ours = false; return }
            var old = ""
            if st != nil {
                old = trashPlace(x.p)
                let j: [String: Any] = ["at": SyncPath.drop(f, folder + "/"), "old": SyncPath.drop(old, folder + "/")]
                try SyncDisk.write(journal, String(decoding: try JSONSerialization.data(withJSONObject: j), as: UTF8.self))
                do { try moveToTrash(x.p, old) } catch { SyncDisk.remove(journal); throw error }
            }
            defer { if st != nil { SyncDisk.remove(journal) } }
            do { try SyncDisk.move(tmp, f) } catch {
                if !old.isEmpty, !SyncDisk.exists(f) { try SyncDisk.move(old, f) } // back as it was
                throw error
            }
        }
        if !ours { return .retry }
        guard let a = try SyncDisk.stat(f) else { return .retry }
        skipped.remove(x.p)
        let e = SyncEntry(p: x.p, s: a.size, m: a.m, h: x.h, d: false, v: x.v, by: x.by)
        put(e)
        tell([e], x.echo ? Echo(from: x.from, paths: [e.p]) : nil) // passed on: a computer that only this device meets gets it from here
        return .ok
    }

    // The iPhone stopped between moving the old file away and putting the new one there: the old one back.
    private func recover() {
        if let s = SyncDisk.read(journal), let o = (try? JSONSerialization.jsonObject(with: Data(s.utf8))) as? [String: Any],
           let at = o["at"] as? String, let old = o["old"] as? String, !at.isEmpty,
           !(SyncPath.parts(at) + SyncPath.parts(old)).contains(".."), SyncPath.starts(old, SyncRules.tmpDir + "/trash/"),
           SyncDisk.isFile(folder + "/" + old), !SyncDisk.exists(folder + "/" + at) {
            _ = SyncDisk.makeDirs(((folder + "/" + at) as NSString).deletingLastPathComponent)
            do { try SyncDisk.move(folder + "/" + old, folder + "/" + at) } catch { return }
        }
        SyncDisk.remove(journal)
    }

    // The storage has this name in another case already.
    private func clash(_ rel: String, _ f: String) -> Bool {
        if !caseless { return false }
        let base = SyncPath.name(f), want = SyncPath.name(rel)
        let l = SyncRules.nfc(base).lowercased()
        return (((try? SyncDisk.list((f as NSString).deletingLastPathComponent)) ?? nil) ?? []).contains { !SyncPath.same($0, base) && SyncRules.nfc($0) != want && SyncRules.nfc($0).lowercased() == l }
    }

    // ---- serving a computer ----
    // The file at rel when it's still the version with hash h, else nil.
    func open(_ rel: String, _ h: String) -> String? {
        guard started, allowed(), let p = SyncRules.cleanRel(rel), let L = index[p], shown(L), !L.d, L.h == h, within(p) else { return nil }
        let f = file(p)
        guard let a = (try? SyncDisk.stat(f)) ?? nil, a.kind == .file, !a.cloudOnly, same(a, L) else { return nil }
        return f
    }

    func room(_ size: Int64) -> Bool {
        let free = SyncDisk.free(folder)
        let ok = free == 0 || free > size + 64 * 1024 * 1024
        if !ok { error = Self.full } else if error == Self.full { error = "" }
        publish()
        return ok
    }

    // Copies kept beside a file both sides changed, newest first (paths in the folder).
    func conflicts() -> [String] { index.values.filter { $0.live && SyncRules.isConflictCopy($0.p) }.sorted { $0.m > $1.m }.map { $0.p } }
}
