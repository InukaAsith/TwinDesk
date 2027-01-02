// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app as the computers lay theirs out: a sidebar of features (each a coloured icon, a green dot
// while it's in use), the connected computer at the top, on iPad. On every iPhone a tab bar as Android's (Liquid Glass on iOS 26): Overview, Connect, Flick, Files, and More
// with the rest as the sidebar lists them.
// Over everything: the computer's screen and the Remote (full screen), pairing, an invite.
import SwiftUI
import UniformTypeIdentifiers

enum Page: String, CaseIterable, Identifiable, Hashable {
    case overview, connection, flick, receive, share, remote, apps, terminal, deck, plugins, clipboard, notifications, files, drop, activity, photos, phone, messages, audio, camera, media, airplay, shortcuts, signing, unlock, general, about
    var id: String { rawValue }

    var title: String {
        switch self {
        case .overview: return tr("Home")
        case .connection: return tr("Connection")
        case .flick: return tr("Flick")
        case .receive: return tr("Receive screen")
        case .share: return tr("Share screen")
        case .remote: return tr("Remote")
        case .apps: return tr("Apps")
        case .terminal: return tr("Terminal")
        case .deck: return tr("Deck")
        case .plugins: return tr("Plugins")
        case .clipboard: return tr("Clipboard")
        case .notifications: return tr("Notifications")
        case .files: return tr("File Sharing")
        case .drop: return tr("Drop")
        case .activity: return tr("Activity")
        case .photos: return tr("Photos")
        case .phone: return tr("Phone")
        case .messages: return tr("Messages")
        case .audio: return tr("Audio")
        case .camera: return tr("Camera")
        case .media: return tr("Media")
        case .airplay: return tr("AirPlay & SMB")
        case .shortcuts: return tr("Shortcuts")
        case .signing: return tr("App refresh")
        case .unlock: return tr("Unlock")
        case .general: return tr("General")
        case .about: return tr("About")
        }
    }

    var icon: String {
        switch self {
        case .overview: return "house.fill"
        case .connection: return "link"
        case .flick: return "hand.draw.fill"
        case .receive: return "display"
        case .share: return "rectangle.on.rectangle"
        case .remote: return "gamecontroller.fill"
        case .apps: return "macwindow.on.rectangle"
        case .terminal: return "terminal.fill"
        case .deck: return "square.grid.3x3.fill"
        case .plugins: return "puzzlepiece.extension.fill"
        case .clipboard: return "doc.on.clipboard.fill"
        case .notifications: return "bell.fill"
        case .files: return "folder.fill"
        case .drop: return "bubble.left.and.bubble.right.fill"
        case .activity: return "list.bullet"
        case .photos: return "photo.fill.on.rectangle.fill"
        case .phone: return "phone.fill"
        case .messages: return "message.fill"
        case .audio: return "speaker.wave.2.fill"
        case .camera: return "video.fill"
        case .media: return "play.fill"
        case .airplay: return "airplayvideo"
        case .shortcuts: return "square.stack.3d.up.fill"
        case .signing: return "signature"
        case .unlock: return "lock.open.fill"
        case .general: return "gearshape.fill"
        case .about: return "info"
        }
    }

    // Each page's icon in its own colour, wherever it's drawn (the sidebar, More, Home, the cards).
    var color: Color {
        switch self {
        case .overview: return Color(white: 0.45)
        case .connection, .flick, .receive, .share, .files, .about: return TDColor.accent
        case .remote: return .orange
        case .deck: return Color(red: 0.62, green: 0.38, blue: 0.95)
        case .plugins: return Color(red: 0.49, green: 0.36, blue: 1)
        case .apps: return Color(red: 0.37, green: 0.36, blue: 0.9)
        case .terminal: return Color(white: 0.27)
        case .phone, .messages: return TDColor.good
        case .clipboard: return Color(red: 0.35, green: 0.78, blue: 0.85)
        case .notifications: return TDColor.bad
        case .photos: return Color(red: 1, green: 0.58, blue: 0.2)
        case .audio: return Color(red: 1, green: 0.3, blue: 0.42)
        case .camera: return Color(red: 0.69, green: 0.32, blue: 0.87)
        case .media: return Color(red: 0.98, green: 0.24, blue: 0.5)
        case .airplay: return Color(red: 1, green: 0.8, blue: 0.0)
        case .drop: return Color(red: 1, green: 0.62, blue: 0.04)
        case .activity: return Color(red: 0.75, green: 0.35, blue: 0.95)
        case .shortcuts: return Color(red: 0.37, green: 0.36, blue: 0.9)
        case .signing: return Color(red: 0.25, green: 0.52, blue: 0.56)
        case .unlock: return TDColor.good
        case .general: return Color(white: 0.5)
        }
    }

    // The sidebar's groups, as the computers have them; arranged (SearchView.swift's NavOrder), one
    // group in that order, General and About last.
    static var groups: [[NavItem]] { NavOrder.load() == nil ? defaultGroups.map { NavOrder.items($0) } : [NavOrder.ordered(), NavOrder.items(NavOrder.fixed)] }
    static let defaultGroups: [[Page]] = [
        [.overview, .connection, .flick],
        [.receive, .share, .remote, .apps, .terminal, .deck, .plugins],
        [.clipboard, .notifications, .files, .drop, .activity, .photos, .phone, .messages],
        [.audio, .camera, .media],
        [.airplay, .shortcuts, .signing, .unlock],
        [.general, .about],
    ]

    static let defaultBottom: [Page] = [.overview, .connection, .flick, .files]
    // iPhone's tab bar: these as tabs, everything else under More.
    // Arranged: the first pages shown, as many as chosen.
    static var bottom: [NavItem] {
        guard let s = NavOrder.load() else { return NavOrder.items(defaultBottom) }
        return Array(NavOrder.ordered().filter { $0.shown(Core.shared) }.prefix(s.bar))
    }
    var tabTitle: String {
        switch self {
        case .connection: return tr("Connect")
        case .receive: return tr("Screen")
        case .files: return tr("Files")
        default: return title
        }
    }

    var key: KeyEquivalent? {
        switch self {
        case .overview: return "1"
        case .connection: return "2"
        case .receive: return "3"
        case .remote: return "4"
        case .clipboard: return "5"
        case .files: return "6"
        case .general: return ","
        default: return nil
        }
    }
}

// What's over the pages now (full screen).
enum Cover: Identifiable, Equatable {
    case viewer, remote(String), peerScreen, deck, pcApp, term, plugin(String)
    var id: String { switch self { case .viewer: return "viewer"; case .peerScreen: return "peerScreen"; case .deck: return "deck"; case .pcApp: return "pcApp"; case .term: return "term"; case .plugin(let p): return "plugin." + p; case .remote(let m): return "remote." + m } }
}

// iPhone's tabs: a page of its own, or More (the rest, as a list).
enum PhoneTab: Hashable { case page(Page), plugin(String), more, search }

final class AppUI: ObservableObject {
    static let shared = AppUI()
    @Published var page: Page? = .overview      // iPad: the sidebar's
    @Published var tab: PhoneTab = .page(.overview) // iPhone: the tab bar's
    @Published var paths: [PhoneTab: [Page]] = [:] // iPhone: what's open over each tab
    @Published var cover: Cover?
    var deckPage = ""                 // the Deck opened on this page (a Quick action to it), read once
    @Published var navVersion = 0     // Arrange saved: the tabs and sidebar again
    @Published var searching = false  // Search as a sheet (More's field, the iPad, ⌘K)
    @Published var arranging = false  // the Arrange sheet
    @Published var history: String?   // a history's own view: "clip" or "notifs" (HistoryView.swift)
    @Published var intro = false      // the intro (Intro.swift), over everything
    @Published var news = false       // What's new

    // Open a page: iPad, in the sidebar. iPhone: a tab's own page, that tab (at its root); any
    // other, over the tab that's open, so Back returns to where it was opened from.
    func open(_ p: Page) {
        page = p
        NewMark.see(p.rawValue)
        if Page.bottom.contains(.page(p)) { tab = .page(p); paths[tab] = [] }
        else if paths[tab]?.last != p { paths[tab, default: []].append(p) }
    }

    func path(_ t: PhoneTab) -> Binding<[Page]> {
        Binding(get: { self.paths[t] ?? [] }, set: { self.paths[t] = $0 })
    }
}

struct RootView: View {
    @EnvironmentObject var core: Core
    @StateObject private var ui = AppUI.shared
    @Environment(\.horizontalSizeClass) private var width
    @Environment(\.verticalSizeClass) private var height
    // Room for the sidebar: an iPad (in Slide Over or a narrow split, not), and an iPhone Duo open. A Max sideways is wide but low:
    // it keeps the tab bar, as every other iPhone and a Duo closed.
    private var roomy: Bool { width == .regular && (Device.isPad || height == .regular) }
    @State private var dropping = false
    @AppStorage(Accent.key) private var accent = ""

    var body: some View {
        layout
            // A new accent: everything drawn again in it (the page open stays: AppUI keeps it).
            .id(accent)
            .environmentObject(ui)
            .tint(TDColor.accent)
            .background(FlickDrop(core: core, over: $dropping).allowsHitTesting(false).accessibilityHidden(true)) // dropped, or flicked off a side
            .overlay { if dropping { DropOverlay(name: core.host?.name ?? (core.peer.connected ? core.peer.peerName : nil), connected: core.flicks) } }
            .overlay { FlickHand() } // photos held on Flick
            .background(shortcuts)
            .modifier(Covers(ui: ui))
            .sheet(isPresented: Binding(get: { _ = core.tick; return core.mirror.asking && core.pair == nil && ui.cover == nil },
                                        set: { if !$0 && core.mirror.asking { core.mirror.decline() } })) {
                MirrorAskSheet().environmentObject(core).presentationDetents([.large])
            }
            .modifier(PairPrompts())
            .sheet(isPresented: Binding(get: { _ = core.tick; return core.ble.bond != nil && core.pair == nil },
                                        set: { if !$0 { core.ble.endBond() } })) { BondSheet().environmentObject(core) }
            .sheet(isPresented: $ui.searching) {
                NavigationStack { SearchView(sheet: true) }.environmentObject(core).environmentObject(ui)
            }
            .sheet(isPresented: $ui.arranging) { ArrangeSheet() }
            // The device Home leads with once it's away (Home.swift).
            .onChange(of: core.tick) { _ in HomeFocus.record(core) }
            // The intro (Intro.swift): a first start, or once after an update; then What's new for someone updating.
            .fullScreenCover(isPresented: Binding(get: { ui.intro }, set: { ui.intro = $0 })) {
                IntroView { ui.intro = false; if Intro.done(core) { ui.news = true } }
            }
            .sheet(isPresented: $ui.news) { WhatsNewSheet() }
            .onAppear {
                if Intro.due(core) { ui.intro = true }
                #if targetEnvironment(simulator)
                if let p = UserDefaults.standard.string(forKey: "td.page").flatMap(Page.init) { ui.open(p) } // simulator.sh's pictures
                TdTry.start(core, ui)
                #endif
            }
            .sheet(isPresented: Binding(get: { ui.history != nil }, set: { if !$0 { ui.history = nil } })) {
                NavigationStack { HistoryView(what: ui.history ?? "clip") }.environmentObject(core).environmentObject(ui)
            }
    }

    @ViewBuilder
    private var layout: some View {
        // Folded or opened, the page that was open stays: the sidebar's into the bar, the bar's into the sidebar.
        Group { if roomy { split } else { stack } }
            .onChange(of: roomy) { on in if !on, let p = ui.page { ui.open(p) } }
    }

    // iPhone: the tab bar (with a phone holding the session, only the tabs it can do), and Search
    // as Android's: its own round button at the bar's right end, or none (Arrange › Search button;
    // More's field stays). iOS 26: the system's bar, which draws a tab in the search role that way.
    // iOS 16 to 25, whose bar is always the full width: TwinDesk's own bar, drawn as Android's.
    @ViewBuilder private var stack: some View {
        let _ = core.tick
        let _ = ui.navVersion
        let search = NavOrder.searchButton
        // iOS 26's bar folds anything past five (Search counted) into a More of its own: no more than fit.
        let tabs = Array(Page.bottom.filter { n in !core.peerMode || n.page.map { peerShows($0, core.peer) } == true }.prefix(NavOrder.barLimit(search: search)))
        Group {
            if #available(iOS 26.0, *) {
                TabView(selection: Binding<PhoneTab>(get: { ui.tab == .search && !search ? .page(.overview) : ui.tab }, set: select)) {
                    ForEach(tabs) { n in
                        Tab(n.tabTitle, systemImage: tabIcon(n), value: n.tab) { tabBody(n) }
                    }
                    Tab(tr("More"), systemImage: "ellipsis", value: PhoneTab.more) { moreStack(tabs) }
                    if search {
                        Tab(tr("Search"), systemImage: "magnifyingglass", value: PhoneTab.search, role: .search) { searchStack }
                    }
                }
                .modifier(TabBarGlass(shrinks: ui.tab != .more))
            } else {
                // Only the open tab is drawn; each keeps its pages (AppUI's paths).
                Group {
                    switch ui.tab {
                    case .page(let p) where tabs.contains(.page(p)): pageStack(p)
                    case .more: moreStack(tabs)
                    default: pageStack(.overview)
                    }
                }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    OwnTabBar(tabs: tabs, current: ui.tab, search: search, icon: tabIcon, pick: select) { ui.searching = true }
                }
            }
        }
        // A tab that's gone (a phone that can't do it): Overview.
        .onChange(of: tabs) { t in if case .page(let p) = ui.tab, !t.contains(.page(p)) { ui.tab = .page(.overview) } }
    }

    private func select(_ t: PhoneTab) {
        // A plugin's page opens over everything, and the tab stays the one it was. (The system's bar has moved to it
        // by now: it's told so, then brought back.)
        if case .plugin(let id) = t {
            let was = ui.tab
            if #available(iOS 26.0, *) { ui.tab = t }
            DispatchQueue.main.async { ui.tab = was; ui.cover = .plugin(id) }
            return
        }
        // A tab tapped again: back to its root.
        if t == ui.tab { ui.paths[t] = [] }
        ui.tab = t
        if case .page(let p) = t { ui.page = p }
    }

    @ViewBuilder private func tabBody(_ n: NavItem) -> some View {
        if let p = n.page { pageStack(p) } else { Backdrop() }
    }

    private func pageStack(_ p: Page) -> some View {
        NavigationStack(path: ui.path(.page(p))) {
            PageView(page: p)
                .navigationDestination(for: Page.self) { q in PageView(page: q) }
        }
    }

    private func moreStack(_ tabs: [NavItem]) -> some View {
        NavigationStack(path: ui.path(.more)) {
            Sidebar(selection: nil, hiding: tabs)
                .navigationDestination(for: Page.self) { p in PageView(page: p) }
        }
    }

    private var searchStack: some View {
        NavigationStack(path: ui.path(.search)) {
            SearchView()
                .navigationDestination(for: Page.self) { p in PageView(page: p) }
        }
    }

    // Line icons in the bar, as Android's (the sidebar keeps the filled, coloured ones).
    private func tabIcon(_ n: NavItem) -> String {
        guard let p = n.page else { return "puzzlepiece.extension" }
        switch p {
        case .overview: return "house"
        case .connection: return "link"
        case .flick: return "hand.draw"
        case .receive: return "display"
        case .files: return "folder"
        default: return p.icon
        }
    }

    private var split: some View {
        NavigationSplitView {
            Sidebar(selection: $ui.page)
                .navigationSplitViewColumnWidth(min: 250, ideal: 280, max: 320)
        } detail: {
            NavigationStack { PageView(page: ui.page ?? .overview) }.id(ui.page)
        }
        .navigationSplitViewStyle(.balanced)
    }

    // A hardware keyboard (iPad's Magic Keyboard): ⌘1–6 and ⌘, for the pages, ⇧⌘V sends the
    // clipboard, ⇧⌘S shares the screen, ⇧⌘R shows the computer's.
    private var shortcuts: some View {
        ZStack {
            ForEach(Page.allCases.filter { $0.key != nil }) { p in
                Button("") { ui.open(p) }.keyboardShortcut(p.key!, modifiers: .command)
            }
            Button("") { core.clip.sendCurrent(force: true) }.keyboardShortcut("v", modifiers: [.command, .shift])
            Button("") { core.mirror.sharing ? core.mirror.stop() : ShareScreen.open() }.keyboardShortcut("s", modifiers: [.command, .shift])
            Button("") { if core.connected { ui.cover = .viewer } }.keyboardShortcut("r", modifiers: [.command, .shift])
            Button("") { ui.searching = true }.keyboardShortcut("k", modifiers: .command)
        }
        .opacity(0).allowsHitTesting(false).accessibilityHidden(true)
    }
}

// What comes up over the pages: the computer's screen, the Remote (full screen); it opens the
// viewer by itself when the computer starts sharing.
private struct Covers: ViewModifier {
    @EnvironmentObject var core: Core
    @ObservedObject var ui: AppUI

    func body(content: Content) -> some View {
        content
            // AppUI too: the viewer's and the Remote's Close set ui.cover (without it, a crash). The cover
            // is presented from here, outside RootView's .environmentObject(ui).
            .fullScreenCover(item: $ui.cover) { c in cover(c).environmentObject(core).environmentObject(ui) }
            .onChange(of: core.tick) { _ in
                if core.pcApps.wantCover && ui.cover == nil && core.connected { ui.cover = .pcApp } // an app window of the computer (PcApps.swift)
                guard core.screen.autoOpen else { return }
                core.screen.autoOpen = false
                if ui.cover == nil && core.connected { ui.cover = .viewer }
            }
    }

    @ViewBuilder
    private func cover(_ c: Cover) -> some View {
        switch c {
        case .viewer: ViewerScreen()
        case .remote(let mode): RemoteScreen(mode: mode)
        case .peerScreen: PeerScreenView()
        case .deck: DeckScreen()
        case .pcApp: PcWindowScreen()
        case .term: TermScreen()
        case .plugin(let id): PluginScreen(id: id)
        }
    }
}

// Pairing (the code to compare) and an invite from a computer.
private struct PairPrompts: ViewModifier {
    @EnvironmentObject var core: Core

    func body(content: Content) -> some View {
        content
            .sheet(isPresented: Binding(get: { core.pair != nil }, set: { if !$0 { core.cancelPairing() } })) {
                PairSheet().environmentObject(core).presentationDetents([.medium])
            }
            .alert(core.invite.map { tr("{name} wants to connect", ["name": $0.name]) } ?? "",
                   isPresented: Binding(get: { core.invite != nil && core.pair == nil }, set: { if !$0 { core.dismissInvite() } })) {
                Button(tr("Pair")) { if let f = core.invite { core.pair(f) } }
                Button(tr("Not Now"), role: .cancel) { core.dismissInvite() }
            } message: {
                Text(tr("Pair this {device} with it to share the clipboard, files and screens.", ["device": Device.word]))
            }
            // A phone (Android or iPhone) pairing with this one, or asking it to host: a popup on any
            // page, not only the card at the bottom of Connection. Swiping the sheet away denies.
            .sheet(isPresented: Binding(get: { _ = core.tick; return core.peer.hostPairing != nil && core.pair == nil },
                                        set: { if !$0, core.peer.hostPairing != nil { core.peer.respondPair(false) } })) {
                if let p = core.peer.hostPairing {
                    PeerPairAsk(p: p).padding(24).environmentObject(core).presentationDetents([.medium])
                }
            }
            // A computer found this iPhone on its USB cable (Usb.swift): link the cable to this app?
            .alert(core.usb.linkAsk.map { tr("{name} found this {device} on its USB cable", ["name": $0.name, "device": Device.word]) } ?? "",
                   isPresented: Binding(get: { _ = core.tick; return core.usb.linkAsk != nil && core.pair == nil },
                                        set: { if !$0, core.usb.linkAsk != nil { core.usb.answerLink(false) } })) {
                Button(tr("Link")) { core.usb.answerLink(true) }
                Button(tr("Not Now"), role: .cancel) { core.usb.answerLink(false) }
            } message: {
                Text(tr("Link it so every computer of your mesh knows it on its cable: its screen comes through the cable, faster than over Wi-Fi."))
            }
            .alert(core.peer.asked.map { tr("{name} wants to connect", ["name": $0.name]) } ?? "",
                   isPresented: Binding(get: { _ = core.tick; return core.peer.asked != nil && core.peer.hostPairing == nil && core.pair == nil },
                                        set: { if !$0, core.peer.asked != nil { core.peer.answerAsk(false) } })) {
                Button(tr("Allow")) { core.peer.answerAsk(true) }
                Button(tr("Not Now"), role: .cancel) { core.peer.answerAsk(false) }
            } message: {
                Text(tr("Let it connect to this {device}?", ["device": Device.word]))
            }
    }
}

// iOS 26: the Liquid Glass tab bar shrinks to its selected tab while a page scrolls down. Not in More: its
// "…" alone, over the rows of the page open from there, looked like a button of theirs.
private struct TabBarGlass: ViewModifier {
    let shrinks: Bool
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) { content.tabBarMinimizeBehavior(shrinks ? .onScrollDown : .never) } else { content }
    }
}

// iPad: the system's sidebar (on iOS 26 a pane of glass floating over the page). iPhone's More: grouped cards on the backdrop.
private struct SidebarLook: ViewModifier {
    let pad: Bool
    @ViewBuilder
    func body(content: Content) -> some View {
        if !pad { content.listStyle(.insetGrouped).scrollContentBackground(.hidden).background(Backdrop()) }
        else if #available(iOS 26.0, *) { content.listStyle(.sidebar).scrollContentBackground(.hidden) }
        else { content.listStyle(.sidebar).scrollContentBackground(.hidden).background(Backdrop()) }
    }
}

// The sidebar: who we're connected to, then the features.
struct Sidebar: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    var selection: Binding<Page?>?
    var hiding: [NavItem] = [] // iPhone's More: the pages that have tabs left out

    var body: some View {
        // No List(selection:) on iPad: its rows only answer when a row's tag is exactly the
        // selection's type, and a mismatch leaves every row dead. Plain buttons always answer.
        List { content }
        .modifier(SidebarLook(pad: selection != nil))
        // iPhone's More: a large title. iPad: TwinDesk's own header (the mark, the name, the state), over the device's card.
        .navigationTitle(selection == nil ? tr("More") : "")
        .navigationBarTitleDisplayMode(selection == nil ? .large : .inline)
        .refreshable { core.discovery.refresh() }
        // iPhone's More: Edit arranges the pages (which are tabs, and their order).
        .toolbar { if selection == nil { ToolbarItem(placement: .navigationBarTrailing) { Button(tr("Edit")) { ui.arranging = true } } } }
    }

    @ViewBuilder
    private var content: some View {
        // The header and the connected device as the section's header, not its rows: an inset
        // grouped section clips its rows to its own (large, on iOS 26) corners, which cut the card's.
        Section {
        } header: {
            VStack(alignment: .leading, spacing: 14) {
                if selection != nil { BrandHeader(compact: true).padding(.leading, 6) }
                deviceRow
            }
            .textCase(nil)
            .padding(.top, 4)
            .padding(.bottom, 4)
            .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
        }
        // Search (SearchView.swift).
        Section {
        } header: {
            SearchFieldButton().textCase(nil).listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
        }
        // The other paired computers and phones nearby, as the computers' sidebars list them: tap to connect.
        let near = nearbyPaired
        if !near.isEmpty {
            Section {
                ForEach(near, id: \.id) { d in
                    Button { d.go() } label: {
                        HStack(spacing: 12) {
                            Image(systemName: d.symbol).font(.system(size: 17)).foregroundStyle(.secondary).frame(width: 30)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(d.name).foregroundStyle(TDColor.text)
                                Text(d.sub).font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(PressScale())
                    .listRowBackground(TDColor.card)
                }
            } header: { Text(tr("Nearby")) }
        }
        // With a phone: only what it and this one can do (PeerViews' peerShows); Messages only then.
        let _ = ui.navVersion
        let groups = Page.groups.map { g in g.filter { !hiding.contains($0) && $0.shown(core) } }.filter { !$0.isEmpty }
        ForEach(Array(groups.enumerated()), id: \.offset) { _, group in
            Section {
                ForEach(group) { n in
                    if case .plugin(let id) = n {
                        Button { ui.cover = .plugin(id) } label: { row(n).contentShape(Rectangle()) }
                            .buttonStyle(PressScale())
                            .listRowBackground(selection == nil ? TDColor.card : Color.clear)
                            .listRowSeparator(selection == nil ? .automatic : .hidden)
                    } else if let p = n.page, let sel = selection {
                        Button { withAnimation(.easeOut(duration: 0.18)) { sel.wrappedValue = p; ui.open(p) } } label: { row(n).contentShape(Rectangle()) }
                            .buttonStyle(PressScale())
                            .hoverLift()
                            .listRowBackground(Capsule().fill(sel.wrappedValue == p ? Color(uiColor: .secondarySystemFill) : .clear))
                            .listRowSeparator(.hidden)
                    } else if let p = n.page {
                        NavigationLink(value: p) { row(n) }
                            .listRowBackground(TDColor.card)
                    }
                }
            }
        }
    }

    // The connected computer (or the one we'd connect to), as the computers show the phone.
    private var deviceRow: some View {
        // A phone holds the session: that phone in its place.
        let phone = core.peerMode ? core.peer : nil
        let live = core.connected || phone != nil
        // Overview (it shows the link, Disconnect or Connect); Connection only while nothing is paired yet.
        return Button { ui.open(core.hosts.isEmpty && !live ? .connection : .overview) } label: {
            HStack(spacing: 14) {
                DevicePicture(phone: phone != nil, up: live, width: phone == nil ? 72 : 32)
                VStack(alignment: .leading, spacing: 2) {
                    Text(phone?.peerName ?? core.host?.name ?? core.hosts.first?.name ?? tr("No computer")).font(.title3.weight(.semibold)).foregroundStyle(TDColor.text).lineLimit(1).minimumScaleFactor(0.8)
                    Text(phone != nil ? tr("Phone · Connected") : statusLine).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                }
                Spacer(minLength: 0)
                if live { LiveDot(size: 9) }
                else { Circle().fill(core.state == "connecting" ? TDColor.warn : Color.secondary.opacity(0.4)).frame(width: 9, height: 9) }
            }
            .padding(16)
            .background {
                RoundedRectangle(cornerRadius: 26, style: .continuous).fill(TDColor.card)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(PressScale())
        .hoverLift()
    }

    // Paired, nearby and not the one in the card above (the connected one, else the first computer).
    private struct NearDev { let id: String; let name: String; let symbol: String; let sub: String; let go: () -> Void }
    private var nearbyPaired: [NearDev] {
        _ = core.tick
        let phone = core.peerMode ? core.peer : nil
        let shown = phone?.peerId ?? core.host?.id ?? (core.connected ? nil : core.hosts.first?.id)
        var list: [NearDev] = []
        for h in core.hosts where h.id != shown && core.host?.id != h.id && (core.nearby.contains(where: { $0.id == h.id }) || core.ble.has(h.id)) {
            let connecting = core.state == "connecting" && core.link.host?.id == h.id
            list.append(NearDev(id: h.id, name: h.name, symbol: osSymbol(h.os), sub: connecting ? tr("Connecting…") : tr("Nearby · Tap to connect")) { core.connect(h) })
        }
        if core.peer.on {
            for f in core.peer.nearby() where f.id != shown && core.peer.isPaired(f.id) && !(core.peer.connected && core.peer.peerId == f.id) {
                list.append(NearDev(id: f.id, name: f.name, symbol: f.os == "ios" ? "iphone" : "iphone.gen2",
                                    sub: core.peer.waitingFor == f.id ? tr("Requesting connection…") : tr("Nearby · Tap to connect")) { core.peer.connect(f) })
            }
        }
        return list
    }

    private var statusLine: String {
        switch core.state {
        case "connected":
            return [core.link.wired ? "USB" : core.link.viaBle ? tr("Bluetooth") : Discovery.hasEthernet ? tr("Ethernet") : "Wi-Fi", core.rttMs.map { "\($0) ms" }].compactMap { $0 }.joined(separator: " · ")
        case "connecting": return tr("Connecting…")
        default: return core.hosts.isEmpty ? tr("Tap to pair a computer") : tr("Not connected · Tap to connect")
        }
    }

    private func row(_ n: NavItem) -> some View {
        HStack(spacing: 12) {
            n.picture(30)
            Text(n.title).foregroundStyle(TDColor.text).fontWeight(n.page != nil && selection?.wrappedValue == n.page ? .semibold : .regular)
            if let p = n.page, NewMark.isNew(p.rawValue) { NewPill() }
            Spacer()
            if let p = n.page, inUse(p) { LiveDot().transition(.scale.combined(with: .opacity)) }
        }
        .padding(.vertical, 1)
    }

    private func inUse(_ p: Page) -> Bool {
        _ = core.tick
        if core.peerMode {
            switch p {
            case .connection: return true
            case .share: return core.mirror.sharing
            case .clipboard: return core.peer.clipOn
            case .notifications: return core.peer.notifsOn
            case .files: return !core.peer.batches.isEmpty
            default: return false
            }
        }
        guard core.connected else { return false }
        switch p {
        case .receive: return core.screen.viewing
        case .share: return core.mirror.sharing
        case .remote: return core.remote.active || core.remote.controllerName != nil
        case .clipboard: return core.sync.get("clipboard", "in") || core.sync.get("clipboard", "out")
        case .notifications: return core.sync.get("notifs", "in")
        case .files: return core.files.batches.contains { !$0.finished }
        case .drop: return core.drop.unread() > 0
        case .photos: return core.hub.mediaOn || core.hub.filesOn
        case .audio: return core.sound.playing
        case .camera: return core.camera.on
        case .media: return core.media.now?.playing == true
        default: return false
        }
    }
}

// One page by name.
struct PageView: View {
    @EnvironmentObject var core: Core
    let page: Page
    var body: some View {
        let _ = core.tick
        Group {
            if core.peerMode && ![.connection, .flick, .signing, .general, .about].contains(page) { PeerPageView(page: page) }
            else { pc }
        }
        .onAppear { NewMark.see(page.rawValue) } // shown: its New pill goes
    }

    @ViewBuilder
    private var pc: some View {
        switch page {
        case .overview: OverviewView()
        case .connection: ConnectionView()
        case .receive: ReceiveScreenView()
        case .share: ShareScreenView()
        case .remote: RemoteView()
        case .deck: DeckView()
        case .plugins: PluginsView()
        case .apps: PcAppsView()
        case .terminal: TermView()
        case .clipboard: ClipboardView()
        case .notifications: NotificationsView()
        case .files: FilesView()
        case .flick: FlickPage()
        case .drop: DropView()
        case .activity: ActivityView()
        case .photos: PhotosView()
        case .phone: PhoneView()
        case .messages: PhoneMessagesView() // this iPhone's, as the computer has them; another phone's: PeerPageView
        case .audio: AudioView()
        case .camera: CameraView()
        case .media: MediaView()
        case .airplay: AirPlayView()
        case .shortcuts: ShortcutsView()
        case .signing: SignerView()
        case .unlock: UnlockView()
        case .general: SettingsView()
        case .about: AboutView()
        }
    }
}

struct PairSheet: View {
    @EnvironmentObject var core: Core

    var body: some View {
        let p = core.pair
        VStack(spacing: 22) {
            Image(systemName: p?.phase == "failed" ? "exclamationmark.triangle" : "lock.shield")
                .font(.system(size: 34, weight: .semibold)).glassChip(72, tint: p?.phase == "failed" ? .orange : .blue)
            Text(p?.name ?? "").font(.title2.bold())
            switch p?.phase ?? "" {
            case "code":
                Text(tr("Check that {name} shows this code", ["name": p?.name ?? tr("the computer")])).foregroundStyle(.secondary).multilineTextAlignment(.center)
                Text(spaced(p?.code ?? "")).font(.system(size: 44, weight: .bold, design: .rounded)).monospacedDigit()
                ButtonRow(spacing: 14) {
                    Button(tr("Cancel"), role: .cancel) { core.cancelPairing() }.secondaryButton()
                    Button(tr("They Match")) { core.confirmCode() }.primaryButton()
                }
            case "waiting":
                ProgressView()
                Text(p?.qr == true ? tr("Click Allow on {name}.", ["name": p?.name ?? tr("the computer")]) : tr("Confirm the code on {name} too.", ["name": p?.name ?? tr("the computer")]))
                    .foregroundStyle(.secondary).multilineTextAlignment(.center)
                Button(tr("Cancel"), role: .cancel) { core.cancelPairing() }.secondaryButton()
            case "failed":
                Text(p?.error ?? "").multilineTextAlignment(.center).foregroundStyle(.secondary)
                Button(tr("Close")) { core.cancelPairing() }.primaryButton()
            default:
                ProgressView()
                Text(tr("Connecting…")).foregroundStyle(.secondary)
                Button(tr("Cancel"), role: .cancel) { core.cancelPairing() }.secondaryButton()
            }
        }
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Backdrop())
    }

    private func spaced(_ c: String) -> String { c.count == 6 ? "\(c.prefix(3)) \(c.suffix(3))" : c }
}

// iPhone's bar below iOS 26, as Android's: a rounded bar floating off the edges (line icons, the
// selected one in a pill of the accent colour, labels under them) and the round Search button.
private struct OwnTabBar: View {
    let tabs: [NavItem]
    let current: PhoneTab
    let search: Bool
    let icon: (NavItem) -> String
    let pick: (PhoneTab) -> Void
    let onSearch: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            HStack(spacing: 0) {
                ForEach(tabs) { p in item(p.tabTitle, icon(p), current == p.tab) { pick(p.tab) } }
                item(tr("More"), "ellipsis", current == .more) { pick(.more) }
            }
            .padding(.horizontal, 4)
            .frame(height: 64)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 28, style: .continuous))
            .shadow(color: .black.opacity(0.12), radius: 12, y: 3)
            if search {
                Button(action: onSearch) {
                    Image(systemName: "magnifyingglass").font(.system(size: 20, weight: .semibold)).foregroundStyle(TDColor.text)
                        .frame(width: 56, height: 56)
                        .background(.regularMaterial, in: Circle())
                }
                .buttonStyle(.plain)
                .shadow(color: .black.opacity(0.12), radius: 12, y: 3)
                .accessibilityLabel(tr("Search"))
            }
        }
        .padding(.horizontal, 14)
        .padding(.bottom, 2)
    }

    private func item(_ label: String, _ symbol: String, _ on: Bool, _ go: @escaping () -> Void) -> some View {
        Button(action: go) {
            VStack(spacing: 3) {
                Image(systemName: symbol).font(.system(size: 19, weight: on ? .semibold : .regular))
                    .foregroundStyle(on ? TDColor.accent : TDColor.muted)
                    .frame(width: 52, height: 30)
                    .background(on ? TDColor.accent.opacity(0.16) : .clear, in: Capsule())
                Text(label).font(.system(size: 11, weight: on ? .semibold : .medium)).lineLimit(1).minimumScaleFactor(0.8)
                    .foregroundStyle(on ? TDColor.text : TDColor.muted)
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

// New (as the computers' shared/ui/ui-new.js): a small pill on what this version adds, until it's
// opened. Pages: gone once the page is shown; a feature: once it's seen (NewMark.see).
enum NewMark {
    private static let key = "new.seen"
    private static let pages: Set<String> = ["activity", "camera", "general", "terminal"] // this version's: Activity, Scan document, Modules, Terminal
    private static let features: Set<String> = ["photo-backup"]
    private static var seen: Set<String> { Set(UserDefaults.standard.stringArray(forKey: key) ?? []) }
    static func isNew(_ id: String) -> Bool { (pages.contains(id) || features.contains(id)) && !seen.contains(id) }
    static func see(_ id: String) {
        guard pages.contains(id) || features.contains(id), !seen.contains(id) else { return }
        UserDefaults.standard.set(Array(seen.union([id])), forKey: key)
    }
}

struct NewPill: View {
    var body: some View {
        Text(tr("New")).font(.system(size: 10, weight: .bold)).foregroundStyle(.white)
            .padding(.horizontal, 6).padding(.vertical, 1)
            .background(Capsule().fill(Color(red: 0.04, green: 0.52, blue: 1)))
    }
}
