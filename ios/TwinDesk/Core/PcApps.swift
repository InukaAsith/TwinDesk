// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's apps here (the Apps page), as android/…/PcApps.kt: list them, open one, and its
// windows show full screen (PcWindowScreen), one at a time with the others a tap away in its bar.
// The computer already sends app windows to another computer this way (mac/appsend.js,
// windows/pcapps.js, linux/pcapps.js), so this speaks the same messages as that viewer:
//   papps.list → papps.result {apps: [{id, name, icon}]}    papp.launch {id} → papp.launched {id, ok, why?}
//   papp.windows {windows: [{wid, id, title, w, h, scale, popup?, owner?, x?, y?}]}
//   papp.policy {accept}: windows are streamed only while one is shown here
//   each window: rtc2.offer {session, sdp, kind: 'window', wid, win: 'send'}; answered rtc2.answer /
//   rtc2.ice with win: 'view'; rtc2.stop ends it. Input is the viewer's in.* with the window's wid.
// viewer.html plays each window unchanged: rtc2.* become rtc.* / stream.stop on the way in, and back.
import Foundation
import UIKit

final class PcApps: Feature {
    struct App: Identifiable { let id: String; let name: String; let icon: String }
    struct Win: Identifiable, Equatable {
        let wid: Int64; let app: String; let title: String; let w: Int; let h: Int; let scale: Double
        let popup: Bool; let owner: Int64; let x: Int; let y: Int; let maxW: Int; let maxH: Int
        var id: Int64 { wid }
    }

    private(set) var apps: [App] = []
    private(set) var loading = false
    private(set) var message = ""
    private(set) var windows: [Win] = []
    private(set) var asked = false
    private var round = 0 // which refresh is the latest
    // The window shown now (PcWindowScreen), nil: none; set by launch when its first window comes.
    var shown: Int64?
    var wantCover = false // RootView presents the window screen when this goes true

    private var hosts: [Int64: WebHost] = [:] // the shown window and its pop-ups
    private var sessions: [Int64: Int64] = [:] // rtc2 session -> wid
    private var pending: [Int64: [JSON]] = [:] // wid -> what came before its page
    private var opening: [String: Date] = [:] // app id -> when papp.launch went
    private var accepting = false
    private var icons: [String: UIImage] = [:]

    func app(_ id: String) -> App? { apps.first { $0.id == id } }

    func icon(_ a: App) -> UIImage? {
        if let i = icons[a.id] { return i }
        guard !a.icon.isEmpty, a.icon.count < 2_000_000 else { return nil }
        let b64 = a.icon.hasPrefix("data:") ? String(a.icon.split(separator: ",", maxSplits: 1).last ?? "") : a.icon
        guard let d = Data(base64Encoded: b64, options: .ignoreUnknownCharacters), let img = UIImage(data: d) else { return nil }
        icons[a.id] = img
        return img
    }

    // ---- what the page and the window screen do ----

    func refresh() {
        guard core.connected else { return }
        asked = true
        loading = core.send(msg("papps.list"))
        core.changed()
        // No answer (an older TwinDesk there, its Apps turned off): the page doesn't go on loading. A late one still counts.
        round += 1
        let mine = round
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in
            guard let self, self.round == mine, self.loading else { return }
            self.loading = false
            self.core.changed()
        }
    }

    func launch(_ id: String) {
        guard core.connected else { return }
        message = ""
        opening[id] = Date()
        policy()
        if let w = windows.first(where: { $0.app == id && !$0.popup }) { open(w.wid) }
        _ = core.send(msg("papp.launch", ["id": id]))
        core.changed()
    }

    func open(_ wid: Int64) {
        shown = wid
        wantCover = true
        policy()
        core.changed()
    }

    func closeScreen() {
        shown = nil
        wantCover = false
        for h in hosts.values { h.destroy() }
        hosts.removeAll()
        policy()
        core.changed()
    }

    func focus(_ wid: Int64) { _ = core.send(msg("papp.focus", ["wid": wid])) }
    func close(_ wid: Int64) { _ = core.send(msg("papp.close", ["wid": wid])) }
    func size(_ wid: Int64, _ w: Int, _ h: Int) { if w >= 50 && h >= 50 { _ = core.send(msg("papp.size", ["wid": wid, "w": w, "h": h])) } }

    // The page for one window (the shown one or a pop-up of it), made on first use.
    func host(_ wid: Int64) -> WebHost {
        if let h = hosts[wid] { return h }
        let h = WebHost("viewer.html", core: core)
        h.outbound = { [weak self] m in self?.fromPage(wid, m) }
        h.post(msg("opts", ["inputOn": true, "name": core.host?.name ?? tr("the computer"), "touch": "direct", "tap": true,
                            "sound": false, "pen": core.store.flag("screen.pen", true), "touchpadZoom": false]))
        hosts[wid] = h
        for m in pending.removeValue(forKey: wid) ?? [] { h.post(m) }
        return h
    }

    // Pages no longer wanted (another window shown, a pop-up gone).
    func keepHosts(_ wids: Set<Int64>) {
        for (wid, h) in hosts where !wids.contains(wid) { h.destroy(); hosts.removeValue(forKey: wid) }
    }

    private func fromPage(_ wid: Int64, _ m: JSON) {
        let t = m.str("t")
        if t == "rtc.answer" || t == "rtc.ice" {
            var out = m
            out["t"] = t == "rtc.answer" ? "rtc2.answer" : "rtc2.ice"
            out["win"] = "view"
            _ = core.send(out)
        } else if t.hasPrefix("in."), t != "in.tc" {
            var out = m
            out["wid"] = wid
            _ = core.send(out)
        }
    }

    // ---- the link ----

    override func onWelcome(_ host: Computer, _ m: JSON) { clear() }
    override func onClosed() { clear(); if shown != nil { closeScreen() } }

    private func clear() {
        apps = []; loading = false; message = ""; windows = []; asked = false
        sessions.removeAll(); pending.removeAll(); opening.removeAll(); accepting = false
    }

    // Streamed only while a window is shown here or one is opening.
    private func policy() {
        opening = opening.filter { Date().timeIntervalSince($0.value) < 30 }
        let want = shown != nil || !opening.isEmpty
        guard want != accepting, core.connected else { return }
        accepting = want
        _ = core.send(msg("papp.policy", ["accept": want]))
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        switch t {
        case "papps.result":
            apps = ((m["apps"] as? [JSON]) ?? []).compactMap { a in
                let id = a.str("id", max: 1024)
                return id.isEmpty ? nil : App(id: id, name: a.str("name", max: 120).isEmpty ? id : a.str("name", max: 120), icon: (a["icon"] as? String) ?? "")
            }.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
            icons.removeAll()
            loading = false
            message = "" // none: the page says it isn't sharing them
            core.changed()
        case "papp.launched":
            if !m.bool("ok") {
                opening.removeValue(forKey: m.str("id", max: 1024))
                let why = m.str("why")
                message = why.isEmpty ? tr("Couldn’t open {app}.", ["app": app(m.str("id", max: 1024))?.name ?? ""]) : why
                policy()
                core.changed()
            }
        case "papp.windows": onWindows(m)
        case "rtc2.offer", "rtc2.ice", "rtc2.stop": return onRtc(t, m)
        default: return false
        }
        return true
    }

    private func onWindows(_ m: JSON) {
        let before = Set(windows.map(\.wid))
        windows = ((m["windows"] as? [JSON]) ?? []).compactMap { w in
            guard w["wid"] != nil else { return nil }
            let scale = (w["scale"] as? NSNumber)?.doubleValue ?? 1
            return Win(wid: w.int64("wid"), app: w.str("id", max: 1024), title: w.str("title", max: 200), w: w.int("w"), h: w.int("h"),
                       scale: scale.isFinite && scale > 0 ? scale : 1, popup: w.bool("popup"), owner: w.int64("owner", -1),
                       x: w.int("x"), y: w.int("y"), maxW: w.int("maxW"), maxH: w.int("maxH"))
        }
        // A new window of an app opened from here: shown now.
        let recent = Set(opening.filter { Date().timeIntervalSince($0.value) < 30 }.keys)
        if let w = windows.first(where: { w in !w.popup && !before.contains(w.wid) && recent.contains(w.app) }) {
            open(w.wid)
        }
        // The shown window closed there: the next one of the same app, or the screen closes.
        if let s = shown, !windows.contains(where: { $0.wid == s }) {
            if let next = windows.first(where: { !$0.popup }) { shown = next.wid } else { closeScreen() }
        }
        let live = Set(windows.map(\.wid))
        pending = pending.filter { live.contains($0.key) }
        policy()
        core.changed()
    }

    private func onRtc(_ t: String, _ m: JSON) -> Bool {
        guard m.str("win") == "send" || (t == "rtc2.offer" && m.str("kind") == "window") else { return false }
        let session = m.int64("session", -1)
        var wid: Int64 = -1
        if t == "rtc2.offer" { wid = m.int64("wid", -1); if wid >= 0 { sessions[session] = wid } } else { wid = sessions[session] ?? -1 }
        guard wid >= 0 else { return true }
        var out = m
        switch t {
        case "rtc2.offer": out["t"] = "rtc.offer"; out.removeValue(forKey: "win"); out.removeValue(forKey: "kind")
        case "rtc2.ice": out["t"] = "rtc.ice"; out.removeValue(forKey: "win")
        default: sessions.removeValue(forKey: session); out = msg("stream.stop", ["session": session])
        }
        if let h = hosts[wid] { h.post(out) }
        else {
            var list = t == "rtc2.offer" ? [] : (pending[wid] ?? [])
            if list.count < 64 { list.append(out) }
            pending[wid] = list
        }
        return true
    }
}
