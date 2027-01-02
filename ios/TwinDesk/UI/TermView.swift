// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Terminal page (Core/Term.swift): the whole page is the computer's terminal, and its Full screen shows the same
// shells over everything (TermScreen). Each is a term.html of its own; the one in front has the shells.
import SwiftUI

struct TermView: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI

    var body: some View {
        TermPane(full: false) { ui.cover = .term }
            .navigationTitle(tr("Terminal"))
            .navigationBarTitleDisplayMode(.inline)
    }
}

struct TermScreen: View {
    @EnvironmentObject var ui: AppUI

    var body: some View {
        TermPane(full: true) { ui.cover = nil }
            .statusBarHidden(true)
            .persistentSystemOverlays(.hidden)
    }
}

private struct TermPane: View {
    let full: Bool
    let toggle: () -> Void
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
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
        // Back from full screen: the page under it has the shells again.
        .onChange(of: ui.cover) { c in if !full, c == nil, let w = web { core.term.attach(w, full: false, light: scheme == .light) } }
    }

    private func open() {
        if let w = web { core.term.attach(w, full: full, light: scheme == .light); return }
        let w = WebHost("term.html", core: core)
        w.onEvent = { ev, _ in if ev == "full" { toggle() } }
        web = w
        core.term.attach(w, full: full, light: scheme == .light)
    }
}
