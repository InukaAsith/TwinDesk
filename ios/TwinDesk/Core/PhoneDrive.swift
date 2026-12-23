// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Drive and Shared folders on the iPhone (docs/drive.md): the switches, the folders, and one
// SyncEngine + SyncLink per folder while a computer that has it too is connected. Android's PhoneDrive.kt;
// the cards: DriveCards.swift. All in the app itself: no app extension.
//
//   Off means off: with Drive off and no shared folder on, there is no engine, queue, watcher or message;
//   what a computer offers (drive.folders) and its drive.hello are only remembered, for the page.
//   The computer speaks first: phone.info says 'drive' in its caps, so a computer that has Drive or a folder
//   for this device says drive.hello; only then is the folder opened, looked at and watched.
//   Not used: Bluetooth, never. In Low Power Mode. Mobile data, unless Only on Wi-Fi is off. On battery,
//   when Only while charging is on. A folder waits then, its files stay as they are, and it goes on once it may.
//   When: while TwinDesk is open, and for as long as iOS lets it finish what is on its way after that.
//   Where: folders of TwinDesk's own (Files › On My iPhone › TwinDesk), or one picked in Files, kept as a
//   security-scoped bookmark. Not one in iCloud Drive or another cloud: its files may not be on the device.
//
// drive.sync (settings): {on, place, wifi, charge, folders: [{id, name, place, on, devices, mode, removes, ignore}], declined}
import Foundation
import Network
import UIKit

final class PhoneDrive: Feature {
    // Where a folder is: rel, in TwinDesk's own folder; or bookmark, one picked in Files (path: where it was then).
    struct Place: Equatable {
        var rel = "", bookmark = "", id = "", name = "", path = ""
        // The index knows its folder by this: an own folder's full path changes when the app is updated.
        var key: String { rel.isEmpty ? "picked:" + id : "own:" + rel }
        var last: String { rel.isEmpty ? path : PhoneDrive.docs + "/" + rel }
        var shown: String { rel.isEmpty ? name : (["TwinDesk"] + SyncPath.parts(rel)).joined(separator: " › ") }
        var json: JSON { rel.isEmpty ? ["bookmark": bookmark, "id": id, "name": name, "path": path] : ["rel": rel] }
        static func of(_ o: JSON?) -> Place? {
            guard let o = o else { return nil }
            if let r = SyncRules.cleanRel(o["rel"]) { return Place(rel: r) }
            let b = (o["bookmark"] as? String) ?? ""
            return b.isEmpty ? nil : Place(bookmark: b, id: o.str("id"), name: o.str("name"), path: o.str("path", max: 2000))
        }
    }
    // A synced folder as it is set. id "" = TwinDesk Drive itself. devices: the computers it's shared with (nil: all).
    struct Def: Equatable, Identifiable {
        var id: String, name: String, place: Place, on = true
        var devices: [String]?
        var mode = SyncMode.both, removes = false, ignore = ""
        func with(_ host: String) -> Bool { devices?.contains(host) ?? true }
    }
    struct Offer: Identifiable { let id: String, name: String }
    struct State { var files = 0, skipped = 0, conflicts = 0, lastSync: Date?, connected = false, scanning = false, moving = 0, error = "" }

    static let folders = "drive.folders"
    static let maxFolders = 10
    private static let eventMs = 2500 // after the last event (a file counts as settled after 2 s)
    private static let eventMaxSeconds: TimeInterval = 15
    private static let dirtyMax = 500 // more than this at once: the whole folder
    private static let busyTries = 5 // still being written
    private static let saveMs = 15000

    static let docs = SyncWatch.real(FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].path)
    private static func isId(_ s: String) -> Bool { Proto.isHex(s, min: 8, max: 40) }
    static func safeName(_ n: String) -> String {
        let s = n.replacingOccurrences(of: "[\\\\/:*?\"<>|\\u0000-\\u001f]", with: " ", options: .regularExpression)
        let t = String(s.trimmingCharacters(in: CharacterSet(charactersIn: " .")).prefix(60))
        return t.isEmpty ? "Folder" : t
    }

    // ---- settings (main) ----
    private lazy var cfg: JSON = decodeJSON(core.store.string("drive.sync", "{}")) ?? [:]
    static let defaultPlace = Place(rel: "TwinDesk Drive")
    var driveOn: Bool { cfg.bool("on") }
    var drivePlace: Place { Place.of(cfg.obj("place")) ?? Self.defaultPlace }
    var wifiOnly: Bool { cfg["wifi"] == nil || cfg.bool("wifi") }
    var chargeOnly: Bool { cfg.bool("charge") }

    private(set) lazy var defs: [Def] = readFolders()
    private func readFolders() -> [Def] {
        ((cfg["folders"] as? [JSON]) ?? []).prefix(Self.maxFolders).compactMap { o in
            guard Self.isId(o.str("id")), let p = Place.of(o.obj("place")) else { return nil }
            return Def(id: o.str("id"), name: Self.safeName(o.str("name")), place: p, on: o.bool("on"), devices: o["devices"] as? [String],
                       mode: SyncMode(rawValue: o.str("mode")) ?? .both, removes: o.bool("removes"), ignore: o.str("ignore", max: 4000))
        }
    }
    private var main: Def { Def(id: "", name: "TwinDesk Drive", place: drivePlace, on: driveOn, removes: true) }
    private var active: [Def] { ([main] + defs).filter { $0.on } }

    private func change(_ f: (inout JSON) -> Void) {
        var c = cfg // (a copy: what f reads here reads cfg)
        f(&c)
        cfg = c
        core.store.setString("drive.sync", encodeJSON(cfg) ?? "{}")
        defs = readFolders()
        settle()
        tell()
        core.changed()
    }

    func setDrive(_ on: Bool) { change { $0["on"] = on } }
    func setDrivePlace(_ p: Place?) { change { $0["place"] = p?.json } }
    func setWifiOnly(_ on: Bool) { change { $0["wifi"] = on } }
    func setChargeOnly(_ on: Bool) { change { $0["charge"] = on } }

    func save(_ d: Def) {
        var list = defs
        if let i = list.firstIndex(where: { $0.id == d.id }) { list[i] = d } else { list.append(d) }
        write(list)
    }
    private func write(_ list: [Def]) {
        change {
            $0["folders"] = list.prefix(Self.maxFolders).map { d -> JSON in
                var o: JSON = ["id": d.id, "name": d.name, "place": d.place.json, "on": d.on, "mode": d.mode.rawValue, "removes": d.removes, "ignore": d.ignore]
                if let l = d.devices { o["devices"] = l }
                return o
            }
        }
    }

    // Stops syncing it here; its files stay, here and there.
    func remove(_ id: String) {
        write(defs.filter { $0.id != id })
        DispatchQueue.main.asyncAfter(deadline: .now() + 30) { if !self.defs.contains(where: { $0.id == id }) { SyncDisk.remove(Self.indexFile(id)) } }
    }

    // Why a folder can't be synced, or "".
    func problem(_ p: Place, except: String? = nil) -> String {
        let a = p.last + "/"
        if SyncPath.starts(Self.docs + "/", a) { return tr("Overlaps {folder}", ["folder": "TwinDesk"]) }
        for d in [main] + defs where d.id != except && !(d.id.isEmpty && !d.on) {
            let b = d.place.last + "/"
            if SyncPath.starts(a, b) || SyncPath.starts(b, a) { return tr("Overlaps {folder}", ["folder": d.name]) }
        }
        return ""
    }

    // A folder picked in Files. nil: it isn't on this device.
    func picked(_ url: URL) -> Place? {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let path = SyncWatch.real(url.path)
        if SyncPath.starts(path, Self.docs + "/"), let rel = SyncRules.cleanRel(SyncPath.drop(path, Self.docs + "/")) { return Place(rel: rel) }
        if path == Self.docs { return Place(id: "docs", name: "TwinDesk", path: path) } // (problem says why not)
        let v = try? url.resourceValues(forKeys: [.isUbiquitousItemKey, .volumeIsLocalKey])
        if v?.isUbiquitousItem == true || v?.volumeIsLocal == false || path.contains("/Mobile Documents/") || path.contains("/CloudStorage/") { return nil }
        guard let b = try? url.bookmarkData() else { return nil }
        return Place(bookmark: b.base64EncodedString(), id: Proto.randomHex(8), name: url.lastPathComponent, path: path)
    }

    func newFolder(_ p: Place) -> Def {
        Def(id: Proto.randomHex(8), name: Self.safeName(p.rel.isEmpty ? p.name : SyncPath.name(p.rel)), place: p, devices: core.host.map { [$0.id] } ?? [])
    }

    // A folder a computer shares with this device, taken into a folder of its name.
    func accept(_ o: Offer) {
        guard let h = core.link.host, defs.count < Self.maxFolders else { return }
        let name = SyncRules.ignored(o.name) ? "Folder" : o.name
        var p = Place(rel: "TwinDesk Folders/" + name)
        var i = 2
        while !problem(p).isEmpty { if i > 50 { return }; p.rel = "TwinDesk Folders/\(name) \(i)"; i += 1 }
        save(Def(id: o.id, name: o.name, place: p, devices: [h.id]))
    }
    private var declined: [String] { (cfg["declined"] as? [String]) ?? [] }
    func decline(_ o: Offer) { change { $0["declined"] = Array((declined.filter { $0 != o.id } + [o.id]).suffix(64)) } }

    // ---- the computer connected ----
    private var theirs: [String: String] = [:] // folder id -> name: what it shares with this device
    private var heard: [String: JSON] = [:] // folder id -> its last drive.hello of this session
    private var session = 0
    private var told = false
    private var lastLink = ""

    var offers: [Offer] {
        let mine = Set(defs.map { $0.id } + declined)
        return theirs.filter { !mine.contains($0.key) }.map { Offer(id: $0.key, name: $0.value) }.sorted { $0.name.lowercased() < $1.name.lowercased() }
    }

    private func forget() { theirs = [:]; heard = [:]; session += 1; told = false }

    override func onWelcome(_ host: Computer, _ m: JSON) {
        forget()
        if !active.isEmpty { settle(); tell() }
    }

    override func onClosed() {
        forget()
        settle()
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        guard t.hasPrefix("drive.") else { return false }
        if t == Self.folders {
            theirs = [:]
            for o in ((m["list"] as? [JSON]) ?? []).prefix(Self.maxFolders) where Self.isId(o.str("f")) { theirs[o.str("f")] = Self.safeName(o.str("name")) }
            heard = heard.filter { $0.key.isEmpty || theirs[$0.key] != nil } // no longer shared there
            if !active.isEmpty { settle() }
            ui()
            return true
        }
        let f = m.str("f", max: 40)
        if t == SyncLink.hello {
            let fresh = heard.updateValue(m, forKey: f) == nil
            if fresh || units[f]?.linked != true { if active.contains(where: { $0.id == f }) { settle() }; return true }
        }
        units[f]?.message(m)
        return true
    }

    // The session moved (Bluetooth <-> Wi-Fi, the cable): Core.refresh (main).
    func linkChanged() {
        let key = "\(core.link.connected)|\(core.link.viaBle)|\(core.link.address)|\(core.link.port)"
        if key == lastLink { return }
        lastLink = key
        if !heard.isEmpty || !units.isEmpty { settle() }
    }

    // What this device shares with the computer (v: 1: it can keep them in sync).
    private func tell() {
        guard core.link.connected, let h = core.link.host else { return }
        let list = moduleOn ? defs.filter { $0.on && $0.with(h.id) } : []
        if list.isEmpty && !told { return }
        told = true
        core.send(msg(Self.folders, ["v": 1, "list": list.map { ["f": $0.id, "name": $0.name] }]))
    }
    private var moduleOn: Bool { Modules.isOn(.files, core.store) }
    func moduleChanged() { settle(); tell() }

    // ---- whether it may run now ----
    private(set) var waiting = "" // "" | ble | old | saver | wifi | charge
    private func blocked() -> String {
        if core.link.viaBle { return "ble" }
        if core.link.fxToken.isEmpty { return "old" }
        if ProcessInfo.processInfo.isLowPowerModeEnabled { return "saver" }
        if wifiOnly && !onWifi { return "wifi" }
        if chargeOnly && !charging { return "charge" }
        return ""
    }
    private var charging: Bool { let s = UIDevice.current.batteryState; return s == .charging || s == .full }
    private var onWifi: Bool {
        if core.link.wired { return true }
        if let p = net?.currentPath, p.usesInterfaceType(.wifi) || p.usesInterfaceType(.wiredEthernet) { return true }
        // This iPhone's own hotspot, or Wi-Fi without internet (iOS then calls the way out mobile data): the computer is beside it.
        let a = core.link.address
        return Discovery.interfaces().contains { $0.hosts.contains(a) }
    }

    // Told by iOS when that changes, only while it matters.
    private var observers: [NSObjectProtocol] = []
    private var net: NWPathMonitor?
    private func listen(_ on: Bool) {
        if on && observers.isEmpty {
            UIDevice.current.isBatteryMonitoringEnabled = true
            for n in [Notification.Name.NSProcessInfoPowerStateDidChange, UIDevice.batteryStateDidChangeNotification] {
                observers.append(NotificationCenter.default.addObserver(forName: n, object: nil, queue: .main) { [weak self] _ in self?.settle() })
            }
        } else if !on { observers.forEach { NotificationCenter.default.removeObserver($0) }; observers = [] }
        if on && wifiOnly && net == nil {
            let m = NWPathMonitor()
            m.pathUpdateHandler = { [weak self] _ in DispatchQueue.main.async { self?.settle() } }
            m.start(queue: DispatchQueue(label: "td.drive.net"))
            net = m
        } else if !(on && wifiOnly) { net?.cancel(); net = nil }
    }

    // ---- the folders running (main) ----
    private var units: [String: Unit] = [:]
    private var closing: [String: DispatchSemaphore] = [:]

    private func unit(_ d: Def) -> Unit {
        if let u = units[d.id] { return u }
        let u = Unit(self, d, after: closing.removeValue(forKey: d.id))
        units[d.id] = u
        return u
    }

    // What should run, runs; the rest stops.
    private func settle() {
        let host = core.link.connected ? core.link.host : nil
        let on = moduleOn ? active : []
        for (id, u) in units where !on.contains(u.def) { units[id] = nil; closing[id] = u.close() }
        listen(host != nil && on.contains { $0.with(host!.id) && heard[$0.id] != nil })
        waiting = host == nil || on.isEmpty ? "" : blocked()
        for d in on {
            if let h = host, waiting.isEmpty, d.with(h.id), let hello = heard[d.id], d.id.isEmpty || theirs[d.id] != nil { unit(d).connect(h, hello) }
            else { units[d.id]?.disconnect() }
        }
        ui()
    }

    // On screen (true) or off it: watched and looked at only while on it (SyncWatch.swift).
    func front(_ on: Bool) { for u in units.values { u.front(on) } }

    // Sync now: a look at the folders, and everything that failed again.
    func syncNow() { settle(); for u in units.values { u.now() } }

    // The folder was gone and the person goes on with it as a new one.
    func startAgain(_ id: String) { if let d = active.first(where: { $0.id == id }) { unit(d).again() } }

    func state(_ id: String) -> State {
        let u = units[id]
        let was = core.store.string(Self.lastKey(id), "").split(separator: " ").map { Double($0) ?? 0 }
        var s = State()
        if was.count == 3 { s.files = Int(was[0]); s.conflicts = Int(was[1]); if was[2] > 0 { s.lastSync = Date(timeIntervalSince1970: was[2]) } }
        guard let u = u else { return s }
        if let e = u.status { s.files = e.files; s.skipped = e.skipped; s.conflicts = e.conflicts; s.scanning = e.scanning; s.error = e.error }
        if let t = u.lastSync { s.lastSync = max(t, s.lastSync ?? t) }
        s.connected = u.connected
        s.moving = u.moving
        return s
    }
    fileprivate static func lastKey(_ id: String) -> String { "drive.last." + (id.isEmpty ? "main" : id) }

    // The conflict copies, and what a computer replaced or deleted here in the last 30 days (a folder that is on).
    func conflicts(_ id: String, _ done: @escaping ([String]) -> Void) { with(id, done) { $0.conflicts() } }
    func trash(_ id: String, _ done: @escaping ([SyncEngine.Trashed]) -> Void) { with(id, done) { $0.trashed() } }
    func restore(_ id: String, _ t: SyncEngine.Trashed, _ done: @escaping () -> Void) { with(id, { (_: Bool) in self.units[id]?.now(); done() }) { $0.restore(t) } }
    func emptyTrash(_ id: String, _ done: @escaping () -> Void) { with(id, { (_: Bool) in done() }) { $0.emptyTrash(); return true } }
    private func with<T>(_ id: String, _ done: @escaping (T) -> Void, _ f: @escaping (SyncEngine) -> T) {
        guard moduleOn, let d = active.first(where: { $0.id == id }) else { return }
        unit(d).use { e in let r = f(e); DispatchQueue.main.async { done(r) } }
    }

    private static func indexFile(_ id: String) -> String {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].path + "/drive/index-" + (id.isEmpty ? "main" : id)
    }

    // ---- the page, and iOS ----
    // Files on their way: the session stays on the network (Core.networkBusy) and iOS is asked for the time to finish them.
    var busy: Bool { !gaveUp && units.values.contains { $0.moving > 0 } }
    private var gaveUp = false // iOS's time ran out: onto Bluetooth with the rest
    private var task = UIBackgroundTaskIdentifier.invalid
    private func keepRunning() {
        if core.inFront { gaveUp = false }
        if busy && task == .invalid {
            task = UIApplication.shared.beginBackgroundTask(withName: "TwinDesk Drive") { [weak self] in
                guard let self = self else { return }
                self.gaveUp = true
                self.letGo()
            }
        } else if !busy { letGo() }
    }
    private func letGo() {
        guard task != .invalid else { return }
        if !core.inFront { core.backgrounded() }
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
    }

    // Twice a second at most.
    @Locked private var redraw = false
    fileprivate func ui() {
        if redraw { return }
        redraw = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
            self.redraw = false
            self.keepRunning()
            if self.core.inFront { self.core.changed() }
        }
    }

    // One folder while it's on: its engine, on its own queue, and its link while a computer has it too.
    private final class Unit {
        let def: Def
        private unowned let drive: PhoneDrive
        private let core: Core
        private let exec: SyncQueue
        // On main:
        private var key = "" { didSet { live = key } } // the session it's linked in; "" none
        // Read anywhere:
        @Locked private var live = ""
        @Locked private var engineNow: SyncEngine?
        @Locked private var linkNow: SyncLink?
        @Locked private var problem = ""
        @Locked private(set) var lastSync: Date?
        @Locked private var inFront = true
        @Locked private var closed = false
        // On exec:
        private var access: URL?
        private var watch: SyncWatch?
        private var memories: [String: SyncLink.Memory] = [:]
        private var saving: SyncQueue.Later?
        private var looking: SyncQueue.Later?
        private var firstEvent: Date?
        private var files = Set<String>(), dirs = Set<String>(), whole = false
        private var tries = 0
        private var reopen: (() -> Void)?

        var linked: Bool { !key.isEmpty }
        var connected: Bool { linkNow?.connected == true }
        var moving: Int { linkNow.map { $0.moving + $0.putting } ?? 0 }
        var status: SyncEngine.Status? {
            if !problem.isEmpty { return SyncEngine.Status(error: problem) }
            return engineNow?.status
        }

        init(_ drive: PhoneDrive, _ def: Def, after: DispatchSemaphore?) {
            self.drive = drive
            self.def = def
            core = drive.core
            exec = SyncQueue("td.drive")
            inFront = core.inFront
            if let s = after { exec.run { _ = s.wait(timeout: .now() + 120) } } // the same index file, written by the last one
        }

        // The folder open, its engine started; nil: status says why.
        private func open() -> SyncEngine? {
            if closed { return nil }
            if let e = engineNow { return e.start() ? e : nil }
            problem = ""
            var path = def.place.last
            if def.place.rel.isEmpty {
                var stale = false
                guard let d = Data(base64Encoded: def.place.bookmark), let u = try? URL(resolvingBookmarkData: d, bookmarkDataIsStale: &stale) else { problem = SyncEngine.gone; return nil }
                if u.startAccessingSecurityScopedResource() { access = u }
                path = SyncWatch.real(u.path)
            }
            let named = (try? URL(fileURLWithPath: (path as NSString).deletingLastPathComponent).resourceValues(forKeys: [.volumeSupportsCaseSensitiveNamesKey]))?.volumeSupportsCaseSensitiveNames
            let store = core.store
            let e = SyncEngine(
                me: store.deviceId, meName: { store.deviceName }, folder: path, key: def.place.key, indexFile: PhoneDrive.indexFile(def.id), mode: def.mode,
                removes: def.removes || def.mode == .both, patterns: def.ignore, caseless: named == false,
                count: { max($0 + 1, Int64(Date().timeIntervalSince1970)) }, around: { [weak self] f, go in try Unit.coordinated(f, self?.watch, go) })
            e.onSave = { [weak self, weak e] in
                guard let s = self, s.saving?.done != false else { return }
                s.saving = s.exec.after(PhoneDrive.saveMs) { e?.save() }
            }
            engineNow = e
            if !e.start() { return nil }
            // The trash isn't worth a place in the iPhone's backup.
            if SyncDisk.makeDirs(e.trash) {
                var u = URL(fileURLWithPath: e.trash, isDirectory: true), v = URLResourceValues()
                v.isExcludedFromBackup = true
                try? u.setResourceValues(v)
            }
            return e
        }

        // A file replaced or taken away: an app that has it open is told first, and may save it (the engine
        // looks at it again after). One that doesn't answer in 10 s: another time.
        private static func coordinated(_ path: String, _ me: NSFilePresenter?, _ go: () throws -> Void) throws {
            if !SyncDisk.exists(path) { return try go() }
            let c = NSFileCoordinator(filePresenter: me)
            let late = DispatchWorkItem { c.cancel() }
            DispatchQueue.global().asyncAfter(deadline: .now() + 10, execute: late)
            defer { late.cancel() }
            var failed: NSError?, thrown: Error?, ran = false
            c.coordinate(writingItemAt: URL(fileURLWithPath: path), options: .forReplacing, error: &failed) { _ in
                ran = true
                do { try go() } catch { thrown = error }
            }
            if let e = thrown { throw e }
            if !ran { throw SyncError(failed?.localizedDescription ?? "in use") }
        }

        // ---- main ----
        func connect(_ host: Computer, _ hello: JSON) {
            let k = "\(drive.session) \(host.id) \(core.link.address):\(core.link.port)"
            if k == key { return }
            disconnect()
            guard let s = core.link.syncBase() else { return }
            key = k
            let http = SyncHttp(base: s.base, token: s.token, session: core.link.urlSession)
            let link = core.link
            exec.run { [weak self] in
                let go = { self?.begin(k, host, hello, http, link) }
                self?.reopen = { go() }
                go()
            }
        }

        func message(_ m: JSON) { linkNow?.onMessage(m) }

        func disconnect() {
            if key.isEmpty { return }
            key = ""
            linkNow?.stop()
            linkNow = nil
            exec.run {
                if self.live.isEmpty { self.reopen = nil }
                self.unwatch()
                if let e = self.engineNow, e.started { self.remember(e); e.save() }
            }
        }

        // Signalled once everything is written.
        func close() -> DispatchSemaphore {
            closed = true
            engineNow?.stopping = true
            disconnect()
            let s = DispatchSemaphore(value: 0)
            exec.run {
                self.saving?.cancel()
                self.unwatch()
                self.engineNow?.stop()
                self.access?.stopAccessingSecurityScopedResource()
                self.access = nil
                s.signal()
            }
            return s
        }

        func front(_ on: Bool) {
            inFront = on
            exec.run {
                guard let e = self.engineNow, e.started else { return }
                if on { if !self.live.isEmpty && self.linkNow != nil { self.look(at: nil) } } else { self.unwatch(); e.save() }
            }
        }

        func now() {
            exec.run {
                if self.live.isEmpty { return }
                if self.linkNow == nil { self.reopen?() } else { self.look(at: nil); self.linkNow?.kick() }
            }
        }
        func again() {
            exec.run {
                guard let e = self.engineNow, e.error == SyncEngine.gone else { return }
                self.linkNow?.stop()
                self.linkNow = nil
                self.unwatch()
                e.stop()
                e.startOver()
                self.memories = [:]
                if self.live.isEmpty { _ = self.open() } else { self.exec.run { self.reopen?() } } // (after what stop() left to do)
                self.drive.ui()
            }
        }
        func use(_ f: @escaping (SyncEngine) -> Void) { exec.run { if let e = self.open() { f(e) } } }

        // ---- exec ----
        private func begin(_ k: String, _ host: Computer, _ hello: JSON, _ http: SyncHttp, _ link: Link) {
            guard live == k, let e = open() else { return drive.ui() }
            drive.ui()
            look(at: nil)
            if live != k || e.error == SyncEngine.gone || e.error == SyncEngine.access { return }
            let memory = memories[host.id] ?? SyncLink.Memory()
            memories[host.id] = memory
            let l = SyncLink(engine: e, folder: def.id, send: { link.send($0) }, transport: http, exec: exec, memory: memory, peerName: { host.name },
                             queued: { link.queued() }, onChange: { [weak self] in self?.moved() })
            linkNow = l
            if live != k { l.stop(); linkNow = nil; return }
            NSLog("TwinDesk: drive: a folder with a computer, %d files", e.status.files)
            l.start(hello)
        }

        private func moved() {
            if let t = linkNow?.lastSync { lastSync = t }
            drive.ui()
        }
        private func remember(_ e: SyncEngine) {
            let s = e.status, t = lastSync?.timeIntervalSince1970 ?? core.store.string(PhoneDrive.lastKey(def.id), "").split(separator: " ").last.flatMap { Double($0) } ?? 0
            core.store.setString(PhoneDrive.lastKey(def.id), "\(s.files) \(s.conflicts) \(t)")
        }

        private func unwatch() {
            watch?.stop()
            watch = nil
            looking?.cancel()
            looking = nil
            firstEvent = nil
            files = []; dirs = []; whole = false
        }

        // Something in the folder changed: a look at it once it has been quiet for a moment.
        private func touched(_ path: String, _ isDir: Bool) {
            guard watch != nil, let e = engineNow else { return }
            if path == e.folder + "/" + SyncRules.tmpDir { return }
            if files.count + dirs.count >= PhoneDrive.dirtyMax || (!isDir && e.dirs.contains(path)) { whole = true } // a folder under a name that was there already: what is in it may be all new
            if whole { files = []; dirs = [] } else if isDir { dirs.insert(path) } else { files.insert(path) }
            let first = firstEvent ?? Date()
            firstEvent = first
            if looking?.done == false, Date().timeIntervalSince(first) > PhoneDrive.eventMaxSeconds { return }
            tries = 0
            later(PhoneDrive.eventMs)
        }
        private func later(_ ms: Int) {
            looking?.cancel()
            looking = exec.after(ms) { [weak self] in self?.lookAtChanged() }
        }

        private func lookAtChanged() {
            guard let e = engineNow, !live.isEmpty else { return }
            let all = whole
            var at = dirs.union(e.busyDirs)
            for f in files where !e.unchanged(f) { at.insert((f as NSString).deletingLastPathComponent) }
            files = []; dirs = []; whole = false; firstEvent = nil
            if all { look(at: nil) } else if !at.isEmpty { look(at: Array(at)) }
        }

        // Watched before it's looked at, so a change in between isn't missed; a folder that only receives
        // needs no watching (a file is looked at before anything replaces it).
        private func look(at only: [String]?) {
            guard let e = engineNow else { return }
            if watch == nil, inFront, def.mode != .receive {
                watch = SyncWatch(e.folder) { [weak self] p, dir in self?.exec.run { self?.touched(p, dir) } }
                _ = watch?.watch(e.dirs.isEmpty ? [e.folder] : e.dirs)
            }
            var again = e.scan(only)
            // New folders: looked at once more now that they are watched.
            let added = watch?.watch(e.dirs) ?? []
            if !added.isEmpty { again = e.scan(added) || again }
            // Still being written: a little later, a few times.
            tries = again ? tries + 1 : 0
            if again && tries <= PhoneDrive.busyTries && looking?.done != false && !live.isEmpty { later(PhoneDrive.eventMs << (tries - 1)) }
            drive.ui()
        }
    }
}
