// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app's own viewer in the simulator, with the C++ engine sharing the Mac's screen (native/screen/test/ios.js starts both
// and reads what the engine and the app say): paired, the picture through TdStream, a tap on it, the app away and back, zoomed,
// and again with sound. As android/…/TdPictureTest.kt.
import XCTest

final class TdPictureTest: XCTestCase {
    private let colours = [0xc02020, 0x20a040, 0x2040c0, 0xd0c020] // native/screen/test/paint.mm
    private let env = ProcessInfo.processInfo.environment
    private let app = XCUIApplication()

    private struct Shot { let w: Int, h: Int, px: [UInt8]
        func at(_ x: Int, _ y: Int) -> Int { let i = (min(max(y, 0), h - 1) * w + min(max(x, 0), w - 1)) * 4; return Int(px[i]) << 16 | Int(px[i + 1]) << 8 | Int(px[i + 2]) }
    }

    private func shot(_ name: String) -> Shot {
        let s = XCUIScreen.main.screenshot()
        try? s.pngRepresentation.write(to: URL(fileURLWithPath: "\(env["TD_SEEN"]!)/\(name).png"))
        let i = s.image.cgImage!, w = i.width, h = i.height
        var px = [UInt8](repeating: 0, count: w * h * 4)
        let c = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        c.draw(i, in: CGRect(x: 0, y: 0, width: w, height: h))
        return Shot(w: w, h: h, px: px)
    }

    // Where a point of the computer's screen (0..1) is on this one.
    private func at(_ s: Shot, _ x: Double, _ y: Double) -> (Int, Int) {
        let size = env["TD_SIZE"]!.split(separator: "x").compactMap { Double($0) }
        let k = min(Double(s.w) / size[0], Double(s.h) / size[1])
        return (Int((Double(s.w) - size[0] * k) / 2 + size[0] * k * x), Int((Double(s.h) - size[1] * k) / 2 + size[1] * k * y))
    }

    private func far(_ a: Int, _ b: Int) -> Int { [16, 8, 0].map { abs((a >> $0 & 255) - (b >> $0 & 255)) }.max()! }

    private func wrong(_ s: Shot) -> String {
        colours.enumerated().compactMap { i, c in
            let (x, y) = at(s, i % 2 == 0 ? 0.25 : 0.75, i < 2 ? 0.25 : 0.75), p = s.at(x, y)
            return far(p, c) < 40 ? nil : String(format: "%d: %06x at %d,%d, not %06x", i, p, x, y, c)
        }.joined(separator: "; ")
    }

    @discardableResult
    private func right(_ name: String, _ seconds: Double) -> Shot {
        let end = Date().addingTimeInterval(seconds)
        while true {
            let s = shot(name), w = wrong(s)
            if w.isEmpty { return s }
            if Date() > end { XCTFail("\(name): never the right colours: \(w)"); return s }
            allow()
            Thread.sleep(forTimeInterval: 0.5)
        }
    }

    // What iOS asks about on a first start is over the picture.
    private func allow() {
        let b = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.buttons
        for name in ["Allow", "OK"] where b[name].exists { b[name].tap() }
    }

    private func start(_ sound: Bool) {
        app.launchArguments = ["-intro.v", "3.6", "-td.pair", env["TD_HOST"]!, "-screen.sound", sound ? "YES" : "NO", "-screen.touchpad", "NO"]
        app.launch()
    }

    func testAComputersScreen() {
        continueAfterFailure = false
        start(false)
        right("picture", 90)
        Thread.sleep(forTimeInterval: 6) // the bar goes by itself
        let s = right("picture", 10)

        let (x, y) = at(s, 0.25, 0.75) // ios.js hears it there
        app.coordinate(withNormalizedOffset: CGVector(dx: (Double(x) + 0.5) / Double(s.w), dy: (Double(y) + 0.5) / Double(s.h))).tap()
        Thread.sleep(forTimeInterval: 1)

        XCUIDevice.shared.press(.home)
        Thread.sleep(forTimeInterval: 8) // longer than a line may be silent
        XCTAssertFalse(wrong(shot("away")).isEmpty, "never away")
        app.activate()
        right("back", 40)

        // Two fingers: the page asks for more of it, and the picture under it follows.
        app.windows.firstMatch.pinch(withScale: 2, velocity: 2)
        Thread.sleep(forTimeInterval: 1.5)
        let z = shot("zoomed"), (l, t) = at(z, 0, 0)
        let edge = l > 8 ? z.at(l / 2, z.h / 2 - z.h / 8) : z.at(z.w / 4, t - 40)
        XCTAssert(l > 8 || t > 80, "no edge to look at")
        XCTAssertLessThan(far(edge, colours[0]), 40, String(format: "not zoomed: %06x", edge))
        app.terminate()

        start(true) // paired by now; ios.js looks for the tone
        right("sound", 60)
        Thread.sleep(forTimeInterval: 8)
        app.terminate()
        Thread.sleep(forTimeInterval: 1)
    }
}
