// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Videos kept on this iPhone (LibraryDownloads.swift has the list), one at a time and after the songs, as
// android/…/LibraryFilmLoad.kt. As it is when iOS can play it: in blocks, a few at a time, going on where it stopped, also
// another day. Else, or when a smaller one is wanted, as the computer that has it makes it: from the beginning to the end,
// then put into an ordinary MP4 here, so that one can jump in it. With its subtitles, and what it is, to play it without a
// connection. Main thread, but for writing.
import Foundation
import AVFoundation
import UIKit

final class LibraryFilmLoad {
    private static let block = 180_000, atOnce = 3
    // How big what the computer makes will be: 190 kB a second with 720 lines; less for a small picture, seldom much more than it was.
    static func about(_ info: JSON, _ size: Int) -> Int {
        let h = Double(info.obj("raw")?.int("h") ?? 0), part = h >= 1 && h < 720 ? max(0.15, h * h / (720 * 720)) : 1
        let n = Int(info.num("l") * 190_000 * part)
        return size > 0 ? min(n, size * 3 / 2) : n
    }

    private unowned let core: Core
    private unowned let lib: Library
    private unowned let down: LibraryDownloads
    private let files = DispatchQueue(label: "td-film-kept", qos: .utility)
    private var job: Job?
    private var later: DispatchWorkItem?
    @Synced private(set) var working = false // read on any thread: LibraryPlayer.busy
    var now: String { job?.id ?? "" }
    var part: Double { job?.done ?? 0 } // of the one on its way

    init(_ core: Core, _ lib: Library, _ down: LibraryDownloads) { self.core = core; self.lib = lib; self.down = down }
    func wake() { again(0) }
    private func again(_ s: Double) {
        later?.cancel()
        let w = DispatchWorkItem { [weak self] in self?.run() }
        later = w
        DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
    }
    // Not now: no connection, not on Wi-Fi, or a video that isn't kept here is being watched, which needs the line.
    fileprivate var waits: Bool { !lib.phone.closedWhy.isEmpty || (lib.phone.on && lib.phone.film.map { !down.has($0.id) } ?? false) }
    private func run() {
        if let j = job { if down.coming(j.id) { return }; j.stop(drop: true); job = nil }
        guard let r = down.nextFilm() else { working = false; if down.waitingFilms { again(30) }; return }
        if waits || down.next() != nil { working = false; return again(5) }
        let j = Job(r, self)
        job = j; working = true
        j.begin()
    }
    fileprivate func ended() { job = nil; wake() }

    private final class Job {
        let id: String
        private(set) var done = 0.0
        private unowned let on: LibraryFilmLoad
        private let row: JSON, small: Bool, audio: Int, got: URL
        private var lib: Library { on.lib }
        private var down: LibraryDownloads { on.down }
        private var info: JSON = [:], f: FileHandle?
        private var over = false, size = 0, first = 0, next = 0, busy = 0, missed = 0, told = 0.0, noted = 0
        private var ahead = Set<Int>() // blocks that came before one that is still on its way

        init(_ r: JSON, _ on: LibraryFilmLoad) {
            row = r; self.on = on; id = r.str("i", max: 40); small = r.bool("_small"); audio = r["_audio"] == nil ? -1 : r.int("_audio")
            got = on.down.file(id).appendingPathExtension("part")
        }
        func begin() {
            lib.ask("film", ["id": id], wait: 45) { [self] d, e in
                if over { return }
                guard let o = d as? JSON else { return fail(e ?? "") }
                info = o
                let a = audio >= 0 ? audio : o.int("first")
                if !small, LibraryFilm.plays(o.obj("raw") ?? [:], a) { original() } else { convert(a) }
            }
        }
        private func show(_ p: Double) { done = min(max(p, 0), 0.99); if done - told >= 0.005 { told = done; on.core.changed() } }
        func stop(drop: Bool) {
            over = true
            let x = f, p = got
            f = nil
            on.files.async { try? x?.close(); if drop { try? FileManager.default.removeItem(at: p) } }
        }
        private func fail(_ why: String) {
            if over { return }
            NSLog("TwinDesk: film to keep: %@", why)
            stop(drop: false)
            if lib.phone.canPlay { down.missed(id, why) }
            on.ended()
        }
        private func full() { stop(drop: true); on.ended() } // no room: said by down.fits
        // Written off the main thread, then back on it: whether it is there.
        private func write(_ b: Data, _ at: Int, _ then: @escaping (Bool) -> Void) {
            guard let f = f else { return }
            on.files.async {
                let ok = (try? f.seek(toOffset: UInt64(at))) != nil && (try? f.write(contentsOf: b)) != nil
                DispatchQueue.main.async { [self] in if !over { then(ok) } }
            }
        }
        private func open(fresh: Bool) -> Bool {
            let fm = FileManager.default
            if fresh || !fm.fileExists(atPath: got.path) { try? fm.removeItem(at: got); fm.createFile(atPath: got.path, contents: nil) }
            f = try? FileHandle(forUpdating: got)
            return f != nil
        }

        // ---- as it is ----

        private func original() {
            var had = row.str("_how", max: 10) == "whole" ? row.int("_got") : 0 // all before this is here
            if had > (try? FileManager.default.attributesOfItem(atPath: got.path)[.size] as? Int) ?? 0 { had = 0 }
            guard open(fresh: had == 0) else { return fail("no file") }
            first = had / Self.block * Self.block; next = first; noted = first
            down.note(id, "whole", first)
            NSLog("TwinDesk: film to keep: from %d", first)
            pull()
        }
        private static var block: Int { LibraryFilmLoad.block }
        private func after(_ s: Double, _ run: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + s) { [self] in if !over { run() } } }
        private func pull() {
            if on.waits { on.working = false; if busy == 0 { after(5) { self.pull() } }; return }
            on.working = true
            while busy < (size == 0 ? 1 : LibraryFilmLoad.atOnce), size == 0 || next < size { let at = next; next += Self.block; busy += 1; get(at, Data()) }
        }
        private func get(_ at: Int, _ had: Data) {
            let began = Date()
            lib.ask("read", ["id": id, "at": at + had.count, "most": Self.block - had.count], wait: 25) { [self] d, e in
                if over { return }
                guard let o = d as? JSON else { return again(at, e ?? "") }
                let total = o.int("size"), took = Date().timeIntervalSince(began)
                if size == 0 { size = total; if !down.fits(total - first) { return full() } }
                guard total == size, size > 0 else { down.note(id, "whole", 0); return fail("it changed") }
                let x = had + (Data(base64Encoded: o["b"] as? String ?? "") ?? Data()), need = min(Self.block, size - at)
                if x.count < need { return x.count > had.count ? get(at, x) : again(at, "cut short") } // through another computer pieces may be smaller
                write(x.prefix(need), at) { [self] ok in
                    if !ok { return again(at, "not written") }
                    missed = 0; ahead.insert(at)
                    while ahead.remove(first) != nil { first = min(size, first + Self.block) }
                    if first - noted >= 20_000_000 || first >= size { noted = first; down.note(id, "whole", first) } // for another day
                    show(Double(first) / Double(size))
                    if first >= size { finish(nil) } else { after(min(took / 4, 0.2)) { self.busy -= 1; self.pull() } } // room for the others on the line
                }
            }
        }
        private func again(_ at: Int, _ why: String) {
            missed += 1
            if missed > 8 { return fail(why) }
            after(1.5) { self.when(at) }
        }
        private func when(_ at: Int) { if on.waits { on.working = false; after(5) { self.when(at) } } else { get(at, Data()) } }

        // ---- as the computer makes it ----

        private func convert(_ a: Int) {
            down.note(id, "made", 0)
            let l = info.num("l"), about = small ? LibraryFilmLoad.about(info, 0) : Int(l * 450_000), dev = info.str("from", max: 80)
            guard down.fits(about / 2) else { return full() }
            guard open(fresh: true) else { return fail("no file") }
            lib.ask("conv", ["do": "open", "from": dev, "id": id, "at": 0, "audio": a, "small": small, "can": [:] as JSON], wait: 60) { [self] d, e in
                let s = (d as? JSON)?.str("s", max: 40) ?? ""
                if over { return close(dev, s) }
                if s.isEmpty { fail(e ?? "") } else { make(dev, s, a, about, 0) }
            }
        }
        private func close(_ dev: String, _ s: String) { if !s.isEmpty { lib.ask("conv", ["do": "close", "from": dev, "s": s]) } }
        private func make(_ dev: String, _ s: String, _ a: Int, _ about: Int, _ at: Int) {
            if over { return close(dev, s) }
            if !lib.phone.closedWhy.isEmpty { return fail("the connection went") } // the computer doesn't wait: from the beginning, later
            lib.ask("conv", ["do": "read", "from": dev, "s": s], wait: 60) { [self] d, e in
                if over { return close(dev, s) }
                guard let o = d as? JSON else { return fail(e ?? "") }
                if o.int("end") == 1 { return finish(a) }
                let b = Data(base64Encoded: o["b"] as? String ?? "") ?? Data(), now = at + b.count
                write(b, at) { [self] ok in
                    if !ok { close(dev, s); return fail("not written") }
                    if now / 20_000_000 != at / 20_000_000, !down.fits(now) { close(dev, s); return full() }
                    show(Double(now) / Double(max(1, about)))
                    make(dev, s, a, about, now)
                }
            }
        }

        // ---- the rest: its subtitles, and what it is ----

        private func finish(_ made: Int?) {
            let x = f, p = got
            f = nil
            on.files.async { [self] in
                try? x?.synchronize(); try? x?.close()
                let n = (try? FileManager.default.attributesOfItem(atPath: p.path)[.size] as? Int) ?? 0
                DispatchQueue.main.async { [self] in
                    if over { return }
                    if n < 1000 { return fail("nothing came") }
                    if made == nil { return words(info["subs"] as? [JSON] ?? [], made, [:]) }
                    LibraryFilmLoad.whole(p) { [self] in if !over { words(info["subs"] as? [JSON] ?? [], made, [:]) } }
                }
            }
        }
        private func words(_ left: [JSON], _ made: Int?, _ had: JSON) {
            guard let s = left.first else { return keep(made, had) }
            let k = s.str("k", max: 12)
            lib.ask("sub", ["from": info.str("from", max: 80), "id": id, "k": k], wait: 125) { [self] d, _ in
                if over { return }
                let z = (d as? JSON)?["z"] as? String ?? ""
                on.files.async {
                    let t = LibraryFilm.unzip(z)
                    DispatchQueue.main.async { [self] in if !over { words(Array(left.dropFirst()), made, t.isEmpty ? had : had.merging([k: String(t.prefix(3_000_000))]) { _, b in b }) } }
                }
            }
        }
        private func keep(_ made: Int?, _ texts: JSON) {
            var o = info
            o["tools"] = false; o["texts"] = texts
            o["subs"] = (info["subs"] as? [JSON] ?? []).filter { texts[$0.str("k", max: 12)] != nil }
            if let a = made { // one sound, of the kinds every iPhone plays
                o["raw"] = ["x": "mp4", "codec": "h264", "pix": "yuv420p", "audio": ["aac"]] as JSON
                let l = info["audio"] as? [JSON] ?? []
                o["audio"] = l.indices.contains(a) ? [l[a]] : []; o["first"] = 0
            } else if audio >= 0 { o["first"] = audio }
            guard let j = try? JSONSerialization.data(withJSONObject: o) else { return fail("not kept") }
            let fm = FileManager.default, to = down.file(id)
            try? fm.removeItem(at: to)
            do { try j.write(to: down.about(id), options: .atomic); try fm.moveItem(at: got, to: to) } catch { return fail(error.localizedDescription) }
            over = true
            down.done(id)
            on.ended()
        }
    }

    // What ffmpeg makes while it goes has no table to jump by: the same picture and sound, in a file that has. If iOS can't: as it came.
    private static func whole(_ p: URL, _ then: @escaping () -> Void) {
        let fm = FileManager.default, a = p.deletingPathExtension().appendingPathExtension("from.mp4"), b = p.deletingPathExtension().appendingPathExtension("to.mp4")
        try? fm.removeItem(at: a); try? fm.removeItem(at: b)
        let end = { (ok: Bool) in
            try? fm.removeItem(at: a)
            if ok { try? fm.removeItem(at: p); try? fm.moveItem(at: b, to: p) } else { try? fm.removeItem(at: b) }
            then()
        }
        guard (try? fm.linkItem(at: p, to: a)) != nil, let x = AVAssetExportSession(asset: AVURLAsset(url: a), presetName: AVAssetExportPresetPassthrough) else { return end(false) }
        x.outputURL = b; x.outputFileType = .mp4; x.shouldOptimizeForNetworkUse = false
        x.exportAsynchronously {
            let ok = x.status == .completed
            if !ok { NSLog("TwinDesk: film to keep: %@", x.error?.localizedDescription ?? "not rewritten") }
            DispatchQueue.main.async { end(ok) }
        }
    }
}
