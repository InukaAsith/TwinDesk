// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Clipboard and Notifications pages, laid out as on the computers (shared/ui/ui-feed.js) and Android
// (Feed.kt): at the top, two switches, Share (this device's to the other) and Receive (the
// other's here), and the gear; below, what came and went, newest first, with Copy and Open. The gear
// opens the page's settings, with Back.
import SwiftUI

struct FeedItem: Identifiable {
    let id: String
    let out: Bool
    let from: String
    let title: String
    let text: String
    let at: Double
    var copy: (() -> Void)? = nil
}

struct FeedPage<Notes: View, Settings: View>: View {
    @EnvironmentObject var core: Core
    let title: String
    let share: (String, String)
    let shareOn: Binding<Bool>
    var shareEnabled = true
    let receive: (String, String)
    let receiveOn: Binding<Bool>
    let items: [FeedItem]
    let empty: String
    var onClear: (() -> Void)? = nil
    var onAll: (() -> Void)? = nil
    @ViewBuilder var notes: () -> Notes
    @ViewBuilder var settings: () -> Settings
    @State private var open = false

    init(title: String, share: (String, String), shareOn: Binding<Bool>, shareEnabled: Bool = true, receive: (String, String), receiveOn: Binding<Bool>,
         items: [FeedItem], empty: String, onClear: (() -> Void)? = nil, onAll: (() -> Void)? = nil,
         @ViewBuilder notes: @escaping () -> Notes, @ViewBuilder settings: @escaping () -> Settings) {
        self.title = title; self.share = share; self.shareOn = shareOn; self.shareEnabled = shareEnabled
        self.receive = receive; self.receiveOn = receiveOn; self.items = items; self.empty = empty
        self.onClear = onClear; self.onAll = onAll; self.notes = notes; self.settings = settings
    }

    var body: some View {
        PageScroll(title: open ? tr("{page} settings", ["page": title]) : title) {
            if open {
                HStack {
                    Button { withAnimation(.easeInOut(duration: 0.2)) { open = false } } label: { Label(tr("Back"), systemImage: "chevron.left") }
                        .buttonStyle(.borderless)
                    Spacer()
                }
                settings()
            } else {
                notes()
                // The top: Share, Receive and the gear, a line each (a phone is too narrow for the two side by side).
                VStack(spacing: 12) {
                    ctl("arrow.up", share, shareOn).disabled(!shareEnabled).opacity(shareEnabled ? 1 : 0.5)
                    Divider()
                    ctl("arrow.down", receive, receiveOn)
                    Divider()
                    Button { withAnimation(.easeInOut(duration: 0.2)) { open = true } } label: {
                        HStack(spacing: 14) {
                            Image(systemName: "gearshape").font(.system(size: 17, weight: .medium)).frame(width: 26)
                            Text(tr("Settings")).font(.subheadline.weight(.semibold))
                            Spacer()
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                        }
                        .foregroundStyle(TDColor.text).frame(minHeight: 32).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
                .glassCard(22)
                // What came and went: readable while sharing is off.
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text(tr("Recent")).font(.headline)
                        Spacer()
                        if let a = onAll, !items.isEmpty { Button(tr("All"), action: a).buttonStyle(.borderless).font(.subheadline) }
                        if let c = onClear, !items.isEmpty { Button(tr("Clear"), action: c).buttonStyle(.borderless).font(.subheadline) }
                    }
                    if items.isEmpty { Text(empty).font(.subheadline).foregroundStyle(.secondary) }
                    ForEach(items.prefix(40)) { FeedBubble(item: $0) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .glassCard(22)
            }
        }
    }

    private func ctl(_ symbol: String, _ label: (String, String), _ on: Binding<Bool>) -> some View {
        Toggle(isOn: on) {
            HStack(spacing: 14) {
                Image(systemName: symbol).font(.system(size: 17, weight: .medium)).foregroundStyle(TDColor.text).frame(width: 26)
                VStack(alignment: .leading, spacing: 1) {
                    Text(label.0).font(.subheadline.weight(.semibold)).lineLimit(1)
                    Text(label.1).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .frame(maxWidth: .infinity)
    }
}

// One item, as Drop's bubbles: ours on the right in the accent's tint, theirs on the left.
struct FeedBubble: View {
    let item: FeedItem
    @Environment(\.openURL) private var openURL
    var body: some View {
        let t = item.text.trimmingCharacters(in: .whitespacesAndNewlines)
        let link = URL(string: t).flatMap { $0.scheme?.hasPrefix("http") == true ? $0 : nil }
        HStack {
            if item.out { Spacer(minLength: 40) }
            VStack(alignment: .leading, spacing: 3) {
                Text(item.from).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                if !item.title.isEmpty { Text(item.title).font(.subheadline.weight(.semibold)).lineLimit(2) }
                if !t.isEmpty { Text(t).font(.subheadline).lineLimit(6) }
                HStack(spacing: 14) {
                    Text(Date(timeIntervalSince1970: item.at).formatted(date: .omitted, time: .shortened)).font(.caption2).foregroundStyle(.tertiary)
                    Spacer(minLength: 0)
                    if let u = link { Button { openURL(u) } label: { Image(systemName: "arrow.up.right.square") }.buttonStyle(.borderless).accessibilityLabel(tr("Open")) }
                    if let c = item.copy { Button(action: c) { Image(systemName: "doc.on.doc") }.buttonStyle(.borderless).accessibilityLabel(tr("Copy")) }
                }
                .font(.footnote).foregroundStyle(.secondary)
            }
            .padding(.horizontal, 12).padding(.vertical, 8)
            .background(item.out ? TDColor.accent.opacity(0.16) : TDColor.control.opacity(0.7), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            if !item.out { Spacer(minLength: 40) }
        }
    }
}
