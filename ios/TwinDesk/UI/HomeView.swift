// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Home (Home.swift lays out its deck): the connected computer (how it’s reached, Disconnect), what to do with it in a tap
// (send the clipboard, photos, files; see its screen; the Remote), its controls (volume, Lock,
// Sleep), what plays there, what it copied last and its latest notifications.
// Connection: the computers nearby, the paired ones, pairing by QR code or address.
import SwiftUI
import PhotosUI
import UniformTypeIdentifiers

struct OverviewView: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    @State private var pickingPhotos = false
    @State private var photos: [PhotosPickerItem] = []

    var body: some View {
        let _ = core.tick
        // One deck per state (Home.swift): a computer's, a phone's, or nothing connected (away too).
        let state = core.connected ? "pc" : core.peer.connected ? (core.peer.can("tv") ? "tv" : "phone") : "idle"
        PageScroll(title: tr("Home"), wide: true) {
            // One fades into the other in the same place; what is above moves with it.
            VStack(spacing: 16) {
            if state == "idle" { HomeHead().transition(.opacity) }
            ZStack(alignment: .top) {
                switch state {
                case "pc":
                    CardDeck(key: "home.deck.pc", cards: pcCards)
                        // Asked here, not by the Computers card: it takes no place until there's an answer.
                        .onAppear { core.mesh.look(true) }
                        .onDisappear { core.mesh.look(false) }
                        .transition(.deck)
                case "idle": CardDeck(key: "home.deck.idle", cards: homeIdleCards(core, ui, wide: Device.isPad)).transition(.deck)
                default: CardDeck(key: "home.deck." + state, cards: phoneCards).id(state).transition(.deck)
                }
            }
            .stillGlass()
            }
            .animation(.spring(response: 0.38, dampingFraction: 0.95), value: state)
        }
        .photosPicker(isPresented: $pickingPhotos, selection: $photos, maxSelectionCount: 50, matching: .any(of: [.images, .videos]))
        .onChange(of: photos) { items in sendPhotos(items) }
    }

    // A computer's Home: its cards (what Overview had), the pages' settings and the pages, to add.
    private var pcCards: [DeckCard] {
        let dev = tr("This device")
        let half = Device.isPad ? 6 : 12
        let controlsOn = !core.dev.can.isDisjoint(with: [.volume, .lock, .sleep, .dnd])
        let expiring = core.signer.homeCard && core.signer.mine && Signer.expires > 0 && Signer.expires - Date().timeIntervalSince1970 < 7 * 86400
        return homeLiveCards(core, ui) + [
            DeckCard(id: "hero", title: tr("Connection"), group: dev, view: AnyView(Hero())),
            DeckCard(id: "linkmode", title: tr("How it’s connected"), group: dev, present: core.ancs.known && !Device.isPad, view: AnyView(LinkModeCard())),
            DeckCard(id: "controls", title: core.host?.name ?? tr("Computer"), group: dev, present: controlsOn, view: AnyView(ControlsCard())),
            DeckCard(id: "actions", title: tr("Quick actions"), group: dev, view: AnyView(actions)),
            // Two by two; one left alone in its line fills it (CardDeck).
            DeckCard(id: "pcclip", title: tr("Clipboard"), group: dev, w: half, view: AnyView(PcClipCard())),
            DeckCard(id: "pcnotifs", title: tr("Notifications"), group: dev, w: half, view: AnyView(PcNotifsCard())),
            DeckCard(id: "media", title: tr("Now playing"), group: dev, w: half, present: core.media.now != nil,
                     view: AnyView(Group { if let n = core.media.now { NowPlayingCard(now: n) } })),
            DeckCard(id: "mesh", title: tr("Computers"), group: dev, w: half, present: core.mesh.devices.count >= 2, view: AnyView(MeshCard())),
            DeckCard(id: "expiry", title: tr("App refresh"), group: dev, present: expiring, view: AnyView(ExpiryCard())),
        ] + homeSettingsCards(core) + homePageCards(core, ui, wide: Device.isPad)
    }

    // Another phone (or a TV) holds the session: the link, and its pages.
    private var phoneCards: [DeckCard] {
        homeLiveCards(core, ui) + [DeckCard(id: "hero", title: tr("Connection"), group: tr("This device"), view: AnyView(Hero()))] + homePageCards(core, ui, wide: Device.isPad)
    }

    // Quick actions (Tiles.swift): what to do with the computer in a tap, edited in place.
    private var actions: some View {
        let name = core.host?.name ?? tr("the computer")
        let can = core.dev.can
        let now = core.media.now
        let playing = now?.playing == true
        var defs: [TileDef] = [
            TileDef(id: "screen", label: tr("Its screen"), symbol: "display", color: Page.receive.color, state: name) { ui.cover = .viewer },
            TileDef(id: "voice", label: tr("Voice typing"), symbol: "mic.fill", color: Color(red: 1, green: 0.27, blue: 0.4), state: tr("Speak, it types on {name}", ["name": name])) { ui.cover = .remote("voice") },
            TileDef(id: "touchpad", label: tr("Touchpad"), symbol: "hand.point.up.left.fill", color: .orange, state: tr("And keyboard")) { ui.cover = .remote("pad") },
            TileDef(id: "gamepad", label: tr("Gamepad"), symbol: "gamecontroller.fill", color: Color(red: 0.69, green: 0.32, blue: 0.87), state: tr("Keys or a controller")) { ui.cover = .remote("gamepad") },
            TileDef(id: "air", label: tr("Air mouse"), symbol: "dot.radiowaves.forward", color: Color(red: 0.19, green: 0.69, blue: 0.78), state: tr("Point to move")) { ui.cover = .remote("air") },
            TileDef(id: "present", label: tr("Presentation"), symbol: "play.rectangle.on.rectangle.fill", color: .orange, state: tr("Next, previous, pointer")) { ui.cover = .remote("present") },
            TileDef(id: "photos", label: tr("Send photos"), symbol: "photo.on.rectangle", color: Page.photos.color, state: tr("To {name}", ["name": name])) { pickingPhotos = true },
            TileDef(id: "files", label: tr("Send files"), symbol: "folder.fill.badge.plus", color: Page.files.color, state: tr("To Downloads")) { ui.open(.flick) },
            TileDef(id: "clipboard", label: tr("Send clipboard"), symbol: "doc.on.clipboard.fill", color: Page.clipboard.color, state: tr("What’s copied here")) { _ = core.clip.sendCurrent(force: true) },
            TileDef(id: "media", label: playing ? tr("Pause") : tr("Play"), symbol: playing ? "pause.fill" : "play.fill", color: Page.media.color, on: playing,
                    state: now.map { [$0.title, $0.artist].filter { !$0.isEmpty }.joined(separator: " · ") } ?? tr("Nothing playing")) { core.media.ctl("toggle") },
            TileDef(id: "next", label: tr("Next track"), symbol: "forward.fill", color: Page.media.color, state: now?.title ?? "") { core.media.ctl("next") },
            TileDef(id: "lock", label: core.unlock.canUnlockHost ? tr("Unlock") : tr("Lock"), symbol: core.unlock.canUnlockHost ? "lock.open.fill" : "lock.fill", color: Color(white: 0.45), has: core.unlock.canUnlockHost || can.contains(.lock), on: core.unlock.canUnlockHost, state: name) {
                if core.unlock.canUnlockHost { core.unlock.want() } else { core.dev.act("lock") }
            },
            TileDef(id: "sleep", label: tr("Sleep"), symbol: "moon.zzz.fill", color: Color(red: 0.37, green: 0.36, blue: 0.9), has: can.contains(.sleep), state: name) { core.dev.act("sleep") },
            TileDef(id: "dnd", label: tr("Focus"), symbol: "moon.fill", color: Color(red: 0.37, green: 0.36, blue: 0.9), has: can.contains(.dnd), on: core.dev.dnd == true,
                    state: core.dev.dnd == true ? tr("On") : tr("Off")) { core.dev.act("dnd", ["on": !(core.dev.dnd ?? false)]) },
            TileDef(id: "ring", label: tr("Ring"), symbol: "bell.and.waves.left.and.right.fill", color: TDColor.bad, has: can.contains(.ring), state: tr("Find {name}", ["name": name])) { core.dev.act("ring") },
            TileDef(id: "sound", label: tr("Sound"), symbol: "speaker.wave.2.fill", color: Page.audio.color, state: tr("{name}’s sound", ["name": name])) { ui.open(.audio) },
            TileDef(id: "camera", label: tr("Webcam"), symbol: "video.fill", color: Page.camera.color, state: tr("This camera on {name}", ["name": name])) { ui.open(.camera) },
            TileDef(id: "deck", label: tr("Open Deck"), symbol: "square.grid.2x2.fill", color: Color(red: 0.37, green: 0.36, blue: 0.9), has: core.deck.offered, state: tr("Full screen")) { ui.cover = .deck },
            // Shared straight from here (their pages have the details).
            TileDef(id: "camShare", label: tr("Share camera"), symbol: "video.fill", color: TDColor.good, on: core.camera.share,
                    state: core.camera.share ? tr("On {name}", ["name": name]) : tr("Off")) { core.camera.setShare(!core.camera.share); core.changed() },
            TileDef(id: "micShare", label: tr("Share mic"), symbol: "mic.fill", color: .orange, on: core.sync.get("mic", "out"),
                    state: core.sync.get("mic", "out") ? tr("A microphone on {name}", ["name": name]) : tr("Off")) { core.sync.set("mic", "out", !core.sync.get("mic", "out")) },
            TileDef(id: "notifications", label: tr("Notifications"), symbol: "bell.badge.fill", color: Page.notifications.color, state: tr("Both ways")) { ui.open(.notifications) },
            // History's own views (HistoryView.swift).
            TileDef(id: "clipHistory", label: tr("Clipboard history"), symbol: "clock.arrow.circlepath", color: Page.clipboard.color,
                    state: tr("{count} items", ["count": core.history.clip().count])) { ui.history = "clip" },
            TileDef(id: "notifHistory", label: tr("Notification history"), symbol: "clock.arrow.circlepath", color: Page.notifications.color,
                    state: tr("{count} items", ["count": core.history.notifs().count])) { ui.history = "notifs" },
        ]
        // The Deck's pages: a Quick action opens the full-screen Deck on that page.
        for s in core.deck.spaces where s.str("kind") != "windows" {
            for p in (s["pages"] as? [JSON]) ?? [] {
                let pid = p.str("id")
                defs.append(TileDef(id: "deckpage:" + pid, label: p.str("name", max: 30).isEmpty ? tr("Deck") : p.str("name", max: 30), symbol: "square.grid.2x2.fill",
                                    color: Color(red: 0.37, green: 0.36, blue: 0.9), has: core.deck.offered, state: tr("Deck page")) { ui.deckPage = pid; ui.cover = .deck })
            }
        }
        // Deck tiles added to the quick actions (the Deck's tile editor): they run there as on the Deck page.
        for item in TileLayout.load(core.store).items where item.id.hasPrefix("deck:") {
            let tid = String(item.id.dropFirst(5))
            let found = core.deck.find(tid)?.tile
            let a = found?.obj("action") ?? [:]
            let runs = found != nil && core.deck.offered && !["nav", "none", "slider"].contains(a.str("k")) && core.deck.runs(a)
            defs.append(TileDef(id: item.id, label: found.map { deckLabel($0, core.deck.platform) } ?? tr("Deck"),
                                symbol: found.flatMap { DeckCatalog.sf[deckIcon($0)] } ?? "square.grid.3x3.fill",
                                color: deckColor(found?.str("color", max: 7) ?? "#0a84ff"), has: runs, state: name) { core.deck.run(tid) })
        }
        if core.fclip.offer != nil { // what the computer copied: kept first while it's there
            defs.insert(TileDef(id: "auto.savecopied", label: tr("Save copied"), symbol: "square.and.arrow.down.fill", color: TDColor.good, state: tr("Copied on {name}", ["name": name])) { core.fclip.save() }, at: 0)
        }
        return TilesCard(defs: defs)
    }

    private func sendPhotos(_ items: [PhotosPickerItem]) {
        guard !items.isEmpty else { return }
        photos = []
        Task {
            for it in items {
                if let f = try? await it.loadTransferable(type: PickedFile.self) { await MainActor.run { core.files.adopt(f.url) } }
            }
            await MainActor.run { core.files.flushShares() }
        }
    }
}

// The computer's own controls (shared/devctl.js there): on the page itself, no card around them. In lines that fill the
// width: all beside each other where each has room for its words, else two by two (an iPhone, an iPad's narrow page).
struct ControlsCard: View {
    @EnvironmentObject var core: Core
    @Environment(\.homeCompact) private var compact
    @Environment(\.horizontalSizeClass) private var size
    private struct Item: Identifiable { let id: String; let symbol: String; let title: String; let state: String; var on = false; let go: () -> Void }

    var body: some View {
        let _ = core.tick
        let list = items
        VStack(alignment: .leading, spacing: 12) {
            if size == .regular && !compact && list.count > 2 {
                ViewThatFits(in: .horizontal) {
                    lines(list, across: list.count)
                    lines(list, across: 2)
                }
            } else { lines(list, across: 2) }
            if core.dev.can.contains(.volume) {
                LevelBar(symbol: "speaker.wave.2.fill", label: tr("Volume"), value: core.dev.volume ?? 0.5) { core.dev.setVolume($0) }
            }
        }
    }

    // Each asks for 160 points, whatever its words: that is what decides if they fit beside each other.
    private func lines(_ list: [Item], across: Int) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(stride(from: 0, to: list.count, by: across)), id: \.self) { i in
                HStack(spacing: 12) {
                    ForEach(Array(list[i..<min(i + across, list.count)])) { c in
                        RoundControl(symbol: c.symbol, title: c.title, state: c.state, on: c.on, go: c.go)
                            .frame(minWidth: across > 2 ? 160 : 0, idealWidth: 160, maxWidth: .infinity)
                    }
                }
            }
        }
    }

    private var items: [Item] {
        let name = core.host?.name ?? tr("Computer")
        let can = core.dev.can
        let dnd = core.dev.dnd == true
        var out: [Item] = []
        if can.contains(.dnd) { out.append(Item(id: "dnd", symbol: dnd ? "moon.fill" : "moon", title: tr("Focus"), state: dnd ? tr("On") : tr("Off"), on: dnd) { core.dev.act("dnd", ["on": !dnd]) }) }
        if core.unlock.canUnlockHost { out.append(Item(id: "lock", symbol: "lock.open.fill", title: tr("Unlock"), state: name) { core.unlock.want() }) }
        else if can.contains(.lock) { out.append(Item(id: "lock", symbol: "lock.fill", title: tr("Lock"), state: name) { core.dev.act("lock") }) }
        if can.contains(.sleep) { out.append(Item(id: "sleep", symbol: "moon.zzz.fill", title: tr("Sleep"), state: name) { core.dev.act("sleep") }) }
        if can.contains(.ring) { out.append(Item(id: "ring", symbol: "bell.and.waves.left.and.right.fill", title: tr("Ring"), state: name) { core.dev.act("ring") }) }
        return out
    }
}

// When this TwinDesk stops opening (a sideloaded build's 7 days), and Refresh: through the computer
// when App refresh is set up, else to its page to set it up.
// Biometric unlock on Overview (Core/Unlock.swift): while a computer is connected the card and its Unlock button
// are always here, as on the computers' Overview; Unlock works once everything is set, else the line says what's missing.
struct UnlockCard: View {
    @EnvironmentObject var core: Core
    var body: some View {
        let _ = core.tick
        let u = core.unlock
        if u.connected {
            let s = u.state
            let ready = u.on && u.supported && s != nil && s!.set && s!.on
            let detail: String = {
                guard let s = s else { return tr("Unlock needs TwinDesk Professional on the computer (free)") }
                if !u.supported { return tr("Set up Face ID or Touch ID on this iPhone first") }
                if !s.on { return s.off.isEmpty ? tr("Turn on Allow phones on the computer: Biometric unlock") : tr(s.off) }
                if !u.on { return tr("Unlock {computer} with Face ID or Touch ID", ["computer": s.name]) }
                if !s.set { return tr("Add this phone on the computer: Phone unlock › Add a device") }
                return s.locked ? tr("Locked") : tr("Unlocked")
            }()
            VStack(alignment: .leading, spacing: 10) {
                CardHeader(symbol: u.kind == "face" ? "faceid" : "touchid", color: TDColor.accent, title: tr("Biometric unlock"), detail: detail)
                ButtonRow {
                    // Off on this phone while the computer allows phones: Turn on here.
                    if !u.on, u.supported, let s = s, s.on { Button(tr("Turn on")) { u.on = true }.secondaryButton() }
                    Button(tr("Unlock")) { u.want() }.primaryButton().disabled(!ready).opacity(ready ? 1 : 0.5)
                }
                if !u.note.isEmpty { Text(u.note).font(.footnote).foregroundStyle(.secondary) }
            }
            .fillsRow()
            .glassCard()
        }
    }
}

struct ExpiryCard: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI

    var body: some View {
        let s = core.signer
        let secs = Signer.expires - Date().timeIntervalSince1970
        let days = Int(secs / 86400)
        let title = secs <= 0 ? tr("TwinDesk has expired")
            : days >= 1 ? tr("TwinDesk expires in {count} days", ["count": "\(days)"])
            : tr("TwinDesk expires in {count} hours", ["count": "\(max(1, Int(secs / 3600)))"])
        let date = Date(timeIntervalSince1970: Signer.expires).formatted(date: .abbreviated, time: .shortened)
        let ready = s.on && core.connected && s.available && s.facts.signedIn
        return VStack(alignment: .leading, spacing: 12) {
            CardHeader(symbol: "clock.badge.exclamationmark", color: days < 2 ? TDColor.bad : Page.signing.color, title: title,
                       detail: tr("Until {date}", ["date": date]))
            Group {
                if s.running {
                    Button { ui.open(.signing) } label: {
                        HStack(spacing: 8) { ProgressView().controlSize(.small); Text(tr("Refreshing…")) }.frame(maxWidth: .infinity)
                    }.secondaryButton()
                } else if ready {
                    Button { s.refresh() } label: { Label(tr("Refresh now"), systemImage: "arrow.clockwise").frame(maxWidth: .infinity) }.primaryButton()
                } else {
                    Button { ui.open(.signing) } label: { Label(tr("Set up App refresh"), systemImage: "arrow.clockwise").frame(maxWidth: .infinity) }.secondaryButton()
                }
            }
            .lineLimit(1).minimumScaleFactor(0.6)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .glassCard()
    }
}

// The connected computer or phone, large, or what we're doing about one; its screen, Connect or Disconnect.
struct Hero: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    @Environment(\.homeCompact) private var compact // half: smaller, the button under the name
    @Environment(\.horizontalSizeClass) private var size
    // The button beside the name where there's room for both, else under them.
    private var wide: Bool { size == .regular }

    var body: some View {
        let h = core.host ?? core.hosts.first
        let phone = core.peerMode ? core.peer : nil // another phone holds the session
        let up = core.connected || phone != nil
        let name = phone?.peerName ?? h?.name ?? tr("Computer")
        Group {
            if wide && !compact {
                ViewThatFits(in: .horizontal) {
                    card(h, phone: phone, up: up, name: name, beside: true)
                    card(h, phone: phone, up: up, name: name, beside: false)
                }
            } else { card(h, phone: phone, up: up, name: name, beside: false) }
        }
        .glassCard(compact ? 26 : 32)
        .animation(.easeInOut(duration: 0.3), value: core.state)
    }

    private func card(_ h: Computer?, phone: Peer?, up: Bool, name: String, beside: Bool) -> some View {
        VStack(spacing: 14) {
            HStack(spacing: compact ? 12 : 18) {
                DevicePicture(phone: phone != nil, up: up, width: phone != nil ? (compact ? 32 : 50) : (compact ? 64 : 116))
                VStack(alignment: .leading, spacing: 3) {
                    Text(name).font(compact ? .headline : .title2.weight(.bold)).foregroundStyle(TDColor.text).lineLimit(2).minimumScaleFactor(0.8)
                    Text(line(h, up: up, phone: phone != nil)).font(.subheadline).foregroundStyle(core.message.isEmpty || up ? Color.secondary : TDColor.warn).monospacedDigit()
                }
                Spacer(minLength: 0)
                if beside { action(up: up, fill: false).fixedSize() }
                if up {
                    Button { if let p = phone { p.disconnect() } else { core.disconnect() } } label: {
                        Image(systemName: "xmark").font(.system(size: 14, weight: .semibold)).foregroundStyle(.secondary)
                            .frame(width: 44, height: 44).contentShape(Circle())
                    }
                    .buttonStyle(.plain).hoverLift().accessibilityLabel(tr("Disconnect"))
                }
            }
            if !beside { action(up: up, fill: true) }
        }
    }

    // Its screen while connected; else Connect, or that it's under way.
    @ViewBuilder
    private func action(up: Bool, fill: Bool) -> some View {
        if core.connected {
            Button { ui.cover = .viewer } label: { Label(tr("Its screen"), systemImage: "display").frame(maxWidth: fill ? .infinity : nil) }
                .primaryButton().controlSize(.large)
        } else if !up {
            if core.state == "connecting" { ProgressView() }
            else if let h = core.hosts.first {
                Button { core.connect(h) } label: { Text(tr("Connect to {name}", ["name": h.name])).lineLimit(1).frame(maxWidth: fill ? .infinity : nil) }
                    .primaryButton().controlSize(.large)
            }
        }
    }

    private func line(_ h: Computer?, up: Bool, phone: Bool) -> String {
        if phone { return tr("Connected") }
        switch core.state {
        case "connected":
            let os = ["mac": "Mac", "linux": "Linux", "win": "Windows", "windows": "Windows"][h?.os ?? ""]
            let via = core.link.wired ? "USB" : core.link.viaBle ? tr("Bluetooth") : Discovery.hasEthernet ? tr("Ethernet") : "Wi-Fi"
            return [os, via, core.rttMs.map { "\($0) ms" }, core.dev.battery.map { batteryText($0, core.dev.charging) }].compactMap { $0 }.joined(separator: " · ")
        case "connecting": return core.pair != nil ? tr("Pairing…") : tr("Connecting…")
        default:
            if !core.message.isEmpty { return core.message }
            return core.hosts.isEmpty ? tr("No computer paired") : tr("Not connected")
        }
    }
}

// What the computer copied, newest first (tap one: on this device's clipboard again).
struct PcClipCard: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    var body: some View {
        let name = core.host?.name ?? tr("the computer")
        let list = Array(core.clip.history.filter { $0.dir == "in" }.prefix(3))
        DenseCard(title: tr("{name}’s clipboard", ["name": name])) {
            Button(tr("All")) { ui.open(.clipboard) }.buttonStyle(.borderless).font(.subheadline)
        } content: {
            if list.isEmpty {
                DenseRow(symbol: "doc.on.clipboard", title: tr("Nothing copied yet"),
                         hint: core.sync.get("clipboard", "in") ? tr("What you copy on {name} shows here.", ["name": name]) : tr("Turn on Receive in Clipboard to get what {name} copies.", ["name": name]),
                         divider: false) { EmptyView() }
            }
            ForEach(Array(list.enumerated()), id: \.element.id) { i, item in
                Button { if !item.pic { core.clip.write(item.text) } } label: {
                    DenseRow(symbol: item.pic ? "photo" : "doc.on.clipboard", title: item.text, hint: ago(item.at), divider: i > 0) {
                        if !item.pic { Image(systemName: "doc.on.doc").foregroundStyle(.secondary) }
                    }
                    .lineLimit(2)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(item.pic)
            }
        }
    }
}

// The computer's latest notifications, this session.
struct PcNotifsCard: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    var body: some View {
        let name = core.host?.name ?? tr("the computer")
        let list = Array(core.notifs.recent.prefix(4))
        DenseCard(title: tr("{name}’s notifications", ["name": name])) {
            Button(tr("Settings")) { ui.open(.notifications) }.buttonStyle(.borderless).font(.subheadline)
        } content: {
            if list.isEmpty {
                DenseRow(symbol: "bell", title: tr("No notifications yet"),
                         hint: core.sync.get("notifs", "in") ? tr("Notifications from {name} show here while connected.", ["name": name]) : tr("Turn on Show notifications in Notifications to get them."),
                         divider: false) { EmptyView() }
            }
            ForEach(Array(list.enumerated()), id: \.element.id) { i, n in
                DenseRow(symbol: "bell.fill",
                         title: n.title.isEmpty ? n.app : n.title,
                         hint: [n.title.isEmpty ? "" : n.app, n.body, ago(n.at)].filter { !$0.isEmpty }.joined(separator: " · "),
                         divider: i > 0) { EmptyView() }
                    .lineLimit(2)
            }
        }
    }
}

private func ago(_ d: Date) -> String {
    if Date().timeIntervalSince(d) < 60 { return tr("Just now") }
    if agoLang != I18n.shared.lang { agoLang = I18n.shared.lang; agoFormat.locale = Locale(identifier: agoLang) }
    return agoFormat.localizedString(for: d, relativeTo: Date())
}
// One for every row and redraw: making one takes longer than all it's used for.
private var agoLang = ""
private let agoFormat: RelativeDateTimeFormatter = { let f = RelativeDateTimeFormatter(); f.unitsStyle = .short; return f }()

struct NowPlayingCard: View {
    @EnvironmentObject var core: Core
    @Environment(\.homeCompact) private var compact
    let now: PcMedia.Now
    var body: some View {
        Group {
            if compact { // the buttons under the title, sharing its width
                VStack(alignment: .leading, spacing: 14) {
                    title
                    HStack(spacing: 0) { buttons.frame(maxWidth: .infinity) }
                }
            } else {
                HStack(spacing: 14) { title; buttons }
            }
        }
        .fillsRow()
        .glassCard()
    }

    private var title: some View {
        HStack(spacing: compact ? 10 : 14) {
            Artwork(image: core.media.art, size: compact ? 36 : 44)
            VStack(alignment: .leading, spacing: 2) {
                Text(now.title).font(.body.weight(.semibold)).lineLimit(1)
                Text([now.artist, now.app].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
    }

    private var buttons: some View {
        Group {
            Button { core.media.ctl("prev") } label: { Image(systemName: "backward.fill") }.buttonStyle(.plain)
            Button { core.media.ctl("toggle") } label: { Image(systemName: now.playing ? "pause.fill" : "play.fill").font(.title2) }.buttonStyle(.plain)
            Button { core.media.ctl("next") } label: { Image(systemName: "forward.fill") }.buttonStyle(.plain)
        }
    }
}

// What plays on the computer: its artwork when it sent one, else the Media icon.
struct Artwork: View {
    let image: UIImage?
    var size: CGFloat = 44
    var body: some View {
        if let img = image {
            Image(uiImage: img).resizable().scaledToFill()
                .frame(width: size, height: size)
                .clipShape(RoundedRectangle(cornerRadius: size * 0.18, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: size * 0.18, style: .continuous).strokeBorder(.white.opacity(0.12)))
        } else {
            FeatureIcon(symbol: "music.note", color: Page.media.color, size: size)
        }
    }
}

struct ConnectionView: View {
    @EnvironmentObject var core: Core
    @State private var address = ""
    @State private var sure: String? // the paired computer whose Forget was pressed once (Forget? to confirm)
    @State private var spin = 0.0

    var body: some View {
        PageScroll(title: tr("Connection")) {
            Columns {
                Hero()
                PhonesNow()
                nearbyCard
                pairedCard
            } right: {
                addressCard
                usbCard
            }
            // Phones and tablets (Peer): the switch and the paired ones, at the bottom as on Android.
            PhonesSection()
        }
        .refreshable { core.discovery.refresh() }
        // While it's on screen, computers not paired yet are found over Bluetooth too (Pair through it).
        .onAppear { core.ble.look(true) }
        .onDisappear { core.ble.look(false) }
    }

    // Computers found over Bluetooth only (not on this network), not paired: Pair goes through Bluetooth.
    private struct BleFound: Identifiable { let id: String; let name: String }
    private var bleOnly: [BleFound] {
        _ = core.tick
        let seen = Set(core.nearby.map(\.id)).union(core.hosts.map(\.id))
        return core.ble.unpaired.filter { !seen.contains($0.key) }.map { BleFound(id: $0.key, name: $0.value) }.sorted { $0.name < $1.name }
    }

    // ---- Nearby: every computer TwinDesk sees, paired or not ----

    private var nearbyCard: some View {
        DenseCard(title: tr("Nearby")) {
            Button {
                core.discovery.refresh()
                withAnimation(.easeInOut(duration: 0.6)) { spin += 360 }
            } label: { Image(systemName: "arrow.clockwise").rotationEffect(.degrees(spin)) }
                .buttonStyle(.borderless).accessibilityLabel(tr("Look again"))
        } content: {
            let list = core.nearby
            if core.peerMode {
                DenseRow(symbol: "iphone", title: tr("Connected to {name}", ["name": core.peer.peerName]), hint: tr("Connecting to a computer ends the session with {name}.", ["name": core.peer.peerName]), divider: false) { EmptyView() }
            }
            if !core.discovery.error.isEmpty {
                DenseRow(symbol: "exclamationmark.triangle", title: tr("Can’t look for computers on this network"),
                         hint: core.discovery.error, hintColor: TDColor.warn, divider: false) { EmptyView() }
            }
            let viaBle = bleOnly
            let phones = core.peer.on ? core.peer.nearby().filter { !(core.peer.connected && core.peer.peerId == $0.id) } : []
            if list.isEmpty && viaBle.isEmpty && phones.isEmpty {
                DenseRow(title: tr("Looking for devices…"), hint: tr("Open TwinDesk on the other device, on the same Wi-Fi."), divider: !core.discovery.error.isEmpty) {
                    ProgressView()
                }
            }
            ForEach(Array(list.enumerated()), id: \.element.id) { i, f in
                nearbyRow(f, first: i == 0 && core.discovery.error.isEmpty)
            }
            ForEach(Array(viaBle.enumerated()), id: \.element.id) { i, b in
                let going = core.pair?.name == b.name
                DenseRow(symbol: "dot.radiowaves.left.and.right", title: b.name,
                         hint: going ? tr("Pairing…") : tr("Over Bluetooth · not on this network"),
                         divider: !(list.isEmpty && i == 0 && core.discovery.error.isEmpty)) {
                    if going { ProgressView() } else { Button(tr("Pair")) { core.pairBle(b.id) }.primaryButton() }
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
            // Phones and tablets beside the computers.
            ForEach(Array(phones.enumerated()), id: \.element.id) { i, f in
                PhoneRow(f: f, divider: !(list.isEmpty && viaBle.isEmpty && i == 0 && core.discovery.error.isEmpty))
                    .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
    }

    @ViewBuilder
    private func nearbyRow(_ f: Found, first: Bool) -> some View {
        let known = core.hosts.first { $0.id == f.id }
        let mine = core.host?.id == f.id
        let online = mine && core.connected
        let going = (mine && core.state == "connecting") || core.pair?.name == f.name
        DenseRow(symbol: osSymbol(f.os), title: f.name,
                 hint: going ? (core.pair != nil ? tr("Pairing…") : tr("Connecting…")) : f.invited ? tr("{address} · wants to connect", ["address": f.address]) : f.address,
                 divider: !first) {
            if going { ProgressView() }
            if online { Pill(text: tr("Connected")) }
            else if known != nil && !going { Pill(text: tr("Paired"), color: TDColor.muted) }
            if !online && !going {
                if let h = known {
                    Button(core.connected || core.peer.connected ? tr("Switch") : tr("Connect")) { core.connect(h) }.secondaryButton()
                } else {
                    Button(tr("Pair")) { core.pair(f) }.primaryButton()
                }
            }
        }
        .transition(.opacity.combined(with: .move(edge: .top)))
    }

    // ---- Paired: computers this device has paired with, Forget each ----

    private var pairedCard: some View {
        DenseCard(title: tr("Paired")) {
            if core.hosts.isEmpty {
                DenseRow(title: tr("Nothing paired yet"), hint: tr("Pair with a computer in Nearby."), divider: false) { EmptyView() }
            }
            ForEach(Array(core.hosts.enumerated()), id: \.element.id) { i, h in
                let online = core.host?.id == h.id && core.connected
                let near = core.nearby.contains { $0.id == h.id }
                DenseRow(symbol: osSymbol(h.os), title: h.name,
                         hint: online ? tr("Connected") : near ? tr("Nearby · last seen {ago}", ["ago": ago(h.lastSeen)]) : tr("Last seen {ago} at {address}", ["ago": ago(h.lastSeen), "address": h.address]),
                         divider: i > 0) {
                    if online { Pill(text: tr("Online")) }
                    else { Button(core.connected || core.peer.connected ? tr("Switch") : tr("Connect")) { core.connect(h) }.secondaryButton() }
                    Button(sure == h.id ? tr("Forget?") : tr("Forget"), role: sure == h.id ? .destructive : nil) {
                        if sure == h.id { sure = nil; withAnimation { core.forget(h.id) } }
                        else {
                            withAnimation { sure = h.id }
                            DispatchQueue.main.asyncAfter(deadline: .now() + 4) { if sure == h.id { withAnimation { sure = nil } } }
                        }
                    }
                    .secondaryButton()
                    .tint(sure == h.id ? TDColor.bad : nil)
                }
            }
        }
        .animation(.easeInOut(duration: 0.25), value: core.hosts.map(\.id))
    }

    // ---- by address, or a QR code ----

    private var addressCard: some View {
        DenseCard(title: tr("Pair")) {
            DenseRow(symbol: "qrcode.viewfinder", title: tr("Scan the computer’s QR code"),
                     hint: tr("In TwinDesk on the computer: Connection › Pair with a QR code. Scan it with the Camera app."), divider: false) { EmptyView() }
            VStack(spacing: 0) {
                Divider().overlay(TDColor.line)
                HStack(spacing: 10) {
                    Image(systemName: "number").font(.system(size: 17, weight: .medium)).foregroundStyle(TDColor.text.opacity(0.85)).frame(width: 30)
                    TextField(tr("Computer’s address, e.g. 192.168.1.20"), text: $address)
                        .font(.subheadline)
                        .keyboardType(.numbersAndPunctuation).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .onSubmit { if !address.isEmpty { core.pairAddress(address) } }
                    Button(tr("Connect")) { core.pairAddress(address) }.primaryButton().controlSize(.small).disabled(address.isEmpty)
                }
                .padding(.vertical, 9)
            }
        }
    }

    private var usbCard: some View {
        DenseCard(title: tr("USB cable")) {
            DenseRow(symbol: "cable.connector", title: core.link.wired ? tr("Connected through the cable") : core.usb.ready ? tr("{computerName} is on the cable", ["computerName": core.usb.computerName ?? tr("A computer")]) : tr("Not plugged in"),
                     hint: tr("On a cable the session, the screen and files go through it: faster than Wi-Fi. TwinDesk moves onto it by itself."),
                     divider: false) {
                if core.link.wired { Pill(text: tr("In use")) } else if core.usb.ready { Pill(text: tr("Ready"), color: TDColor.accent) }
            }
            // On the cable and not seen on the network: without the cable it wouldn't be found (#448).
            if core.link.wired, let h = core.link.host, core.discovery.get(h.id) == nil {
                DenseRow(symbol: "wifi.exclamationmark", title: tr("Not found on Wi-Fi yet"),
                         hint: tr("To connect without the cable too, join the same Wi-Fi as {name} and allow Local Network in Settings › TwinDesk.", ["name": h.name])) { EmptyView() }
            }
            // On the cable to a computer not paired yet: pair through it (no Wi-Fi needed).
            if let u = core.usb.unpaired, !core.link.wired {
                let going = core.pair?.name == u.name
                DenseRow(symbol: "link", title: tr("{name} isn’t paired yet", ["name": u.name]),
                         hint: going ? tr("Pairing through the cable…") : tr("Pair through the cable, whatever network each is on. Compare the code on both.")) {
                    if going { ProgressView() } else { Button(tr("Pair")) { core.pairUsb() }.primaryButton() }
                }
            }
        }
    }

    private func ago(_ t: Double) -> String {
        guard t > 0 else { return tr("never") }
        let f = RelativeDateTimeFormatter()
        f.unitsStyle = .short
        f.locale = Locale(identifier: I18n.shared.lang)
        return f.localizedString(for: Date(timeIntervalSince1970: t), relativeTo: Date())
    }
}

// A photo or video from the library as a file we can send (its own name and bytes).
struct PickedFile: Transferable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(contentType: .item) { f in SentTransferredFile(f.url) } importing: { r in
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let to = dir.appendingPathComponent(r.file.lastPathComponent)
            try FileManager.default.copyItem(at: r.file, to: to)
            return PickedFile(url: to)
        }
    }
}
