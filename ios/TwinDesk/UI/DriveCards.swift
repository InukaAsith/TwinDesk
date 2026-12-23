// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Drive and Shared folders on the Files page (PhoneDrive.swift, docs/drive.md): the cards of
// Android's DrivePage.kt.
import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct DriveCards: View {
    @EnvironmentObject var core: Core
    private enum Picking { case main, folder }
    @State private var picking = Picking.main
    @State private var pick = false
    @State private var problem = ""
    @State private var edit = "" // the folder whose settings are open

    private var drive: PhoneDrive { core.drive }

    var body: some View {
        let folders = drive.defs, offers = drive.offers
        VStack(spacing: 14) {
            driveCard
            if !problem.isEmpty {
                Label(problem, systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(TDColor.warn)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 6)
            }
            DenseCard(title: tr("Synced folders")) {
                ForEach(offers) { o in
                    DenseRow(symbol: "folder.badge.person.crop", title: o.name, hint: tr("Shared by {name}", ["name": core.host?.name ?? tr("the computer")])) {
                        Button(tr("Decline")) { drive.decline(o) }.secondaryButton()
                        Button(tr("Add")) { drive.accept(o); edit = o.id }.primaryButton()
                    }
                }
                ForEach(folders) { f in
                    Button { withAnimation(.easeInOut(duration: 0.2)) { edit = edit == f.id ? "" : f.id } } label: {
                        DenseRow(symbol: "folder.fill", title: f.name, hint: f.place.shown) { DriveState(id: f.id, on: f.on) }
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    if edit == f.id { FolderSettings(f: f) { edit = "" } }
                }
                if folders.count < PhoneDrive.maxFolders {
                    DenseRow(symbol: "plus.circle", title: tr("Sync a folder"), hint: tr("Any folder on this {device}, with the computers you pick", ["device": Device.word])) {
                        Button(tr("Choose…")) { picking = .folder; pick = true }.secondaryButton()
                    }
                }
            }
            if drive.driveOn || folders.contains(where: { $0.on }) { when }
        }
        .fileImporter(isPresented: $pick, allowedContentTypes: [.folder]) { r in
            if case .success(let u) = r { picked(u) }
        }
    }

    private var driveCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            CardHeader(symbol: "arrow.triangle.2.circlepath", color: Page.files.color, title: tr("TwinDesk Drive"))
            ToggleRow(title: tr("TwinDesk Drive"), detail: tr("One folder, the same on this {device} and your computers", ["device": Device.word]),
                      on: Binding(get: { _ = core.tick; return drive.driveOn }, set: { on in
                          problem = on ? drive.problem(drive.drivePlace, except: "") : ""
                          if problem.isEmpty { drive.setDrive(on) }
                      }))
            if drive.driveOn {
                VStack(spacing: 0) {
                    DenseRow(title: tr("Folder"), hint: drive.drivePlace.shown) {
                        if drive.drivePlace != PhoneDrive.defaultPlace {
                            Button(tr("Default")) {
                                problem = drive.problem(PhoneDrive.defaultPlace, except: "")
                                if problem.isEmpty { drive.setDrivePlace(nil) }
                            }.secondaryButton()
                        }
                        Button(tr("Choose…")) { picking = .main; pick = true }.secondaryButton()
                    }
                    FolderState(id: "", place: drive.drivePlace, on: true)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .glassCard(22)
    }

    private var when: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(tr("When to sync")).font(.headline)
            ToggleRow(title: tr("Only on Wi-Fi"), detail: tr("Never on mobile data. USB works too."), on: Binding(get: { _ = core.tick; return drive.wifiOnly }, set: { drive.setWifiOnly($0) }))
            Divider()
            ToggleRow(title: tr("Only while charging"), on: Binding(get: { _ = core.tick; return drive.chargeOnly }, set: { drive.setChargeOnly($0) }))
            DenseRow(title: tr("Sync now"), hint: tr("Checks every folder for changes")) { Button(tr("Sync now")) { drive.syncNow() }.secondaryButton().disabled(!core.connected) }
            Text(tr("Files sync while TwinDesk is open, and for a moment after you leave it.")).font(.caption).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .glassCard(22)
    }

    private func picked(_ u: URL) {
        guard let p = drive.picked(u) else {
            problem = tr("Choose a folder stored on this {device}, not in iCloud or another cloud.", ["device": Device.word])
            return
        }
        problem = drive.problem(p, except: picking == .main ? "" : nil)
        if !problem.isEmpty { return }
        if picking == .main { return drive.setDrivePlace(p) }
        let d = drive.newFolder(p)
        drive.save(d)
        edit = d.id
    }
}

// How it is: what's wrong first, then what it waits for, then what it did.
private struct DriveState: View {
    @EnvironmentObject var core: Core
    let id: String
    let on: Bool
    var body: some View {
        let (text, color) = line
        Pill(text: text, color: color)
    }

    private var line: (String, Color) {
        let s = core.drive.state(id)
        if !on { return (tr("Off"), .secondary) }
        switch s.error {
        case "": break
        case SyncEngine.gone, SyncEngine.access: return (tr("The folder is missing"), TDColor.bad)
        case SyncEngine.full: return (tr("Not enough storage"), TDColor.bad)
        case SyncEngine.many: return (tr("Too many files"), TDColor.bad)
        default: return (tr("Couldn’t sync"), TDColor.bad)
        }
        if !core.connected { return (tr("Waiting for a computer"), .secondary) }
        switch core.drive.waiting {
        case "ble": return (tr("Waiting for Wi-Fi or USB"), .secondary)
        case "wifi": return (tr("Waiting for Wi-Fi"), .secondary)
        case "charge": return (tr("Waiting for the charger"), .secondary)
        case "saver": return (tr("Waiting: Low Power Mode is on"), .secondary)
        case "old": return (tr("Update TwinDesk on the computer"), .secondary)
        default: break
        }
        if s.moving > 0 { return (tr("{count} left", ["count": s.moving]), TDColor.accent) }
        if s.scanning { return (tr("Checking files…"), TDColor.accent) }
        return s.connected ? (tr("Synced"), TDColor.good) : (tr("Off on {name}", ["name": core.host?.name ?? tr("the computer")]), .secondary)
    }
}

// State, conflicts and the trash of one folder ("" = TwinDesk Drive).
private struct FolderState: View {
    @EnvironmentObject var core: Core
    let id: String
    let place: PhoneDrive.Place
    let on: Bool
    @State private var conflicts: [String]?
    @State private var trash: [SyncEngine.Trashed]?
    @State private var emptying = false

    var body: some View {
        let s = core.drive.state(id)
        DenseRow(title: tr("Status"), hint: last(s)) {
            if s.error == SyncEngine.gone { Button(tr("Start again")) { core.drive.startAgain(id) }.secondaryButton() }
            DriveState(id: id, on: on)
        }
        if !s.error.isEmpty, ![SyncEngine.gone, SyncEngine.access, SyncEngine.full, SyncEngine.many].contains(s.error) {
            Text(s.error).font(.caption).foregroundStyle(TDColor.bad).frame(maxWidth: .infinity, alignment: .leading)
        }
        if s.skipped > 0 { DenseRow(title: tr("Left out"), hint: tr("{count} names this {device} can’t store", ["count": s.skipped, "device": Device.word])) { EmptyView() } }
        if s.conflicts > 0 {
            DenseRow(title: tr("Conflicts"), hint: tr("Changed in two places at once. Both versions are kept: delete the one you don’t need.")) {
                Button(conflicts == nil ? tr("Show") : tr("Hide")) {
                    if conflicts != nil { conflicts = nil } else { core.drive.conflicts(id) { conflicts = Array($0.prefix(50)) } }
                }.secondaryButton()
            }
            ForEach(conflicts ?? [], id: \.self) { Text($0).font(.caption).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 4) }
        }
        if on {
            DenseRow(title: tr("Trash"), hint: tr("Files computers replaced or deleted, kept 30 days")) {
                Button(trash == nil ? tr("Show") : tr("Hide")) { if trash != nil { trash = nil } else { load() } }.secondaryButton()
            }
            if let l = trash {
                if l.isEmpty { Text(tr("The trash is empty")).font(.caption).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(.bottom, 8) }
                ForEach(l, id: \.path) { t in
                    DenseRow(title: t.rel, hint: ByteCountFormatter.string(fromByteCount: t.size, countStyle: .file) + ", " + ago(Date(timeIntervalSince1970: Double(t.at) / 1000))) {
                        Button(tr("Restore")) { core.drive.restore(id, t) { load() } }.secondaryButton()
                    }
                }
                if !l.isEmpty {
                    Button(tr("Empty the trash"), role: .destructive) { emptying = true }.secondaryButton().controlSize(.small)
                        .confirmationDialog(tr("Deletes these files for good"), isPresented: $emptying, titleVisibility: .visible) {
                            Button(tr("Empty the trash"), role: .destructive) { core.drive.emptyTrash(id) { trash = [] } }
                        }
                }
            }
            DenseRow(title: tr("Show in Files"), hint: place.shown) {
                Button(tr("Open")) { if let u = open { UIApplication.shared.open(u) } }.secondaryButton()
            }
        }
    }

    // The Files app at the folder (FilesView's openReceived).
    private var open: URL? {
        var c = URLComponents()
        c.scheme = "shareddocuments"
        c.host = ""
        c.path = place.last
        return c.url
    }
    private func load() { core.drive.trash(id) { trash = Array($0.prefix(100)) } }
    private func ago(_ d: Date) -> String { d.formatted(.relative(presentation: .named)) }
    private func last(_ s: PhoneDrive.State) -> String {
        let files = trCount(s.files, "file")
        return s.lastSync.map { files + ". " + tr("Last sync {when}", ["when": ago($0)]) } ?? files
    }
}

private struct FolderSettings: View {
    @EnvironmentObject var core: Core
    let f: PhoneDrive.Def
    let close: () -> Void
    @State private var ignore = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ToggleRow(title: tr("Sync this folder"), on: Binding(get: { f.on }, set: { on in set { $0.on = on } }))
            VStack(spacing: 0) { FolderState(id: f.id, place: f.place, on: f.on) }
            ForEach(core.hosts) { h in
                Divider()
                ToggleRow(title: tr("With {name}", ["name": h.name]), on: Binding(get: { f.with(h.id) }, set: { on in
                    let now = (f.devices ?? core.hosts.map { $0.id }).filter { $0 != h.id }
                    set { $0.devices = on ? now + [h.id] : now }
                }))
            }
            Divider()
            HStack {
                Text(tr("Direction"))
                Spacer()
                Picker(tr("Direction"), selection: Binding(get: { f.mode }, set: { m in set { $0.mode = m } })) {
                    Text(tr("Both ways")).tag(SyncMode.both)
                    Text(tr("{device} to computer only", ["device": Device.word])).tag(SyncMode.send)
                    Text(tr("Computer to {device} only", ["device": Device.word])).tag(SyncMode.receive)
                }
                .pickerStyle(.menu).labelsHidden()
            }
            if f.mode != .both {
                ToggleRow(title: tr("Also remove deleted files"),
                          detail: f.mode == .send ? tr("Off: files deleted on this {device} stay on the computer", ["device": Device.word]) : tr("Off: files deleted on the computer stay on this {device}", ["device": Device.word]),
                          on: Binding(get: { f.removes }, set: { on in set { $0.removes = on } }))
            }
            Divider()
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(tr("Leave out"))
                    Text(tr("One pattern per line, as in .gitignore. Such as *.mp4 or /Private/")).font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                if ignore != f.ignore { Button(tr("Save")) { let t = String(ignore.prefix(4000)); ignore = t; set { $0.ignore = t } }.primaryButton().controlSize(.small) }
            }
            TextField("*.mp4", text: $ignore, axis: .vertical).lineLimit(2...6).font(.body.monospaced())
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .padding(10).background(TDColor.control.opacity(0.6), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(tr("Stop syncing"))
                    Text(tr("The files stay on both devices")).font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                Button(tr("Remove"), role: .destructive) { core.drive.remove(f.id); close() }.secondaryButton().controlSize(.small)
            }
        }
        .padding(.vertical, 10).padding(.leading, 12)
        .onAppear { ignore = f.ignore }
    }

    private func set(_ change: (inout PhoneDrive.Def) -> Void) {
        var d = f
        change(&d)
        core.drive.save(d)
    }
}
