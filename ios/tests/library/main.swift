// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ios/TwinDesk/Core/LibraryQueue.swift, as android's LibraryQueueTest. Run: ios/tests/library/run.sh
import Foundation
var bad = 0
func check(_ ok: Bool, _ what: String) { if !ok { bad += 1; print("FAIL \(what)") } }
func id(_ n: Int) -> String { let h = String(n, radix: 16); return String(repeating: "0", count: 20 - h.count) + h }
let l = (1...10).map(id)

var q = LibraryQueue()
q.set(l + ["x", id(3).uppercased() + "A"], 99); check(q.ids == l && q.at == 9, "only ids, and a place that is there")
q.set(l, 2); check(q.id == id(3) && q.after(2) == [id(4), id(5)], "what comes")
q.shuffle(true); check(q.id == id(3) && Array(q.ids[...2]) == Array(l[...2]) && Set(q.ids) == Set(l), "mixed: only what comes")
let o = q.order()!; check(o.map { q.ids[$0] } == l, "its order goes along")
var r = LibraryQueue(); r.set(q.ids, q.at, mix: true, order: o); r.shuffle(false); check(r.ids == l && r.id == id(3), "and is back elsewhere")
q.shuffle(false); check(q.ids == l && q.at == 2, "unmixed: as before")
q.set(l, 9); check(!q.next(byItself: true), "the end"); q.again("all"); check(q.next(byItself: true) && q.at == 0, "all again")
q.set(l, 8); check(q.after(5) == [id(10), id(1), id(2), id(3), id(4)], "what comes, round again")
q.again("one"); check(q.next(byItself: true) && q.at == 8 && q.after(3).isEmpty, "this one again"); check(q.next(byItself: false) && q.at == 9, "but not when asked"); q.again("nonsense"); check(q.rep == "one", "unknown: as it was")
q.again("off"); q.set(l, 2); check(q.add([id(20)], next: true) && q.ids[3] == id(20) && q.add([id(21)], next: false) && q.ids.last == id(21), "added")
check(!q.take(2, id(3)) && !q.take(1, id(9)) && q.take(0, id(1)) && q.at == 1 && q.id == id(3), "taken out, not the one that plays")
q.clear(keep: true); check(q.ids == [id(3)] && q.at == 0, "cleared but for this one"); q.clear(keep: false); check(q.id == "" && !q.next(byItself: false) && !q.go(0) && !q.prev(), "empty")
check(q.add(l, next: true) && q.ids == l, "added to none")
q.set((0..<4999).map(id), 0); check(!q.add([id(1), id(2)], next: false) && q.ids.count == 4999, "full")
var same = LibraryQueue(); same.set([id(1), id(1), id(2)], 0); same.shuffle(true); check(same.order().map { Set($0).count } == 3, "one song twice")
var back = LibraryQueue(); back.restore(l, 3, mix: true, rep: "all", was: Array(l.reversed())); check(back.order() != nil && back.rep == "all", "as it was left"); back.restore(l, 3, mix: true, rep: "", was: [id(1)]); check(back.order() == nil, "a wrong order isn't kept")

var p = LibraryParts()
check(p.until(5) == 5 && p.missing(0, 100) == 0 && !p.whole(100) && !p.whole(0), "nothing yet")
p.add(0, 10); p.add(20, 30); check(p.until(3) == 10 && p.until(10) == 10 && p.hole(10, 100) == 20 && p.missing(25, 100) == 30, "holes")
p.add(10, 20); check(p.until(0) == 30, "joined"); p.add(90, 100); check(p.missing(95, 100) == 30 && p.hole(30, 100) == 90, "from the end back to the first hole")
p.add(25, 95); check(p.whole(100) && p.missing(50, 100) == nil, "whole"); p.add(5, 5); check(p.whole(100), "nothing added")
// Any order of pieces ends whole.
for _ in 0..<200 { var x = LibraryParts(); for k in (0..<40).shuffled() { x.add(k * 7, k * 7 + 7 + Int.random(in: 0...9)) }; check(x.whole(280), "any order") }
// ---- the downloads as a library (LibraryShelf.swift), as android's LibraryShelfTest ----
typealias Row = [String: Any]
func song(_ i: Int, _ t: String, _ a: String, _ b: String, _ n: Int, y: Int = 0, g: String = "", who: String = "") -> Row { ["i": id(i), "t": t, "a": a, "A": who, "b": b, "n": n, "y": y, "g": g, "l": 100, "c": n == 2 ? 1 : 0, "al": b.isEmpty ? "" : LibraryShelf.norm(b) + "|x"] }
func ask(_ q: String = "", _ by: Row = [:], _ more: Row = [:]) -> Row { more.merging(["q": q, "by": by]) { a, _ in a } }
func said(_ r: Row, _ k: String = "t") -> [String] { (r["rows"] as! [Row]).map { $0[k] as? String ?? "" } }
func total(_ r: Row) -> Int { r["total"] as! Int }
var sh = LibraryShelf()
for r in [song(1, "Uno", "Caifanes", "El Silencio", 2, y: 1992, g: "Rock"), song(2, "Dos", "Caifanes", "El Silencio", 1, y: 1992, g: "Rock"), song(3, "Canción", "Ágora", "Otro", 1, y: 2001), song(4, "Uno más", "Beto", "Mezcla", 1, who: "Varios"), song(5, "Sin nada", "", "", 0)] { sh.put(r) }
sh.lists = [LibraryShelf.List(id: "p", name: "Mía", ids: [id(4), id(9), id(1)])]
check(LibraryShelf.norm(" Ágora, S.A. Straße №5 ") == "agora s a strasse no5", "plain words: \(LibraryShelf.norm(" Ágora, S.A. Straße №5 "))")
check(said(sh.list(ask())) == ["Canción", "Uno más", "Dos", "Uno", "Sin nada"], "all, in order")
check(said(sh.list(ask("UNO"))) == ["Uno", "Uno más"], "the best first"); check(said(sh.list(ask("agora cancion"))) == ["Canción"] && total(sh.list(ask("zzz"))) == 0, "without accents")
check(said(sh.list(ask("", ["album": "el silencio|x"]))) == ["Dos", "Uno"] && said(sh.list(ask("", ["artist": "varios"]))) == ["Uno más"] && total(sh.list(ask("", ["artist": "beto"]))) == 1, "of an album, of an artist")
check(said(sh.list(ask("", ["list": "p"]))) == ["Uno más", "Uno"] && total(sh.list(ask("", ["list": "x"]))) == 0, "a playlist's own order, only what is here"); check(total(sh.list(ask("", ["in": ["d", "x"]]))) == 0, "no folders")
let pg = sh.list(ask("", [:], ["at": 3, "n": 1])); check(total(pg) == 5 && pg["length"] as? Double == 500 && said(pg) == ["Uno"], "a page")
let ga = sh.groups(ask("", [:], ["kind": "artist"])); check(said(ga, "name") == ["Ágora", "Caifanes", "Varios"], "artists")
for k in ["artist", "album", "genre", "year"] { for r in sh.groups(ask("", [:], ["kind": k]))["rows"] as! [Row] { check(r["n"] as? Int == total(sh.list(ask("", [k: r["k"]!]))), "\(k) opens on its songs") } }
check(said(sh.groups(ask("", [:], ["kind": "year"])), "name") == ["2001", "1992"], "years, the last first"); let gb = sh.groups(ask("silen", [:], ["kind": "album"])); check(said(gb, "name") == ["El Silencio"] && said(gb, "c") == [id(1)], "albums, with a cover"); check(total(sh.groups(ask("", [:], ["kind": "toString"]))) == 0, "unknown: none")
let pl = sh.ids(ask("", [:], ["from": id(1), "pos": 3])), pi = pl["ids"] as! [String]; check(pl["at"] as? Int == 3 && pi.count == 5, "played from it"); check(sh.ids(ask("", [:], ["from": id(1), "pos": 0]))["at"] as? Int == 3, "a wrong place: found by its name")
let mx = sh.ids(ask("", [:], ["from": id(1), "mix": true])), mi = mx["ids"] as! [String], mo = mx["order"] as! [Int]; check(mi[0] == id(1) && mo.map { mi[$0] } == pi, "mixed, and its order goes along")
sh.put(song(8, "Avatar", "", "", 0).merging(["v": 1]) { _, b in b }); check(total(sh.list(ask())) == 5 && total(sh.list(ask("", ["dl": 1]))) == 6 && said(sh.list(ask("", ["video": 1]))) == ["Avatar"], "videos apart, but for the downloads' own list")
sh.remove(id(1)); check(!sh.has(id(1)) && sh.has(id(2)) && said(sh.list(ask("", ["list": "p"]))) == ["Uno más"], "taken off")
// As it comes back from its file: numbers are NSNumber then.
var again = LibraryShelf(); for r in try! JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject: sh.rows)) as! [Row] { again.put(r) }; check(total(again.list(ask("", ["year": 1992]))) == 1 && said(again.groups(ask("", [:], ["kind": "year"])), "name") == ["2001", "1992"], "kept and read again")
// A video among them: only where videos are asked for, or both; how far it was watched stays with it.
var mix = LibraryShelf(); mix.put(song(1, "Song", "A", "B", 1)); var clip = song(2, "Film", "A", "", 0); clip["v"] = 1; mix.put(clip)
check(mix.films == 1 && mix.count == 2 && total(mix.list(ask(""))) == 1 && total(mix.list(ask("", ["video": 1]))) == 1 && total(mix.list(ask("", ["dl": 1]))) == 2, "videos apart from songs")
clip["at"] = 61; mix.put(clip); check(mix.count == 2 && (mix.row(id(2))?["at"] as? Int) == 61, "how far it was watched"); mix.remove(id(2)); check(mix.films == 0, "a video removed")

// ---- films (LibraryCues.swift, LibraryBoxes.swift) ----
let cu = LibraryCues("\u{FEFF}WEBVTT\r\n\r\nNOTE x\r\n\r\n1\r\n00:00:01,000 --> 00:00:04,000\r\nHola <b>tú</b>\r\n{\\an8}arriba\r\n\r\n2\r\n00:03.5 --> 00:06.000\r\n<i>&lt;y&gt; tú</i>\r\n\r\nbasura\r\n\r\n01:02:03,250 --> 01:02:02,000\r\nal revés")
check(cu.all.count == 2 && [0, 2, 3.7, 5, 7].map(cu.at) == ["", "Hola tú\narriba", "Hola tú\narriba\n<y> tú", "<y> tú", ""], "subtitles: \(cu.all)"); check(LibraryCues("").at(1) == "" && LibraryCues("a --> b\n-->").all.isEmpty, "none")
var fb = FilmBlocks(places: 4, ahead: 3, block: 100)
check(fb.next(0) == 0 && fb.next(0) == nil, "its size first"); check(fb.size(950) && !fb.size(951) && fb.count == 10 && fb.length(9) == 50 && fb.length(10) == 0, "its size"); fb.have(0, fb.room(0))
check([fb.next(0), fb.next(0), fb.next(0)] == [1, 2, nil], "only a way ahead"); fb.missed(1); check(fb.next(0) == 1, "again"); for b in [1, 2] { fb.have(b, fb.room(0)) }
check(fb.next(8) == 8, "a jump"); fb.have(8, fb.room(8)); _ = fb.at(0); let pl9 = fb.room(8); fb.have(9, pl9); check(!fb.has(1) && fb.has(0) && fb.has(8) && fb.at(9) == pl9, "the place of the one used the longest ago"); check(fb.next(9) == nil && fb.next(50) == nil, "the end")
let film = [UInt8](try! Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
for step in [film.count, 180_000, 1000, 7, 1] {
    var bx = LibraryBoxes(), l: [LibraryBoxes.Sample] = [], i = 0
    while i < film.count { l += try! bx.add(Data(film[i..<min(film.count, i + step)])); i += step }
    let v = l.filter(\.video), a = l.filter { !$0.video }
    check(bx.tracks.count == 2 && bx.tracks[0].video && bx.tracks[0].codec == "avc1" && bx.tracks[0].width == 160 && bx.tracks[0].height == 90 && bx.tracks[0].config.first == 1 && bx.tracks[1].rate == 44100 && bx.tracks[1].channels == 2 && bx.tracks[1].config.first == 3, "its tracks, in pieces of \(step)")
    check(v.count == 30 && a.count == 131 && v.filter(\.whole).count == 3 && v[0].whole && !v[1].whole, "its pictures and sounds: \(v.count) \(a.count) \(v.filter(\.whole).count)")
    check(abs(v[0].at) < 0.001 && abs(v[0].shown - 0.2) < 0.001 && abs(v[1].shown - 0.6) < 0.001 && v[0].data.count == 1425 && v[1].data.count == 146 && abs(v[0].long - 0.1) < 0.001 && a.last!.data.count == 7, "when and how much: \(v[0].shown) \(v[1].shown) \(v[0].data.count)")
    check(v.allSatisfy { s in var n = 0; let b = [UInt8](s.data); while n + 4 <= b.count { let k: Int = b[n..<n + 4].reduce(0) { $0 << 8 | Int($1) }; n += 4 + k }; return n == b.count }, "whole pictures")
}
// Broken in any place: an error or less of it, never a crash.
for _ in 0..<400 { var f = film; for _ in 0..<Int.random(in: 1...6) { f[Int.random(in: 0..<min(f.count, 3000))] = UInt8.random(in: 0...255) }; var bx = LibraryBoxes(); _ = try? bx.add(Data(f)) }
var hg = LibraryBoxes(); check((try? hg.add(Data([0x7f, 0xff, 0xff, 0xff] + "mdat".utf8))) == nil, "too big a piece")

print(bad == 0 ? "library: ok" : "library: \(bad) failed"); exit(bad == 0 ? 0 : 1)
