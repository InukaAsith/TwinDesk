// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick (docs/flick.md): photos held on the Files page, or files held over TwinDesk from another app, flicked off any side of
// the screen. They go to the computer and come in on the opposite side of its screen, at the same place along it (`flick`,
// shared/flick.js; the files go as any others do). The same as Android's Flick.kt. Its views: UI/FlickView.swift.
import ImageIO
import Photos
import UIKit

enum Flick {
    // Where it leaves the screen: the side, and the place along it from the top or the left (0 to 1).
    struct Off: Equatable { let side: String; let at: CGFloat }

    static let fast: CGFloat = 800 // pt/s: a flick
    static let border: CGFloat = 24 // pt: let go this close to a side counts too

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
        core.send(msg("flick", ["id": id, "do": "go", "side": opposite(off.side), "at": Double(off.at), "count": count, "files": files]))
        return id
    }

    // A small JPEG for it, in base64: 256 pixels, 64 KB at most.
    static func thumb(_ img: UIImage) -> String? {
        guard let s = img.jpegData(compressionQuality: 0.75)?.base64EncodedString(), s.count <= 64 * 1024 else { return nil }
        return s
    }

    static func thumb(file: URL) -> String? {
        let o: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 256]
        guard let s = CGImageSourceCreateWithURL(file as CFURL, nil), let c = CGImageSourceCreateThumbnailAtIndex(s, 0, o as CFDictionary) else { return nil }
        return thumb(UIImage(cgImage: c))
    }

    // Photos of the library, to the computer; off nil: sent, not flicked.
    static func send(_ core: Core, _ assets: [PHAsset], _ pics: [UIImage?], _ off: Off?) {
        guard core.connected, !assets.isEmpty else { return }
        if let off = off {
            let ble = core.link.viaBle
            let files: [JSON] = (0..<min(3, assets.count)).map { i in
                var f: JSON = ["name": PHAssetResource.assetResources(for: assets[i]).first?.originalFilename ?? "photo.jpg"]
                if !ble, i < pics.count, let p = pics[i], let t = thumb(p) { f["thumb"] = t } // over Bluetooth they'd wait in front of the rest
                return f
            }
            tell(core, off, count: assets.count, files: files)
        }
        core.hub.originals(of: assets) { urls in
            DispatchQueue.main.async { _ = core.files.send(urls) }
        }
    }
}
