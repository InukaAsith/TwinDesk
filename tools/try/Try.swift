// Temporary (try-ios.yml): a computer that comes and goes, and how the screen keeps up.
import UIKit
import SwiftUI

final class Try: NSObject {
    static let shared = Try()
    private var last: CFTimeInterval = 0, gaps: [Double] = [], on = false
    static func say(_ s: String) { print("RESULT " + s); fflush(stdout) }
    static func cpu() -> Double { // this (the main) thread's, ms
        var t = timespec(); clock_gettime(CLOCK_THREAD_CPUTIME_ID, &t); return Double(t.tv_sec) * 1000 + Double(t.tv_nsec) / 1e6
    }
    @objc private func frame(_ l: CADisplayLink) { if on, last > 0 { gaps.append((l.timestamp - last) * 1000) }; last = l.timestamp }
    private func begin() { gaps = []; on = true }
    private func end(_ name: String, _ c: Double) -> [Double] {
        on = false
        let late = gaps.filter { $0 > 25 }
        return [Self.cpu() - c, late.reduce(0) { $0 + $1 - 16.7 }, gaps.max() ?? 0, Double(late.count)]
    }

    func run() {
        let c0 = Self.cpu()
        let l = CADisplayLink(target: self, selector: #selector(frame)); l.add(to: .main, forMode: .common)
        let core = Core.shared
        for i in 1...3 { core.store.putHost(Computer(id: String(repeating: "\(i)", count: 32), name: "Computer \(i)", os: i == 2 ? "win" : "mac", address: "10.9.8.\(i)", port: 1, fp: "", token: "x", lastSeen: Double(i))) }
        Self.say("keychain works: \(core.store.hosts().count == 3)")
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { Self.say(String(format: "open: main thread %.0f ms in the first 4 s", Self.cpu() - c0)); self.cycle(0, [], []) }
    }

    private func cycle(_ n: Int, _ ups: [[Double]], _ downs: [[Double]]) {
        let core = Core.shared, link = core.link, h = core.store.hosts()[0]
        if n == 12 {
            let mid = { (l: [[Double]], i: Int) -> Double in let s = l.dropFirst(2).map { $0[i] }.sorted(); return s[s.count / 2] }
            for (name, l) in [("connect", ups), ("disconnect", downs)] {
                Self.say(String(format: "%@: main thread %.0f ms, late frames %.0f, time lost %.0f ms, longest frame %.0f ms (medians of 10)", name, mid(l, 0), mid(l, 3), mid(l, 1), mid(l, 2)))
            }
            return up(core, link, h) { Self.say("SHOT connected"); DispatchQueue.main.asyncAfter(deadline: .now() + 9) { self.down(core, link, h) { Self.say("SHOT idle") } } }
        }
        var u: [Double] = []
        begin(); let c = Self.cpu()
        up(core, link, h) {
            u = self.end("connect", c)
            self.begin(); let d = Self.cpu()
            self.down(core, link, h) { self.cycle(n + 1, ups + [u], downs + [self.end("disconnect", d)]) }
        }
    }

    private let q = DispatchQueue(label: "try")
    private func up(_ core: Core, _ link: Link, _ h: Computer, _ done: @escaping () -> Void) {
        q.async { link.host = h; link.state = "connecting"; core.linkChanged() }
        q.asyncAfter(deadline: .now() + 0.25) {
            link.state = "connected"; core.linkChanged(); core.linkWelcome(h, ["t": "welcome"])
            // What a computer says first, within a third of a second.
            let said: [JSON] = [["t": "dev.state", "can": ["lock": true, "sleep": true, "volume": true, "dnd": true], "volume": 0.4, "battery": 80], ["t": "clip.policy", "accept": true, "images": true],
                ["t": "pc.media", "title": "Song", "artist": "Artist", "app": "Music", "playing": true], ["t": "mesh.view", "devices": [["id": "a", "name": "A", "os": "mac", "self": true, "online": true], ["id": "b", "name": "B", "os": "win", "online": true]]]]
            for i in 0..<16 { self.q.asyncAfter(deadline: .now() + 0.02 * Double(i + 1)) { var m = said[i % 4]; if i % 4 == 0 { m["volume"] = 0.4 + Double(i) / 100 }; core.linkMessage(m.str("t"), m) } }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.6, execute: done)
    }
    private func down(_ core: Core, _ link: Link, _ h: Computer, _ done: @escaping () -> Void) {
        q.async { link.state = "idle"; core.linkChanged(); core.linkClosed(h, "local") }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2, execute: done)
    }
}
