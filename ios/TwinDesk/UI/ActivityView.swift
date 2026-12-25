// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Activity (as on the computers and Android): what was copied both ways, the computer's notifications
// shown here, and files received, newest first, with a filter. Built only from what TwinDesk already
// keeps (History.swift, the Received folder): nothing more is recorded for it, and with the module off
// (General › Modules) the page isn't there. A copied item is copied again with a tap;
// on an iPad a tap shows it beside the list.
import SwiftUI

struct ActivityView: View {
    @EnvironmentObject var core: Core
    @Environment(\.horizontalSizeClass) private var width
    @State private var kind = "all"
    @State private var picked: String? // iPad: the one shown beside the list
    @AppStorage("activity.on") private var on = true // its own switch: off, nothing is read or listed

    private struct Act: Identifiable {
        let at: Double; let kind: String; let title: String; let text: String
        var times = 1 // the same thing several times in a row
        var id: String { "\(kind):\(at):\(title.prefix(30))" }
        // What it is first: the words copied, then where from; a notification's app and title, then its text.
        var head: String { kind == "clip" ? text.trimmingCharacters(in: .whitespacesAndNewlines) : title.isEmpty ? text : title }
        var sub: String {
            let s = kind == "clip" ? title : text
            return times > 1 ? (s.isEmpty ? "×\(times)" : "\(s) ×\(times)") : s
        }
        var symbol: String { kind == "clip" ? "doc.on.clipboard.fill" : kind == "notif" ? "bell.fill" : "folder.fill.badge.plus" }
        var link: URL? {
            let t = text.trimmingCharacters(in: .whitespacesAndNewlines), l = t.lowercased()
            guard !t.contains(where: { $0.isWhitespace }), l.hasPrefix("http://") || l.hasPrefix("https://") || l.hasPrefix("www.") else { return nil }
            return URL(string: l.hasPrefix("www.") ? "https://" + t : t)
        }
    }

    private struct Day: Identifiable { let id: String; let title: String; var items: [Act] }

    var body: some View {
        let _ = core.tick
        PageScroll(title: tr("Activity")) {
            if on { list }
            else { Text(tr("Activity is off: nothing is read or listed. Turn it on with the switch at the top.")).font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading) }
        }
        .toolbar { ToolbarItem(placement: .navigationBarTrailing) { Toggle(tr("Activity"), isOn: $on).labelsHidden().toggleStyle(.switch) } }
    }

    @ViewBuilder
    private var list: some View {
        let name = core.host?.name ?? tr("the computer")
        let clips = core.history.clip().map { Act(at: $0.at, kind: "clip", title: $0.dir == "in" ? tr("Copied on {name}", ["name": name]) : tr("Copied here"), text: $0.text) }
        let notifs = core.history.notifs().map { Act(at: $0.at, kind: "notif", title: [$0.app, $0.title].filter { !$0.isEmpty }.joined(separator: ": "), text: $0.text) }
        let all = (clips + notifs + received()).sorted { $0.at > $1.at }
        let items = Array(folded(kind == "all" ? all : all.filter { $0.kind == kind }).prefix(200))
        Picker("", selection: $kind) {
            Text(tr("All")).tag("all")
            Text(tr("Clipboard")).tag("clip")
            Text(tr("Notifications")).tag("notif")
            Text(tr("Files")).tag("file")
        }.pickerStyle(.segmented)
        if let first = items.first {
            if width == .regular {
                let open = items.first { $0.id == picked } ?? first
                HStack(alignment: .top, spacing: 20) {
                    days(items, open: open.id)
                    detail(open).frame(width: 300).padding(.top, 34)
                }
            } else {
                days(items, open: nil)
            }
        } else {
            Text(tr("Turn on Keep history on the Clipboard or Notifications page to keep it after TwinDesk closes"))
                .font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading).glassCard()
        }
    }

    private func folded(_ l: [Act]) -> [Act] {
        var out: [Act] = []
        for e in l {
            if let last = out.last, last.kind == e.kind, last.title == e.title, last.text == e.text { out[out.count - 1].times += 1 } else { out.append(e) }
        }
        return out
    }

    // Now (the last hour), today, then each day.
    private func grouped(_ items: [Act]) -> [Day] {
        let now = Date(), cal = Calendar.current
        var out: [Day] = []
        for e in items {
            let d = Date(timeIntervalSince1970: e.at)
            let id: String, title: String
            if now.timeIntervalSince(d) < 3600 { id = "now"; title = tr("Now") }
            else if cal.isDateInToday(d) { id = "today"; title = tr("Today") }
            else { id = "\(cal.startOfDay(for: d).timeIntervalSince1970)"; title = d.formatted(date: .long, time: .omitted) }
            if out.last?.id == id { out[out.count - 1].items.append(e) } else { out.append(Day(id: id, title: title, items: [e])) }
        }
        return out
    }

    private func days(_ items: [Act], open: String?) -> some View {
        LazyVStack(alignment: .leading, spacing: 9) {
            ForEach(grouped(items)) { day in
                Text(day.title).font(.headline).padding(.horizontal, 6).padding(.top, 6)
                VStack(spacing: 0) {
                    ForEach(Array(day.items.enumerated()), id: \.element.id) { i, e in
                        if i > 0 { Divider().overlay(TDColor.line).padding(.leading, 61) }
                        Button { if open != nil { picked = e.id } else if e.kind == "clip" { core.clip.write(e.text) } } label: { row(e, open: open) }
                            .buttonStyle(.plain)
                    }
                }
                .background(TDColor.card)
                .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
                .padding(.bottom, 8)
            }
        }
    }

    private func row(_ e: Act, open: String?) -> some View {
        HStack(spacing: 13) {
            FeatureIcon(symbol: e.symbol, color: TDColor.accent, size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(e.head).font(.callout.weight(.semibold)).foregroundStyle(TDColor.text).lineLimit(1)
                if !e.sub.isEmpty { Text(e.sub).font(.footnote).foregroundStyle(.secondary).lineLimit(2) }
            }
            Spacer(minLength: 0)
            Text(Date(timeIntervalSince1970: e.at).formatted(date: .omitted, time: .shortened)).font(.footnote).foregroundStyle(.secondary)
            if open == nil && e.kind == "clip" { Image(systemName: "doc.on.doc").font(.footnote).foregroundStyle(.secondary).accessibilityLabel(tr("Copy")) }
        }
        .padding(.leading, 14).padding(.trailing, 16).padding(.vertical, 12)
        .frame(maxWidth: .infinity, minHeight: 64)
        .background(open == e.id ? Color(uiColor: .tertiarySystemFill) : .clear)
        .contentShape(Rectangle())
    }

    // The picked one: its text, when, and Copy, Share and Open (a link).
    private func detail(_ e: Act) -> some View {
        let body = e.text.isEmpty ? e.title : e.text
        return VStack(alignment: .leading, spacing: 8) {
            ScrollView {
                Text(String(body.prefix(4000))).font(.subheadline).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(16)
            }
            .frame(height: 220)
            .background(Color(uiColor: .tertiarySystemFill), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            Text(e.title.isEmpty ? e.head : e.title).font(.headline).lineLimit(3).padding(.top, 6)
            Text(Date(timeIntervalSince1970: e.at).formatted(date: .abbreviated, time: .shortened)).font(.footnote).foregroundStyle(.secondary).padding(.bottom, 8)
            Button { core.clip.write(body) } label: { Label(tr("Copy"), systemImage: "doc.on.doc").frame(maxWidth: .infinity) }.primaryButton()
            HStack(spacing: 8) {
                ShareLink(item: body) { Text(tr("Share")).frame(maxWidth: .infinity) }.secondaryButton()
                if let u = e.link { SwiftUI.Link(destination: u) { Text(tr("Open")).frame(maxWidth: .infinity) }.secondaryButton() }
            }
        }
        .controlSize(.large)
        .glassCard(28)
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
