// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Activity (as on the computers and Android): what was copied both ways, the computer's notifications
// shown here, and files received, newest first, with a filter. Built only from what TwinDesk already
// keeps (History.swift, the Received folder): nothing more is recorded for it, and with the module off
// (General › Modules) the page isn't there. A copied item is copied again with a tap.
import SwiftUI

struct ActivityView: View {
    @EnvironmentObject var core: Core
    @State private var kind = "all"
    @AppStorage("activity.on") private var on = true // its own switch: off, nothing is read or listed

    private struct Act: Identifiable {
        let at: Double; let kind: String; let title: String; let text: String
        var id: String { "\(kind):\(at):\(title.prefix(30))" }
    }

    var body: some View {
        let _ = core.tick
        if !on {
            PageScroll(title: tr("Activity")) {
                Toggle(tr("Activity"), isOn: $on).font(.headline).padding(14).glassCard()
                Text(tr("Activity is off: nothing is read or listed. Turn it on with the switch at the top.")).font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
            }
        } else {
            list
        }
    }

    private var list: some View {
        let name = core.host?.name ?? tr("the computer")
        let clips = core.history.clip().map { Act(at: $0.at, kind: "clip", title: $0.dir == "in" ? tr("Copied on {name}", ["name": name]) : tr("Copied here"), text: $0.text) }
        let notifs = core.history.notifs().map { Act(at: $0.at, kind: "notif", title: [$0.app, $0.title].filter { !$0.isEmpty }.joined(separator: ": "), text: $0.text) }
        let all = (clips + notifs + received()).sorted { $0.at > $1.at }
        let list = Array((kind == "all" ? all : all.filter { $0.kind == kind }).prefix(200))
        return PageScroll(title: tr("Activity")) {
            Toggle(tr("Activity"), isOn: $on).font(.headline).padding(14).glassCard()
            Text(tr("Clipboard, notifications and files, newest first.")).font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
            Picker("", selection: $kind) {
                Text(tr("All")).tag("all")
                Text(tr("Clipboard")).tag("clip")
                Text(tr("Notifications")).tag("notif")
                Text(tr("Files")).tag("file")
            }.pickerStyle(.segmented)
            VStack(spacing: 0) {
                if list.isEmpty {
                    Text(tr("Turn on Keep history on the Clipboard or Notifications page to keep it after TwinDesk closes"))
                        .font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 8)
                }
                ForEach(Array(list.enumerated()), id: \.element.id) { i, e in
                    if i > 0 { Divider() }
                    Button { if e.kind == "clip" { core.clip.write(e.text) } } label: {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(e.title).font(.subheadline.weight(.semibold)).foregroundStyle(TDColor.text).lineLimit(1)
                            if !e.text.isEmpty { Text(e.text).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
                            Text(Date(timeIntervalSince1970: e.at).formatted(date: .omitted, time: .shortened) + (e.kind == "clip" ? tr(" · tap to copy") : ""))
                                .font(.caption).foregroundStyle(.tertiary)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 9).contentShape(Rectangle())
                    }.buttonStyle(.plain)
                }
            }.glassCard()
        }
    }

    // Files received: what's in Received, by when it arrived (read when the page shows, at most 100).
    private func received() -> [Act] {
        let fm = FileManager.default
        guard let urls = try? fm.contentsOfDirectory(at: Files.receivedDir, includingPropertiesForKeys: [.creationDateKey], options: [.skipsHiddenFiles]) else { return [] }
        return urls.prefix(100).compactMap { u in
            guard let d = (try? u.resourceValues(forKeys: [.creationDateKey]))?.creationDate else { return nil }
            return Act(at: d.timeIntervalSince1970, kind: "file", title: tr("Received {file}", ["file": u.lastPathComponent]), text: "")
        }
    }
}

// General › Modules (as on the computers and Android): a page that's off isn't in the sidebar, the tab
// bar or search. Its feature keeps the switch it has on its own page.
enum Modules {
    static let fixed: Set<Page> = [.overview, .connection, .general, .about]
    private static let key = "modules.off"
    static func off(_ store: Store) -> Set<String> { Set(store.string(key, "").split(separator: ",").map(String.init)) }
    static func isOn(_ p: Page, _ store: Store) -> Bool { fixed.contains(p) || !off(store).contains(p.rawValue) }
    static func set(_ p: Page, _ on: Bool, _ store: Store) {
        var s = off(store)
        if on { s.remove(p.rawValue) } else { s.insert(p.rawValue) }
        store.setString(key, s.sorted().joined(separator: ","))
    }
}
