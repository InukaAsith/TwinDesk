// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Songs kept on this iPhone, to play without a connection, as android/…/LibraryDownloads.kt: a song, an album, an artist, a
// playlist, or whatever a search finds. They come after what plays, through the same line (LibraryPlayer.fetch), only on
// Wi-Fi unless told otherwise, up to a limit; each with its details and its cover. A playlist downloaded is followed: a song
// added to it on a computer comes too. Videos, one by one, are LibraryFilmLoad.swift's.
// iOS suspends an app that's off screen: the line goes on while TwinDesk is open or plays, some seconds after it's left, and
// from where it was the next time.
import Foundation
import UIKit

final class LibraryDownloads {
    static let limits = [1, 2, 5, 10, 20, 50, 100] // GB
    private static let free = 1_000_000_000 // left for the iPhone itself
    private static let again: TimeInterval = 60

    private unowned let core: Core
    private unowned let lib: Library
    let dir: URL
    private let index: URL
    private let files = DispatchQueue(label: "td-library-kept", qos: .utility)
    private(set) var shelf = LibraryShelf()
    private var line: [(id: String, row: JSON)] = [] // on the way
    private var inLine = Set<String>()
    private var later: [String: (n: Int, at: Date)] = [:] // tried in vain: how often, and when again
    private(set) var used = 0
    private(set) var version = 0
    private(set) var full = false
    var waiting: Int { line.count }
    private(set) lazy var films = LibraryFilmLoad(core, lib, self)
    private static func film(_ r: JSON) -> Bool { r.int("v") == 1 }
    var waitingFilms: Bool { line.contains { Self.film($0.row) } }
    var waitingNames: (songs: Int, films: [JSON]) { let f = line.map(\.row).filter(Self.film); return (line.count - f.count, f) }
    func about(_ id: String) -> URL { dir.appendingPathComponent(id + ".json") } // a video's: what is in it, its subtitles
    // One video: as it is, or smaller; audio: which of its languages, when only one can come along.
    func takeFilm(_ row: JSON, small: Bool, audio: Int) {
        full = false
        var r = row
        r["_small"] = small; r["_audio"] = audio
        push(r); changed(); films.wake()
    }
    func nextFilm() -> JSON? { full ? nil : line.first { Self.film($0.row) && (later[$0.id]?.at ?? .distantPast) <= Date() }?.row }
    // How far a video's download is, to go on from another day.
    func note(_ id: String, _ how: String, _ got: Int) {
        guard let i = line.firstIndex(where: { $0.id == id }) else { return }
        line[i].row["_how"] = how; line[i].row["_got"] = got
        changed()
    }
    // How far a video here was watched, also with no computer to tell: told later.
    func watched(_ id: String, _ at: Double, _ len: Double) {
        guard var r = shelf.row(id) else { return }
        r["at"] = at > len - min(180, len * 0.08) ? 0 : Int(at)
        if !lib.ready { r["_tell"] = at; r["_len"] = len }
        shelf.put(r); changed()
    }
    func tellWatched() {
        for id in shelf.ids { if var r = shelf.row(id), r["_tell"] != nil { lib.ask("watched", ["id": id, "at": r.num("_tell"), "len": r.num("_len")]); r["_tell"] = nil; r["_len"] = nil; shelf.put(r); changed() } }
    }

    init(_ core: Core, _ lib: Library) {
        self.core = core; self.lib = lib
        let fm = FileManager.default
        let home = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        var d = home.appendingPathComponent("library", isDirectory: true)
        index = home.appendingPathComponent("library-downloads.json")
        try? fm.createDirectory(at: d, withIntermediateDirectories: true)
        var v = URLResourceValues()
        v.isExcludedFromBackup = true // they are on the computers
        try? d.setResourceValues(v)
        dir = d
        guard let data = try? Data(contentsOf: index), let j = (try? JSONSerialization.jsonObject(with: data)) as? JSON else { return }
        var there: [String: Int] = [:], halves: [URL] = []
        for u in (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.fileSizeKey])) ?? [] {
            if ["part", "mp4"].contains(u.pathExtension) { halves.append(u) } else { there[u.lastPathComponent] = (try? u.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0 }
        }
        for r in j["songs"] as? [JSON] ?? [] { if let n = there[r.str("i", max: 40)], n > 0 { shelf.put(r); used += n } }
        for r in j["line"] as? [JSON] ?? [] { push(r) }
        let goOn = Set(line.filter { Self.film($0.row) }.map { $0.id + ".part" }) // a video goes on where it was
        for u in halves where !goOn.contains(u.lastPathComponent) { try? fm.removeItem(at: u) }
        shelf.lists = (j["lists"] as? [JSON] ?? []).map { LibraryShelf.List(id: $0.str("id", max: 80), name: $0.str("name", max: 100), ids: $0["ids"] as? [String] ?? []) }
    }
    func has(_ id: String) -> Bool { shelf.has(id) }
    func coming(_ id: String) -> Bool { inLine.contains(id) }
    func file(_ id: String) -> URL { dir.appendingPathComponent(id) }
    func cover(_ id: String) -> URL { dir.appendingPathComponent(id + ".jpg") }
    private func push(_ r: JSON) { let id = r.str("i", max: 40); if !id.isEmpty, !shelf.has(id), inLine.insert(id).inserted { line.append((id, r)) } }
    private func pull(_ id: String) -> JSON? {
        later[id] = nil
        guard inLine.remove(id) != nil, let i = line.firstIndex(where: { $0.id == id }) else { return nil }
        return line.remove(at: i).row
    }

    private var saving = false
    private func changed() {
        version += 1; core.changed()
        if saving { return }
        saving = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
            self.saving = false
            let j: JSON = ["songs": self.shelf.rows, "line": self.line.map(\.row), "lists": self.shelf.lists.map { ["id": $0.id, "name": $0.name, "ids": $0.ids] as JSON }]
            let to = self.index
            self.files.async { do { try JSONSerialization.data(withJSONObject: j).write(to: to, options: .atomic) } catch { NSLog("TwinDesk: library downloads: %@", error.localizedDescription) } }
        }
    }

    var limit: Int { Int(core.store.string("library.limit", "5")) ?? 5 }
    func setLimit(_ gb: Int) { core.store.setString("library.limit", String(gb)); full = false; core.changed(); lib.phone.wake(); films.wake() }

    // ---- what to download ----

    // All a view shows; name: the playlist's, when it's one.
    func add(_ query: JSON, _ name: String = "", _ done: @escaping (Int, String?) -> Void) {
        let list = query.obj("by")?.str("list", max: 80) ?? ""
        var q = query
        q["all"] = true
        lib.ask("ids", ["q": q]) { d, e in
            guard let ids = (d as? JSON)?["ids"] as? [String] else { return done(0, e ?? "?") }
            if !list.isEmpty, query.str("q").trimmingCharacters(in: .whitespaces).isEmpty { self.keep(LibraryShelf.List(id: list, name: name, ids: ids)) }
            self.take(ids, done)
        }
    }
    private func keep(_ l: LibraryShelf.List) { if let i = shelf.lists.firstIndex(where: { $0.id == l.id }) { shelf.lists[i] = l } else { shelf.lists.append(l) }; changed() }
    func take(_ ids: [String], _ done: @escaping (Int, String?) -> Void = { _, _ in }) {
        full = false
        var seen = Set<String>()
        let none = ids.filter { !has($0) && !coming($0) && seen.insert($0).inserted }
        if none.isEmpty { return done(0, nil) }
        var left = (none.count + 299) / 300, n = 0, bad: String?
        for k in stride(from: 0, to: none.count, by: 300) { // an answer holds no more
            lib.lib("rows", [Array(none[k..<min(none.count, k + 300)])]) { d, e in
                if d == nil { bad = e }
                for r in d as? [JSON] ?? [] where r.int("v") != 1 && r.int("z") != 1 && r.int("gone") != 1 { let was = self.line.count; self.push(r); n += self.line.count - was }
                self.changed(); self.lib.phone.wake()
                left -= 1
                if left == 0 { done(n, bad) }
            }
        }
    }
    func remove(_ ids: [String]) {
        for id in ids {
            if let r = pull(id), Self.film(r) { try? FileManager.default.removeItem(at: file(id).appendingPathExtension("part")); films.wake() }
            if shelf.has(id) {
                shelf.remove(id)
                let n = (try? file(id).resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
                used = max(0, used - n)
                try? FileManager.default.removeItem(at: file(id)); try? FileManager.default.removeItem(at: cover(id)); try? FileManager.default.removeItem(at: about(id))
            }
        }
        shelf.lists.removeAll { l in !l.ids.contains { has($0) || coming($0) } }
        full = false; changed(); lib.phone.wake()
    }
    func removeAll() { shelf.lists = []; remove(shelf.ids + line.map(\.id)) }
    func cancel() {
        for x in line where Self.film(x.row) { try? FileManager.default.removeItem(at: file(x.id).appendingPathExtension("part")) }
        line = []; inLine = []; later = [:]; full = false; changed(); lib.phone.wake(); films.wake()
    }

    // The playlists here, as they are on the computers now.
    private var seen: Int?
    func follow() {
        guard lib.rev != seen, !shelf.lists.isEmpty, lib.phone.canPlay else { return }
        seen = lib.rev
        for l in shelf.lists {
            guard let name = lib.lists.first(where: { $0.id == l.id })?.name else { continue } // deleted there: it stays here
            lib.ask("ids", ["q": ["by": ["list": l.id], "all": true] as JSON]) { d, _ in
                guard let ids = (d as? JSON)?["ids"] as? [String], self.shelf.lists.contains(where: { $0.id == l.id }), ids != l.ids || name != l.name else { return }
                self.keep(LibraryShelf.List(id: l.id, name: name, ids: ids))
                let had = Set(l.ids)
                self.take(ids.filter { !had.contains($0) }) // not those taken off this iPhone before
            }
        }
    }

    // ---- the line (LibraryPlayer.fetch) ----

    func next() -> String? { full ? nil : line.first { !Self.film($0.row) && (later[$0.id]?.at ?? .distantPast) <= Date() }?.id }
    // Is there room for one of this size? No: said once, and the rest waits.
    func fits(_ size: Int) -> Bool {
        let room = (try? dir.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]))?.volumeAvailableCapacityForImportantUsage ?? .max
        if used + size <= limit * 1_000_000_000, room - Int64(size) > Int64(Self.free) { return true }
        if !full { full = true; lib.said(tr("The limit for downloads is reached.")); core.changed() }
        return false
    }
    func done(_ id: String) {
        guard var r = pull(id) else { if !has(id) { try? FileManager.default.removeItem(at: file(id)) }; return } // cancelled meanwhile
        for k in ["_small", "_audio", "_how", "_got"] { r[k] = nil }
        used += (try? file(id).resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
        shelf.put(r); changed()
        if r.int("c") == 1 {
            lib.ask("pic", ["id": id, "big": true]) { d, _ in
                guard let b = Data(base64Encoded: (d as? JSON)?["b"] as? String ?? ""), !b.isEmpty, self.has(id) else { return }
                let to = self.cover(id)
                self.files.async { try? b.write(to: to, options: .atomic) }
            }
        }
    }
    func missed(_ id: String, _ why: String) {
        let n = (later[id]?.n ?? 0) + 1
        later[id] = (n, Date().addingTimeInterval(Self.again * Double(n)))
        if n >= 5 { let r = pull(id); changed(); NSLog("TwinDesk: library download %@: %@", id, why); lib.said(tr("“{song}” couldn’t be downloaded.", ["song": r?.str("t", max: 300) ?? ""])) }
    }

    // The library's questions, answered from here.
    func answer(_ op: String, _ d: JSON) -> (Any?, String?) {
        if op == "ids" {
            var q = d.obj("q") ?? [:]
            for k in ["from", "pos", "mix"] { if let x = d[k] { q[k] = x } }
            return (shelf.ids(q), nil)
        }
        let a = d["args"] as? [Any] ?? [], o = a.first as? JSON ?? [:]
        switch d.str("call", max: 20) {
        case "list": return (shelf.list(o), nil)
        case "groups": return (shelf.groups(o), nil)
        case "rows": return (shelf.rows(a.first as? [String] ?? []), nil)
        default: return (nil, tr("Not connected"))
        }
    }
}
