// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This iPhone's calls and messages as the computer has them over Bluetooth (ANCS; shared/ancsapp.js), and how
// the two are connected. iOS lets no app read the calls or messages itself. Kept in memory, asked for only while
// Phone or Messages is on screen; only the mode is remembered (the pages stay while the computer is away).
import Foundation

final class AncsInfo: Feature {
    struct Call: Identifiable { let id: Int; let type: String; let name: String; let number: String; let at: Date; let dur: Int; let app: String }
    struct Text: Identifiable { let id: Int; let at: Date; let text: String; let from: String }
    struct Thread: Identifiable { let id: String; let name: String; let app: String; let sms: Bool; let unread: Int; let at: Date; let items: [Text] }

    private(set) var on = false // its Bluetooth is linked to the computer
    private(set) var calls: [Call] = []
    private(set) var threads: [Thread] = []
    private(set) var loaded = false
    private var stamp = -1
    private var watching = 0 // Phone or Messages on screen

    // "" (never heard: an older TwinDesk there, or a Mac), "app", "hybrid" or "ancs"
    var mode: String { core.store.string("ancs.mode", "") }
    var known: Bool { !mode.isEmpty }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        if t == Proto.T.ancsState {
            let now = m.str("mode", max: 10)
            guard ["app", "hybrid", "ancs"].contains(now) else { return true }
            if now != mode { core.store.setString("ancs.mode", now) }
            on = m.bool("on")
            if on { core.ble.keepServed() } // the computer can reach us over the paired link from now on
            let s = m.int("stamp")
            if s != stamp { stamp = s; if watching > 0 { ask() } }
            core.changed()
            return true
        }
        guard t == Proto.T.ancsLog else { return false }
        func date(_ o: JSON) -> Date { Date(timeIntervalSince1970: Double(o.int64("at")) / 1000) }
        calls = ((m["calls"] as? [JSON]) ?? []).prefix(100).enumerated().map { i, c in
            Call(id: i, type: c.str("type", max: 10), name: c.str("name", max: 100), number: c.str("number", max: 40), at: date(c), dur: c.int("dur"), app: c.str("app", max: 40))
        }
        threads = ((m["threads"] as? [JSON]) ?? []).prefix(50).map { t in
            Thread(id: t.str("key", max: 400), name: t.str("name", max: 100), app: t.str("app", max: 40), sms: t.bool("sms"), unread: t.int("unread"), at: date(t),
                   items: ((t["items"] as? [JSON]) ?? []).prefix(50).enumerated().map { i, x in Text(id: i, at: date(x), text: x.str("text", max: 600), from: x.str("from", max: 100)) })
        }
        loaded = true
        core.changed()
        return true
    }

    override func onClosed() { on = false; stamp = -1 }

    func look(_ shown: Bool) {
        watching = max(0, watching + (shown ? 1 : -1))
        if shown { ask() }
    }

    func ask() { if core.connected { core.send(msg(Proto.T.ancsAsk, ["do": "log"])) } }
    func seen(_ t: Thread) { if t.unread > 0, core.connected { core.send(msg(Proto.T.ancsAsk, ["do": "seen", "key": t.id])) } }
}
