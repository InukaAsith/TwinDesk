// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The songs downloaded to this iPhone, as a small library of their own, as android/…/LibraryShelf.kt: the same questions
// and answers as the computers' (the plugin's lib/library.js: list, groups, rows, ids), so the page works the same without
// a connection. LibraryDownloads.swift fills it. Tested with ios/tests/library/run.sh.
import Foundation

struct LibraryShelf {
    typealias Row = [String: Any]
    struct List: Equatable { var id = "", name = "", ids: [String] = [] }

    // "Ágora, S.A." → "agora s a"
    static func norm(_ s: String) -> String {
        var out = "", gap = false
        for u in s.decomposedStringWithCompatibilityMapping.lowercased().unicodeScalars {
            switch u.properties.generalCategory {
            case .nonspacingMark, .spacingMark, .enclosingMark: continue
            case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter, .decimalNumber, .letterNumber, .otherNumber:
                if gap, !out.isEmpty { out += " " }
                gap = false
                if u == "ß" { out += "ss" } else { out.unicodeScalars.append(u) }
            default: gap = true
            }
        }
        return out
    }
    private static func text(_ r: Row, _ k: String) -> String { r[k] as? String ?? "" }
    private static func int(_ r: Row, _ k: String) -> Int { (r[k] as? NSNumber)?.intValue ?? 0 }

    private struct Entry {
        let row: Row, id: String, film: Bool
        let title: String, artist: String, who: String, album: String, genre: String, key: String, all: String
        let year: Int, disc: Int, track: Int
        init(_ r: Row) {
            row = r; id = text(r, "i"); film = int(r, "v") == 1
            title = norm(text(r, "t")); artist = norm(text(r, "a")); album = norm(text(r, "b")); genre = norm(text(r, "g"))
            who = norm(LibraryShelf.who(r))
            key = text(r, "al"); year = int(r, "y"); disc = int(r, "d"); track = int(r, "n")
            all = " \(title) \(artist) \(who) \(album) \(genre) \(norm(text(r, "sh"))) \(year > 0 ? String(year) : "") "
        }
    }
    private static func who(_ r: Row) -> String { let a = text(r, "A"); return a.isEmpty ? text(r, "a") : a }

    private var songs: [String: Entry] = [:]
    var lists: [List] = []
    var count: Int { songs.count }
    var films: Int { songs.values.filter(\.film).count }
    var ids: [String] { Array(songs.keys) }
    var rows: [Row] { songs.values.map(\.row) }
    func has(_ id: String) -> Bool { songs[id] != nil }
    func row(_ id: String) -> Row? { songs[id]?.row }
    mutating func put(_ r: Row) { let e = Entry(r); if !e.id.isEmpty { songs[e.id] = e } }
    mutating func remove(_ id: String) { songs[id] = nil }

    private func find(_ o: Row) -> [Entry] {
        let by = o["by"] as? Row ?? [:]
        if by["in"] != nil { return [] }
        // Songs, unless videos were asked for or it's a place with both.
        let films: Bool? = by["video"] != nil ? true : by["dl"] != nil || by["list"] != nil ? nil : false
        let words = Self.norm(Self.text(o, "q")).split(separator: " ").map(String.init)
        let from = by["list"] != nil ? (lists.first { $0.id == Self.text(by, "list") }?.ids ?? []).compactMap { songs[$0] } : Array(songs.values)
        let l = from.filter { x in
            if let f = films, x.film != f { return false }
            if by["artist"] != nil, x.who != Self.text(by, "artist"), x.artist != Self.text(by, "artist") { return false }
            if by["album"] != nil, x.key != Self.text(by, "album") { return false }
            if by["genre"] != nil, x.genre != Self.text(by, "genre") { return false }
            if by["year"] != nil, x.year != Self.int(by, "year") { return false }
            return words.allSatisfy { x.all.contains($0) }
        }
        let inAlbum = { (a: Entry, b: Entry) in (a.disc, a.track, a.title, a.id) < (b.disc, b.track, b.title, b.id) }
        if by["list"] != nil { return l }
        if by["album"] != nil { return l.sorted(by: inAlbum) }
        if by["artist"] != nil { return l.sorted { $0.album != $1.album ? $0.album < $1.album : inAlbum($0, $1) } }
        if !words.isEmpty { // the best first: in the title or the artist's name, from their beginning
            let whole = words.joined(separator: " ")
            let rank = { (x: Entry) -> Int in
                x.title == whole || x.artist == whole ? 0 : x.title.hasPrefix(whole) || x.artist.hasPrefix(whole) ? 1 : words.allSatisfy { x.title.contains($0) || x.artist.contains($0) } ? 2 : 3
            }
            return l.map { (rank($0), $0) }.sorted { ($0.0, $0.1.artist, $0.1.title, $0.1.id) < ($1.0, $1.1.artist, $1.1.title, $1.1.id) }.map(\.1)
        }
        return l.sorted { a, b in
            if a.artist.isEmpty != b.artist.isEmpty { return b.artist.isEmpty }
            if a.artist != b.artist { return a.artist < b.artist }
            return a.album != b.album ? a.album < b.album : inAlbum(a, b)
        }
    }
    private func page(_ o: Row, _ l: [Row]) -> Row {
        let at = max(0, Self.int(o, "at")), n = o["n"] == nil ? 100 : min(500, max(1, Self.int(o, "n")))
        return ["total": l.count, "at": at, "rows": Array(l.dropFirst(at).prefix(n))]
    }

    func list(_ o: Row) -> Row {
        let l = find(o)
        var r = page(o, l.map(\.row))
        r["length"] = l.reduce(0.0) { $0 + (($1.row["l"] as? NSNumber)?.doubleValue ?? 0) }
        return r
    }
    func rows(_ l: [String]) -> [Row] { l.map { row($0) ?? ["i": $0] } }

    func groups(_ o: Row) -> Row {
        let kind = Self.text(o, "kind"), words = Self.norm(Self.text(o, "q")).split(separator: " ")
        var by: [AnyHashable: [Entry]] = [:]
        for x in find(["by": o["by"] ?? [:]]) {
            let k: AnyHashable
            switch kind { case "album": k = x.key; case "genre": k = x.genre; case "year": k = x.year; case "artist": k = x.who; default: k = "" }
            if k != AnyHashable(""), k != AnyHashable(0) { by[k, default: []].append(x) }
        }
        let l = by.map { k, s -> (Row, String) in
            let r = s[0].row, name: String
            switch kind { case "album": name = Self.text(r, "b"); case "genre": name = Self.text(r, "g"); case "year": name = "\(k.base)"; default: name = Self.who(r) }
            let who = kind != "album" ? "" : s.allSatisfy { $0.who == s[0].who } ? Self.who(r) : "Various artists"
            return (["k": k.base, "name": name, "who": who, "y": s[0].year, "n": s.count, "c": s.first { Self.int($0.row, "c") == 1 }?.id ?? ""], Self.norm("\(name) \(who)"))
        }.filter { x in words.allSatisfy { x.1.contains($0) } }
        return page(o, l.sorted { kind == "year" ? Self.int($0.0, "k") > Self.int($1.0, "k") : $0.1 < $1.1 }.map(\.0))
    }

    // To play: from, the one it starts with; mix: in any order, and what the order was.
    func ids(_ o: Row, most: Int = 5000) -> Row {
        let l = Array(find(o).map(\.id).prefix(most)), from = Self.text(o, "from")
        if (o["mix"] as? Bool) == true {
            var m = Array(l.indices).shuffled()
            if let first = l.firstIndex(of: from) { m.removeAll { $0 == first }; m.insert(first, at: 0) }
            return ["ids": m.map { l[$0] }, "at": 0, "total": l.count, "order": m.indices.sorted { m[$0] < m[$1] }]
        }
        let pos = o["pos"] == nil ? -1 : Self.int(o, "pos")
        return ["ids": l, "at": l.indices.contains(pos) && l[pos] == from ? pos : l.firstIndex(of: from) ?? 0, "total": l.count]
    }
}
