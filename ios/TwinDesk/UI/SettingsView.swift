// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General: this iPhone's name, staying connected in the background, the USB cable, and what
// TwinDesk is allowed to use (each with its state, Allow while iOS can still ask, else Settings).
import SwiftUI
import CoreBluetooth
import UIKit
import CoreLocation
import Photos
import AVFoundation
import UserNotifications

struct SettingsView: View {
    @EnvironmentObject var core: Core
    @State private var name = Store.shared.deviceName
    @State private var part = "" // the open section; "": the list
    @State private var notifs: UNAuthorizationStatus = .notDetermined
    @AppStorage("appearance") private var appearance = Appearance.system.rawValue

    var body: some View {
        PageScroll(title: sections.first { $0.id == part }?.title ?? tr("General")) {
            // Sections, as on Android (MainActivity.kt's GeneralPage): the list first, then the open one's cards.
            VStack(spacing: 16) {
                if part.isEmpty { list } else {
                    if part == "modules" { modulesPart } else { generalPart }
                }
            }
            .id(part)
        }
        // In a section, Back goes to the list, then out.
        .navigationBarBackButtonHidden(!part.isEmpty)
        .toolbar {
            if !part.isEmpty {
                ToolbarItem(placement: .topBarLeading) {
                    Button { withAnimation(.easeInOut(duration: 0.2)) { part = "" } } label: { Image(systemName: "chevron.left") }.accessibilityLabel(tr("Back"))
                }
            }
        }
        .onAppear {
            refreshNotifs()
            #if targetEnvironment(simulator)
            if let p = UserDefaults.standard.string(forKey: "td.section") { part = p } // simulator.sh's pictures
            #endif
        }
        .onDisappear { if name != core.store.deviceName { core.rename(name) } }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in refreshNotifs(); core.changed() }
    }

    private struct Part: Identifiable { let id: String; let title: String; let detail: String; let symbol: String; let color: Color }
    private var sections: [Part] {
        [Part(id: "general", title: tr("General"), detail: tr("Device name, page order"), symbol: "gearshape.fill", color: .gray),
         Part(id: "modules", title: tr("Modules"), detail: tr("Turn pages off, show plugins as tabs"), symbol: "square.grid.2x2.fill", color: .purple),
         Part(id: "connections", title: tr("Connections"), detail: tr("Background, network and Bluetooth"), symbol: "link", color: .blue),
         Part(id: "sync", title: tr("Sync"), detail: tr("What goes to and from the computer"), symbol: "arrow.triangle.2.circlepath", color: .teal),
         Part(id: "permissions", title: tr("Permissions"), detail: tr("What TwinDesk may use on this {device}", ["device": Device.word]), symbol: "checkmark.shield.fill", color: .green),
         Part(id: "appearance", title: tr("Appearance"), detail: tr("Theme, accent colour and app icon"), symbol: "paintbrush.fill", color: .indigo),
         Part(id: "language", title: tr("Language"), detail: tr("The language TwinDesk uses"), symbol: "globe", color: .mint)]
    }

    private var list: some View {
        VStack(spacing: 0) {
            ForEach(Array(sections.enumerated()), id: \.element.id) { i, s in
                if i > 0 { Divider().padding(.leading, 48) }
                Button { withAnimation(.easeInOut(duration: 0.2)) { part = s.id } } label: {
                    HStack(spacing: 14) {
                        Image(systemName: s.symbol).font(.system(size: 16, weight: .semibold)).foregroundStyle(.white)
                            .frame(width: 34, height: 34).background(s.color.gradient, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                        VStack(alignment: .leading, spacing: 1) {
                            Text(s.title).font(.body.weight(.semibold)).foregroundStyle(TDColor.text)
                            Text(s.detail).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.leading)
                        }
                        Spacer(minLength: 8)
                        Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                    }
                    .padding(.vertical, 10).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .glassCard()
    }

    private func sync(_ f: String, _ d: String) -> Binding<Bool> {
        Binding(get: { _ = core.tick; return core.sync.get(f, d) }, set: { core.sync.set(f, d, $0) })
    }

    private var paceDetail: String {
        switch core.sync.value("pace") {
        case "smooth": return tr("Even motion, about one frame later")
        case "steady": return tr("The steadiest motion, paced as a web browser plays it, a few frames later")
        default: return tr("Each frame the moment it arrives")
        }
    }

    // General › Modules: the pages, on or off, and the computer's plugins.
    @ViewBuilder private var modulesPart: some View {
        SectionTitle(text: tr("Page order"))
        VStack(alignment: .leading, spacing: 12) {
            ToggleRow(title: tr("Show plugins as tabs"), detail: tr("Each plugin’s page is a tab of its own, in place of the Plugins page"), on: Binding(get: { _ = core.tick; return core.pluginPages.tabs }, set: { core.pluginPages.asTabs($0) }))
            Divider()
            Button(tr("Arrange the pages")) { AppUI.shared.arranging = true }.secondaryButton()
        }
        .glassCard()

        // The computer's plugins with a page for this phone: on by themselves, each can go from here and come back.
        let plugins = core.connected ? core.pluginPages.offered : []
        if !plugins.isEmpty {
            SectionTitle(text: tr("Plugins"))
            VStack(spacing: 0) {
                ForEach(Array(plugins.enumerated()), id: \.element.id) { i, p in
                    if i > 0 { Divider() }
                    Toggle(isOn: Binding(get: { core.pluginPages.shown(p.id) }, set: { core.pluginPages.setShown(p.id, $0) })) { Text(p.title) }
                        .padding(.vertical, 6)
                }
            }
            .glassCard()
            Text(tr("A plugin you install on {name} shows here by itself. Turned off here, it stays on {name}.", ["name": core.host?.name ?? ""]))
                .font(.caption).foregroundStyle(.secondary)
        }

        // Modules: a page that's off isn't shown (ActivityView.swift's Modules).
        SectionTitle(text: tr("Modules"))
        VStack(spacing: 0) {
            let pages = Page.allCases.filter { !Modules.fixed.contains($0) }
            ForEach(Array(pages.enumerated()), id: \.element) { i, p in
                if i > 0 { Divider().padding(.leading, 46) }
                Toggle(isOn: Binding(get: { Modules.isOn(p, core.store) }, set: { Modules.set(p, $0, core.store); if p == .files { core.drive.moduleChanged() }; core.changed() })) {
                    HStack(spacing: 12) {
                        FeatureIcon(symbol: p.icon, color: p.color, size: 28)
                        Text(p.title)
                    }
                }.padding(.vertical, 6)
            }
        }
        .glassCard()
        Text(tr("A page that’s off isn’t shown. Its feature keeps the switch on its own page.")).font(.caption).foregroundStyle(.secondary)
    }

    @ViewBuilder private var generalPart: some View {
        switch part {
        case "connections": connectionsPart
        case "sync": syncPart
        case "permissions": permissionsPart
        case "appearance": appearancePart
        case "language": languagePart
        default: namePart
        }
    }

    @ViewBuilder private var namePart: some View {
        SectionTitle(text: tr("Device name"))
        VStack(alignment: .leading, spacing: 8) {
            TextField(tr("Name"), text: $name).font(.title3.weight(.semibold))
                .onSubmit { core.rename(name) }
            Text(tr("How other devices see this one")).font(.caption).foregroundStyle(.secondary)
        }
        .glassCard()

        // Arrange (SearchView.swift): which pages are tabs, and the order.
        SectionTitle(text: tr("Page order"))
        VStack(alignment: .leading, spacing: 8) {
            Button(tr("Arrange the pages")) { AppUI.shared.arranging = true }
                .secondaryButton().frame(maxWidth: .infinity, alignment: .leading)
            Text(tr("Which are in the bottom bar, and in what order. Or Edit on More")).font(.caption).foregroundStyle(.secondary)
        }
        .glassCard()
    }

    @ViewBuilder private var permissionsPart: some View {
        // What TwinDesk may use, first: what's missing is the first thing seen.
        VStack(spacing: 0) {
            perm("bell.fill", Page.notifications.color, tr("Notifications"), tr("Notifications, clipboard and file alerts from the computer"), notifState) { askNotifications() }
            Divider().padding(.leading, 46)
            perm("location.fill", TDColor.accent, tr("Location"), tr("Keeps TwinDesk running in the background"), locationState) { Background.shared.askLocation() }
            Divider().padding(.leading, 46)
            perm("dot.radiowaves.left.and.right", Color.blue, tr("Bluetooth"), tr("Connection when not on the same Wi-Fi"), bleState) { core.ble.setOn(true) }
            Divider().padding(.leading, 46)
            perm("photo.fill", Page.photos.color, tr("Photos"), tr("Sending photos and browsing them from the computer"), photosState) { core.hub.askPhotos() }
            Divider().padding(.leading, 46)
            perm("camera.fill", Page.camera.color, tr("Camera"), tr("Using this camera on the computer"), avState(.video)) { AVCaptureDevice.requestAccess(for: .video) { _ in DispatchQueue.main.async { core.changed() } } }
            Divider().padding(.leading, 46)
            perm("mic.fill", Page.audio.color, tr("Microphone"), tr("Using this microphone on the computer"), avState(.audio)) { AVCaptureDevice.requestAccess(for: .audio) { _ in DispatchQueue.main.async { core.changed() } } }
            Divider().padding(.leading, 46)
            perm("network", TDColor.good, tr("Local Network"), tr("Finding computers on this network"), core.nearby.isEmpty && !core.connected ? .unknown : .ok) {}
        }
        .glassCard()
        Button(tr("Open TwinDesk’s Settings")) { if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) } }
            .secondaryButton().frame(maxWidth: .infinity, alignment: .leading)
        Text(tr("Apps can’t check Local Network access. If no computer appears, check Settings › TwinDesk › Local Network. Set Paste from Other Apps to Allow so iOS doesn’t ask each time the clipboard is sent."))
            .font(.caption).foregroundStyle(.secondary)
    }

    @ViewBuilder private var appearancePart: some View {
        VStack(alignment: .leading, spacing: 10) {
            Picker(tr("Appearance"), selection: $appearance) {
                ForEach(Appearance.allCases) { a in Text(a.title).tag(a.rawValue) }
            }
            .pickerStyle(.segmented)
            Text(tr("Automatic follows this {device}’s light or dark setting", ["device": Device.word])).font(.caption).foregroundStyle(.secondary)
            Divider()
            Text(tr("Accent colour")).font(.subheadline.weight(.semibold))
            AccentPicker()
            Text(tr("Used for buttons, switches and the background")).font(.caption).foregroundStyle(.secondary)
        }
        .glassCard()

        AppIconPicker()
    }

    @ViewBuilder private var languagePart: some View {
        LanguagePicker()
    }

    @ViewBuilder private var syncPart: some View {
        SectionTitle(text: tr("Synced with {name}", ["name": core.host?.name ?? core.hosts.first?.name ?? tr("the computer")]))
        VStack(alignment: .leading, spacing: 12) {
            ToggleRow(title: tr("Send clipboard"), detail: tr("Copies on this {device} are available on the computer", ["device": Device.word]), on: sync("clipboard", "out"))
            Divider()
            ToggleRow(title: tr("Receive clipboard"), detail: tr("Copies on the computer are available on this {device}", ["device": Device.word]), on: sync("clipboard", "in"))
            Divider()
            ToggleRow(title: tr("Show notifications"), detail: tr("The computer’s notifications on this {device}", ["device": Device.word]), on: sync("notifs", "in"))
            Divider()
            ToggleRow(title: tr("Play the computer’s sound"), detail: tr("Audio from the computer plays on this {device}", ["device": Device.word]), on: sync("audio", "in"))
            Divider()
            ToggleRow(title: tr("Remote control"), detail: tr("The touchpad, keyboard and gamepad control the computer"), on: sync("remote", "out"))
            Divider()
            ToggleRow(title: tr("Send files"), detail: tr("The computer accepts files and photos from this {device}", ["device": Device.word]), on: sync("files", "out"))
            Divider()
            VStack(alignment: .leading, spacing: 8) {
                Text(tr("Playback of shared screens"))
                Picker(tr("Playback"), selection: Binding<String>(get: { _ = core.tick; return core.sync.value("pace") }, set: { (v: String) in core.sync.setValue("pace", v as Any) })) {
                    Text(tr("Fastest")).tag("fast")
                    Text(tr("Smooth")).tag("smooth")
                    Text(tr("Steady")).tag("steady")
                }
                .pickerStyle(.segmented)
                Text(paceDetail).font(.caption).foregroundStyle(.secondary)
            }
            Text(core.connected ? tr("Synced with the computer: a change on either device applies to both. Saved for each computer.") : tr("Available while connected. Saved for each computer."))
                .font(.caption).foregroundStyle(.secondary)
        }
        .disabled(!core.connected)
        .glassCard()
    }

    @ViewBuilder private var connectionsPart: some View {
        SectionTitle(text: tr("Background"))
        VStack(alignment: .leading, spacing: 12) {
            ToggleRow(title: tr("Stay connected"), detail: tr("Keeps the connection in the background"), on: bg("bg.on"))
            Divider()
            VStack(alignment: .leading, spacing: 8) {
                Text(tr("When TwinDesk is in the background"))
                Picker(tr("When TwinDesk is in the background"), selection: Binding<String>(get: { _ = core.tick; return core.store.string("bg.mode", "ble") }, set: { (v: String) in core.store.setString("bg.mode", v); core.changed() })) {
                    Text(tr("Bluetooth")).tag("ble")
                    Text("Wi-Fi").tag("wifi")
                }
                .pickerStyle(.segmented)
                Text(core.store.string("bg.mode", "ble") == "ble"
                     ? tr("The connection moves to Bluetooth when TwinDesk leaves the screen and back to Wi-Fi when it opens. Uses the least battery and survives the screen locking.")
                     : tr("The connection stays on Wi-Fi while iOS keeps TwinDesk running, usually while the screen is on. Bluetooth restores it if Wi-Fi drops."))
                    .font(.caption).foregroundStyle(.secondary)
            }
            .disabled(!core.store.flag("bg.on", true))
            Divider()
            Text(tr("Keep TwinDesk running with")).font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
            ToggleRow(title: tr("Location"), detail: locationDetail, on: bg("bg.location", false))
            Divider()
            ToggleRow(title: tr("Silent audio"), detail: tr("Plays silent audio alongside other audio"), on: bg("bg.audio", false))
            Divider()
            ToggleRow(title: tr("Reconnect automatically"), detail: tr("To the last computer when TwinDesk resumes"), on: flag("autoConnect"))
            Text(tr("iOS suspends apps shortly after they leave the screen. These options keep TwinDesk running in the background for transfers, Share Screen and files, at some cost in battery.")).font(.caption).foregroundStyle(.secondary)
        }
        .glassCard()

        // Biometric unlock: its own page now (Unlock, UnlockView.swift).

        SectionTitle(text: tr("Network and Bluetooth"))
        VStack(alignment: .leading, spacing: 12) {
            ToggleRow(title: "USB", detail: tr("Moves the connection to the USB cable when one is plugged in"), on: flag("usb.auto"))
            Divider()
            ToggleRow(title: tr("Bluetooth"), detail: bleDetail, on: Binding(get: { _ = core.tick; return core.ble.on }, set: { core.ble.setOn($0) }))
            Divider()
            ToggleRow(title: tr("Bluetooth stability over battery"), detail: core.ble.steady ? tr("Looks for a lost Bluetooth link every few seconds. Uses more battery") : tr("Looks for a lost Bluetooth link less often, to save battery"), on: Binding(get: { _ = core.tick; return core.ble.steady }, set: { core.ble.steady = $0 }))
            Divider()
            ToggleRow(title: tr("Prioritize performance over battery life"), detail: core.performance ? tr("Checks the connection every second, even when nothing is in use") : tr("Checks an idle connection every few minutes, and immediately when a feature starts"), on: Binding(get: { _ = core.tick; return core.performance }, set: { core.performance = $0 }))
            Divider()
            ToggleRow(title: tr("Reconnect in the background"), detail: core.reconnectBg ? tr("Restores a dropped connection while TwinDesk is in the background") : tr("Restores a dropped connection when TwinDesk opens"), on: Binding(get: { _ = core.tick; return core.reconnectBg }, set: { core.reconnectBg = $0 }))
        }
        .glassCard()
    }

    enum PermState { case ok, partial, ask, denied, unknown }

    private func perm(_ icon: String, _ color: Color, _ title: String, _ detail: String, _ st: PermState, _ ask: @escaping () -> Void) -> some View {
        HStack(spacing: 12) {
            FeatureIcon(symbol: icon, color: color, size: 32)
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.subheadline.weight(.semibold))
                Text(detail).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            switch st {
            case .ok: Label(tr("Allowed"), systemImage: "checkmark.circle.fill").labelStyle(.iconOnly).foregroundStyle(TDColor.good).font(.title3)
            case .partial: Text(tr("Partial")).font(.caption.bold()).foregroundStyle(TDColor.warn)
            case .ask: Button(tr("Allow")) { ask() }.primaryButton().controlSize(.small)
            case .denied: Button(tr("Settings")) { if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) } }.secondaryButton().controlSize(.small)
            case .unknown: Image(systemName: "questionmark.circle").foregroundStyle(.secondary).font(.title3)
            }
        }
        .padding(.vertical, 8)
    }

    private var notifState: PermState {
        switch notifs {
        case .authorized, .provisional, .ephemeral: return .ok
        case .denied: return .denied
        default: return .ask
        }
    }

    private func refreshNotifs() {
        UNUserNotificationCenter.current().getNotificationSettings { s in DispatchQueue.main.async { notifs = s.authorizationStatus } }
    }

    private func askNotifications() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in refreshNotifs() }
    }

    private var locationState: PermState {
        _ = core.tick
        switch Background.shared.authorization {
        case .authorizedAlways: return .ok
        case .authorizedWhenInUse: return ProcessInfo.processInfo.operatingSystemVersion.majorVersion >= 17 ? .ok : .partial
        case .notDetermined: return .ask
        default: return .denied
        }
    }

    private var bleState: PermState {
        _ = core.tick
        switch CBManager.authorization {
        case .allowedAlways: return .ok
        case .notDetermined: return .ask
        default: return .denied
        }
    }

    private var bleDetail: String {
        _ = core.tick
        if !core.ble.near.isEmpty { return tr("Linked to {names} · Wakes TwinDesk and keeps the connection off Wi-Fi", ["names": core.ble.near.values.sorted().joined(separator: ", ")]) }
        switch core.ble.radio {
        case "unauthorized": return tr("Not allowed · Settings › TwinDesk › Bluetooth")
        case "off": return core.ble.on ? tr("Bluetooth is off") : tr("Off")
        default: return tr("Wakes TwinDesk in the background and keeps the connection off Wi-Fi")
        }
    }

    private var photosState: PermState {
        _ = core.tick
        switch PhotoAccess.now { case .ok: return .ok; case .partial: return .partial; case .ask: return .ask; case .denied: return .denied }
    }

    private func avState(_ m: AVMediaType) -> PermState {
        _ = core.tick
        switch AVCaptureDevice.authorizationStatus(for: m) {
        case .authorized: return .ok
        case .notDetermined: return .ask
        default: return .denied
        }
    }

    private var locationDetail: String {
        switch Background.shared.authorization {
        case .authorizedAlways: return tr("Allowed · A blue indicator shows while in use")
        case .authorizedWhenInUse: return ProcessInfo.processInfo.operatingSystemVersion.majorVersion >= 17 ? tr("Allowed · A blue indicator shows while in use") : tr("Requires Always on iOS 16")
        case .denied, .restricted: return tr("Not allowed · Settings › TwinDesk › Location")
        default: return tr("Cellular and Wi-Fi positioning only (no GPS)")
        }
    }

    private func bg(_ k: String, _ def: Bool = true) -> Binding<Bool> {
        Binding(get: { _ = core.tick; return core.store.flag(k, def) }, set: { Background.shared.set(k, $0) })
    }

    private func flag(_ k: String) -> Binding<Bool> {
        Binding(get: { _ = core.tick; return core.store.flag(k, true) }, set: { core.store.setFlag(k, $0); core.changed(); if k == "usb.auto" && $0 { core.usb.moveOn() } })
    }
}

// General › Language: each language in its own name, with its flag; the window redraws at once.
private struct LanguagePicker: View {
    @ObservedObject private var i18n = I18n.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(I18n.languages, id: \.code) { l in
                Button { i18n.choose(l.code) } label: {
                    HStack(spacing: 12) {
                        if !l.flag.isEmpty { Text(l.flag).font(.title3) }
                        Text(l.name).foregroundStyle(.primary)
                        Spacer()
                        if i18n.lang == l.code { Image(systemName: "checkmark").foregroundStyle(Color.accentColor).font(.body.weight(.semibold)) }
                    }
                    .padding(.vertical, 9)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if l.code != I18n.languages.last?.code { Divider() }
            }
            Text(tr("The language TwinDesk uses on this {device}", ["device": Device.word])).font(.caption).foregroundStyle(.secondary).padding(.top, 6)
        }
        .glassCard()
    }
}

// Appearance: which icon the Home Screen shows (Assets: AppIcon and its alternates, made by shared/icon/make-icon.py).
struct AppIconPicker: View {
    @State private var on = UIApplication.shared.alternateIconName ?? ""
    private var all: [(String, String, String)] {
        [("", "IconOwn", tr("Default")), ("AppIconGlass", "IconGlass", "Liquid Glass"), ("AppIconFlat", "IconFlat", tr("Flat")),
         ("AppIconFirst", "IconFirst", "3.6.4"), ("AppIconClassic", "IconClassic", tr("Classic")), ("AppIconClassicLight", "IconClassicLight", tr("Classic Light"))]
    }
    var body: some View {
        if UIApplication.shared.supportsAlternateIcons {
            SectionTitle(text: tr("App icon"))
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 88), spacing: 12)], spacing: 16) {
                ForEach(all, id: \.0) { name, picture, label in
                    Button {
                        UIApplication.shared.setAlternateIconName(name.isEmpty ? nil : name) { e in
                            DispatchQueue.main.async { if e == nil { on = name } }
                        }
                    } label: {
                        VStack(spacing: 6) {
                            Image(picture).resizable().frame(width: 62, height: 62)
                                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                                .padding(4)
                                .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(on == name ? TDColor.accent : .clear, lineWidth: 2.5))
                            Text(label).font(.caption.weight(on == name ? .semibold : .regular)).foregroundStyle(on == name ? TDColor.text : .secondary).lineLimit(1)
                        }
                    }
                    .buttonStyle(.plain).accessibilityAddTraits(on == name ? .isSelected : [])
                }
            }
            .glassCard()
        }
    }
}
