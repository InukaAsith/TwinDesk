// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick (docs/flick.md): photos lifted on the Flick page, or files held over TwinDesk from another app, flicked off any side of
// the screen. Held at a side they are half here and half on the computer, moving along with the hand. They go to the computer and come in on the opposite side of its screen, at the same place along it (`flick`,
// shared/flick.js; the files go as any others do). The same as Android's Flick.kt. Its views: UI/FlickView.swift.
import ImageIO
import Photos
import SwiftUI
import UIKit

enum Flick {
    // Where it leaves the screen: the side, and the place along it from the top or the left (0 to 1).
    struct Off: Equatable { let side: String; let at: CGFloat }

    static let fast: CGFloat = 800 // pt/s: a flick
    static let border: CGFloat = 34 // pt: at a side, held or let go
    static let away: CGFloat = 112 // pt: this far from it again, pulled back in
    // The held picture's own side is at the screen's by 84 pt, so there it begins, once the hand has gone 20 towards it (one lifted near
    // a side stays held). far: the furthest from that side since it was lifted, or pulled back in.
    static func begins(_ d: CGFloat, _ far: CGFloat) -> Bool { d <= border || (d <= 84 && far - d >= 20) }
    static let batch = "flick-" // how the id of a flicked batch begins (shared/flick-land.js)

    // The Flick page's settings (FlickSettings).
    static func here(_ store: Store) -> Bool { store.flag("flick.here", true) } // files flicked to this device are taken; off: refused, and nothing drawn
    static func drawn(_ store: Store) -> Bool { store.flag("flick.show", true) } // the animations, both ways

    // The hand let go at `p`, moving `v` pt/s, on a screen of `size`. nil: put down, not flicked.
    static func off(_ p: CGPoint, _ v: CGVector, _ size: CGSize) -> Off? {
        let w = size.width, h = size.height
        guard w > 0, h > 0 else { return nil }
        let x = min(max(p.x, 0), w), y = min(max(p.y, 0), h)
        let unit = { (n: CGFloat) in min(max(n, 0), 1) }
        if hypot(v.dx, v.dy) >= fast { // on along its way, to the first side it meets
            let tx = v.dx > 0 ? (w - x) / v.dx : v.dx < 0 ? x / -v.dx : .greatestFiniteMagnitude
            let ty = v.dy > 0 ? (h - y) / v.dy : v.dy < 0 ? y / -v.dy : .greatestFiniteMagnitude
            return tx < ty ? Off(side: v.dx > 0 ? "right" : "left", at: unit((y + v.dy * tx) / h))
                : Off(side: v.dy > 0 ? "bottom" : "top", at: unit((x + v.dx * ty) / w))
        }
        let near = [("left", x), ("right", w - x), ("top", y), ("bottom", h - y)].min { $0.1 < $1.1 }!
        guard near.1 <= border else { return nil }
        return Off(side: near.0, at: near.0 == "left" || near.0 == "right" ? y / h : x / w)
    }

    static func opposite(_ side: String) -> String { ["left": "right", "right": "left", "top": "bottom"][side] ?? "top" }

    // How fast the hand moves: over its last tenth of a second.
    struct Hand {
        private var seen: [(at: TimeInterval, p: CGPoint)] = []
        mutating func add(_ p: CGPoint, at: TimeInterval = ProcessInfo.processInfo.systemUptime) {
            seen.append((at, p))
            seen.removeAll { at - $0.at > 0.1 }
        }
        func speed(at now: TimeInterval = ProcessInfo.processInfo.systemUptime) -> CGVector {
            guard let a = seen.first, let b = seen.last, now - b.at < 0.08, b.at - a.at > 0.005 else { return .zero } // held still, then let go
            let t = CGFloat(b.at - a.at)
            return CGVector(dx: (b.p.x - a.p.x) / t, dy: (b.p.y - a.p.y) / t)
        }
    }

    // What the computer draws, sent before the files. Returns its id, for the small pictures.
    @discardableResult
    static func tell(_ core: Core, _ off: Off, count: Int, files: [JSON]) -> String {
        let id = String(UUID().uuidString.prefix(12))
        core.flick(["id": id, "do": "go", "side": opposite(off.side), "at": Double(off.at), "count": count, "files": files])
        return id
    }

    // A small JPEG for it, in base64: 256 pixels, 64 KB at most.
    static func thumb(_ img: UIImage) -> String? {
        let o = UIGraphicsImageRendererFormat()
        o.scale = 1
        o.opaque = true
        let k = min(1, 256 / max(1, max(img.size.width, img.size.height) * img.scale)) * img.scale, size = CGSize(width: max(1, img.size.width * k), height: max(1, img.size.height * k))
        let flat = UIGraphicsImageRenderer(size: size, format: o).image { c in UIColor.white.setFill(); c.fill(CGRect(origin: .zero, size: size)); img.draw(in: CGRect(origin: .zero, size: size)) } // an icon is see-through
        guard let s = flat.jpegData(compressionQuality: 0.75)?.base64EncodedString(), s.count <= 64 * 1024 else { return nil }
        return s
    }

    static func thumb(file: URL) -> String? {
        let o: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 256]
        guard let s = CGImageSourceCreateWithURL(file as CFURL, nil), let c = CGImageSourceCreateThumbnailAtIndex(s, 0, o as CFDictionary) else { return nil }
        return thumb(UIImage(cgImage: c))
    }

    // The system's own icon for a file of that kind.
    static func icon(_ name: String) -> UIImage? { UIDocumentInteractionController(url: URL(fileURLWithPath: "/" + (name.isEmpty ? "file" : name.replacingOccurrences(of: "/", with: "_")))).icons.last }

    // Photos and files, to the computer or the other phone. One that can't be read goes back on the shelf.
    static func send(_ core: Core, _ items: [FlickItem]) {
        guard core.flicks, !items.isEmpty else { return }
        core.hub.originals(of: items.compactMap { $0.asset }) { photos in
            DispatchQueue.global(qos: .userInitiated).async {
                var files: [URL] = [], left: [FlickItem] = []
                for x in items { if let u = x.url { if let c = FlickFolders.copy(u) { files.append(c) } else { left.append(x) } } }
                DispatchQueue.main.async {
                    if !core.flickFiles(photos + files) { left = items }
                    FlickShelf.shared.add(left)
                }
            }
        }
    }
}

// Where it goes: the computer, or the other phone (one of them has the session; Peer.swift).
extension Core {
    var flicks: Bool { connected || peer.connected }
    func flick(_ m: JSON) { if connected { send(msg("flick", m)) } else { peer.send(msg("flick", m)) } }
    func flickFiles(_ urls: [URL]) -> Bool {
        let id = Flick.batch + UUID().uuidString
        return connected ? files.send(urls, batch: id) : peer.sendFiles(urls, batch: id)
    }
}

// Files coming from the computer or another phone, drawn while TwinDesk is on the screen (iOS lets no app draw over another): `flick`, only a
// picture; the files come as ever.
final class FlickIn: Feature {
    private var id = "" // main thread

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        guard t == "flick" else { return false }
        DispatchQueue.main.async { self.told(m) }
        return true
    }
    override func onClosed() { DispatchQueue.main.async { FlickPile.shared.linkGone(self.core); if FlickShow.shared.incoming { FlickShow.shared.clear() } } }

    private func told(_ m: JSON) {
        let show = FlickShow.shared, what = m.str("do", max: 8), from = m.str("id", max: 64)
        let at = CGFloat(min(1, max(0, (m["at"] as? NSNumber)?.doubleValue ?? 0.5)))
        if what == "hold" || what == "go" {
            guard Flick.here(core.store), Flick.drawn(core.store), UIApplication.shared.applicationState == .active, FlickPile.shared.count == 0 else { return }
            if show.incoming, from == id, what == "go", show.phase == .hold { show.move(at); show.go(); return }
            let side = m.str("side", max: 8)
            guard ["left", "right", "top", "bottom"].contains(side) else { return }
            id = from
            show.begin(core, side: side, at: at, files: files(m), count: min(99999, max(1, m.int("count", 1))), incoming: true)
            if what == "go" { show.go() }
            return
        }
        guard show.incoming, from == id else { return }
        switch what {
        case "at": show.move(at)
        case "pics": show.pictures(files(m))
        case "off": show.off()
        default: break
        }
    }

    // What was said, made safe to draw.
    private func files(_ m: JSON) -> [JSON] {
        ((m["files"] as? [JSON]) ?? []).prefix(3).map { f in
            let t = f.str("thumb", max: 64 * 1024 + 1)
            return ["name": f.str("name", max: 200), "dir": f.bool("dir"), "thumb": t.count <= 64 * 1024 && Data(base64Encoded: t) != nil ? t : ""]
        }
    }
}

// The light at a side of this screen, for files that leave or come in there. A plugin's animation (UI/FlickScene.swift) draws in its
// place where the computer has one. Whatever is or isn't heard, it's gone within seconds.
final class FlickShow: ObservableObject {
    static let shared = FlickShow()
    enum Phase { case none, hold, go, off }
    @Published private(set) var phase = Phase.none
    @Published private(set) var side = "left"
    @Published private(set) var at: CGFloat = 0.5
    @Published private(set) var pics: [UIImage?] = []
    @Published private(set) var count = 0
    @Published private(set) var scene: FlickScene?
    @Published private(set) var under: FlickScene? // the light at the edge and the screen bent there, under it
    @Published private(set) var plain = false // the page can't draw here: our own simple light instead
    // Both pages loaded and waiting while the Flick page is open: they begin at once.
    private var spare: FlickScene?, spareScene: FlickScene?, spareOf = ""
    private var open = false
    private func lamp(_ core: Core) -> FlickScene { FlickScene(core, nil) { [weak self] in self?.dark(); self?.warm(core) } }
    private func play(_ core: Core, _ s: PluginPages.Scene) -> FlickScene { FlickScene(core, s) { [weak self] in self?.clear(); self?.warm(core) } }
    private static func name(_ s: PluginPages.Scene) -> String { "\(s.page.id) \(s.page.ver) " + (encodeJSON(["d": s.data]) ?? "") }
    func shown(_ core: Core, _ on: Bool) { open = on; warm(core) }
    func warm(_ core: Core) {
        guard open, core.flicks, Flick.drawn(core.store) else { spare?.destroy(); spare = nil; spareScene?.destroy(); spareScene = nil; return }
        core.pluginPages.again()
        let s = core.pluginPages.scene
        if spare?.dead == true { spare?.destroy(); spare = nil }
        if spareScene != nil, spareScene!.dead || s == nil || Self.name(s!) != spareOf { spareScene?.destroy(); spareScene = nil }
        if spare == nil, under == nil, s == nil || core.pluginPages.light != nil { spare = lamp(core) }
        if spareScene == nil, scene == nil, let s = s { spareScene = play(core, s); spareOf = Self.name(s) }
    }
    var still = "" // the screen as the files were lifted off it
    @Published private(set) var tint: UIColor = .white
    private(set) var incoming = false
    private(set) var went = Date.distantPast
    private var end: DispatchWorkItem?

    func begin(_ core: Core, side: String, at: CGFloat, files: [JSON], count: Int, incoming: Bool) {
        clear()
        self.side = side; self.at = at; self.count = count; self.incoming = incoming
        guard Flick.drawn(core.store) else { return } // the files go all the same
        tint = core.pluginPages.light ?? .white
        pics = incoming ? Self.images(files) : []
        core.pluginPages.again()
        if core.pluginPages.scene == nil || core.pluginPages.light != nil {
            if spare?.dead == true { spare?.destroy(); spare = nil }
            let u = spare ?? lamp(core)
            spare = nil
            u.begin(side: side, at: at, leaving: !incoming, count: count, files: [], light: core.pluginPages.light)
            under = u
            if incoming { FlickStill.take { [weak u] s in u?.still(s) } } else if !still.isEmpty { u.still(still) }
        }
        if let s = core.pluginPages.scene {
            let v = spareScene != nil && !spareScene!.dead && Self.name(s) == spareOf ? spareScene! : play(core, s)
            if v !== spareScene { spareScene?.destroy() }
            spareScene = nil
            v.begin(side: side, at: at, leaving: !incoming, count: count, files: files)
            scene = v
        }
        withAnimation(.easeOut(duration: 0.3)) { phase = .hold }
        over(11)
    }
    func move(_ at: CGFloat) { self.at = at; scene?.move(at); under?.move(at) }
    func pictures(_ files: [JSON]) { if incoming { pics = Self.images(files) }; scene?.pictures(files) }
    func go() {
        guard phase == .hold else { return }
        went = Date()
        scene?.go(at)
        under?.go(at)
        withAnimation(.easeOut(duration: 0.9)) { phase = .go }
        over(scene == nil ? (incoming ? 2.2 : 1.6) : 6) // the page itself ends before
    }
    func off() {
        guard phase == .hold else { return }
        scene?.off()
        under?.off()
        withAnimation(.easeOut(duration: 0.22)) { phase = .off }
        over(scene == nil && under == nil ? 0.25 : 1.2)
    }
    private func dark() {
        if under != nil, phase == .hold { plain = true } // no graphics here
        under?.destroy()
        if under != nil { under = nil }
    }
    func clear() {
        end?.cancel(); end = nil
        dark()
        if plain { plain = false }
        scene?.destroy()
        if scene != nil { scene = nil }
        if phase != .none { phase = .none }
        pics = []
        incoming = false
    }
    private func over(_ s: Double) {
        end?.cancel()
        let w = DispatchWorkItem { [weak self] in self?.clear() }
        end = w
        DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
    }
    private static func images(_ files: [JSON]) -> [UIImage?] {
        let l = files.map { f in Data(base64Encoded: f.str("thumb", max: 64 * 1024)).flatMap { UIImage(data: $0) } ?? (f.bool("dir") ? nil : Flick.icon(f.str("name", max: 200))) }
        return l.isEmpty ? [nil] : l.reversed()
    }
}
