// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Apps page (PcApps.swift): the computer's apps to open here, and the windows open now. A window
// shows full screen (PcWindowScreen) with a small bar: the other open windows, Keyboard, Fit (the
// computer's window sized to this screen), Close (it closes there) and Done (it stays open there).
import SwiftUI

struct PcAppsView: View {
    @EnvironmentObject var core: Core
    @State private var query = ""

    var body: some View {
        let _ = core.tick
        let pa = core.pcApps
        let name = core.host?.name ?? tr("the computer")
        PageScroll(title: tr("Apps")) {
            if !core.connected { NeedsComputer(what: tr("its apps")) }
            else if pa.asked && !pa.loading && pa.apps.isEmpty && pa.windows.isEmpty {
                VStack(spacing: 14) {
                    ArtPicture(scene: "apps", height: 180)
                    Text(tr("{name} isn’t sharing apps", ["name": name])).font(.title3.weight(.semibold)).multilineTextAlignment(.center)
                    Text(tr("In TwinDesk on {name}, turn on Apps › Share apps.", ["name": name])).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    Button { pa.refresh() } label: { Label(tr("Refresh"), systemImage: "arrow.clockwise") }.secondaryButton()
                }
                .frame(maxWidth: .infinity).padding(.vertical, 10)
                .glassCard()
            } else {
                if !pa.message.isEmpty {
                    Text(pa.message).font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading).glassCard()
                }
                let open = pa.windows.filter { !$0.popup }
                if !open.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        CardHeader(symbol: "macwindow.on.rectangle", color: Page.apps.color, title: tr("Open windows"))
                        ForEach(open) { w in
                            HStack {
                                Button { pa.open(w.wid) } label: {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(w.title.isEmpty ? pa.app(w.app)?.name ?? w.app : w.title).lineLimit(1)
                                        if !w.title.isEmpty, let a = pa.app(w.app) { Text(a.name).font(.caption).foregroundStyle(.secondary) }
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                }
                                .buttonStyle(.plain)
                                Button(tr("Close")) { pa.close(w.wid) }.font(.subheadline)
                            }
                        }
                    }
                    .glassCard()
                }
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        CardHeader(symbol: "square.grid.2x2.fill", color: Page.apps.color, title: tr("Apps on {name}", ["name": name]),
                                   detail: tr("Open {name}’s apps on this {device}, full screen.", ["name": name, "device": Device.word]))
                        Button(tr("Refresh")) { pa.refresh() }.font(.subheadline)
                    }
                    if pa.apps.count > 12 { TextField(tr("Search"), text: $query).textFieldStyle(.roundedBorder) }
                    let shown = pa.apps.filter { query.isEmpty || $0.name.localizedCaseInsensitiveContains(query) }
                    if pa.loading && pa.apps.isEmpty { Text(tr("Loading…")).foregroundStyle(.secondary) }
                    else if shown.isEmpty { Text(pa.apps.isEmpty ? tr("No apps yet.") : tr("No app matches.")).foregroundStyle(.secondary) }
                    else {
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 78), spacing: 8)], spacing: 12) {
                            ForEach(shown) { a in
                                Button { pa.launch(a.id) } label: {
                                    VStack(spacing: 6) {
                                        if let img = pa.icon(a) { Image(uiImage: img).resizable().scaledToFit().frame(width: 44, height: 44) }
                                        else {
                                            Text(String(a.name.prefix(1)).uppercased()).font(.title3.weight(.semibold))
                                                .frame(width: 44, height: 44).background(Color.secondary.opacity(0.2), in: RoundedRectangle(cornerRadius: 10))
                                        }
                                        Text(a.name).font(.caption).lineLimit(2).multilineTextAlignment(.center)
                                    }
                                    .frame(maxWidth: .infinity)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                .glassCard()
            }
        }
        .onAppear { if core.connected && !core.pcApps.asked { core.pcApps.refresh() } }
    }
}

// One of the computer's app windows, full screen; its menus and pop-ups over it where the computer draws them.
struct PcWindowScreen: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    @State private var keyboard = false

    var body: some View {
        let _ = core.tick
        let pa = core.pcApps
        ZStack(alignment: .top) {
            Color.black.ignoresSafeArea()
            if let wid = pa.shown, let w = pa.windows.first(where: { $0.wid == wid }) {
                GeometryReader { g in
                    let s = w.w > 0 && w.h > 0 ? min(g.size.width / CGFloat(w.w), g.size.height / CGFloat(w.h)) : 1
                    let ox = (g.size.width - CGFloat(w.w) * s) / 2, oy = (g.size.height - CGFloat(w.h) * s) / 2
                    ZStack(alignment: .topLeading) {
                        WebPageView(host: pa.host(wid)).id(wid).frame(width: g.size.width, height: g.size.height)
                        ForEach(pa.windows.filter { $0.popup && $0.owner == wid }) { p in
                            WebPageView(host: pa.host(p.wid)).id(p.wid)
                                .frame(width: max(1, CGFloat(p.w) * s), height: max(1, CGFloat(p.h) * s))
                                .offset(x: ox + CGFloat(p.x) * s, y: oy + CGFloat(p.y) * s)
                        }
                    }
                }
                .ignoresSafeArea(edges: .bottom)
                .padding(.top, 44)
                KeyProxyView(on: $keyboard, screen: core.screen).frame(width: 1, height: 1).opacity(0.01)
                bar(w)
            } else {
                Text(tr("Opening…")).foregroundStyle(.white).frame(maxWidth: .infinity, maxHeight: .infinity)
                bar(nil)
            }
        }
        .statusBarHidden(true)
        .onAppear { core.screen.keyWid = pa.shown; if let w = pa.shown { pa.focus(w) } }
        .onChange(of: pa.shown) { w in
            core.screen.keyWid = w
            if let w { pa.focus(w) }
            pa.keepHosts(Set(pa.windows.map(\.wid)))
        }
        .onChange(of: core.tick) { _ in
            if !core.pcApps.wantCover || !core.connected { close() }
            else { pa.keepHosts(Set(pa.windows.map(\.wid))) }
        }
        .onDisappear { core.screen.keyWid = nil; keyboard = false; if core.pcApps.wantCover { core.pcApps.closeScreen() } }
    }

    private func close() {
        core.screen.keyWid = nil
        if core.pcApps.wantCover { core.pcApps.closeScreen() }
        if ui.cover == .pcApp { ui.cover = nil }
    }

    private func bar(_ w: PcApps.Win?) -> some View {
        let pa = core.pcApps
        return ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(pa.windows.filter { !$0.popup }) { o in
                    let label = o.title.isEmpty ? pa.app(o.app)?.name ?? o.app : o.title
                    button(String(label.prefix(28)), selected: o.wid == pa.shown) { pa.open(o.wid) }
                }
                if let w {
                    button(tr("Keyboard"), icon: "keyboard", selected: keyboard) { keyboard.toggle() }
                    button(tr("Fit"), icon: "arrow.up.left.and.arrow.down.right") { fit(w) }
                    button(tr("Close"), icon: "xmark") { pa.close(w.wid) }
                }
                button(tr("Done")) { close() }
            }
            .padding(.horizontal, 10)
        }
        .frame(height: 40)
        .background(.black.opacity(0.75))
    }

    // The computer's window sized to fill this screen: about 1.3× its size in points, in the computer's pixels.
    private func fit(_ w: PcApps.Win) {
        let b = UIScreen.main.bounds
        var pw = Int(b.width * 1.3 * w.scale), ph = Int((b.height - 44) * 1.3 * w.scale)
        if w.maxW > 0 && pw > w.maxW { ph = ph * w.maxW / pw; pw = w.maxW }
        if w.maxH > 0 && ph > w.maxH { pw = pw * w.maxH / ph; ph = w.maxH }
        core.pcApps.size(w.wid, pw, ph)
    }

    private func button(_ title: String, icon: String? = nil, selected: Bool = false, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Group { if let i = icon { Label(title, systemImage: i) } else { Text(title).lineLimit(1) } }
                .font(.subheadline)
                .padding(.horizontal, 10).padding(.vertical, 6)
                .background(selected ? TDColor.accent.opacity(0.6) : Color.clear, in: Capsule())
        }
        .buttonStyle(.plain)
        .foregroundStyle(.white)
    }
}
