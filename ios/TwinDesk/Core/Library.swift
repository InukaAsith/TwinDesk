// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Media Library (the plugin on the computers), as android/…/Library.kt: the music and videos of every computer, seen and
// controlled from here. The computer this iPhone is connected to answers for all of them (its plugin's lib/phones.js):
// what there is, what plays where, and what to play. The page is LibraryView.swift. This iPhone is a player too
// (LibraryPlayer.swift). Everything here is on the main thread.
//   plugin.hi {v, pl: {"mesh-library": version}} both ways: whether the computer has it on, and that we take its messages
//   plugin {p, op, d, q} asks · plugin {p, r: q, d | e} answers · plugin {p, op: "players", d} what changed ·
//   the computer asks this iPhone's player: ctl, queue, all
import Foundation
import UIKit

final class Library: Feature {
    static let plugin = "mesh-library"
    static let first = "2.1.0" // the first one that knows phones
    private static let again: TimeInterval = 45 // the computer tells of changes for 70 s after each question

    struct Song: Equatable {
        var id = "", title = "", who = "", album = ""
        var pic = false, film = false, on = true, bad = false
        var length = 0.0, track = 0
        init(_ o: JSON) {
            id = o.str("i", max: 40); title = o.str("t", max: 300); album = o.str("b", max: 200)
            pic = o.int("c") == 1; film = o.int("v") == 1; bad = o.int("z") == 1
            on = o["on"] == nil || o.bool("on") || Core.shared.library.down.has(id)
            length = o.num("l"); track = o.int("n")
            let show = o.str("sh", max: 200)
            who = film && !show.isEmpty ? show + (o.int("en") > 0 ? " · S\(o.int("sn")) E\(o.int("en"))" : "") : o.str("a", max: 200)
        }
    }
    struct Player: Equatable {
        var dev = "", name = "", id = "", rep = "off", note = ""
        var playing = false, wait = false, mix = false
        var at = 0.0, length = 0.0
        var volume = 80, index = 0, count = 0, queue = 0
        var song: Song?
        var since = Date()
        init(_ o: JSON) {
            dev = o.str("dev", max: 200); name = o.str("name", max: 100); id = o.str("id", max: 40); rep = o.str("rep", max: 5); note = o.str("note", max: 200)
            playing = o.bool("playing"); wait = o.bool("wait"); mix = o.bool("mix")
            at = o.num("pos"); length = o.num("len")
            volume = o.int("vol", 80); index = o.int("i"); count = o.int("n"); queue = o.int("q")
            song = o.obj("row").map(Song.init)
        }
        var pos: Double { playing && !wait ? min(length > 0 ? length : 1e9, at + Date().timeIntervalSince(since)) : at }
    }
    struct Playlist: Identifiable { let id: String, name: String, n: Int }

    private(set) var version = "" // the plugin's on the computer; "": off, or not there
    var ready: Bool { core.connected && Self.atLeast(version, Self.first) }
    var old: Bool { !version.isEmpty && !Self.atLeast(version, Self.first) }
    private var others: [Player] = [] // the computers
    private(set) lazy var phone = LibraryPlayer(core, self)
    private(set) lazy var down = LibraryDownloads(core, self) // songs kept here, to play without a connection
    var players: [Player] { phone.there ? others + [phone.view] : others }
    private(set) var lists: [Playlist] = []
    private(set) var devices: [String: String] = [:]
    private(set) var rev = 0 // another one when something in the library changed
    private(set) var word = "" // the last thing worth saying on the page
    private var me = ""
    private var movedSeen: Int?
    private var open = false
    private var timer: Timer?

    // "2.10.1" against "2.9": by numbers.
    static func atLeast(_ have: String, _ want: String) -> Bool {
        if have.isEmpty { return false }
        let n = { (s: String) in s.split(separator: ".").map { Int($0.prefix { $0.isNumber }) ?? 0 } }
        let a = n(have), b = n(want)
        for i in 0..<max(a.count, b.count) {
            let x = i < a.count ? a[i] : 0, y = i < b.count ? b[i] : 0
            if x != y { return x > y }
        }
        return true
    }
    static func time(_ s: Double) -> String {
        let n = max(0, s.isFinite ? Int(s) : 0)
        return n >= 3600 ? String(format: "%d:%02d:%02d", n / 3600, n / 60 % 60, n % 60) : String(format: "%d:%02d", n / 60, n % 60)
    }

    // The computer controlled: the one picked; else one that plays, else the one we're connected to.
    private var picked: String { core.store.string("library.dev", "") }
    var player: Player? { players.first { $0.dev == picked } ?? players.first { $0.playing } ?? players.first { $0.dev == me } ?? players.first }
    func phoneChanged() { core.changed() }
    func pick(_ dev: String) { core.store.setString("library.dev", dev); core.changed() }
    func name(of dev: String) -> String { players.first { $0.dev == dev }?.name ?? devices[dev] ?? tr("Another computer") }

    func page(_ on: Bool) { open = on; look() }

    // ---- asking ----

    private var asks: [Int: (Any?, String?) -> Void] = [:]
    private var seq = 0

    // done: the answer (a dictionary, an array, a text or nil), or why not.
    func ask(_ op: String, _ args: JSON = [:], wait: TimeInterval = 20, _ done: @escaping (Any?, String?) -> Void = { _, _ in }) {
        var d = args
        d["op"] = op
        if d.str("dev", max: 200) == LibraryPlayer.dev { return phone.answer(op, d, done) }
        if op == "lib" || op == "ids", !ready || Self.kept(op == "ids" ? d.obj("q") : (d["args"] as? [Any])?.first as? JSON) {
            let (r, e) = down.answer(op, d)
            return DispatchQueue.main.async { done(r, e) }
        }
        seq += 1
        let q = seq
        guard core.connected, core.send(msg("plugin", ["p": Self.plugin, "op": "page", "d": d, "q": q])) else { return done(nil, tr("Not connected")) }
        asks[q] = done
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self] in self?.asks.removeValue(forKey: q)?(nil, tr("No answer")) }
    }
    private static func kept(_ q: JSON?) -> Bool { q?.obj("by")?["dl"] != nil }
    func lib(_ call: String, _ args: [Any], _ done: @escaping (Any?, String?) -> Void) { ask("lib", ["call": call, "args": args], done) }

    // To the computer controlled; its own word follows.
    func ctl(_ what: String, _ more: JSON = [:]) {
        guard let p = player else { return }
        var a = more
        a["dev"] = p.dev
        a["do"] = what
        ask("ctl", a) { [weak self] _, e in if let e = e { self?.said(e) } }
    }
    // What a view holds, from one of its songs; mix: in any order.
    func play(_ query: JSON, from: String? = nil, at: Int? = nil, mix: Bool = false) {
        guard let p = player else { return }
        var a: JSON = ["dev": p.dev, "q": query, "mix": mix]
        if let f = from { a["from"] = f }
        if let n = at { a["pos"] = n }
        if Self.kept(query), p.dev != LibraryPlayer.dev { // this iPhone's downloads, on a computer
            a["dev"] = nil
            return ask("ids", a) { [weak self] d, e in
                guard let self = self, let o = d as? JSON else { self?.said(e ?? "?"); return }
                var w: JSON = ["dev": p.dev, "do": "play", "ids": o["ids"] ?? [], "at": o.int("at"), "mix": mix]
                if let r = o["order"] as? [Int] { w["order"] = r }
                self.ask("ctl", w) { [weak self] _, no in if let n = no { self?.said(n) } }
            }
        }
        ask("play", a) { [weak self] _, e in if let e = e { self?.said(e) } }
    }
    func add(_ id: String, next: Bool) {
        guard let p = player else { return }
        ask("add", ["dev": p.dev, "ids": [id], "next": next]) { [weak self] _, e in self?.said(e ?? (next ? tr("Next in the queue") : tr("Added to the queue"))) }
    }
    func move(to dev: String) {
        guard let p = player, p.dev != dev else { return }
        let went: (Any?, String?) -> Void = { [weak self] _, e in if let e = e { self?.said(e) } else { self?.pick(dev) } }
        let here = LibraryPlayer.dev
        if p.dev != here && dev != here { return ask("move", ["from": p.dev, "to": dev], went) }
        // From or to this iPhone: it does its own part. What plays on one goes on on the other, from the same moment.
        ask("all", ["dev": p.dev]) { [weak self] d, e in
            guard let self = self, let o = d as? JSON else { return went(nil, e ?? "?") }
            var a: JSON = ["dev": dev, "do": "play", "ids": o["ids"] ?? [], "at": o.int("at"), "pos": o.num("pos"), "paused": !o.bool("playing"), "mix": o.bool("mix")]
            if let r = o["order"] as? [Int] { a["order"] = r }
            self.ask("ctl", a) { _, no in
                if no != nil { return went(nil, no) }
                self.ask("ctl", ["dev": p.dev, "do": "pause"])
                self.ask("went", ["from": p.dev, "to": dev])
                went(nil, nil)
            }
        }
    }

    private var wordAt = Date.distantPast
    func said(_ t: String) {
        word = t
        wordAt = Date()
        core.changed()
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
            guard let self = self, Date().timeIntervalSince(self.wordAt) >= 3.9 else { return }
            self.word = ""
            self.core.changed()
        }
    }

    // ---- the connection ----

    override func onWelcome(_ host: Computer, _ m: JSON) {
        DispatchQueue.main.async { _ = self.phone; self.reset(); self.core.send(msg("plugin.hi", ["v": 1, "pl": [Self.plugin: Self.first]])) }
    }
    override func onClosed() { DispatchQueue.main.async { self.reset(); self.core.changed() } }
    private func reset() {
        version = ""; others = []; lists = []; movedSeen = nil
        timer?.invalidate(); timer = nil
        let l = asks.values
        asks = [:]
        for done in l { done(nil, tr("Not connected")) }
        none = []; line = []; busy = 0
        phone.disconnected()
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        switch t {
        case "plugin.hi":
            let v = (m.obj("pl") ?? [:]).str(Self.plugin, max: 40)
            DispatchQueue.main.async { self.heard(v) }
        case "plugin":
            guard m.str("p") == Self.plugin else { return true }
            DispatchQueue.main.async { self.take(m) }
        default: return false
        }
        return true
    }
    private func heard(_ v: String) {
        guard v != version else { return }
        version = v
        if v.isEmpty { others = [] } else { look(); phone.connected() }
        core.changed()
    }
    private func take(_ m: JSON) {
        if m.has("r") {
            guard let done = asks.removeValue(forKey: m.int("r")) else { return }
            if m.has("e") { done(nil, m.str("e", max: 300)) } else { done(m["d"] is NSNull ? nil : m["d"], nil) }
        } else if m.str("op") == "players" {
            if let d = m.obj("d") { see(d) }
        } else if m.has("q") {
            let a = m.obj("d") ?? [:]
            var r: JSON = ["p": Self.plugin, "r": m["q"] ?? 0]
            switch m.str("op", max: 20) {
            case "ctl": if let e = phone.run(a) { r["e"] = e } else { r["d"] = ["ok": 1] }
            case "queue": r["d"] = phone.part(a.int("at"), a.int("n", 100))
            case "all": r["d"] = phone.all()
            default: r["e"] = "unknown"
            }
            core.send(msg("plugin", r))
        }
    }

    // Asked while the page wants it.
    private func look() {
        timer?.invalidate(); timer = nil
        guard Self.atLeast(version, Self.first) else { return }
        guard open else { ask("unwatch"); return }
        ask("state") { [weak self] d, _ in if let d = d as? JSON { self?.see(d) } }
        timer = Timer.scheduledTimer(withTimeInterval: Self.again, repeats: false) { [weak self] _ in self?.look() }
    }
    private func see(_ d: JSON) {
        me = d.str("me", max: 200)
        let was = player
        others = (d["players"] as? [JSON] ?? []).map(Player.init)
        if let s = d.obj("sum") {
            rev = s.int("rev")
            lists = (s["lists"] as? [JSON] ?? []).map { Playlist(id: $0.str("id", max: 80), name: $0.str("name", max: 100), n: $0.int("n")) }
            devices = [:]
            for x in s["devs"] as? [JSON] ?? [] { devices[x.str("id", max: 200)] = x.str("name", max: 100) }
            down.follow()
        }
        // What we control went on on another computer: along with it.
        let mv = d.obj("moved"), n = mv?.int("n") ?? 0
        if let seen = movedSeen, seen != n, let mv = mv, was?.dev == mv.str("from", max: 200), players.contains(where: { $0.dev == mv.str("to", max: 200) }) { pick(mv.str("to", max: 200)) }
        movedSeen = n
        core.changed()
    }

    // ---- pictures: small ones for the list, one big for what plays; three asked for at a time ----

    private let kept: NSCache<NSString, UIImage> = { let c = NSCache<NSString, UIImage>(); c.totalCostLimit = 40_000_000; return c }()
    private var none = Set<String>()
    private var line: [(id: String, big: Bool)] = []
    private var busy = 0
    private func key(_ id: String, _ big: Bool) -> String { big ? id + "+" : id }
    func picture(_ id: String, big: Bool = false) -> UIImage? { kept.object(forKey: key(id, big) as NSString) ?? (big ? kept.object(forKey: id as NSString) : nil) }
    // Wanted now: the last asked for comes first, as a list is scrolled.
    func want(_ id: String, big: Bool = false) {
        guard !id.isEmpty, ready || down.has(id), !none.contains(key(id, big)), kept.object(forKey: key(id, big) as NSString) == nil, !line.contains(where: { $0.id == id && $0.big == big }) else { return }
        line.insert((id, big), at: 0)
        if line.count > 40 { line.removeLast(line.count - 40) }
        fetch()
    }
    private func fetch() {
        while busy < 3, !line.isEmpty {
            let (id, big) = line.removeFirst()
            busy += 1
            let k = key(id, big), f = down.cover(id)
            if down.has(id) { // kept with its song
                DispatchQueue.global(qos: .userInitiated).async {
                    let img = (try? Data(contentsOf: f)).flatMap(UIImage.init(data:)).map { $0.preparingThumbnail(of: big ? $0.size : CGSize(width: 144, height: 144 * $0.size.height / max(1, $0.size.width))) ?? $0 }
                    DispatchQueue.main.async {
                        if let i = img { self.busy = max(0, self.busy - 1); self.put(i, k, big); self.fetch() } else if self.ready { self.picture(id, big) } else { self.busy = max(0, self.busy - 1); self.none.insert(k); self.fetch() }
                    }
                }
            } else { picture(id, big) }
        }
    }
    private func put(_ i: UIImage, _ k: String, _ big: Bool) {
        kept.setObject(i, forKey: k as NSString, cost: Int(i.size.width * i.size.height * i.scale * i.scale) * 4)
        if big { phone.show() }
        core.changed()
    }
    // From the computer; busy counts it already.
    private func picture(_ id: String, _ big: Bool) {
        ask("pic", ["id": id, "big": big]) { [weak self] d, e in
            guard let self = self else { return }
            self.busy = max(0, self.busy - 1)
            let b = (d as? JSON)?["b"] as? String ?? ""
            if b.isEmpty { if e == nil { self.none.insert(self.key(id, big)) } }
            else {
                DispatchQueue.global(qos: .userInitiated).async {
                    let img = Data(base64Encoded: b).flatMap(UIImage.init(data:)).map { $0.preparingForDisplay() ?? $0 }
                    DispatchQueue.main.async {
                        if let i = img { self.put(i, self.key(id, big), big) }
                        else { self.none.insert(self.key(id, big)) }
                    }
                }
            }
            self.fetch()
        }
    }
}

extension Dictionary where Key == String, Value == Any {
    func num(_ k: String) -> Double { let n = (self[k] as? NSNumber)?.doubleValue ?? 0; return n.isFinite ? n : 0 }
}
