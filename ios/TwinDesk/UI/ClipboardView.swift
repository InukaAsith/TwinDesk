// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Clipboard, as on the computers: Share and Receive (pair.sync) and the gear, the recent copies under them;
// the gear: how the computer's copies arrive here, the "You copied something" notification, History.
import SwiftUI

struct ClipboardView: View {
    @EnvironmentObject var core: Core

    @EnvironmentObject var ui: AppUI

    var body: some View {
        let _ = core.tick
        let name = core.host?.name ?? (core.peerMode ? core.peer.peerName : tr("the computer"))
        // Laid out as on the computers (Feed.swift): Share and Receive, what was copied, the gear for the rest.
        let items = core.history.clip().sorted { $0.at > $1.at }.map { e in
            FeedItem(id: e.id, out: e.dir == "out", from: e.dir == "out" ? tr("Copied here") : name, title: "", text: e.text, at: e.at) { core.clip.write(e.text) }
        }
        FeedPage(title: tr("Clipboard"),
                 share: (tr("Share"), tr("To {name}", ["name": name])), shareOn: sync("clipboard", "out"),
                 receive: (tr("Receive"), tr("From {name}", ["name": name])), receiveOn: sync("clipboard", "in"),
                 items: items, empty: tr("Nothing copied yet. Copies on both devices show here."),
                 onClear: { core.history.clear("clip") }, onAll: { ui.history = "clip" }) {
            if core.connected {
                Button { core.clip.sendCurrent(force: true) } label: {
                    ActionCard(symbol: "doc.on.clipboard.fill", color: Page.clipboard.color, title: tr("Send Clipboard to {name}", ["name": name]), sign: "arrow.up")
                }
                .buttonStyle(PressScale()).hoverLift()
            }
        } settings: {
            VStack(spacing: 12) {
                ToggleRow(symbol: "photo.on.rectangle", title: tr("Pictures"), detail: tr("Up to 10 MB"), on: opt("clip.images"))
            }
            .glassCard()
            SectionTitle(text: tr("From the computer"))
            VStack(spacing: 12) {
                ToggleRow(symbol: "doc.on.clipboard.fill", title: tr("Copy to the clipboard immediately"), detail: tr("Off: a notification offers Copy"), on: opt("clip.auto"))
                Divider()
                ToggleRow(symbol: "bell.fill", title: tr("Notify"), detail: tr("While TwinDesk is in the background"), on: opt("clip.notify"))
            }
            .glassCard()
            SectionTitle(text: tr("From this {device}", ["device": Device.word]))
            VStack(alignment: .leading, spacing: 12) {
                ToggleRow(symbol: "bell.badge.fill", title: tr("Offer to send copied items"), detail: tr("A notification with Send, in the background"), on: opt("clip.notifyOwn"))
                Text(tr("iOS lets only the app on screen read the clipboard. Settings › TwinDesk › Paste from Other Apps: Allow."))
                    .font(.caption).foregroundStyle(.secondary)
            }
            .glassCard()
            SectionTitle(text: tr("History"))
            HistoryCard(what: "clip") // HistoryView.swift
        }
    }

    private func sync(_ f: String, _ d: String) -> Binding<Bool> {
        Binding(get: { _ = core.tick; return core.sync.get(f, d) }, set: { core.sync.set(f, d, $0) })
    }

    private func opt(_ k: String) -> Binding<Bool> {
        Binding(get: { _ = core.tick; return core.store.flag(k, true) }, set: { core.clip.setOption(k, $0) })
    }
}
