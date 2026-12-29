// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the computer makes of a film while it's watched (the plugin's lib/convert.js: fragmented MP4, one picture and at
// most one sound), taken apart into pictures and sounds, for iOS to show (LibraryMade.swift): its player opens no file
// that is still being made. Pieces go in as they come, however cut. Foundation only: tested on the Mac (ios/tests/library).
import Foundation

struct LibraryBoxes {
    struct Track { let id: Int, video: Bool, codec: String; var scale = 1; var config = Data(); var width = 0, height = 0, wide = 1, high = 1, rate = 0, channels = 0; fileprivate var dur = 0, size = 0, flags = 0 }
    struct Sample { let track: Int, video: Bool; let at: Double, shown: Double, long: Double, whole: Bool; let data: Data } // seconds; at: its turn to be decoded
    enum Bad: Error { case cut, odd, huge }

    private(set) var tracks: [Track] = []
    private var had = Data()
    private var moof = Data()
    static let most = 64_000_000 // of one piece of film

    // → the samples that are whole now
    mutating func add(_ d: Data) throws -> [Sample] {
        had.append(d)
        var out: [Sample] = []
        while had.count >= 8 {
            let r = Reader(had)
            var n = r.u32(0), head = 8
            if n == 1 { guard had.count >= 16 else { break }; n = r.u64(8); head = 16 }
            guard n >= head else { throw Bad.odd }
            guard n <= Self.most else { throw Bad.huge }
            guard had.count >= n else { break }
            let box = Data(had.prefix(n)), kind = r.name(4)
            had = Data(had.dropFirst(n))
            switch kind {
            case "moov": try movie(box.dropFirst(head))
            case "moof": moof = box
            case "mdat": if !moof.isEmpty { try fragment(moof, box, &out); moof = Data() }
            default: break
            }
        }
        return out
    }

    private struct Reader {
        let d: Data
        init(_ d: Data) { self.d = d }
        func u8(_ i: Int) -> Int { i >= 0 && i < d.count ? Int(d[d.startIndex + i]) : 0 }
        func u16(_ i: Int) -> Int { u8(i) << 8 | u8(i + 1) }
        func u32(_ i: Int) -> Int { u16(i) << 16 | u16(i + 2) }
        func u64(_ i: Int) -> Int { u8(i) > 127 ? -1 : u32(i) << 32 | u32(i + 4) }
        func i32(_ i: Int) -> Int { Int(Int32(truncatingIfNeeded: u32(i))) }
        func name(_ i: Int) -> String { String(decoding: d.dropFirst(i).prefix(4), as: UTF8.self) }
    }
    private static func boxes(_ d: Data) throws -> [(String, Data)] {
        var out: [(String, Data)] = [], i = 0
        let r = Reader(d)
        while i + 8 <= d.count {
            let n = r.u32(i)
            guard n >= 8, i + n <= d.count else { throw Bad.cut }
            out.append((r.name(i + 4), Data(d.dropFirst(i + 8).prefix(n - 8))))
            i += n
        }
        return out
    }
    private static func find(_ d: Data, _ path: String...) throws -> Data? {
        var d = d
        for p in path { guard let x = try boxes(d).first(where: { $0.0 == p }) else { return nil }; d = x.1 }
        return d
    }

    private mutating func movie(_ d: Data) throws {
        var l: [Track] = []
        for (k, trak) in try Self.boxes(Data(d)) where k == "trak" {
            guard let tkhd = try Self.find(trak, "tkhd"), let mdhd = try Self.find(trak, "mdia", "mdhd"), let stsd = try Self.find(trak, "mdia", "minf", "stbl", "stsd") else { throw Bad.odd }
            let h = Reader(tkhd), m = Reader(mdhd)
            guard let (codec, e) = try Self.boxes(Data(stsd.dropFirst(8))).first else { throw Bad.odd }
            let x = Reader(e), video = ["avc1", "avc3", "hvc1", "hev1"].contains(codec)
            guard video || codec == "mp4a" else { continue }
            var t = Track(id: h.u32(h.u8(0) == 1 ? 20 : 12), video: video, codec: codec)
            t.scale = max(1, m.u32(m.u8(0) == 1 ? 20 : 12))
            let more = try Self.boxes(Data(e.dropFirst(video ? 78 : 28)))
            if video {
                t.width = x.u16(24); t.height = x.u16(26)
                t.config = more.first { $0.0 == "avcC" || $0.0 == "hvcC" }?.1 ?? Data()
                if let p = more.first(where: { $0.0 == "pasp" })?.1 { let r = Reader(p); if r.u32(0) > 0, r.u32(4) > 0 { t.wide = r.u32(0); t.high = r.u32(4) } }
            } else {
                t.channels = x.u16(16); t.rate = x.u16(24)
                t.config = Data((more.first { $0.0 == "esds" }?.1 ?? Data()).dropFirst(4)) // the whole description: what iOS calls the cookie
            }
            guard !t.config.isEmpty else { throw Bad.odd }
            l.append(t)
        }
        for (k, x) in try Self.boxes(try Self.find(Data(d), "mvex") ?? Data()) where k == "trex" {
            let r = Reader(x)
            if let i = l.firstIndex(where: { $0.id == r.u32(4) }) { l[i].dur = r.u32(12); l[i].size = r.u32(16); l[i].flags = r.u32(20) }
        }
        tracks = l
    }

    // Its table (moof, whole) and its bytes (mdat, whole, right after it).
    private func fragment(_ table: Data, _ bytes: Data, _ out: inout [Sample]) throws {
        for (k, traf) in try Self.boxes(Data(table.dropFirst(8))) where k == "traf" {
            var t: Track?, time = 0, at = table.count + 8
            for (k, x) in try Self.boxes(traf) {
                let r = Reader(x), f = r.u32(0) & 0xffffff
                switch k {
                case "tfhd":
                    t = tracks.first { $0.id == r.u32(4) }
                    var i = 8
                    if f & 1 != 0 { throw Bad.odd } // places in the whole stream: not what is asked for
                    if f & 2 != 0 { i += 4 }
                    if f & 8 != 0 { t?.dur = r.u32(i); i += 4 }
                    if f & 16 != 0 { t?.size = r.u32(i); i += 4 }
                    if f & 32 != 0 { t?.flags = r.u32(i) }
                case "tfdt": time = r.u8(0) == 1 ? r.u64(4) : r.u32(4)
                case "trun":
                    guard let t = t else { continue }
                    let n = r.u32(4), later = r.u8(0) == 1
                    var i = 8, first: Int?
                    if f & 1 != 0 { at = r.i32(i); i += 4 }
                    if f & 4 != 0 { first = r.u32(i); i += 4 }
                    let row = [0x100, 0x200, 0x400, 0x800].filter { f & $0 != 0 }.count * 4
                    guard n >= 0, i + n * row <= x.count else { throw Bad.cut }
                    for s in 0..<n {
                        var dur = t.dur, size = t.size, flags = s == 0 ? first ?? t.flags : t.flags, shift = 0
                        if f & 0x100 != 0 { dur = r.u32(i); i += 4 }
                        if f & 0x200 != 0 { size = r.u32(i); i += 4 }
                        if f & 0x400 != 0 { flags = r.u32(i); i += 4 }
                        if f & 0x800 != 0 { shift = later ? r.i32(i) : r.u32(i); i += 4 }
                        let from = at - table.count
                        guard from >= 8, from + size <= bytes.count else { throw Bad.cut }
                        let scale = Double(t.scale)
                        if size > 0 { out.append(Sample(track: t.id, video: t.video, at: Double(time) / scale, shown: Double(time + shift) / scale, long: Double(dur) / scale, whole: flags & 0x10000 == 0, data: Data(bytes.dropFirst(from).prefix(size)))) }
                        time += dur; at += size
                    }
                default: break
                }
            }
        }
    }
}
