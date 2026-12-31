// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's screen through TdStream (docs/tdstream.md), as android/…/TdPicture.kt: native/screen/ios/view.mm takes it off
// the network, decodes it and shows it on a layer under viewer.html. The page stays on top, see-through, with all it does:
// touch, the Pencil, zoom, keyboard, the gamepad. With an older computer, on the cable, over Bluetooth, or in a build without
// the library (native/screen/ios/build.sh), the page plays WebRTC itself as before.
import AVFoundation
import UIKit
#if targetEnvironment(simulator)
import WebKit
#endif

// Everything here is on the main thread.
final class TdPicture {
    // Is it in this build? Said to the computer in hello (Link).
    #if TDSTREAM
    static let there = true
    #else
    static let there = false
    #endif

    private final class Shown: UIView {
        override class var layerClass: AnyClass { AVSampleBufferDisplayLayer.self }
        var video: AVSampleBufferDisplayLayer { layer as! AVSampleBufferDisplayLayer }
    }
    private final class Box: UIView {
        var onSize: () -> Void = {}
        override func layoutSubviews() { super.layoutSubviews(); onSize() }
    }

    private let picture = Shown()
    private let box = Box()
    var view: UIView { box }
    var post: (JSON) -> Void = { _ in }
    var pageGone: () -> Void = {} // the page crashed and starts anew: it knows of no picture
    private var session = 0
    private var w = 0, h = 0
    var showing: Bool { w > 0 }
    private(set) var loud = 0 // how loud the sound with it was lately, 0...1000
    // Is it heard? The page's: the setting, and does the computer send any.
    var sound = false { didSet { applySound() } }

    init() {
        box.backgroundColor = .black
        box.clipsToBounds = true
        box.isUserInteractionEnabled = false
        picture.video.videoGravity = .resize // fit() gives it the picture's own shape
        picture.video.backgroundColor = UIColor.black.cgColor
        box.addSubview(picture)
        box.onSize = { [weak self] in self?.fit() }
        #if TDSTREAM
        let n = NotificationCenter.default
        away = [
            n.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in self?.look(false) },
            n.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
                self?.since = Self.now // iOS had stopped us: nothing was heard, and it isn't the line's fault
                self?.look(true)
            },
        ]
        #endif
    }

    // The page's zoom, in the screen's own pixels.
    func place(x: Double, y: Double, zoom: Double) {
        guard x.isFinite, y.isFinite, zoom.isFinite, zoom > 0 else { return }
        let k = Double(box.window?.screen.scale ?? UIScreen.main.scale)
        picture.transform = CGAffineTransform(translationX: x / k, y: y / k).scaledBy(x: zoom, y: zoom)
    }

    // The whole picture in the middle, as the page counts it (viewer.js fitRect).
    private func fit() {
        let all = box.bounds.size
        guard all.width > 0, all.height > 0 else { return }
        let k = w > 0 && h > 0 ? min(all.width / CGFloat(w), all.height / CGFloat(h)) : 0
        let size = k > 0 ? CGSize(width: CGFloat(w) * k, height: CGFloat(h) * k) : all
        UIView.performWithoutAnimation { // bounds and center: its transform is the zoom
            picture.bounds = CGRect(origin: .zero, size: size)
            picture.center = CGPoint(x: all.width / 2, y: all.height / 2)
        }
    }

    static func key(_ hex: String) -> [UInt8]? {
        let d = Array(hex.utf8)
        guard d.count == 64 else { return nil }
        func n(_ c: UInt8) -> UInt8? { c >= 48 && c <= 57 ? c - 48 : c >= 97 && c <= 102 ? c - 87 : nil }
        var out: [UInt8] = []
        for i in stride(from: 0, to: 64, by: 2) {
            guard let a = n(d[i]), let b = n(d[i + 1]) else { return nil }
            out.append(a << 4 | b)
        }
        return out
    }

    #if TDSTREAM
    private var handle: OpaquePointer?
    private var failed: ((String) -> Void)?
    private var since = 0.0, statsAt = 0.0
    private var up = false
    private var loudest = 0
    private var timer: Timer?
    private var away: [NSObjectProtocol] = []

    deinit {
        for a in away { NotificationCenter.default.removeObserver(a) }
        timer?.invalidate()
        if let v = handle { DispatchQueue.global().async { tdview_close(v) } }
    }

    // Our port for the computer, or 0. failed(why): the line didn't come up, or broke; it's left by then.
    func join(session: Int, key: [UInt8], ip: String, port: Int, failed: @escaping (String) -> Void) -> Int {
        leave()
        guard key.count == 32, let p = UInt16(exactly: port), let v = tdview_open(key, ip, p, picture.video) else { return 0 }
        handle = v
        self.session = session
        self.failed = failed
        since = Self.now
        up = false
        statsAt = 0
        loudest = 0
        if UIApplication.shared.applicationState == .background { tdview_look(v, false) }
        applySound()
        again(0.05)
        return Int(tdview_port(v))
    }

    func leave() {
        timer?.invalidate()
        timer = nil
        if let v = handle {
            tdview_look(v, false) // now: the next one may want the layer at once
            DispatchQueue.global(qos: .userInitiated).async { tdview_close(v) } // the speaker may take its time to let go
        }
        handle = nil
        failed = nil
        loud = 0
        applySound()
        picture.video.flushAndRemoveImage()
        picture.transform = .identity
        w = 0; h = 0
        fit()
    }

    func shot() -> UIImage? { handle.flatMap { tdview_shot($0) } }

    private static var now: Double { ProcessInfo.processInfo.systemUptime * 1000 }

    private func look(_ on: Bool) { if let v = handle { tdview_look(v, on) } }

    private func applySound() {
        if let v = handle { tdview_sound(v, sound) }
        Background.shared.speaker(handle != nil && sound)
    }

    private func again(_ seconds: Double) {
        let t = Timer(timeInterval: seconds, repeats: false) { [weak self] _ in self?.tick() }
        RunLoop.main.add(t, forMode: .common) // also while something is scrolled
        timer = t
    }

    #if targetEnvironment(simulator)
    // For the test: what was decoded, what the layer makes of it, and the page over it.
    private func tell(_ v: OpaquePointer) {
        var px = [UInt8](repeating: 0, count: 16)
        if let i = tdview_shot(v)?.cgImage, let c = CGContext(data: &px, width: 2, height: 2, bitsPerComponent: 8, bytesPerRow: 8, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) {
            c.draw(i, in: CGRect(x: 0, y: 0, width: 2, height: 2))
        }
        let l = picture.video, rgb = stride(from: 0, to: 16, by: 4).map { String(format: "%02x%02x%02x", px[$0], px[$0 + 1], px[$0 + 2]) }.joined(separator: " ")
        NSLog("TdTest layer: decoded %@, status %d, error %@, flush %d, ready %d, frame %@, box %@, window %d, app %d", rgb, l.status.rawValue, String(describing: l.error), l.requiresFlushToResumeDecoding ? 1 : 0,
              l.isReadyForMoreMediaData ? 1 : 0, "\(picture.frame)", "\(box.frame)", box.window == nil ? 0 : 1, UIApplication.shared.applicationState.rawValue)
        let page = box.superview?.subviews.compactMap { $0 as? WKWebView }.first
        page?.evaluateJavaScript("[document.documentElement.className, document.body.className, getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).backgroundColor, innerWidth, innerHeight].join('|')") { a, e in
            NSLog("TdTest page: %@", "\(a ?? e ?? "?") opaque \(page?.isOpaque ?? true) views \(self.box.superview?.subviews.map { "\(type(of: $0))" } ?? [])")
        }
    }
    #endif

    private func tick() {
        guard let v = handle else { return }
        let said = tdview_stats(v), now = Self.now
        loudest = max(loudest, Int(said.loud))
        if said.heard >= 0 && said.heard < 1000 { up = true }
        if up ? said.heard > 5000 && now - since > 5000 : now - since > 6000 {
            let tell = failed
            let why = up ? "the other side has gone" : "the line didn’t come up"
            leave()
            tell?(why)
            return
        }
        if said.width > 0 && (w != Int(said.width) || h != Int(said.height)) {
            w = Int(said.width); h = Int(said.height)
            fit()
            post(msg("tds.size", ["session": session, "w": w, "h": h]))
        }
        if w > 0 && now - statsAt >= 1000 {
            statsAt = now
            loud = loudest; loudest = 0
            #if targetEnvironment(simulator)
            NSLog("TdTest %d %dx%d pictures %d refused %d bytes %d sounds %d loud %d", session, w, h, Int(said.pictures), Int(said.refused), Int(said.bytes), Int(said.sounds), loud)
            tell(v)
            #endif
            post(msg("tds.stats", ["session": session, "at": Int(now), "pictures": Int(said.pictures), "refused": Int(said.refused), "bytes": Int(said.bytes)]))
        }
        again(w > 0 ? 0.25 : 0.05)
    }
    #else
    func join(session: Int, key: [UInt8], ip: String, port: Int, failed: @escaping (String) -> Void) -> Int { 0 }
    func leave() {}
    func shot() -> UIImage? { nil }
    private func applySound() {}
    #endif
}

#if targetEnvironment(simulator)
// For native/screen/test/ios.js: -td.pair address:port pairs with it by itself (once), and the viewer opens.
enum TdTry {
    static func start(_ core: Core, _ ui: AppUI) {
        guard let a = UserDefaults.standard.string(forKey: "td.pair"), let c = a.lastIndex(of: ":"), let port = UInt16(a[a.index(after: c)...]) else { return }
        if core.store.hosts().isEmpty { core.link.startPairing(address: String(a[..<c]), port: port, name: "Host") }
        Timer.scheduledTimer(withTimeInterval: 0.3, repeats: true) { t in
            if core.link.pair?.phase == "code" { core.link.confirmCode() }
            if core.connected { ui.cover = .viewer; t.invalidate() }
        }
    }
}
#endif
