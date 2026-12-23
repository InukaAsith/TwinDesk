// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The iPhone's Drive engine and link, as Android's SyncEngineTest, SyncVectorsTest and SyncJsTest.
// drive-tests engine | cost | link1 | link2 (run.sh)
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
signal(SIGPIPE, SIG_IGN)

// ---- the engine on its own ----
final class Rig {
    let root = newDir("e-")
    var folder: String { root + "/Drive" }
    var index: String { root + "/i" }
    var clock = clockMs() + 60000
    var told: [SyncEntry] = []
    var allowed = true
    func engine(_ mode: SyncMode = .both, removes: Bool = true, patterns: String = "", key: String = "k", count: @escaping (Int64) -> Int64 = { $0 + 1 },
                around: @escaping (String, () throws -> Void) throws -> Void = { _, f in try f() }) -> SyncEngine {
        let e = SyncEngine(me: "me", meName: { "Phone" }, folder: folder, key: key, indexFile: index, mode: mode, removes: removes, patterns: patterns, caseless: caselessDisk,
                           now: { self.clock }, count: count, allowed: { self.allowed }, around: around)
        e.onChanged = { l, _ in self.told += l }
        return e
    }
    func open(_ mode: SyncMode = .both, removes: Bool = true, patterns: String = "") throws -> SyncEngine {
        let e = engine(mode, removes: removes, patterns: patterns)
        try check(e.start(), e.error)
        e.scan()
        return e
    }
    func write(_ rel: String, _ t: String, _ ago: Int64 = 10000) { put(folder + "/" + rel, t, at: clock - ago) }
    func read(_ rel: String) -> String? { text(folder + "/" + rel) }
    func rm(_ rel: String) { SyncDisk.remove(folder + "/" + rel) }
    func mv(_ a: String, _ b: String) { precondition(rename(a, b) == 0) }
    func theirs(_ p: String, _ t: String?, _ v: [String: Int64], m: Int64? = nil) -> SyncEntry {
        SyncEntry(p: p, s: Int64((t ?? "").utf8.count), m: m ?? clock - 5000, h: t.map(sha) ?? "", d: t == nil, v: v, by: "pc")
    }
    func download(_ e: SyncEngine, _ t: String) -> String { let f = e.tempFile(); put(f, t, at: clock); return f }
    @discardableResult
    func give(_ e: SyncEngine, _ r: SyncEntry, _ t: String?) -> SyncEngine.Placed? {
        guard let p = e.merge([r], "PC").pulls.first else { return nil }
        return e.adopt(p, download(e, t!))
    }
    var names: [String] { tree(folder).keys.sorted() }
}

let engineTests: [(String, () throws -> Void)] = [
    ("a folder that went deletes nothing", {
        let r = Rig(), e = r.engine()
        try check(e.start())
        r.write("a.txt", "a"); r.write("d/b.txt", "b"); e.scan()
        try equal(2, r.told.count); r.told = []
        r.mv(r.folder, r.root + "/away"); e.scan()
        try check(r.told.isEmpty && e.error == SyncEngine.gone)
        try FileManager.default.createDirectory(atPath: r.folder + "/.twindesk", withIntermediateDirectories: true) // made again, empty: another folder
        e.scan()
        try check(r.told.isEmpty && e.error == SyncEngine.gone)
        try check(e.merge([r.theirs("a.txt", nil, ["me": 1, "pc": 1])]).deferred)
        e.stop()
        let e2 = r.engine()
        try check(!e2.start() && e2.error == SyncEngine.gone)
        SyncDisk.remove(r.folder); r.mv(r.root + "/away", r.folder)
        let e3 = try r.open()
        try check(r.told.isEmpty && e3.error.isEmpty && e3.status.files == 2)
    }),
    ("starting over deletes nothing", {
        let r = Rig()
        try r.open().stop(); r.write("a.txt", "a")
        let e = try r.open(); e.stop(); r.told = []
        SyncDisk.remove(r.folder)
        let e2 = r.engine()
        try check(!e2.start())
        e2.startOver()
        try check(e2.start()); e2.scan()
        try check(r.told.isEmpty)
        try equal(1, e2.merge([r.theirs("a.txt", "a", ["me": 1])]).pulls.count)
    }),
    ("an app folder that iOS moved is the same folder", {
        let r = Rig()
        let e = try r.open(); r.write("a.txt", "a"); e.scan(); e.stop(); r.told = []
        r.mv(r.folder, r.root + "/Moved")
        let e2 = SyncEngine(me: "me", meName: { "Phone" }, folder: r.root + "/Moved", key: "k", indexFile: r.index, now: { r.clock })
        e2.onChanged = { l, _ in r.told += l }
        try check(e2.start()); e2.scan()
        try check(r.told.isEmpty && e2.status.files == 1 && e2.get("a.txt")?.v == ["me": 1])
    }),
    ("access taken away deletes nothing", {
        let r = Rig(), e = try r.open()
        r.write("a.txt", "a"); e.scan(); r.told = []
        r.allowed = false; r.rm("a.txt"); e.scan()
        try check(r.told.isEmpty && e.error == SyncEngine.access)
        try check(e.merge([r.theirs("a.txt", "new", ["me": 1, "pc": 1])]).deferred)
        r.allowed = true; r.write("a.txt", "a"); e.scan()
        try check(!r.told.contains { $0.d })
    }),
    ("a folder that can’t be read deletes nothing", {
        if getuid() == 0 { print("    (as root every folder can be read: not checked)"); return }
        let r = Rig(), e = try r.open()
        r.write("d/a.txt", "a"); r.write("b.txt", "b"); e.scan(); r.told = []
        chmod(r.folder + "/d", 0); defer { chmod(r.folder + "/d", 0o755) }
        r.rm("b.txt"); e.scan()
        if ((try? SyncDisk.list(r.folder + "/d")) ?? nil) != nil { return } // this disk has no permissions
        try equal(["b.txt"], r.told.map { $0.p })
    }),
    ("a file that is only in iCloud isn’t deleted", {
        let r = Rig(), e = try r.open()
        r.write("d/a.txt", "a"); r.write("b.txt", "b"); e.scan(); r.told = []
        r.mv(r.folder + "/d/a.txt", r.folder + "/d/.a.txt.icloud"); r.mv(r.folder + "/b.txt", r.folder + "/.b.txt.icloud")
        e.scan(); e.scan([r.folder + "/d"])
        try check(r.told.isEmpty)
        let m = e.merge([r.theirs("b.txt", "new", ["me": 1, "pc": 1])])
        try check(m.deferred && m.pulls.isEmpty && r.told.isEmpty)
    }),
    ("a damaged index is a new start", {
        let r = Rig(), e = try r.open()
        r.write("a.txt", "a"); r.write("b.txt", "b"); e.scan(); e.stop(); r.told = []
        let d = try Data(contentsOf: URL(fileURLWithPath: r.index))
        try d.dropLast(40).write(to: URL(fileURLWithPath: r.index))
        r.rm("a.txt")
        _ = try r.open()
        try check(!r.told.contains { $0.d }); try equal(["b.txt"], r.names)
    }),
    ("replaced and deleted files go to the trash", {
        let r = Rig(), e = try r.open()
        r.write("d/a.txt", "one"); e.scan()
        try equal(.ok, r.give(e, r.theirs("d/a.txt", "two", ["me": 1, "pc": 1]), "two"))
        try equal("two", r.read("d/a.txt")); try equal(["one"], e.trashed().map { text($0.path) })
        r.clock += 60000
        r.give(e, r.theirs("d/a.txt", nil, ["me": 1, "pc": 2]), nil)
        try check(r.read("d/a.txt") == nil && !SyncDisk.exists(r.folder + "/d") && SyncDisk.isDir(r.folder))
        try equal(["two", "one"], e.trashed().map { text($0.path) })
        try check(e.restore(e.trashed()[0])); try equal("two", r.read("d/a.txt"))
        r.told = []; r.clock += 60000; e.scan()
        try equal(1, r.told.count); try equal(.gt, SyncRules.cmp(r.told[0].v, ["me": 1, "pc": 2])) // newer than the deletion: it goes back to the others
        r.clock += SyncEngine.trashMs + 1; e.stop()
        try check(try r.open().trashed().isEmpty)
    }),
    ("a change not seen yet is never overwritten", {
        let r = Rig(), e = try r.open()
        r.write("a.txt", "one"); e.scan()
        let p = e.merge([r.theirs("a.txt", "theirs", ["me": 1, "pc": 1])]).pulls[0]
        r.write("a.txt", "written meanwhile", 5000)
        try equal(.retry, e.adopt(p, r.download(e, "theirs"))); try equal("written meanwhile", r.read("a.txt"))
        r.rm("a.txt"); e.scan()
        let q = e.merge([r.theirs("a.txt", "theirs", ["me": 1, "pc": 1])]).pulls[0]
        r.write("a.txt", "new here", 5000)
        try equal(.retry, e.adopt(q, r.download(e, "theirs"))); try equal("new here", r.read("a.txt"))
        r.write("b.txt", "b"); e.scan(); r.write("b.txt", "bb", 100) // being written right now: a deletion waits
        try check(e.merge([r.theirs("b.txt", nil, ["me": 1, "pc": 1])]).deferred); try equal("bb", r.read("b.txt"))
    }),
    ("an app that saves when asked to let go keeps its change", {
        let r = Rig()
        var save = false
        let e = r.engine(around: { f, go in if save { r.write("a.txt", "saved by the app", 3000) }; try go() })
        try check(e.start()); r.write("a.txt", "one"); e.scan()
        save = true
        try equal(.retry, r.give(e, r.theirs("a.txt", "two", ["me": 1, "pc": 1]), "two"))
        try equal("saved by the app", r.read("a.txt")); try check(e.trashed().isEmpty)
        try check(!SyncDisk.exists(r.folder + "/.twindesk/journal"))
    }),
    ("a file whose app doesn’t let go stays", {
        let r = Rig()
        let e = r.engine(around: { _, _ in throw SyncError("busy") })
        try check(e.start()); r.write("a.txt", "one"); r.write("b.txt", "b"); e.scan(); r.told = []
        try equal(.retry, r.give(e, r.theirs("a.txt", "two", ["me": 1, "pc": 1]), "two")); try equal("one", r.read("a.txt"))
        try check(e.merge([r.theirs("b.txt", nil, ["me": 1, "pc": 1])]).deferred); try equal("b", r.read("b.txt"))
        try check(r.told.isEmpty && e.get("b.txt")?.live == true)
    }),
    ("a wrong download is thrown away", {
        let r = Rig(), e = try r.open()
        r.write("a.txt", "one"); e.scan()
        try equal(.retry, r.give(e, r.theirs("a.txt", "two", ["me": 1, "pc": 1]), "tw"))
        try check(r.read("a.txt") == "one" && e.trashed().isEmpty)
        try check(!(try SyncDisk.list(r.folder + "/.twindesk")!).contains { $0.hasPrefix("dl-") })
        e.scan(); try equal(1, e.status.files)
    }),
    ("an iPhone that died while replacing finds the old file", {
        let r = Rig(), e = try r.open()
        r.write("a.txt", "one"); e.scan(); e.stop(); r.told = []
        try FileManager.default.createDirectory(atPath: r.folder + "/.twindesk/trash/1-1-aa", withIntermediateDirectories: true)
        r.mv(r.folder + "/a.txt", r.folder + "/.twindesk/trash/1-1-aa/a.txt")
        try SyncDisk.write(r.folder + "/.twindesk/journal", "{\"at\":\"a.txt\",\"old\":\".twindesk/trash/1-1-aa/a.txt\"}")
        _ = try r.open()
        try check(r.read("a.txt") == "one" && r.told.isEmpty)
    }),
    ("nothing leaves the folder", {
        let r = Rig(), e = try r.open()
        put(r.root + "/out/secret", "s", at: r.clock - 10000)
        for p in ["../x", "a/../../x", "..", "/x", "a//x", "../\u{301}x", "a/../\u{301}x", "..\\x"] { try check(SyncRules.cleanRel(p) == nil, p) }
        try check(e.open("../i", String(repeating: "a", count: 64)) == nil)
        symlink(r.root + "/out", r.folder + "/link"); e.scan()
        try check(r.told.isEmpty)
        try equal(.skipped, r.give(e, r.theirs("link/new", "x", ["pc": 1]), "x"))
        try check(!SyncDisk.exists(r.root + "/out/new") && SyncDisk.exists(r.root + "/out/secret"))
    }),
    ("clutter isn’t synced", {
        let r = Rig(), e = try r.open()
        for n in [".DS_Store", "a.part", ".Trash/x.txt", "ok.jpg", "~$a.docx"] { r.write(n, "x") }
        e.scan(); try equal(["ok.jpg"], r.told.map { $0.p })
    }),
    ("patterns", {
        let i = SyncIgnore("# comment\r\n*.tmp\n!keep.tmp\n/top.txt\nbuild/\ndocs/*.md\n**/cache/**\nimg[0-9]?.png\nweird\\#x\n[!a]z\n")
        for p in ["a.tmp", "d/A.TMP", "top.txt", "build/x", "a/build/b/c", "docs/a.md", "cache/x", "a/cache/b/c", "img12.png", "weird#x", "bz"] { try check(i.matches(p), p) }
        for p in ["keep.tmp", "d/top.txt", "build", "docs/a/b.md", "x/docs/a.md", "img1.png", "imga1.png", "az", "atmp"] { try check(!i.matches(p), p) }
        try check(i.matches("build", dir: true)); try check(SyncIgnore("a\n!a/b").matches("a/b"))
        try check(!SyncIgnore("").matches("a")); try check(!SyncIgnore("\n#\n  \n[").matches("a"))
        try check(SyncIgnore("*").matches("a/b")); try check(SyncIgnore("a/**/b").matches("a/b")); try check(SyncIgnore("a/**/b").matches("a/x/y/b"))
        for p in ["[", "[!", "[!]", "[]", "\\", "**", "/", "!", "[a&&b]", "[a--b]", "[z-a]"] { _ = SyncIgnore(p).matches("a/b") } // never a crash
    }),
    ("a pattern never deletes", {
        let r = Rig(), e = try r.open()
        r.write("a.raw", "raw"); r.write("b.jpg", "b"); e.scan(); e.stop(); r.told = []
        let e2 = try r.open(patterns: "*.raw")
        try check(r.told.isEmpty); try equal(["b.jpg"], e2.entries().map { $0.p })
        try check(e2.merge([r.theirs("a.raw", nil, ["me": 1, "pc": 1])]).pulls.isEmpty); try equal("raw", r.read("a.raw"))
        r.rm("a.raw"); e2.scan(); e2.stop()
        let e3 = try r.open()
        try check(r.told.isEmpty); try equal(1, e3.merge([r.theirs("a.raw", "raw", ["me": 1])]).pulls.count)
    }),
    ("a direction never deletes", {
        let r = Rig(), e = try r.open(.send, removes: false)
        r.write("a.txt", "a"); r.write("b.txt", "b"); e.scan(); r.told = []
        r.rm("a.txt"); e.scan()
        try check(r.told.isEmpty); try equal(["b.txt"], e.entries().map { $0.p })
        _ = e.merge([r.theirs("b.txt", nil, ["me": 1, "pc": 1])])
        try check(r.read("b.txt") == "b" && e.entries().isEmpty)
        e.stop()
        let e2 = try r.open()
        try check(!r.told.contains { $0.d })
        try equal(["b.txt"], e2.entries().map { $0.p }); try equal(.gt, SyncRules.cmp(e2.entries()[0].v, ["me": 1, "pc": 1]))
        try equal(1, e2.merge([r.theirs("a.txt", "a", ["me": 1])]).pulls.count)
    }),
    ("an edit here is kept when receiving", {
        let r = Rig(), e = try r.open(.receive, removes: false)
        r.give(e, r.theirs("a.txt", "one", ["pc": 1]), "one")
        r.write("mine.txt", "mine"); e.scan()
        try check(r.told.isEmpty && e.entries().isEmpty)
        r.clock += 60000; r.write("a.txt", "edited here"); e.scan()
        try check(r.give(e, r.theirs("a.txt", "one", ["pc": 1]), "one") == nil)
        try equal(.ok, r.give(e, r.theirs("a.txt", "two", ["pc": 2], m: 5), "two")) // however old
        try equal("two", r.read("a.txt")); try equal(["edited here"], r.names.filter { $0.contains("conflict from Phone") }.map { r.read($0)! })
        r.give(e, r.theirs("a.txt", "three", ["pc": 3]), "three"); try equal(3, r.names.count)
        r.give(e, r.theirs("a.txt", nil, ["pc": 4]), nil)
        try check(r.read("a.txt") == "three" && r.told.isEmpty)
        e.stop(); r.clock += 60000
        let e2 = try r.open(.receive)
        r.give(e2, r.theirs("b.txt", "b", ["pc": 1]), "b"); r.give(e2, r.theirs("b.txt", nil, ["pc": 2]), nil)
        try check(r.read("b.txt") == nil && text(e2.trashed()[0].path) == "b" && r.read("a.txt") == "three")
        e2.stop()
        let live = try r.open().entries()
        try check(live.contains { $0.p == "mine.txt" && !$0.d } && live.contains { $0.p == "a.txt" && !$0.d } && !live.contains { $0.d && $0.p != "b.txt" })
    }),
    ("names that differ in case", {
        let r = Rig(), e = try r.open()
        r.write("Docs/a.txt", "a"); e.scan(); r.told = []
        if !caselessDisk { // both can be here
            try equal(.ok, r.give(e, r.theirs("Docs/A.txt", "other", ["pc": 1]), "other"))
            try check(r.read("Docs/a.txt") == "a" && r.read("Docs/A.txt") == "other" && e.status.skipped == 0)
            print("    (this disk tells a from A: TD_TMP on one that doesn’t checks the rest)")
            return
        }
        try check(r.give(e, r.theirs("Docs/A.txt", "other", ["pc": 1]), "other") == nil)
        try check(r.read("Docs/a.txt") == "a" && e.status.skipped == 1)
        e.scan(); try check(r.told.isEmpty)
        r.mv(r.folder + "/Docs", r.folder + "/x"); r.mv(r.folder + "/x", r.folder + "/docs")
        e.scan(); try check(r.told.isEmpty && e.open("Docs/a.txt", sha("a")) != nil)
        r.mv(r.folder + "/docs/a.txt", r.folder + "/docs/y"); r.mv(r.folder + "/docs/y", r.folder + "/docs/A.TXT")
        e.scan(); try equal([true, false], r.told.map { $0.d }); try equal("a", r.read("docs/A.TXT"))
    }),
    ("a scan of part of the folder deletes nothing else", {
        let r = Rig(), e = try r.open(), all = ["a/1", "a/b/2", "a/b/c/3", "d/4", "5"]
        for p in all { r.write(p, p) }
        e.scan(); r.told = []
        for p in all { r.rm(p) }
        r.write("d/new", "n"); r.write("d/x/y/new", "n")
        e.scan([r.folder + "/d"])
        try equal(["d/4 true", "d/new false", "d/x/y/new false"], r.told.map { "\($0.p) \($0.d)" }.sorted())
        r.told = []; e.scan([r.folder + "/a/b"]); try equal(["a/b/2"], r.told.map { $0.p })
        r.told = []; r.rm("a"); e.scan([r.folder]); try equal(["5", "a/1", "a/b/c/3"], r.told.map { $0.p }.sorted())
        r.told = []; e.scan([r.root, r.folder + "/../x", r.folder + "/.twindesk", r.folder + "/.twindesk/trash"]); try check(r.told.isEmpty)
        r.mv(r.folder, r.root + "/away"); e.scan([r.folder, r.folder + "/d"])
        try check(r.told.isEmpty && e.error == SyncEngine.gone)
    }),
    ("a lost index never reuses a version", {
        let r = Rig(), count = { (n: Int64) in max(n + 1, r.clock / 1000) }
        let e = r.engine(count: count); try check(e.start()); r.write("a.txt", "one"); e.scan()
        let first = r.told.last!.v
        r.clock += 5000; r.write("a.txt", "two"); SyncDisk.remove(r.index)
        let e2 = r.engine(count: count); try check(e2.start()); e2.scan()
        try equal(.gt, SyncRules.cmp(r.told.last!.v, first))
    }),
    ("the same decisions as the computers (drive-vectors.json)", {
        let o = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: repo + "/shared/test/drive-vectors.json"))) as! [String: Any]
        func rows(_ k: String) -> [[Any]] { o[k] as! [[Any]] }
        func unstamp(_ n: String) -> String { n.replacingOccurrences(of: "\\d{4}-\\d\\d-\\d\\d \\d{4}", with: "STAMP", options: .regularExpression) }
        func plain(_ e: SyncEntry?) -> String { e.map { "\($0.p)|\($0.s)|\($0.told)|\($0.h)|\($0.d)|\($0.v.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" })|\($0.by)" } ?? "none" }
        func want(_ v: Any?) -> String {
            guard let e = v as? [String: Any] else { return "none" }
            let ver = (e["v"] as! [String: Any]).sorted { $0.key < $1.key }.map { "\($0.key)=\(($0.value as! NSNumber).int64Value)" }
            return "\(e["p"]!)|\((e["s"] as! NSNumber).int64Value)|\((e["m"] as! NSNumber).int64Value)|\(e["h"]!)|\((e["d"] as! NSNumber).boolValue)|\(ver)|\(e["by"]!)"
        }
        for r in rows("rels") { let got = SyncRules.cleanRel(r[0]); try check((r[1] as? String).map { got != nil && SyncPath.same($0, got!) } ?? (got == nil), "\(r)") }
        for r in rows("ignored") { try equal((r[1] as! NSNumber).boolValue, SyncRules.ignored(r[0] as! String), "\(r)") }
        for r in rows("cmp") { try equal(r[2] as! String, SyncRules.cmp(SyncRules.cleanV(r[0]), SyncRules.cleanV(r[1])).rawValue, "\(r)") }
        for r in rows("entries") { try equal(want(r[1]), plain(SyncRules.entry(r[0] as? [String: Any])), "\(r)") }
        for r in rows("names") { try equal(r[2] as! String, unstamp(SyncRules.conflictName(r[0] as! String, r[1] as! String, (o["now"] as! NSNumber).int64Value)), "\(r)") }
        let now = (o["now"] as! NSNumber).int64Value, cases = o["cases"] as! [[String: Any]]
        try check(cases.count > 50)
        for (i, c) in cases.enumerated() {
            let what = "case \(i) \(want(c["mine"])) <- \(want(c["theirs"])):"
            let dir = newDir("v-"), folder = dir + "/Drive", mine = c["mine"] as? [String: Any]
            put(folder + "/.twindesk/here", "abc", at: now)
            if let t = c["text"] as? String { put(folder + "/f.txt", t, at: (mine!["m"] as! NSNumber).int64Value) }
            var idx = String(decoding: try JSONSerialization.data(withJSONObject: ["v": 1, "folder": "k", "here": "abc", "mode": "both", "ignore": "", "n": mine == nil ? 0 : 1] as [String: Any]), as: UTF8.self) + "\n"
            if let m = mine { idx += String(decoding: try JSONSerialization.data(withJSONObject: m), as: UTF8.self) + "\n" }
            try Data(idx.utf8).write(to: URL(fileURLWithPath: dir + "/i"))
            let e = SyncEngine(me: "me", meName: { "Phone" }, folder: folder, key: "k", indexFile: dir + "/i", now: { now })
            try check(e.start()); e.scan()
            let r = e.merge(SyncRules.entries([c["theirs"]!]), "PC")
            let pulls = c["pulls"] as! [[String: Any]]
            try equal(pulls.map { $0["h"] as! String }, r.pulls.map { $0.h }, what)
            try equal(pulls.map { SyncRules.cleanV($0["v"]) }, r.pulls.map { $0.v }, what)
            try equal((c["deferred"] as! NSNumber).boolValue, r.deferred, what)
            try equal(c["files"] as! [String], tree(folder).keys.map(unstamp).sorted(), what)
            try equal((c["trashed"] as! NSNumber).intValue, e.trashed().count, what)
            try equal(want(c["after"]), plain(e.get("f.txt")), what)
        }
    }),
]

let cost: [(String, () throws -> Void)] = [
    ("what five thousand files cost", {
        let r = Rig(), e = try r.open()
        for i in 0..<5000 { r.write("DCIM/\(i / 100)/IMG_\(i).jpg", "photo \(i)") }
        func ms(_ f: () -> Void) -> Int { let t = Date(); f(); return Int(Date().timeIntervalSince(t) * 1000) }
        let first = ms { e.scan() }, again = ms { e.scan() }, one = ms { e.scan([r.folder + "/DCIM/3"]) }, save = ms { e.save() }
        e.stop(); r.told = []
        let e2 = r.engine(), load = ms { _ = e2.start() }
        e2.scan()
        try check(e2.status.files == 5000 && r.told.isEmpty)
        print("    first \(first) ms, again \(again) ms, one folder \(one) ms, save \(save) ms, load \(load) ms")
    }),
]

// ---- against the real computer ----
var pcs: [Pc] = []
func pc(_ id: String = "pc", f: String = "") -> Pc { let p = Pc(id, f: f); pcs.append(p); return p }

let link1: [(String, () throws -> Void)] = [
    ("both ways", {
        let c = pc(), ph = Phone(c), big = String(repeating: "x", count: 3_000_000)
        c.write("from-pc.txt", "pc"); ph.write("docs/Résumé & co #1+.txt", "phone"); ph.write("big.bin", big); c.write("big2.bin", big + "y")
        ph.up(); try same(ph, c); try equal(4, ph.files().count)
        c.write("from-pc.txt", "pc 2", 5000); c.ask("scan")
        try until("the edit there") { ph.files()["from-pc.txt"] == "pc 2" }; try equal(["pc"], ph.trash())
        ph.write("docs/Résumé & co #1+.txt", "phone 2", 5000); ph.scan()
        try until("the edit here") { c.files().values.contains("phone 2") }; try check(c.trash().contains("phone"))
        c.ask("rm", ["rel": "from-pc.txt"]); c.ask("scan")
        try until("the deletion there") { ph.files()["from-pc.txt"] == nil }; try check(ph.trash().contains("pc 2"))
        ph.rm("big.bin"); ph.scan(); try until("the deletion here") { c.files()["big.bin"] == nil }
        ph.write("old.txt", "renamed"); ph.scan(); try same(ph, c)
        ph.mv("old.txt", "new.txt"); ph.scan(); try until("the rename") { let f = c.files(); return f["new.txt"] == "renamed" && f["old.txt"] == nil }
        c.ask("mv", ["rel": "new.txt", "to": "newer.txt"]); c.ask("scan")
        try until("the rename back") { let f = ph.files(); return f["newer.txt"] == "renamed" && f["new.txt"] == nil }
    }),
    ("both edited: nothing is lost", {
        for (name, mine, theirs) in [("a", Int64(9000), 5000), ("b", 5000, 9000)] {
            let c = pc(name), ph = Phone(c)
            ph.write("n.txt", "first", 20000); ph.up(); try same(ph, c); ph.down()
            ph.write("n.txt", "phone edit", mine); c.write("n.txt", "pc edit", theirs); ph.up(); try same(ph, c)
            let f = ph.files()
            try equal(["pc edit", "phone edit"], f.values.sorted()); try equal(mine < 9000 ? "phone edit" : "pc edit", f["n.txt"])
            try check(f.keys.contains { $0.hasPrefix(mine < 9000 ? "n (conflict from \(name) " : "n (conflict from iPhone ") }, "\(f.keys)")
        }
    }),
    ("a deletion never wins against an edit", {
        let c = pc(), ph = Phone(c)
        for n in ["a", "b", "c"] { ph.write(n + ".txt", n, 20000) }
        ph.up(); try same(ph, c); ph.down()
        ph.rm("a.txt"); c.write("a.txt", "a edited", 5000)
        c.ask("rm", ["rel": "b.txt"]); ph.write("b.txt", "b edited", 5000)
        ph.rm("c.txt"); c.ask("rm", ["rel": "c.txt"])
        ph.up(); try same(ph, c); try equal(["a.txt": "a edited", "b.txt": "b edited"], ph.files())
    }),
    ("downloads that fail come again", {
        let c = pc(), ph = Phone(c)
        for i in 0..<20 { c.write("\(i).txt", "f\(i)") }
        c.ask("scan"); c.ask("limit", ["n": 5]); ph.up()
        try until("some") { !ph.files().isEmpty }
        usleep(500_000); ph.scan(); try equal(20, c.files().count); try check(ph.files().count <= 5)
        c.ask("limit", ["n": 100000]); try same(ph, c)
    }),
    ("nothing runs while nothing changes", {
        let c = pc(), ph = Phone(c)
        ph.write("a.txt", "a"); for i in 0..<50 { c.write("\(i).txt", "f\(i)") }
        ph.up(); try same(ph, c)
        try until("settled") { ph.memory.have != nil && ph.link!.moving == 0 }
        usleep(1_000_000)
        try equal(0, ph.exec.waiting, "timers"); try check(ph.said <= 6, "fifty files came, \(ph.said) messages went")
        let said = ph.said, got = ph.entriesIn
        usleep(2_500_000)
        try equal(said, ph.said); try equal(got, ph.entriesIn); try equal(0, ph.exec.waiting)
    }),
    ("a change goes on to the next computer", {
        let a = pc("one"), b = pc("two"), ph = Phone(a)
        a.write("a.txt", "from one"); ph.up(); try same(ph, a); ph.down()
        ph.pc = b; ph.memory.have = nil
        b.write("b.txt", "from two"); ph.up(); try until("on the second") { b.files()["a.txt"] == "from one" }; try same(ph, b); ph.down()
        ph.pc = a; ph.up(); try same(ph, a); try equal("from two", a.files()["b.txt"])
    }),
]

let link2: [(String, () throws -> Void)] = [
    ("1,500 files and a session that drops in the middle", {
        let c = pc(), ph = Phone(c)
        c.ask("many", ["n": 1500, "dir": "pc"]); c.ask("scan")
        for i in 0..<100 { ph.write("ph/\(i).txt", "ph \(i)") }
        ph.cut = 2 // hello and the first part, then nothing more
        ph.up(); try until("a part of it", 60) { ph.files().count > 300 }; ph.down()
        try check(ph.memory.have == nil, "not everything: the next session asks again")
        ph.scan(); try equal(1500, c.files().keys.filter { $0.hasPrefix("pc/") }.count, "nothing taken for deleted")
        ph.cut = .max
        ph.up(); try until("all of it", 90) { ph.files().count == 1600 }; try until("all of it there", 60) { c.files().count == 1600 }
        try until("settled") { ph.memory.have != nil && ph.link!.moving == 0 }; ph.down()
        ph.entriesIn = 0; c.write("one.txt", "1"); c.ask("scan")
        ph.up(); try until("the one") { ph.files()["one.txt"] == "1" }
        try equal(1, ph.entriesIn); try check(ph.files() == c.files()); try check(ph.trash().isEmpty && c.trash().isEmpty)
    }),
    ("this device to computer only", {
        let c = pc(), ph = Phone(c, .send, removes: false)
        ph.write("D/1.jpg", "one"); ph.write("D/2.jpg", "two"); c.write("theirs.txt", "stays there")
        ph.up(); try until("the files") { c.files().count == 3 }; try equal(2, ph.files().count)
        ph.rm("D/1.jpg"); ph.scan(); usleep(400_000); try equal("one", c.files()["D/1.jpg"])
        c.write("D/2.jpg", "two edited there", 3000); c.ask("scan"); usleep(400_000); try equal("two", ph.files()["D/2.jpg"])
        ph.write("D/2.jpg", "two edited here", 8000); ph.scan() // earlier than theirs
        try until("both there") { let v = c.files(); return v.values.contains("two edited there") && v["D/2.jpg"] == "two edited here" }
        try equal(["D/2.jpg": "two edited here"], ph.files())
        ph.write("3.jpg", "three"); ph.scan(); try until("three") { c.files()["3.jpg"] == "three" }
        c.ask("rm", ["rel": "3.jpg"]); c.ask("scan"); usleep(400_000)
        ph.down(); ph.up(); usleep(600_000); try check(ph.files()["3.jpg"] == "three" && c.files()["3.jpg"] == nil)
        try check(ph.trash().isEmpty)
    }),
    ("this device to computer, with deletions", {
        let c = pc(), ph = Phone(c, .send)
        ph.write("a.txt", "a"); ph.write("b.txt", "b"); ph.up(); try same(ph, c)
        ph.rm("a.txt"); ph.scan(); try until("the deletion") { c.files()["a.txt"] == nil }; try check(c.trash().contains("a"))
        ph.down(); ph.rm("b.txt"); c.write("b.txt", "edited", 5000); ph.up(); usleep(600_000)
        try check(c.files()["b.txt"] == "edited" && ph.files().isEmpty)
    }),
    ("computer to this device only", {
        let c = pc(), ph = Phone(c, .receive, removes: false)
        c.write("a.txt", "a", 20000); c.write("b.txt", "b", 20000); ph.write("mine.txt", "mine")
        ph.up(); try until("theirs") { ph.files().count == 3 }
        ph.write("a.txt", "edited here", 5000); ph.scan(); ph.rm("b.txt"); ph.scan(); usleep(400_000)
        try equal(["a.txt": "a", "b.txt": "b"], c.files())
        c.write("a.txt", "a2", 8000); c.ask("scan")
        try until("theirs, ours beside it") { let f = ph.files(); return f["a.txt"] == "a2" && f.values.contains("edited here") }
        try check(ph.files()["b.txt"] == nil)
        c.ask("rm", ["rel": "a.txt"]); c.ask("scan"); usleep(400_000)
        try equal("a2", ph.files()["a.txt"]); try equal(["b.txt": "b"], c.files())
    }),
    ("a shared folder with patterns", {
        let f = "0123456789abcdef", c = pc(f: f), ph = Phone(c, patterns: "*.raw\n/private/\n", f: f)
        ph.write("a.jpg", "a"); ph.write("a.raw", "raw"); ph.write("private/x.txt", "secret"); c.write("b.raw", "their raw"); c.write("b.jpg", "b")
        ph.up(); try until("the rest") { c.files()["a.jpg"] == "a" && ph.files()["b.jpg"] == "b" }; usleep(300_000)
        try equal(["a.jpg", "b.jpg", "b.raw"], c.files().keys.sorted()); try equal(["a.jpg", "a.raw", "b.jpg", "private/x.txt"], ph.files().keys.sorted())
    }),
]

var failed = 0
let which = CommandLine.arguments.dropFirst().first ?? "engine"
for (name, test) in ["engine": engineTests, "cost": cost, "link1": link1, "link2": link2][which] ?? [] {
    let t = Date()
    do { try test(); print("ok    \(which): \(name) (\(Int(Date().timeIntervalSince(t) * 1000)) ms)") }
    catch { failed += 1; print("FAIL  \(which): \(name): \(error)") }
    for p in pcs { p.kill() }
    pcs = []
}
SyncDisk.remove(tmpRoot)
exit(failed == 0 ? 0 : 1)
