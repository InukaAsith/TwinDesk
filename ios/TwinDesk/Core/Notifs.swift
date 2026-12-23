// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's notifications, shown here (notif, notif.policy). The other way can't be done by an
// app on iOS: no app may read another app's notifications. (The computers could get them over
// Bluetooth from iOS itself, ANCS, which needs no app: a separate piece of work on their side.)
// And the phone's own details for the computer's tile (phone.info).
import Foundation
import UIKit

final class Notifs: Feature {
    struct Item: Identifiable { let id = UUID(); let app: String; let title: String; let body: String; let at = Date() }
    private(set) var shown = 0
    private(set) var recent: [Item] = [] // this session's, newest first (the Overview's card)

    func sendPolicy() {
        core.send(msg(Proto.T.notifPolicy, ["accept": core.sync.get("notifs", "in")]))
    }

    override func onWelcome(_ host: Computer, _ m: JSON) {
        if host.id != lastHost { recent = []; lastHost = host.id } // another computer's aren't its
        sendPolicy()
    }
    private var lastHost: String?

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        guard t == Proto.T.notif else { return t == Proto.T.notifPolicy }
        guard core.sync.get("notifs", "in") else { return true }
        let app = m.str("appName", max: 80).isEmpty ? m.str("app", max: 80) : m.str("appName", max: 80)
        let body = [m.str("subtitle", max: 200), m.str("body", max: 1000)].filter { !$0.isEmpty }.joined(separator: "\n")
        Notifier.shared.fromComputer(id: m.str("id", max: 200), app: app, title: m.str("title", max: 300), body: body,
                                     computer: core.link.host?.name ?? "Computer")
        shown += 1
        recent.insert(Item(app: app, title: m.str("title", max: 300), body: body), at: 0)
        core.history.addNotif(id: m.str("id", max: 200), app: app, title: m.str("title", max: 300), body: body) // History.swift
        if recent.count > 20 { recent.removeLast(recent.count - 20) }
        core.changed()
        return true
    }
}

final class PhoneInfo: Feature {
    private var observers: [NSObjectProtocol] = []
    private var lastScreen: (w: Int, h: Int)?

    static func screen() -> (w: Int, h: Int) {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let size = scenes.first?.screen.bounds.size ?? UIScreen.main.bounds.size
        return (Int(size.width.rounded()), Int(size.height.rounded()))
    }

    private func sendIfTurned() {
        let b = PhoneInfo.screen()
        if let l = lastScreen, l.w == b.w, l.h == b.h { return }
        send()
    }

    override func onWelcome(_ host: Computer, _ m: JSON) {
        UIDevice.current.isBatteryMonitoringEnabled = true
        send()
        if observers.isEmpty {
            let nc = NotificationCenter.default
            for n in [UIDevice.batteryLevelDidChangeNotification, UIDevice.batteryStateDidChangeNotification] {
                observers.append(nc.addObserver(forName: n, object: nil, queue: .main) { [weak self] _ in self?.send() })
            }
            // Turned: the computers' monitor map shows it the new way round (#375). The bounds follow a moment later.
            UIDevice.current.beginGeneratingDeviceOrientationNotifications()
            observers.append(nc.addObserver(forName: UIDevice.orientationDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self?.sendIfTurned() }
            })
        }
    }

    func send() {
        guard core.connected else { return }
        let d = UIDevice.current
        let level = d.batteryLevel
        var m = msg(Proto.T.phoneInfo, [
            "model": core.store.modelName, "maker": "Apple", "release": d.systemVersion, "sdk": 0,
            "colors": ["#0a84ff", "#5e5ce6"], "app": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "",
            "platform": d.userInterfaceIdiom == .pad ? "ipados" : "ios",
            "caps": (Capture.canPhoto || Capture.canScan ? ["capture"] : []) + ["drive"], // cam.capture is answered (Capture.swift); it can keep folders in sync (PhoneDrive.swift)
        ])
        if level >= 0 { m["battery"] = Int(level * 100) }
        // The screen in points, the way round it is now (dpi 160: the computers read points as Android's dp)
        let b = PhoneInfo.screen()
        lastScreen = b
        m["display"] = ["w": b.w, "h": b.h, "rot": b.w > b.h ? 1 : 0, "dpi": 160]
        m["charging"] = d.batteryState == .charging || d.batteryState == .full
        core.send(m)
    }
}

// Terminal task alerts (the computer's Local API › twindesk-notify, shared/task-alerts.js): the
// computer tells this iPhone when a command it watches ends. On per computer (the computer's id and
// certificate, so a computer paired again asks again), off by default. Only a label and the result
// come; at most 8 a minute, each id once.
final class TaskAlerts: Feature {
    private var seen: [String] = []
    private var recent: [Date] = []

    private func key(_ id: String) -> String { "taskAlerts.\(id)" }

    func enabled(_ host: Computer?) -> Bool {
        guard let h = host else { return false }
        return core.store.string(key(h.id), "") == h.fp && !h.fp.isEmpty
    }

    func setEnabled(_ on: Bool) {
        guard let h = core.link.host else { return }
        core.store.setString(key(h.id), on ? h.fp : "")
        sendPolicy()
        core.changed()
    }

    func sendPolicy() {
        guard core.connected, let h = core.link.host else { return }
        core.send(msg(Proto.T.taskAlertPolicy, ["on": enabled(h)]))
    }

    override func onWelcome(_ host: Computer, _ m: JSON) { seen = []; recent = []; sendPolicy() }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        guard t == Proto.T.taskAlert else { return t == Proto.T.taskAlertPolicy }
        let id = m.str("id", max: 32), title = m.str("title", max: 80)
        guard enabled(core.link.host), id.count == 32, id.allSatisfy({ $0.isHexDigit }), !title.trimmingCharacters(in: .whitespaces).isEmpty,
              !title.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) }),
              !seen.contains(id) else { return true }
        seen.append(id); if seen.count > 64 { seen.removeFirst() }
        let now = Date()
        recent = recent.filter { now.timeIntervalSince($0) < 60 }
        guard recent.count < 8 else { return true }
        recent.append(now)
        let ok = m.bool("ok")
        Notifier.shared.fromComputer(id: "task." + id, app: tr("Task alerts"), title: title,
                                     body: ok ? tr("Finished") : tr("Failed"), computer: core.link.host?.name ?? "Computer")
        return true
    }
}
