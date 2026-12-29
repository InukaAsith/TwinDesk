// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Subtitles as the computer sends them, WebVTT or SubRip: who says what, when. And which pieces of a film are here.
// As android/…/LibraryCues.kt. Foundation only: tested on the Mac (ios/tests/library).
import Foundation

struct LibraryCues {
    struct Cue { let from: Double, to: Double, text: String }
    let all: [Cue]

    private static let times = try! NSRegularExpression(pattern: #"^\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})"#)
    init(_ text: String) {
        let t = (text.hasPrefix("\u{FEFF}") ? String(text.dropFirst()) : text).replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        var out: [Cue] = [], part: [String] = []
        func end() {
            defer { part = [] }
            guard let i = part.firstIndex(where: { $0.contains("-->") }) else { return }
            let l = part[i]
            guard let m = Self.times.firstMatch(in: l, range: NSRange(l.startIndex..., in: l)) else { return }
            let g = { (n: Int) -> String in Range(m.range(at: n), in: l).map { String(l[$0]) } ?? "" }
            func at(_ n: Int) -> Double {
                let h = Int(g(n)) ?? 0, m = Int(g(n + 1)) ?? 0, s = Int(g(n + 2)) ?? 0
                let ms = Double(g(n + 3).padding(toLength: 3, withPad: "0", startingAt: 0)) ?? 0
                return Double(h * 3600 + m * 60 + s) + ms / 1000
            }
            var said = part[(i + 1)...].map { $0.replacingOccurrences(of: #"<[^>]*>|\{\\[^}]*\}"#, with: "", options: .regularExpression).trimmingCharacters(in: .whitespaces) }.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            for (a, b) in [("&lt;", "<"), ("&gt;", ">"), ("&nbsp;", " "), ("&amp;", "&"), ("\\N", "\n"), ("\\h", " ")] { said = said.replacingOccurrences(of: a, with: b) }
            let from = at(1), to = at(5)
            if !said.isEmpty, to > from { out.append(Cue(from: from, to: to, text: String(said.prefix(1000)))) }
        }
        for l in t.components(separatedBy: "\n") { if l.trimmingCharacters(in: .whitespaces).isEmpty { end() } else { part.append(l) } }
        end()
        all = out.enumerated().sorted { ($0.element.from, $0.offset) < ($1.element.from, $1.offset) }.map(\.element)
    }
    // What is said now: two may talk at once.
    func at(_ t: Double) -> String {
        var a = 0, b = all.count
        while a < b { let m = (a + b) / 2; if all[m].from <= t { a = m + 1 } else { b = m } }
        return all[max(0, a - 8)..<a].filter { t < $0.to }.map(\.text).joined(separator: "\n")
    }
}

// A film is far bigger than what is kept of it: numbered blocks, each in one of a few places on the disk. The next one
// to ask for is the first missing from where it's read, a way ahead; the place it gets is that of the one used the
// longest ago, but never of one that is about to be read.
struct FilmBlocks {
    let places: Int, ahead: Int, block: Int
    private var place: [Int: Int] = [:], used: [Int: Int] = [:], clock = 0
    private var asked = Set<Int>()
    private(set) var size = -1
    init(places: Int, ahead: Int, block: Int) { self.places = places; self.ahead = ahead; self.block = block }

    mutating func size(_ n: Int) -> Bool { if size < 0 { size = n }; return size == n }
    var count: Int { size < 0 ? 1 : (size + block - 1) / block }
    func length(_ b: Int) -> Int { max(0, min(block, size - b * block)) }
    func has(_ b: Int) -> Bool { place[b] != nil }
    mutating func at(_ b: Int) -> Int? { guard let p = place[b] else { return nil }; clock += 1; used[b] = clock; return p }
    mutating func next(_ from: Int) -> Int? {
        for b in max(0, from)..<max(max(0, from), min(count, from + ahead)) where place[b] == nil && !asked.contains(b) { asked.insert(b); return b }
        return nil
    }
    mutating func missed(_ b: Int) { asked.remove(b) }
    // Where to write it; have() once it's there.
    mutating func room(_ from: Int) -> Int {
        if place.count < places { let l = Set(place.values); return (0..<places).first { !l.contains($0) }! }
        let far = place.keys.filter { $0 < from || $0 >= from + ahead }
        let old = (far.isEmpty ? Array(place.keys) : far).min { used[$0, default: 0] < used[$1, default: 0] }!
        used[old] = nil
        return place.removeValue(forKey: old)!
    }
    mutating func have(_ b: Int, _ p: Int) { asked.remove(b); place[b] = p; clock += 1; used[b] = clock }
}
