// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What this iPhone's own player (LibraryPlayer.swift) keeps in order, as android/…/LibraryQueue.kt: its queue, as the
// plugin's lib/player.js keeps a computer's, and which bytes of a song have come. Tested with ios/tests/library/run.sh.
import Foundation

struct LibraryQueue {
    static let most = 5000
    static func clean(_ l: [String]) -> [String] { Array(l.filter { $0.utf8.count == 20 && $0.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) } }.prefix(most)) }

    private(set) var ids: [String] = []
    private(set) var at = 0
    private(set) var mix = false
    private(set) var rep = "off"
    private(set) var was: [String]? // the queue before it was mixed
    private(set) var version = 0 // another one for each change of the list
    var id: String { ids.indices.contains(at) ? ids[at] : "" }

    // order: which of the ids comes first, second… when they aren't mixed.
    mutating func set(_ list: [String], _ from: Int, mix mixed: Bool? = nil, order: [Int]? = nil) {
        ids = Self.clean(list); at = min(max(0, from), max(0, ids.count - 1)); version += 1
        if let m = mixed { mix = m }
        was = nil
        if mix, let o = order, o.count == ids.count, Set(o).count == ids.count, o.allSatisfy({ ids.indices.contains($0) }) { was = o.map { ids[$0] } }
    }
    mutating func restore(_ list: [String], _ from: Int, mix mixed: Bool, rep how: String, was before: [String]?) {
        set(list, from, mix: mixed); again(how)
        if mix, let b = before.map(Self.clean), b.count == ids.count { was = b }
    }
    func order() -> [Int]? {
        guard let w = was else { return nil }
        var places: [String: [Int]] = [:]
        for (i, x) in ids.enumerated().reversed() { places[x, default: []].append(i) }
        var out: [Int] = []
        for x in w { guard let i = places[x]?.popLast() else { return nil }; out.append(i) }
        return out
    }

    mutating func shuffle(_ on: Bool) {
        if on {
            if was == nil { was = ids }
            mix = true
            if !ids.isEmpty { ids = Array(ids[...at]) + ids[(at + 1)...].shuffled() }
        } else {
            let now = id
            if let w = was, w.count == ids.count, let i = w.firstIndex(of: now) { ids = w; at = i }
            mix = false; was = nil
        }
        version += 1
    }
    mutating func again(_ how: String) { if ["off", "all", "one"].contains(how) { rep = how } }

    // The next one; false: that was the last. byItself: the song ended, nobody asked.
    mutating func next(byItself: Bool) -> Bool {
        if byItself && rep == "one" { return !id.isEmpty }
        if at + 1 < ids.count { at += 1; return true }
        if rep == "all" && !ids.isEmpty { at = 0; return true }
        return false
    }
    mutating func prev() -> Bool { if at > 0 { at -= 1; return true }; return false }
    mutating func go(_ to: Int) -> Bool { if ids.indices.contains(to) { at = to; return true }; return false }

    // False: it holds no more.
    mutating func add(_ l: [String], next: Bool) -> Bool {
        let more = Self.clean(l)
        if ids.count + more.count > Self.most { return false }
        if var w = was { w.insert(contentsOf: more, at: next ? (w.firstIndex(of: id) ?? -1) + 1 : w.count); was = w }
        ids.insert(contentsOf: more, at: next && !ids.isEmpty ? at + 1 : ids.count); version += 1
        return true
    }
    mutating func take(_ i: Int, _ what: String) -> Bool {
        guard i != at, ids.indices.contains(i), ids[i] == what else { return false }
        ids.remove(at: i); if i < at { at -= 1 }
        if let k = was?.firstIndex(of: what) { was?.remove(at: k) }
        version += 1
        return true
    }
    mutating func clear(keep: Bool) { ids = keep && !id.isEmpty ? [id] : []; at = 0; was = nil; version += 1 }

    // What comes after this one, to have it here in time.
    func after(_ n: Int) -> [String] {
        if rep == "one" { return [] }
        let l = Array(ids.dropFirst(at + 1).prefix(n))
        return rep == "all" && l.count < n ? l + ids.prefix(min(at, n - l.count)) : l
    }
}

// The parts of a file that are there: [from, to), in order and apart.
struct LibraryParts {
    private var l: [(a: Int, b: Int)] = []
    mutating func add(_ from: Int, _ to: Int) {
        guard to > from else { return }
        var a = from, b = to
        l.removeAll { x in if x.b < a || x.a > b { return false }; a = min(a, x.a); b = max(b, x.b); return true }
        l.insert((a, b), at: l.firstIndex { $0.a > a } ?? l.count)
    }
    // How far it goes on from here; `at` itself: nothing there.
    func until(_ at: Int) -> Int { l.first { $0.a <= at && $0.b > at }?.b ?? at }
    func whole(_ size: Int) -> Bool { size > 0 && until(0) >= size }
    // The first byte missing from `at` on, then from the beginning; nil: none.
    func missing(_ at: Int, _ size: Int) -> Int? {
        let a = until(min(max(0, at), size))
        if a < size { return a }
        let b = until(0)
        return b < size ? b : nil
    }
    // Where the hole that begins at `at` ends.
    func hole(_ at: Int, _ size: Int) -> Int { l.first { $0.a > at }?.a ?? size }
}
