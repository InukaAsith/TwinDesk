// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's terminal (core/engine/phoneterm.h, docs/protocol.md term.*): the Terminal page, and full screen, as
// Android's Term.kt. term.html draws it and types into it; here is who it talks to. The shells run on the computer and
// stay there: this app only remembers what it called them, so a page opened again, or a session that was gone for a
// while, goes on where it was. One page has them at a time (attach).
import Foundation
import UIKit

final class Term: Feature {
    // What the computer said of its terminal (term.can). Nil: it can't show one here (an older TwinDesk).
    private(set) var can: JSON?
    // Its page is there for a computer that says it has one, and stays in front through a lost connection.
    var offered: Bool { can != nil || page != nil }
    private var ids: [String] = [] // the shells open there, as this app calls them
    private var of = "" // whose
    private weak var page: WebHost?
    private var full = false
    private var light = false

    override func onWelcome(_ host: Computer, _ m: JSON) {
        DispatchQueue.main.async {
            if self.of != host.id { self.of = host.id; self.ids = [] }
            self.can = nil
            self.state()
        }
    }

    override func onClosed() {
        DispatchQueue.main.async { self.can = nil; self.asking = false; self.state(); self.core.changed() }
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        guard t.hasPrefix("term.") else { return false }
        DispatchQueue.main.async {
            if t == "term.can" { self.can = m; self.asking = false; self.state(); self.core.changed(); return }
            if let p = self.page { p.post(m); return }
            // Nobody looks: what's drawn is kept there, and the program must not wait for this iPhone.
            let id = m.str("id", max: 40)
            if t == "term.out" { _ = self.core.send(msg("term.ack", ["id": id, "n": Data(base64Encoded: (m["d"] as? String) ?? "")?.count ?? 0])) }
            else if t == "term.end" { self.ids.removeAll { $0 == id } }
        }
        return true
    }

    private func state(again: Bool = false) {
        guard let p = page else { return }
        let host = core.connected ? core.host : nil
        let size = Int(core.store.string("term.size", "13")) ?? 13
        var o: JSON = ["t": "tui.state", "connected": host != nil, "name": host?.name ?? "", "ids": ids, "full": full, "light": light, "size": size, "keys": core.store.flag("term.keys", false), "again": again]
        if var c = can {
            // Through a cable or Bluetooth the computer's address here is this iPhone's own.
            if var ssh = c["ssh"] as? JSON, let h = host {
                ssh["host"] = h.address == "127.0.0.1" || h.address == "localhost" ? "" : h.address
                c["ssh"] = ssh
            }
            o["can"] = c
        }
        p.post(o)
    }

    // This page has the shells now, not the one before it.
    func attach(_ h: WebHost, full: Bool, light: Bool) {
        page = h
        self.full = full
        self.light = light
        h.outbound = { [weak self, weak h] m in
            guard let self, let h, self.page === h else { return }
            self.from(h, m)
        }
        state(again: true)
    }

    func look(_ h: WebHost, light: Bool) { if page === h, self.light != light { self.light = light; state() } }
    func detach(_ h: WebHost) { if page === h { page = nil } }

    private func from(_ h: WebHost, _ m: JSON) {
        switch m.str("t") {
        case "tui.ids": ids = (m["ids"] as? [String]) ?? []
        case "tui.size": core.store.setString("term.size", String(m.int("size", 13)))
        case "tui.keys": core.store.setFlag("term.keys", m.bool("open")) // all the rows of keys
        case "tui.copy": UIPasteboard.general.string = m["text"] as? String
        case "tui.paste": if let s = UIPasteboard.general.string, !s.isEmpty { h.post(["t": "tui.paste", "text": String(s.prefix(500_000))]) }
        case "tui.ssh": openSsh { ok in if !ok { h.post(["t": "tui.nossh"]) } }
        case let t where t.hasPrefix("term."): _ = core.send(m)
        default: break
        }
    }

    // Another terminal app (Termius, Blink, Prompt …): the ssh link each of them takes, or the command.
    private var server: (user: String, host: String, port: Int)? {
        guard core.connected, let s = can?["ssh"] as? JSON, let h = core.host, !h.address.isEmpty, h.address != "127.0.0.1", h.address != "localhost" else { return nil }
        let user = s.str("user")
        return user.isEmpty ? nil : (user, h.address, s.int("port", 22))
    }
    var command: String? { // as term.js's
        guard let s = server else { return nil }
        let at = "\(s.user)@\(s.host)"
        let plain = at.unicodeScalars.allSatisfy { CharacterSet.alphanumerics.contains($0) || "_.@:%-".unicodeScalars.contains($0) }
        return "ssh " + (s.port != 22 ? "-p \(s.port) " : "") + (plain ? at : "'" + at.replacingOccurrences(of: "'", with: "'\\''") + "'")
    }
    func openSsh(_ done: @escaping (Bool) -> Void) {
        guard let s = server else { return done(false) }
        var u = URLComponents()
        u.scheme = "ssh"
        u.user = s.user
        u.host = s.host.contains(":") ? "[\(s.host)]" : s.host
        u.port = s.port
        guard let url = u.url else { return done(false) }
        UIApplication.shared.open(url) { ok in done(ok) }
    }

    // The page's switch: on, the person at the computer is asked; off, this iPhone may no longer.
    private(set) var asking = false
    func allow(_ on: Bool) {
        if core.send(msg("term.allow", ["on": on])) { asking = on }
        core.changed()
    }
}
