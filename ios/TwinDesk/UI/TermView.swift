// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Terminal page (Core/Term.swift), as the Deck's: Open Terminal (TermScreen, over everything), this iPhone's switch,
// and what another terminal app needs.
import SwiftUI

struct TermView: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    @State private var note = ""

    var body: some View {
        let _ = core.tick
        let t = core.term
        let name = core.host?.name ?? ""
        PageScroll(title: tr("Terminal")) {
            if !core.connected { NeedsComputer(what: tr("Terminal")) }
            else if let c = t.can {
                if c.bool("on") { page(t, c, name) }
                else {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(tr("Terminal is off on {name}", ["name": name])).font(.headline)
                        Text(tr("Turn it on in TwinDesk on {name}: General › Modules › Terminal.", ["name": name])).font(.caption).foregroundStyle(.secondary)
                    }.frame(maxWidth: .infinity, alignment: .leading).glassCard()
                }
            } else {
                Text(tr("Waiting for {name}…", ["name": name])).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading).glassCard()
            }
        }
    }

    @ViewBuilder
    private func page(_ t: Term, _ c: JSON, _ name: String) -> some View {
        let allowed = c.bool("allowed")
        Button { ui.cover = .term } label: { Label(tr("Open Terminal"), systemImage: "terminal.fill").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6) }
            .primaryButton()
        VStack(alignment: .leading, spacing: 12) {
            Text(tr("Settings")).font(.headline)
            ToggleRow(title: tr("Terminal on {name}", ["name": name]),
                      detail: t.asking ? tr("{name} is asking whether this phone may use its terminal. It asks only once.", ["name": name]) : allowed ? tr("Ready") : tr("Off"),
                      on: Binding(get: { allowed || t.asking }, set: { t.allow($0) }))
                .disabled(t.asking)
        }.glassCard()
        if let command = t.command {
            VStack(alignment: .leading, spacing: 12) {
                Text("SSH").font(.headline)
                Text(command).font(.system(.footnote, design: .monospaced)).foregroundStyle(.secondary)
                Button(tr("Copy the ssh command")) { UIPasteboard.general.string = command; note = tr("Copied") }.secondaryButton()
                Button(tr("Open in another terminal app")) {
                    t.openSsh { ok in
                        if !ok { UIPasteboard.general.string = command }
                        note = ok ? "" : tr("No app here opens ssh links. The command is copied.")
                    }
                }.secondaryButton()
                if !note.isEmpty { Text(note).font(.caption).foregroundStyle(.secondary) }
            }.frame(maxWidth: .infinity, alignment: .leading).glassCard()
        } else if c["ssh"] == nil {
            Text(tr("For another terminal app, turn on an SSH server on {name}.", ["name": name])).font(.footnote).foregroundStyle(.secondary)
        }
    }
}

struct TermScreen: View {
    @EnvironmentObject var ui: AppUI

    var body: some View {
        TermPane { ui.cover = nil }
            .statusBarHidden(true)
            .persistentSystemOverlays(.hidden)
    }
}

private struct TermPane: View {
    let toggle: () -> Void
    @EnvironmentObject var core: Core
    @Environment(\.colorScheme) private var scheme
    @State private var web: WebHost?

    var body: some View {
        ZStack {
            (scheme == .light ? Color(red: 0.95, green: 0.95, blue: 0.965) : Color(red: 0.09, green: 0.09, blue: 0.102)).ignoresSafeArea()
            if let w = web { WebPageView(host: w) }
        }
        .onAppear(perform: open)
        .onDisappear { if let w = web { core.term.detach(w); w.destroy(); web = nil } }
        .onChange(of: scheme) { s in if let w = web { core.term.look(w, light: s == .light) } }
    }

    private func open() {
        if let w = web { core.term.attach(w, full: true, light: scheme == .light); return }
        let w = WebHost("term.html", core: core)
        w.onEvent = { ev, _ in if ev == "full" { toggle() } }
        web = w
        core.term.attach(w, full: true, light: scheme == .light)
    }
}
