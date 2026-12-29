// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This iPhone as one of the library's players, as android/…/LibraryPlayer.kt: a queue of its own, and the songs' bytes
// from the computer it's connected to, piece by piece, kept in the cache (so what was heard once needs no network again).
// It goes on with the screen locked, stops for calls and when the headphones come out, is on the Lock Screen (Media.swift
// PcMedia leaves it to us meanwhile), and takes the same words as a computer's player (the plugin's lib/player.js): from
// the page and the Lock Screen, and from the computer.
// iOS suspends an app that is off screen unless it plays: while it does, the session stays on the network
// (Core.networkBusy) and the sound's session is ours (Background.swift).
// A video is LibraryFilm.swift's, in the same queue, on a screen of its own (UI/LibraryFilmView.swift).
// Only on Wi-Fi (on at first): on mobile data nothing is fetched; what is here already plays.
// The songs to keep (LibraryDownloads.swift) come through the same line, after all that plays.
// Everything here is on the main thread, but for writing the files.
import Foundation
import AVFoundation
import MediaPlayer
import Network
import UIKit

final class LibraryPlayer: NSObject {
    static let dev = "phone"
    static let first = "2.2.0" // the first plugin that gives a phone its songs
    static let aheads = [2, 5, 10, 25, 50] // songs fetched before their turn
    private static let cache = 500_000_000
    private static let least = 16_000, most = 180_000 // the computer's own most

    private unowned let core: Core
    private unowned let lib: Library
    private let files = DispatchQueue(label: "td-library", qos: .userInitiated)
    private let dir: URL
    private let saved: URL
    private let net = NWPathMonitor()
    private var onWifi = false

    private var q = LibraryQueue()
    private var rows: [String: JSON] = [:]
    private var playing = false
    private var at = 0.0 // where it is while iOS' player doesn't say
    private var length = 0.0
    private var note = ""
    private var bad = 0

    private var player: AVPlayer?
    private var bytes: LibraryBytes?
    private(set) var film: LibraryFilm? // instead of them: a video
    private var coming: [LibraryBytes] = [] // the next ones
    private var turn = 0
    private var ready = false, stalled = false
    private var watch: [NSKeyValueObservation] = []
    private var ends: [NSObjectProtocol] = []

    init(_ core: Core, _ lib: Library) {
        self.core = core; self.lib = lib
        let fm = FileManager.default
        dir = fm.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("library", isDirectory: true)
        saved = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("library-player.json")
        super.init()
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        try? fm.createDirectory(at: saved.deletingLastPathComponent(), withIntermediateDirectories: true)
        for f in (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? [] where f.pathExtension == "part" { try? fm.removeItem(at: f) }
        if let d = try? Data(contentsOf: saved), let j = (try? JSONSerialization.jsonObject(with: d)) as? JSON {
            q.restore(j["ids"] as? [String] ?? [], j.int("i"), mix: j.bool("mix"), rep: j.str("rep", max: 5), was: j["was"] as? [String])
            at = max(0, j.num("pos"))
            if let r = j.obj("row") { rows[r.str("i", max: 40)] = r; length = r.num("l") }
        }
        net.pathUpdateHandler = { [weak self] p in
            let on = p.usesInterfaceType(.wifi) || p.usesInterfaceType(.wiredEthernet)
            DispatchQueue.main.async { self?.onWifi = on; self?.fetch() }
        }
        net.start(queue: files)
        let c = NotificationCenter.default
        c.addObserver(self, selector: #selector(interrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil)
        c.addObserver(self, selector: #selector(rerouted(_:)), name: AVAudioSession.routeChangeNotification, object: nil)
        c.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in self?.left = Date(); if self?.film != nil { self?.pause() } } // nobody watches it there
        c.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in self?.left = nil; self?.film?.back(); self?.fetch() }
        c.addObserver(self, selector: #selector(mediaReset), name: AVAudioSession.mediaServicesWereResetNotification, object: nil)
    }

    // ---- what others see ----

    var canPlay: Bool { lib.ready && Library.atLeast(lib.version, Self.first) }
    var there: Bool { canPlay || !q.id.isEmpty || lib.down.shelf.count > 0 }
    @Synced private(set) var on = false // it plays: read by Core on any thread
    // The Lock Screen is ours: playing, or paused and nothing plays on the computer meanwhile.
    private var held = false
    var holds: Bool { on || (held && !q.id.isEmpty) }

    private var waiting: Bool { playing && (film.map { !$0.ready } ?? (!ready || stalled)) }
    private func pos() -> Double {
        if let f = film { return f.pos }
        guard ready, let t = player?.currentTime(), t.isNumeric else { return at }
        return max(0, t.seconds)
    }
    // How loud, of what the iPhone's own volume lets through: no app sets that one.
    private(set) var level: Int {
        get { min(100, max(0, Int(core.store.string("library.level", "100")) ?? 100)) }
        set { core.store.setString("library.level", String(min(100, max(0, newValue)))); player?.volume = Float(level) / 100; film?.loud(Float(level) / 100) }
    }
    private func state() -> JSON {
        ["id": q.id, "playing": playing, "wait": waiting, "pos": pos(), "len": length, "vol": level, "mix": q.mix, "rep": q.rep, "i": q.at, "n": q.ids.count, "note": note, "q": q.version, "row": rows[q.id] ?? NSNull()]
    }
    var view: Library.Player { var s = state(); s["dev"] = Self.dev; s["name"] = tr("This phone"); return Library.Player(s) }

    private var telling = false
    private func told() {
        on = playing
        lib.phoneChanged()
        show()
        if telling { return }
        telling = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { self.telling = false; self.tell(); self.save() }
    }
    // The computer's own page shows this iPhone too.
    private func tell() { if canPlay { lib.ask("now", state()) } }
    private func save() {
        var j: JSON = ["ids": q.ids, "i": q.at, "pos": pos(), "mix": q.mix, "rep": q.rep]
        if let r = rows[q.id] { j["row"] = r }
        if let w = q.was { j["was"] = w }
        let to = saved
        files.async { if let d = try? JSONSerialization.data(withJSONObject: j) { try? d.write(to: to, options: .atomic) } }
    }

    // ---- the words: {do: play {ids, at, pos, paused, mix, order} | toggle | pause | resume | next | prev | seek {to} | vol {to} | mix {on} | rep {how} | go {to} | add {ids, next} | take {at, id} | clear} ----

    // → why not, or nil
    @discardableResult func run(_ a: JSON) -> String? {
        switch a.str("do", max: 20) {
        case "play":
            let l = LibraryQueue.clean(a["ids"] as? [String] ?? [])
            if l.isEmpty { return tr("Nothing here yet") }
            q.set(l, a.int("at"), mix: a.has("mix") ? a.bool("mix") : nil, order: a["order"] as? [Int])
            playing = !a.bool("paused"); bad = 0
            load(a.has("pos") ? max(0, a.num("pos")) : nil)
        case "toggle": if playing { pause() } else { resume() }
        case "pause": pause()
        case "resume": resume()
        case "next": skip(byItself: false)
        case "prev": if pos() > 4 || !q.prev() { seek(0) } else { load() }
        case "seek": seek(a.num("to"))
        case "vol": level = a.int("to")
        case "mix": q.shuffle(a.bool("on")); ahead()
        case "rep": q.again(a.str("how", max: 5)); ahead()
        case "go": if q.go(a.int("to", -1)) { playing = true; load() }
        case "add":
            let empty = q.ids.isEmpty
            if !q.add(a["ids"] as? [String] ?? [], next: a.bool("next")) { return tr("The queue is full.") }
            if empty { name() }
            ahead()
        case "take": _ = q.take(a.int("at", -1), a.str("id", max: 40)); ahead()
        case "clear": q.clear(keep: playing); if q.id.isEmpty { stop() } else { ahead() }
        default: return "unknown"
        }
        told()
        return nil
    }

    // What is asked of a computer's player with a question (Library.ask), asked of this one.
    func answer(_ op: String, _ d: JSON, _ done: @escaping (Any?, String?) -> Void) {
        switch op {
        case "ctl": let e = run(d); done(e == nil ? state() : nil, e)
        case "all": done(all(), nil)
        case "add": done(nil, run(["do": "add", "ids": d["ids"] ?? [], "next": d.bool("next")]))
        case "queue":
            let from = max(0, d.int("at")), l = Array(q.ids.dropFirst(from).prefix(100))
            want(l) { done(["at": from, "total": self.q.ids.count, "i": self.q.at, "rows": l.map { self.rows[$0] ?? ["i": $0] }] as JSON, nil) }
        case "play":
            var a = d
            a["dev"] = nil
            lib.ask("ids", a) { r, e in
                guard let r = r as? JSON else { return done(nil, e) }
                var w: JSON = ["do": "play", "ids": r["ids"] ?? [], "at": r.int("at"), "mix": d.bool("mix")]
                if let o = r["order"] as? [Int] { w["order"] = o }
                done(nil, self.run(w))
            }
        default: done(nil, "unknown")
        }
    }
    func all() -> JSON {
        var o: JSON = ["ids": q.ids, "at": q.at, "pos": pos(), "playing": playing, "mix": q.mix]
        if let r = q.order() { o["order"] = r }
        return o
    }
    // The computer asks for a piece of the queue: ids, it knows the songs.
    func part(_ from: Int, _ n: Int) -> JSON { ["at": from, "total": q.ids.count, "i": q.at, "ids": Array(q.ids.dropFirst(max(0, from)).prefix(min(200, max(1, n))))] }

    // Titles, for the ids that have none yet.
    private func want(_ l: [String], _ then: @escaping () -> Void) {
        for id in l where rows[id] == nil { if let r = lib.down.shelf.row(id) { rows[id] = r } }
        let none = Array(Set(l.filter { !$0.isEmpty && rows[$0] == nil }))
        if none.isEmpty || !lib.ready { return then() }
        if rows.count > 1500 { let keep = Set(l + [q.id]); rows = rows.filter { keep.contains($0.key) } }
        lib.lib("rows", [none]) { d, _ in for r in d as? [JSON] ?? [] { self.rows[r.str("i", max: 40)] = r }; then() }
    }
    private func name() {
        let id = q.id
        want([id] + q.after(20)) {
            guard id == self.q.id else { return }
            if self.length == 0 { self.length = self.rows[id]?.num("l") ?? 0 }
            if self.isFilm(id), self.film == nil, self.bytes != nil { self.load(self.asked) } else { self.told() } // now we know it's a video
        }
    }
    private func isFilm(_ id: String) -> Bool { rows[id]?.int("v") == 1 }

    // ---- playing ----

    private var asked: Double? = 0 // where this one was to begin; nil: a video, where it was left
    private func load(_ from: Double? = nil, conv: Bool = false) {
        turn += 1
        drop()
        asked = from
        at = from ?? 0; stalled = false; if bad == 0 { note = "" }
        if q.id.isEmpty { return stop() }
        if !conv { length = rows[q.id]?.num("l") ?? 0 }
        name()
        if isFilm(q.id) { return show(from) }
        if !conv, let i = coming.firstIndex(where: { $0.id == q.id }) { bytes = coming.remove(at: i) } else { bytes = open(q.id, conv: conv) }
        bytes?.starved = { [weak self] in self?.fetch() }
        tries = 0
        if playing && !hear() { playing = false }
        ahead(); begin()
        told()
    }
    // A video: the line is its own while it plays.
    private func show(_ from: Double?) {
        for b in coming { b.close() }
        coming = []
        if playing && !hear() { playing = false }
        let t = turn
        film = LibraryFilm(core, lib, q.id, from: from, play: playing, level: Float(level) / 100, LibraryFilm.Events(
            changed: { [weak self] in
                guard let self = self, t == self.turn, let f = self.film else { return }
                if f.length > 0 { self.length = f.length }
                if f.ready { self.bad = 0; self.note = "" }
                self.told()
            },
            ended: { [weak self] in if let s = self, t == s.turn { s.skip(byItself: true) } },
            failed: { [weak self] why in if let s = self, t == s.turn { s.cannot(why) } },
            waits: { [weak self] in
                guard let self = self else { return "" }
                let w = self.closed()
                if !w.isEmpty { if self.film?.ready != true { self.note = w } } else if self.note == tr("Waiting for Wi-Fi") || self.note == tr("Waiting for the connection") { self.note = "" }
                return w
            }))
        told()
        if playing { FilmWindow.open() }
    }
    private func open(_ id: String, conv: Bool = false) -> LibraryBytes { LibraryBytes(id, conv: conv, in: dir, files, kept: !conv && lib.down.has(id) ? lib.down.file(id) : nil) }

    // iOS' player, once there is something to read.
    private func begin() {
        guard let b = bytes, player == nil, b.length > 0 else { return }
        let t = turn
        let asset = AVURLAsset(url: b.url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: b.whole])
        asset.resourceLoader.setDelegate(b, queue: .main)
        let item = AVPlayerItem(asset: asset)
        let p = AVPlayer(playerItem: item)
        p.volume = Float(level) / 100
        p.allowsExternalPlayback = false
        player = p; ready = false
        watch = [
            item.observe(\.status) { [weak self] i, _ in DispatchQueue.main.async { self?.prepared(t, i) } },
            p.observe(\.timeControlStatus) { [weak self] p, _ in
                DispatchQueue.main.async {
                    guard let self = self, t == self.turn, self.ready else { return }
                    let s = p.timeControlStatus == .waitingToPlayAtSpecifiedRate
                    if s != self.stalled { self.stalled = s; self.told() }
                }
            },
        ]
        let c = NotificationCenter.default
        ends = [
            c.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in if let s = self, t == s.turn { s.skip(byItself: true) } },
            c.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: item, queue: .main) { [weak self] n in if let s = self, t == s.turn { s.failed((n.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error)?.localizedDescription ?? "") } },
        ]
    }
    private func prepared(_ t: Int, _ i: AVPlayerItem) {
        guard t == turn, let p = player else { return }
        switch i.status {
        case .readyToPlay:
            guard !ready else { return }
            ready = true; bad = 0; note = ""
            // The song's own details say how long it is: iOS only guesses it until the file is whole.
            if length <= 0, i.duration.isNumeric { length = i.duration.seconds }
            if at > 0.5 { move(p, at) }
            if playing { p.play() }
            told()
        case .failed: failed(i.error?.localizedDescription ?? "")
        default: break
        }
    }
    private func failed(_ why: String) {
        NSLog("TwinDesk: library: %@ %@", q.id, why)
        guard let b = bytes else { return }
        if b.conv { cannot("") } else { load(pos(), conv: true) } // can't be read here: as the computer makes it
    }
    private func move(_ p: AVPlayer, _ to: Double) { p.seek(to: CMTime(seconds: to, preferredTimescale: 1000), toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in DispatchQueue.main.async { self?.show() } } }
    private func drop() {
        at = pos()
        watch = []
        for e in ends { NotificationCenter.default.removeObserver(e) }
        ends = []
        player?.pause(); player?.replaceCurrentItem(with: nil); player = nil
        ready = false
        bytes?.close(); bytes = nil
        film?.close(); film = nil
    }
    private func stop() { turn += 1; drop(); playing = false; at = 0; length = 0; silent(); told() }

    private func resume() {
        guard !playing, !q.id.isEmpty, hear() else { return }
        playing = true; note = ""; bad = 0
        if let f = film { f.play(); told(); return FilmWindow.open() }
        if bytes == nil { load(at); return }
        if ready { player?.play() }
        told(); fetch()
    }
    private func pause(forNow: Bool = false) {
        back = forNow && (playing || back)
        guard playing else { return }
        at = pos(); playing = false
        player?.pause(); film?.pause()
        told()
        // Off screen iOS suspends us now: the session goes where it waits best (Bluetooth), as whenever TwinDesk leaves the screen.
        if !forNow { rest(20) }
    }
    private func rest(_ s: Double) {
        let t = turn
        DispatchQueue.main.asyncAfter(deadline: .now() + s) { if !self.playing, t == self.turn, UIApplication.shared.applicationState == .background { self.core.backgrounded() } }
    }
    private func seek(_ to: Double) {
        at = min(max(0, to), length > 0 ? length : 1e6)
        film?.seek(at)
        if ready, let p = player { move(p, at) }
        told()
    }
    private func skip(byItself: Bool) {
        if q.next(byItself: byItself) { return load() }
        // The end: ready to begin again.
        turn += 1; drop(); playing = false; at = 0
        if byItself { _ = q.go(0) }
        length = 0; name(); told(); rest(5)
    }
    // This one can't be played: said, and on to the next; not forever.
    private func cannot(_ why: String) {
        note = !why.isEmpty ? why : tr("“{song}” couldn’t be played.", ["song": rows[q.id]?.str("t", max: 300) ?? ""])
        lib.said(note)
        bad += 1
        if bad < min(5, q.ids.count), playing, q.next(byItself: false) { return load() }
        turn += 1; drop(); playing = false; bad = 0; told()
    }

    // ---- the bytes: one piece at a time, the song that plays first; smaller pieces on a slow line ----

    var wifiOnly: Bool { core.store.flag("library.wifi", true) }
    func setWifiOnly(_ on: Bool) { core.store.setFlag("library.wifi", on); fetch(); told() }
    var aheadOf: Int { min(50, max(0, Int(core.store.string("library.ahead", "2")) ?? 2)) }
    func setAhead(_ n: Int) { core.store.setString("library.ahead", String(n)); ahead(); core.changed() }

    private var asking = false
    private var tries = 0
    private var size = 48_000
    private var later: DispatchWorkItem?
    func wake() { fetch(); lib.down.films.wake() }

    // The download on its way.
    private var load: LibraryBytes?
    private var copying = false
    @Synced private var left: Date? // when TwinDesk left the screen
    // Songs are coming down: off screen the session stays on the network for the moment iOS still gives (Core.networkBusy).
    @Synced private(set) var loading = false
    var busy: Bool { on || ((loading || lib.down.films.working) && (left.map { Date().timeIntervalSince($0) < 15 } ?? true)) }
    private func download() -> LibraryBytes? {
        let d = lib.down
        if let l = load { if d.coming(l.id) { return l }; l.close(); load = nil }
        if copying { return nil }
        guard let id = d.next() else { loading = false; if d.waiting > 0, !d.full { fetch(in: 30) }; return nil }
        let had = dir.appendingPathComponent(id)
        if let n = (try? FileManager.default.attributesOfItem(atPath: had.path))?[.size] as? Int, n > 0 { // heard before: it's here already
            guard d.fits(n) else { return nil }
            copying = true
            let to = d.file(id)
            files.async {
                let fm = FileManager.default
                try? fm.removeItem(at: to)
                let ok = (try? fm.copyItem(at: had, to: to)) != nil
                DispatchQueue.main.async { self.copying = false; if ok { d.done(id) } else { try? fm.removeItem(at: had); d.missed(id, "copy") }; self.fetch() }
            }
            return nil
        }
        let l = LibraryBytes(id, conv: false, in: d.dir, files)
        load = l
        return l
    }
    private func fetch(in s: Double) {
        later?.cancel()
        let w = DispatchWorkItem { [weak self] in self?.fetch() }
        later = w
        DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
    }
    private func ahead() {
        if film != nil { return }
        let next = q.after(aheadOf).filter { !isFilm($0) && $0 != q.id }
        for b in coming where !next.contains(b.id) { b.close() }
        coming = next.reduce(into: []) { l, id in if !l.contains(where: { $0.id == id }) { l.append(coming.first { $0.id == id } ?? open(id)) } }
        fetch()
    }
    var closedWhy: String { !canPlay || core.link.viaBle ? tr("Waiting for the connection") : wifiOnly && !onWifi && !core.link.wired ? tr("Waiting for Wi-Fi") : "" }
    // Why nothing may be fetched now.
    private func closed() -> String {
        if !canPlay { return tr("Waiting for the connection") }
        if core.link.viaBle { // too slow for a song
            if playing || left == nil { core.needNetwork() }
            return tr("Waiting for the connection")
        }
        return wifiOnly && !onWifi && !core.link.wired ? tr("Waiting for Wi-Fi") : ""
    }
    private func fetch() {
        later?.cancel()
        if asking { return }
        // Paused: enough to go on at once, no more.
        let now = bytes.flatMap { b in b.missing == nil || (!playing && b.length > 0 && !b.starving && b.missing! > 400_000) ? nil : b }
        if film != nil, playing { return fetch(in: 10) } // downloads wait for the video
        guard let b = now ?? (playing ? coming.first { $0.missing != nil } : nil) ?? download() else { return }
        guard let from = b.missing else { if b === load { b.close(); load = nil; lib.down.done(b.id); fetch(in: 0) }; return }
        let why = closed()
        loading = b === load && why.isEmpty
        if !why.isEmpty {
            if b === bytes, playing, !ready || b.starving, note != why { note = why; told() }
            if playing { fetch(in: 3) } else if left == nil, canPlay { fetch(in: 10) } // else connected() goes on
            return
        }
        if note == tr("Waiting for Wi-Fi") || note == tr("Waiting for the connection") { note = ""; told() }
        let n = min(size, b.length == 0 ? Self.most : b.room(from))
        asking = true
        let began = Date()
        lib.ask("read", ["id": b.id, "conv": b.conv, "at": from, "most": n], wait: b.conv ? 125 : 25) { [weak self] d, e in
            guard let self = self else { return }
            self.asking = false
            let took = Date().timeIntervalSince(began)
            guard let o = d as? JSON, let x = Data(base64Encoded: o["b"] as? String ?? ""), !x.isEmpty, !o.str("type", max: 80).hasPrefix("video") else {
                if self.canPlay || d != nil { self.missed(b, e ?? "") }
                return self.fetch(in: 1.5)
            }
            if b === self.load, b.length == 0, !self.lib.down.fits(o.int("size")) { b.close(); self.load = nil; return self.fetch() }
            if took > 0.25 { self.size = max(Self.least, self.size / 2) } else if took < 0.09 { self.size = min(Self.most, self.size * 3 / 2) }
            b.put(from, x, o.int("size"), o.str("type", max: 80)) { ok in
                if !ok { self.missed(b, "file") } else if b === self.bytes { self.tries = 0; self.begin() }
                else if b === self.load, b.whole { b.close(); self.load = nil; self.lib.down.done(b.id) }
                if b.whole { self.tidy() }
                // A pause after each: the line is the pointer's and the calls' too.
                self.fetch(in: b === self.bytes && (!self.ready || b.starving) ? 0 : min(took, 0.3))
            }
        }
    }
    private func missed(_ b: LibraryBytes, _ why: String) {
        NSLog("TwinDesk: library: %@: %@", b.id, why)
        if b === load { b.close(); load = nil; return lib.down.missed(b.id, why) }
        guard b === bytes else { coming.removeAll { $0 === b }; b.close(); return } // asked for again when it's its turn
        tries += 1
        if tries >= 3 { tries = 0; cannot(b.conv ? "" : why) }
    }
    private func tidy() { // the ones heard last stay
        let d = dir
        files.async {
            let k: Set<URLResourceKey> = [.contentModificationDateKey, .fileSizeKey]
            let l = ((try? FileManager.default.contentsOfDirectory(at: d, includingPropertiesForKeys: Array(k))) ?? []).filter { $0.pathExtension != "part" }.compactMap { u in (try? u.resourceValues(forKeys: k)).map { (u, $0.contentModificationDate ?? .distantPast, $0.fileSize ?? 0) } }
            var sum = 0
            for (u, _, n) in l.sorted(by: { $0.1 > $1.1 }) { sum += n; if sum > Self.cache { try? FileManager.default.removeItem(at: u) } }
        }
    }
    func connected() { lib.down.tellWatched(); lib.down.films.wake(); asking = false; fetch(); if !q.id.isEmpty { name() }; tell() }
    func disconnected() { asking = false; if playing { fetch(in: 1) } }

    // ---- this iPhone's sound: others that want it, calls, headphones ----

    private var back = false // paused by a call: goes on after it
    private func hear() -> Bool {
        back = false
        do {
            let s = AVAudioSession.sharedInstance()
            on = true // before the session changes hands: Background lets go of its silence, not of the session
            Background.shared.apply()
            if !Background.shared.recording { try s.setCategory(.playback, mode: .default, options: []) } // the microphone's session takes our sound as it is
            try s.setActive(true)
            held = true
            core.media.commands()
            return true
        } catch {
            NSLog("TwinDesk: library: %@", error.localizedDescription)
            on = playing
            lib.said(tr("Another app is using the sound."))
            return false
        }
    }
    private func silent() { back = false; guard held else { return }; held = false; on = false; if !Background.shared.recording { try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation]) }; Background.shared.apply(); core.media.show() }
    // The computer plays, and this one is paused: the Lock Screen is the computer's again.
    func yield() { if !playing, held { silent() } }

    @objc private func interrupted(_ n: Notification) {
        guard let raw = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt, let t = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        let go = AVAudioSession.InterruptionOptions(rawValue: n.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0).contains(.shouldResume)
        DispatchQueue.main.async {
            if t == .began { self.pause(forNow: true) } else if self.back { self.back = false; if go { self.resume() } }
        }
    }
    @objc private func rerouted(_ n: Notification) {
        guard let raw = n.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt, AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
        DispatchQueue.main.async { self.pause() }
    }
    @objc private func mediaReset() { DispatchQueue.main.async { if self.film != nil { let a = self.pos(); self.playing = false; self.load(a) } else if self.bytes != nil { let p = self.playing; self.playing = false; self.at = self.pos(); self.turn += 1; self.drop(); if p { self.resume() } else { self.told() } } } }

    // ---- the Lock Screen and Control Center ----

    func show() {
        guard holds else { return }
        let r = rows[q.id].map(Library.Song.init)
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: r?.title ?? tr("Library"),
            MPMediaItemPropertyArtist: r?.who ?? "",
            MPMediaItemPropertyAlbumTitle: r?.album ?? "",
            MPNowPlayingInfoPropertyElapsedPlaybackTime: pos(),
            MPNowPlayingInfoPropertyPlaybackRate: playing && !waiting ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: 1.0,
            MPNowPlayingInfoPropertyMediaType: (film == nil ? MPNowPlayingInfoMediaType.audio : .video).rawValue,
        ]
        if length > 0 { info[MPMediaItemPropertyPlaybackDuration] = length }
        if let s = r, s.pic {
            lib.want(s.id, big: true)
            if let img = lib.picture(s.id, big: true) { info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: img.size) { _ in img } }
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        MPRemoteCommandCenter.shared().changePlaybackPositionCommand.isEnabled = length > 0
    }
}

// One song's file, as it comes: iOS' player asks it for the bytes (a made-up address, so it doesn't look for them itself)
// and waits for what isn't there yet.
final class LibraryBytes: NSObject, AVAssetResourceLoaderDelegate {
    let id: String, conv: Bool
    let url: URL
    private(set) var length = 0
    private(set) var whole = false
    var starved: (() -> Void)?
    private let done: URL, part: URL
    private let files: DispatchQueue
    private var parts = LibraryParts()
    private var reader: FileHandle?, writer: FileHandle?
    private var type = ""
    private var waits: [AVAssetResourceLoadingRequest] = []
    private var last = 0 // where it was read last
    private var shut = false

    // kept: it's among the downloads
    init(_ id: String, conv: Bool, in dir: URL, _ files: DispatchQueue, kept: URL? = nil) {
        self.id = id; self.conv = conv; self.files = files
        done = kept ?? dir.appendingPathComponent(conv ? id + ".conv" : id)
        part = dir.appendingPathComponent(done.lastPathComponent + ".part")
        url = URL(string: "td-library://song/\(done.lastPathComponent)")!
        super.init()
        guard let n = (try? FileManager.default.attributesOfItem(atPath: done.path))?[.size] as? Int, n > 0, let f = try? FileHandle(forReadingFrom: done) else { return }
        reader = f; length = n; whole = true; parts.add(0, n)
        type = Self.sniff((try? f.read(upToCount: 12)) ?? Data())
        try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: done.path) // heard now: it stays longer
    }

    private var want: Int { waits.last?.dataRequest.map { Int($0.currentOffset) } ?? last }
    var starving: Bool { waits.contains { r in r.dataRequest.map { parts.until(Int($0.currentOffset)) <= Int($0.currentOffset) } ?? false } }
    var missing: Int? { whole ? nil : length == 0 ? 0 : parts.missing(want, length) }
    func room(_ at: Int) -> Int { parts.hole(at, length) - at }

    // A piece that came; then, on the main thread: whether it's there now.
    func put(_ at: Int, _ b: Data, _ size: Int, _ kind: String, _ then: @escaping (Bool) -> Void) {
        guard !shut, size > 0, at >= 0, at + b.count <= size, length == 0 || length == size else { return then(shut) }
        let fm = FileManager.default
        if writer == nil {
            guard fm.createFile(atPath: part.path, contents: nil), let w = try? FileHandle(forWritingTo: part), let r = try? FileHandle(forReadingFrom: part) else { return then(false) }
            writer = w; reader = r
        }
        if length == 0 { length = size; type = Self.uti(kind) }
        let w = writer!
        files.async {
            var ok = true
            do { try w.seek(toOffset: UInt64(at)); try w.write(contentsOf: b) } catch { ok = false }
            DispatchQueue.main.async { [ok] in
                guard ok, !self.shut else { return then(self.shut) }
                if at == 0, self.type.isEmpty || self.type == "public.mp3" { let t = Self.sniff(b); if !t.isEmpty { self.type = t } }
                self.parts.add(at, at + b.count)
                if self.parts.whole(self.length) {
                    self.whole = true
                    try? w.close(); self.writer = nil
                    try? fm.removeItem(at: self.done); try? fm.moveItem(at: self.part, to: self.done) // the open file goes on
                }
                self.serve()
                then(true)
            }
        }
    }
    func close() {
        guard !shut else { return }
        shut = true; starved = nil
        for r in waits { r.finishLoading(with: URLError(.cancelled)) }
        waits = []
        try? reader?.close(); reader = nil
        let w = writer, p = part, gone = !whole
        writer = nil
        files.async { try? w?.close(); if gone { try? FileManager.default.removeItem(at: p) } }
    }

    func resourceLoader(_ l: AVAssetResourceLoader, shouldWaitForLoadingOfRequestedResource r: AVAssetResourceLoadingRequest) -> Bool {
        if shut { return false }
        waits.append(r)
        serve()
        if starving { starved?() }
        return true
    }
    func resourceLoader(_ l: AVAssetResourceLoader, didCancel r: AVAssetResourceLoadingRequest) { waits.removeAll { $0 === r } }

    private func serve() {
        guard length > 0, let f = reader else { return }
        waits.removeAll { r in
            if r.isCancelled || r.isFinished { return true }
            if let c = r.contentInformationRequest { c.contentType = type.isEmpty ? "public.mp3" : type; c.contentLength = Int64(length); c.isByteRangeAccessSupported = true }
            guard let d = r.dataRequest else { r.finishLoading(); return true }
            let end = d.requestsAllDataToEndOfResource ? length : min(length, Int(d.requestedOffset) + d.requestedLength)
            while true {
                let at = Int(d.currentOffset), to = min(end, parts.until(at), at + 256 * 1024)
                if to <= at { break }
                guard (try? f.seek(toOffset: UInt64(at))) != nil, let b = try? f.read(upToCount: to - at), !b.isEmpty else { r.finishLoading(with: URLError(.cannotOpenFile)); return true }
                d.respond(with: b)
                last = at + b.count
            }
            if Int(d.currentOffset) >= end { r.finishLoading(); return true }
            return false
        }
    }

    // iOS wants its own names for the kinds of sound.
    private static func uti(_ t: String) -> String {
        ["audio/mpeg": "public.mp3", "audio/flac": "org.xiph.flac", "audio/mp4": "com.apple.m4a-audio", "audio/aac": "public.aac-audio", "audio/wav": "com.microsoft.waveform-audio"][t] ?? ""
    }
    private static func sniff(_ b: Data) -> String {
        let h = [UInt8](b.prefix(12))
        guard h.count >= 12 else { return "" }
        if h.starts(with: Array("fLaC".utf8)) { return "org.xiph.flac" }
        if h[4..<8].elementsEqual("ftyp".utf8) { return "com.apple.m4a-audio" }
        if h.starts(with: Array("RIFF".utf8)) { return "com.microsoft.waveform-audio" }
        if h.starts(with: Array("ID3".utf8)) { return "public.mp3" }
        if h[0] == 0xff, h[1] & 0xf6 == 0xf0 { return "public.aac-audio" }
        if h[0] == 0xff, h[1] & 0xe0 == 0xe0 { return "public.mp3" }
        return ""
    }
}
