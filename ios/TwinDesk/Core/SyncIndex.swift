// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Drive and Shared folders on the iPhone (docs/drive.md): the plain rules, the same as the
// computers' shared/drive.js and Android's SyncIndex.kt (keep the three in step; ios/tests/drive checks
// this one against shared/test/drive-vectors.json). An entry of the index is {p, s, m, h, d, v, by} on
// the wire. Here it has three fields more, never sent:
//   u  what is on disk here isn't what v says and the others weren't told (a change here in a folder that
//      only receives; a file kept here although it was deleted there)
//   x  not here, and the others weren't told (deleted here where deletions don't go across)
//   pm the mtime the others are told instead of m, so that this device's version wins a conflict in a
//      folder that only sends (the computer then keeps its own as the conflict copy)
// Nothing here touches a file.
//
// Paths are compared and cut byte by byte (SyncPath): to Swift, "/" and a combining accent after it are
// one Character, so a split on "/" would miss that slash and a path could lead out of the folder.
import Foundation

enum SyncMode: String { case both, send, receive }

enum Ver: String { case eq, gt, lt, cc }

enum SyncPath {
    private static let slash = UInt8(ascii: "/")
    static func parts(_ p: String) -> [String] {
        p.utf8.split(separator: slash, omittingEmptySubsequences: false).map { String(decoding: $0, as: UTF8.self) }
    }
    static func parent(_ p: String) -> String { // "" at the top
        guard let i = p.utf8.lastIndex(of: slash) else { return "" }
        return String(decoding: p.utf8[..<i], as: UTF8.self)
    }
    static func name(_ p: String) -> String {
        guard let i = p.utf8.lastIndex(of: slash) else { return p }
        return String(decoding: p.utf8[p.utf8.index(after: i)...], as: UTF8.self)
    }
    static func join(_ dir: String, _ name: String) -> String { dir.isEmpty ? name : dir + "/" + name }
    static func depth(_ p: String) -> Int { p.utf8.reduce(0) { $0 + ($1 == slash ? 1 : 0) } }
    static func starts(_ p: String, _ with: String) -> Bool { p.utf8.starts(with: with.utf8) }
    static func ends(_ p: String, _ with: String) -> Bool { p.utf8.reversed().starts(with: with.utf8.reversed()) }
    static func drop(_ p: String, _ prefix: String) -> String { String(decoding: p.utf8.dropFirst(prefix.utf8.count), as: UTF8.self) }
    static func same(_ a: String, _ b: String) -> Bool { a.utf8.elementsEqual(b.utf8) }
    // "a.tar.gz" -> ("a.tar", ".gz"); ".env" -> (".env", "")
    static func stem(_ name: String) -> (String, String) {
        guard let i = name.utf8.lastIndex(of: UInt8(ascii: ".")), i > name.utf8.startIndex else { return (name, "") }
        return (String(decoding: name.utf8[..<i], as: UTF8.self), String(decoding: name.utf8[i...], as: UTF8.self))
    }
}

struct SyncEntry {
    var p: String
    var s: Int64
    var m: Int64
    var h: String
    var d: Bool
    var v: [String: Int64]
    var by: String
    var u = false
    var x = false
    var pm: Int64 = 0

    var live: Bool { !d && !x }
    var told: Int64 { pm > 0 ? pm : m } // the mtime the others know

    func with(_ f: (inout SyncEntry) -> Void) -> SyncEntry { var e = self; f(&e); return e }

    func wire() -> [String: Any] { ["p": p, "s": s, "m": told, "h": h, "d": d, "v": v, "by": by] }

    func stored() -> [String: Any] {
        var o = wire()
        o["m"] = m
        if u { o["u"] = true }
        if x { o["x"] = true }
        if pm > 0 { o["pm"] = pm }
        return o
    }

    static func stored(_ o: [String: Any]) -> SyncEntry? {
        let u = SyncRules.bool(o["u"])
        return SyncRules.entry(o, emptyVersion: u)?.with { $0.u = u; $0.x = SyncRules.bool(o["x"]); $0.pm = SyncRules.int(o["pm"]) ?? 0 }
    }
}

enum SyncRules {
    static let tmpDir = ".twindesk"
    static let maxDepth = 32
    static let maxRel = 1024
    static let maxFiles = 100_000
    private static let safe: Int64 = 9_007_199_254_740_991 // JavaScript's largest exact integer

    static func ignored(_ n: String) -> Bool {
        if n == ".twindesk" || n == ".DS_Store" || n == "Icon\r" || n == ".fseventsd" || n == ".Spotlight-V100" { return true }
        for s in ["._", "~$", ".Trash"] where SyncPath.starts(n, s) { return true }
        if SyncPath.starts(n, ".~lock."), SyncPath.ends(n, "#") { return true }
        let l = n.lowercased()
        if l == "thumbs.db" || l == "desktop.ini" || l == "$recycle.bin" || l == "system volume information" { return true }
        for s in [".crdownload", ".part", ".partial", ".download"] where SyncPath.ends(l, s) { return true }
        return false
    }

    // iOS keeps a file that is only in the cloud as ".name.icloud" beside where it would be: the name it stands for.
    static func placeholder(_ n: String) -> String? {
        guard SyncPath.starts(n, "."), SyncPath.ends(n, ".icloud"), n.utf8.count > 8 else { return nil }
        return String(decoding: n.utf8.dropFirst().dropLast(7), as: UTF8.self)
    }

    static func nfc(_ s: String) -> String { s.precomposedStringWithCanonicalMapping }

    // A path from another device, checked; nil when bad.
    static func cleanRel(_ rel: Any?) -> String? {
        guard let r = rel as? String, !r.isEmpty, r.utf16.count <= maxRel else { return nil }
        let n = nfc(r)
        if n.utf8.contains(UInt8(ascii: "\\")) || n.utf8.contains(0) { return nil }
        let parts = SyncPath.parts(n)
        if parts.count > maxDepth { return nil }
        for p in parts where p.isEmpty || p == "." || p == ".." || ignored(p) { return nil }
        return n
    }

    // Names this device's storage can't hold (255 bytes each).
    static func holdable(_ rel: String) -> Bool { SyncPath.parts(rel).allSatisfy { $0.utf8.count <= 255 } }

    // ---- numbers as JSON has them ----
    private static func number(_ v: Any?) -> NSNumber? {
        guard let n = v as? NSNumber, String(cString: n.objCType) != "c", String(cString: n.objCType) != "B" else { return nil } // (a boolean)
        return n
    }
    static func int(_ v: Any?) -> Int64? {
        if let i = v as? Int64, !(v is Bool), !(v is NSNumber) { return abs(i) <= safe ? i : nil }
        guard let n = number(v) else { return nil }
        let d = n.doubleValue
        guard d.isFinite, d == d.rounded(.down), abs(d) <= Double(safe) else { return nil }
        return n.int64Value
    }
    static func bool(_ v: Any?) -> Bool {
        if let n = v as? NSNumber { return ["c", "B"].contains(String(cString: n.objCType)) && n.boolValue }
        return (v as? Bool) == true
    }

    static func cleanV(_ v: Any?) -> [String: Int64] {
        var out: [String: Int64] = [:]
        guard let o = v as? [String: Any] else { return out }
        for (k, x) in o {
            guard k.utf16.count <= 64, let c = int(x), c >= 1 else { continue }
            out[k] = c
            if out.count >= 64 { break }
        }
        return out
    }

    static func cmp(_ a: [String: Int64], _ b: [String: Int64]) -> Ver {
        var gt = false, lt = false
        for (k, x) in a { let y = b[k] ?? 0; if x > y { gt = true } else if x < y { lt = true } }
        for (k, y) in b where a[k] == nil && y > 0 { lt = true }
        return gt && lt ? .cc : gt ? .gt : lt ? .lt : .eq
    }

    static func merge(_ a: [String: Int64], _ b: [String: Int64]) -> [String: Int64] { a.merging(b) { max($0, $1) } }

    // The winner of a conflict between two files: the same answer on every device.
    static func wins(_ am: Int64, _ aby: String, _ bm: Int64, _ bby: String) -> Bool {
        am != bm ? am > bm : bby.utf16.lexicographicallyPrecedes(aby.utf16)
    }

    private static func isHash(_ h: String) -> Bool {
        h.utf8.count == 64 && h.utf8.allSatisfy { ($0 >= 48 && $0 <= 57) || ($0 >= 97 && $0 <= 102) }
    }

    // An entry from another device, checked (nil when bad).
    static func entry(_ o: [String: Any]?, emptyVersion: Bool = false) -> SyncEntry? {
        guard let o = o, let p = cleanRel(o["p"]) else { return nil }
        let v = cleanV(o["v"])
        if v.isEmpty && !emptyVersion { return nil }
        let d = bool(o["d"])
        var h = "", s: Int64 = 0
        if !d {
            guard let hh = o["h"] as? String, isHash(hh), let ss = int(o["s"]), ss >= 0 else { return nil }
            h = hh
            s = ss
        }
        var m: Int64 = 0
        if let x = number(o["m"])?.doubleValue, x.isFinite, x > 0, x < Double(safe) { m = Int64(x.rounded(.down)) }
        return SyncEntry(p: p, s: s, m: m, h: h, d: d, v: v, by: String(((o["by"] as? String) ?? "").prefix(64)))
    }

    static func entries(_ a: Any?, max: Int = .max) -> [SyncEntry] {
        ((a as? [Any]) ?? []).prefix(max).compactMap { entry($0 as? [String: Any]) }
    }

    // "report.docx" -> "report (conflict from iPhone 2026-12-14 1530).docx"
    static func conflictName(_ rel: String, _ who: String, _ t: Int64) -> String {
        let (stem, ext) = SyncPath.stem(SyncPath.name(rel))
        let w = (who.isEmpty ? "another device" : who).replacingOccurrences(of: "[/\\\\:]", with: "_", options: .regularExpression)
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyy-MM-dd HHmm"
        let name = "\(stem) (conflict from \(w.prefix(40)) \(f.string(from: Date(timeIntervalSince1970: Double(t) / 1000))))\(ext)"
        return SyncPath.join(SyncPath.parent(rel), name)
    }
    private static let conflict = try! NSRegularExpression(pattern: " \\(conflict from .+ \\d{4}-\\d\\d-\\d\\d \\d{4}\\)(\\.[^/]*)?$")
    static func isConflictCopy(_ rel: String) -> Bool {
        guard rel.utf8.contains(UInt8(ascii: "(")) else { return false }
        return conflict.firstMatch(in: rel, range: NSRange(rel.startIndex..., in: rel)) != nil
    }
}

// What isn't synced in a folder, one pattern per line, as in a .gitignore: # a comment, ! back in, a
// trailing / folders only, a / at the start or in the middle from the folder's top, * ? [a-z] within a
// name, ** across folders. Upper and lower case are the same, as on Android. A file in a folder left out
// can't be taken back in.
struct SyncIgnore {
    private struct Rule { let re: NSRegularExpression; let dirOnly: Bool; let back: Bool }
    private let rules: [Rule]

    init(_ text: String) {
        rules = SyncRules.nfc(text).utf8.split(separator: UInt8(ascii: "\n"), omittingEmptySubsequences: false).prefix(500)
            .compactMap { Self.rule(String(decoding: $0, as: UTF8.self)) }
    }

    private static func rule(_ raw: String) -> Rule? {
        var l = Array(raw.unicodeScalars)
        while l.last == "\r" { l.removeLast() }
        while l.last == " ", !(l.count > 1 && l[l.count - 2] == "\\") { l.removeLast() }
        if l.isEmpty || l[0] == "#" || l.count > 500 { return nil }
        let back = l[0] == "!"
        if back { l.removeFirst() }
        let dirOnly = l.last == "/"
        while l.last == "/" { l.removeLast() }
        if l.isEmpty { return nil }
        let anchored = l.contains("/")
        while l.first == "/" { l.removeFirst() }
        let esc = { (c: Unicode.Scalar) in NSRegularExpression.escapedPattern(for: String(c)) }
        let at = { (i: Int, s: String) in Array(l[i...].prefix(s.unicodeScalars.count)) == Array(s.unicodeScalars) }
        var b = anchored ? "^" : "^(?:.*/)?"
        var i = 0
        while i < l.count {
            let c = l[i]
            if at(i, "**/"), i == 0 || l[i - 1] == "/" { b += "(?:.*/)?"; i += 3; continue }
            if at(i, "/**"), i + 3 == l.count { b += "/.+"; i += 3; continue }
            if c == "*" {
                b += "[^/]*"
                while i + 1 < l.count, l[i + 1] == "*" { i += 1 }
            } else if c == "?" { b += "[^/]" }
            else if c == "[" {
                let first = i + (i + 1 < l.count && (l[i + 1] == "!" || l[i + 1] == "^") ? 3 : 2)
                if first <= l.count, let end = l[first...].firstIndex(of: "]") {
                    var set = Array(l[(i + 1)..<end])
                    let not = set.first == "!" || set.first == "^"
                    if not { set.removeFirst() }
                    b += not ? "[^/" : "["
                    for x in set { if "\\[]&^".unicodeScalars.contains(x) { b += "\\" }; b.unicodeScalars.append(x) }
                    b += "]"
                    i = end
                } else { b += "\\[" }
            } else if c == "\\", i + 1 < l.count { i += 1; b += esc(l[i]) }
            else { b += esc(c) }
            i += 1
        }
        guard let re = try? NSRegularExpression(pattern: b + "\\z", options: [.caseInsensitive]) else { return nil }
        return Rule(re: re, dirOnly: dirOnly, back: back)
    }

    private func one(_ rel: String, _ dir: Bool) -> Bool {
        var out = false
        for r in rules where (!r.dirOnly || dir) && r.back == out && r.re.firstMatch(in: rel, range: NSRange(rel.startIndex..., in: rel)) != nil { out = !r.back }
        return out
    }

    // rel (a folder: dir) isn't synced, on its own or through a folder it is in.
    func matches(_ rel: String, dir: Bool = false) -> Bool {
        if rules.isEmpty { return false }
        var above = ""
        for p in SyncPath.parts(rel).dropLast() {
            above = SyncPath.join(above, p)
            if one(above, true) { return true }
        }
        return one(rel, dir)
    }
}
