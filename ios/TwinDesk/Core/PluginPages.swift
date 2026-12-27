// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins' pages on this iPhone or iPad (shared/plugin-phone.js, docs/plugins.md; android/…/PluginPages.kt). A plugin runs
// on the computer, never here: it gives the phone a page of its own, whose files come over the session and stay in this
// app's cache by version. The page (UI/PluginViews.swift) opens in a web view that reaches nothing but those files: no
// network, no files of the phone, no other page. What it asks goes to the plugin on the computer.
// Only when the computer offers one; nothing is loaded or kept in memory before a page is opened.
import Foundation
import CoreMotion
import UIKit

final class PluginPages: Feature {
    struct Page: Identifiable, Equatable {
        let id, name, title, desc, color, line, fill, html, ver: String
        let files: [(path: String, size: Int)]
        let uses: Set<String>
        static func == (a: Page, b: Page) -> Bool { a.id == b.id && a.ver == b.ver && a.title == b.title && a.uses == b.uses }
    }

    static let t = "plugin.ph"
    private static let most = 8 * 1024 * 1024
    // shared/plugin-model.js PHONE_USES, less 'voice': the keyboard here has dictation of its own.
    static let uses: Set<String> = ["notify", "motion", "clipboard", "share", "open"]

    static func matches(_ s: String, _ re: String) -> Bool { s.range(of: "^(?:\(re))$", options: .regularExpression) != nil && !s.contains("\n") }
    // A path inside the plugin's folder, and nowhere else.
    static func path(_ p: String) -> Bool {
        (1...200).contains(p.utf16.count) && p.components(separatedBy: "/").allSatisfy { matches($0, "[A-Za-z0-9_@+-][A-Za-z0-9_@+. -]*") }
    }

    // One page of the computer's offer, or nil when it isn't as it should be.
    static func parse(_ o: JSON) -> Page? {
        let id = o.str("p", max: 40), html = o.str("html", max: 200), ver = o.str("ver", max: 40), color = o.str("color", max: 9)
        guard let list = o["files"] as? [[Any]], (1...200).contains(list.count) else { return nil }
        let files = list.map { (path: ($0.first as? String) ?? "", size: $0.count > 1 ? (($0[1] as? NSNumber)?.intValue ?? -1) : -1) }
        guard matches(id, "[a-z][a-z0-9-]{1,39}"), matches(ver, "[0-9a-f]{8,40}"), files.allSatisfy({ path($0.path) && $0.size >= 0 && $0.size <= most }),
              files.contains(where: { $0.path == html }), files.reduce(0, { $0 + $1.size }) <= most else { return nil }
        let icon = o.obj("icon") ?? [:]
        return Page(id: id, name: o.str("name", max: 60), title: o.str("title", max: 40), desc: o.str("desc", max: 200),
                    color: matches(color, "#[0-9a-fA-F]{6}") ? color : "#7c5cff", line: icon.str("line", max: 2000), fill: icon.str("fill", max: 2000),
                    html: html, ver: ver, files: files, uses: Set((o["uses"] as? [String]) ?? []).intersection(uses))
    }

    // What the computer offers, and of it what shows here: all, less what was removed from this phone (General › Plugins).
    private(set) var offered: [Page] = [] // main thread
    private var off = Set(UserDefaults.standard.stringArray(forKey: "plugins.off") ?? []) // main thread
    var pages: [Page] { offered.filter { !off.contains($0.id) } }
    func shown(_ id: String) -> Bool { !off.contains(id) }
    // Removed: its page and what it kept here go. The plugin on the computer stays as it is.
    func setShown(_ id: String, _ on: Bool) {
        if on { off.remove(id) } else { off.insert(id) }
        UserDefaults.standard.set(off.sorted(), forKey: "plugins.off")
        if !on {
            Notifier.shared.cancelPlugin(id)
            try? FileManager.default.removeItem(at: root.appendingPathComponent(id))
            try? FileManager.default.removeItem(at: kept(id))
        }
        core.changed()
    }
    private let lock = NSLock()
    private var asks: [Int: (JSON) -> Void] = [:]
    private var seq = 0
    private var open: (id: String, to: (Any) -> Void)? // main thread: the page on the screen, and where its state goes
    // Answers given while the computer was away (iOS ends the session of an app that sleeps): it asks again once back.
    private var given: [String: (ok: Bool, at: Date)] = [:] // main thread

    override func onClosed() {
        lock.lock(); let left = Array(asks.values); asks = [:]; lock.unlock()
        for f in left { f(["e": "disconnected"]) }
        DispatchQueue.main.async { self.offered = []; self.core.changed() }
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        guard t == Self.t else { return false }
        switch m.str("k") {
        case "pages":
            let l = ((m["pages"] as? [JSON]) ?? []).prefix(40).compactMap(Self.parse)
            DispatchQueue.main.async { self.offered = l; self.core.changed() }
        case "a": take(m.int("q", -1))?(m)
        case "ask", "notify": DispatchQueue.main.async { self.note(m) }
        case "unask": Notifier.shared.cancel("plugin.\(m.str("p", max: 40))/\(m.int("i"))")
        case "state":
            let id = m.str("p", max: 40), s = m["s"] ?? NSNull()
            DispatchQueue.main.async { if let o = self.open, o.id == id { o.to(s) } }
        default: break
        }
        return true
    }

    // ---- notifications ----

    private func note(_ m: JSON) {
        guard let p = pages.first(where: { $0.id == m.str("p", max: 40) }), p.uses.contains("notify") else { return }
        let tag = "\(p.id)/\(m.int("i"))", ask = m.str("k") == "ask"
        if ask, let g = given.removeValue(forKey: tag), Date().timeIntervalSince(g.at) < 300 { answer(tag, g.ok); return }
        let yes = m.str("yes", max: 24), no = m.str("no", max: 24)
        Notifier.shared.plugin(tag, m.str("title", max: 100), "\(p.name) · \(core.host?.name ?? "")", m.str("text", max: 600), page: p.id,
                               buttons: ask ? (yes.isEmpty ? tr("Allow") : yes, no.isEmpty ? tr("Deny") : no) : nil)
    }

    // A question's button (Notifier): "<plugin>/<question>". Allow comes here only from an unlocked phone (.authenticationRequired).
    func answer(_ tag: String, _ ok: Bool) {
        let s = tag.split(separator: "/")
        guard s.count == 2, let i = Int(s[1]) else { return }
        if !core.connected || !core.send(msg(Self.t, ["k": "asked", "p": String(s[0]), "i": i, "ok": ok])) { given[tag] = (ok, Date()) }
    }

    // ---- what a page keeps here (TwinDesk.phone.store), one small file for each plugin ----

    private func kept(_ id: String) -> URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("plugin-store/\(id).json")
    }
    private func all(_ id: String) -> JSON { (try? Data(contentsOf: kept(id))).flatMap { try? JSONSerialization.jsonObject(with: $0) as? JSON } ?? [:] }
    func get(_ id: String, _ key: String) -> String { all(id).str(key, max: .max) }
    func set(_ id: String, _ key: String, _ v: String) -> Bool {
        var o = all(id)
        if v.isEmpty { o[key] = nil } else { o[key] = v }
        guard key.count <= 100, let d = try? JSONSerialization.data(withJSONObject: o), d.count <= 256 * 1024 else { return false }
        let f = kept(id)
        try? FileManager.default.createDirectory(at: f.deletingLastPathComponent(), withIntermediateDirectories: true)
        return (try? d.write(to: f, options: .atomic)) != nil
    }

    // ---- asking the plugin ----

    private func take(_ q: Int) -> ((JSON) -> Void)? { lock.lock(); defer { lock.unlock() }; return asks.removeValue(forKey: q) }

    // Something of the plugin there. done: {d} or {e}, once, on any thread.
    func ask(_ m: JSON, _ seconds: Double = 60, _ done: @escaping (JSON) -> Void) {
        lock.lock(); seq += 1; let q = seq; asks[q] = done; lock.unlock()
        var m = m
        m["q"] = q
        if !core.send(m) { take(q)?(["e": "disconnected"]); return }
        DispatchQueue.global().asyncAfter(deadline: .now() + seconds) { [weak self] in self?.take(q)?(["e": "no answer"]) }
    }

    func show(_ id: String, _ to: @escaping (Any) -> Void) { open = (id, to); _ = core.send(msg(Self.t, ["k": "open", "p": id])) }
    func hide(_ id: String) { if open?.id == id { open = nil; _ = core.send(msg(Self.t, ["k": "close", "p": id])) } }

    // ---- its files ----

    private var root: URL { FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("plugin-pages") }
    func dir(_ p: Page) -> URL { root.appendingPathComponent("\(p.id)/\(p.ver)") }

    // Fetches what is missing, one after the other. progress and done on the main thread; done: "" or why not.
    func fetch(_ p: Page, _ progress: @escaping (Double) -> Void, _ done: @escaping (String) -> Void) {
        let dir = self.dir(p), old = root.appendingPathComponent(p.id), fm = FileManager.default
        let end = { (e: String) in DispatchQueue.main.async { done(e) } }
        DispatchQueue.global(qos: .userInitiated).async {
            let want = p.files.filter { f in
                let a = try? fm.attributesOfItem(atPath: dir.appendingPathComponent(f.path).path)
                return (a?[.size] as? NSNumber)?.intValue != f.size || (a?[.type] as? FileAttributeType) != .typeRegular
            }
            let total = Double(max(1, want.reduce(0) { $0 + $1.size }))
            var got = 0
            func next(_ i: Int) {
                guard i < want.count else {
                    // The versions before it go.
                    for v in (try? fm.contentsOfDirectory(atPath: old.path)) ?? [] where v != p.ver { try? fm.removeItem(at: old.appendingPathComponent(v)) }
                    return end("")
                }
                let f = want[i]
                part(i, f.path, f.size, Data())
            }
            func part(_ i: Int, _ f: String, _ size: Int, _ buf: Data) {
                self.ask(msg(Self.t, ["k": "get", "p": p.id, "f": f, "at": buf.count]), 30) { a in
                    guard let d = a.obj("d"), let b = (d["data"] as? String).flatMap({ Data(base64Encoded: $0) }), d.int("size", -1) == size,
                          !(b.isEmpty && size > 0), buf.count + b.count <= size else { return end(a.str("e", max: 300).isEmpty ? "changed" : a.str("e", max: 300)) }
                    let all = buf + b
                    got += b.count
                    let at = Double(got) / total
                    DispatchQueue.main.async { progress(at) }
                    if all.count < size { return part(i, f, size, all) }
                    let to = dir.appendingPathComponent(f)
                    try? fm.createDirectory(at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
                    guard (try? all.write(to: to, options: .atomic)) != nil else { return end("no space") }
                    next(i + 1)
                }
            }
            next(0)
        }
    }
}

// The phone's turning: radians about its x, y and z added up between calls (about every 12 ms), and which way is up (against
// gravity, a unit vector), in the phone's frame; last, the seconds they were added up over: "x,y,z,upX,upY,upZ,s", or "null": no
// gyroscope. For the Remote (Web.swift: the air mouse, the presentation pointer) and plugins' pages.
final class PhoneMotion {
    private let m = CMMotionManager()

    init(_ out: @escaping (String) -> Void) {
        guard m.isDeviceMotionAvailable else { out("null"); return }
        m.deviceMotionUpdateInterval = 1.0 / 100
        var a = (0.0, 0.0, 0.0), last: TimeInterval = 0, sent: TimeInterval = 0, span = 0.0
        m.startDeviceMotionUpdates(to: .main) { d, _ in
            guard let d = d else { return }
            if last > 0 {
                let dt = d.timestamp - last
                if dt > 0 && dt < 0.1 { a.0 += d.rotationRate.x * dt; a.1 += d.rotationRate.y * dt; a.2 += d.rotationRate.z * dt; span += dt }
            }
            last = d.timestamp
            guard d.timestamp - sent >= 0.012 else { return }
            sent = d.timestamp
            let g = d.gravity
            out([a.0, a.1, a.2, -g.x, -g.y, -g.z, span].map { String(format: "%.6f", $0) }.joined(separator: ","))
            a = (0, 0, 0)
            span = 0
        }
    }

    func stop() { m.stopDeviceMotionUpdates() }
    deinit { m.stopDeviceMotionUpdates() }
}
