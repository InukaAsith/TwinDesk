// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Bluetooth LE (Android's Ble.kt, the Mac's mac-helper Ble.swift): the Mac advertises the TwinDesk
// service; we connect to it, read INFO (its beacon), and stay connected to the ones we're paired
// with, saying hello on CTRL. That link is what keeps TwinDesk going on an iPhone:
//   • iOS keeps a central's connection (and its pending reconnects) while the app is suspended, and
//     wakes the app for what comes on it (bluetooth-central); state restoration brings it back even
//     after iOS ended it. The Mac's invite on CTRL wakes us to bring the session back.
//   • Off the Mac's network, the session itself goes through it: a pipe on 127.0.0.1 here (Link
//     connects its WSS there, as for the USB cable), its bytes written to UP and back from DOWN. TLS,
//     the pinned certificate and the token are the session's own, end to end.
import Foundation
import CoreBluetooth
import Network

final class Ble: Feature, CBCentralManagerDelegate, CBPeripheralDelegate {
    static let serviceId = CBUUID(string: "B7F30001-2C4E-4D1A-9A57-3E8C2F6D0A91")
    static let infoId = CBUUID(string: "B7F30002-2C4E-4D1A-9A57-3E8C2F6D0A91")
    static let ctrlId = CBUUID(string: "B7F30003-2C4E-4D1A-9A57-3E8C2F6D0A91")
    static let upId = CBUUID(string: "B7F30004-2C4E-4D1A-9A57-3E8C2F6D0A91")
    static let downId = CBUUID(string: "B7F30005-2C4E-4D1A-9A57-3E8C2F6D0A91")
    static let maxUpInFlight = 24

    private final class Conn {
        let p: CBPeripheral
        var hostId = ""
        var ctrl: CBCharacteristic?
        var up: CBCharacteristic?
        var ready = false
        var guest = false // a computer not paired yet, kept linked while Connection looks (pairing through it)
        var name = ""
        // The pipe: the local socket the session's WSS connected to, and its bytes on the way up.
        var listener: NWListener?
        var sock: NWConnection?
        var gen = 0
        var inflight = 0
        var reading = false
        init(_ p: CBPeripheral) { self.p = p }
    }

    private let q = DispatchQueue(label: "td.ble")
    private var cm: CBCentralManager?
    private var conns: [UUID: Conn] = [:] // q only
    private var tried: [UUID: Date] = [:] // unpaired ones read lately: not again for a while
    private(set) var radio = "off" // main: on, off, unauthorized, unsupported
    private(set) var near: [String: String] = [:] // main: host id -> name, linked and paired
    private(set) var unpairedLinked: [String: String] = [:] // main: host id -> name, linked, not paired (Pair over Bluetooth)
    // main: …and the ones linked to us (BleServe), for a computer that can't advertise
    var unpaired: [String: String] {
        var m = unpairedLinked
        for (id, n) in serve.found where Store.shared.host(id) == nil { m[id] = n }
        return m
    }

    // We advertise for the computers that can't (BleServe): made only when one needs it.
    private(set) var serve: BleServe!

    override init(_ core: Core) {
        super.init(core)
        serve = BleServe(
            hello: { [unowned self] in
                var o: JSON = ["id": self.core.store.deviceId, "name": self.core.store.deviceName, "os": Proto.os]
                if !self.bondKey.isEmpty { o["bond"] = self.bondKey }
                return o
            },
            onChange: { [unowned self] in self.core.changed(); self.updateServe(); self.core.bleUp() },
            onOpen: { [unowned self] id, port in self.core.bleServed(id, port) })
        serve.onProof = { [unowned self] in self.bondProved() }
        serve.onBonded = { [unowned self] k in if !k.isEmpty && k == self.bondKey { self.bondProved() } }
    }
    // Paired computers that said ble.host {ads: false}: their Bluetooth can't advertise, so we do.
    private var noAds: Set<String> {
        get { Set((UserDefaults.standard.array(forKey: "ble.noAds") as? [String]) ?? []) }
        set { UserDefaults.standard.set(Array(newValue), forKey: "ble.noAds") }
    }
    private var serving = false // q: BleServe asked to advertise
    // Paired with a computer over Bluetooth (its ANCS works): our service stays there for it (BleServe.hold).
    private var held = false // q
    func keepServed() {
        if !UserDefaults.standard.bool(forKey: "ble.bonded") { UserDefaults.standard.set(true, forKey: "ble.bonded") }
        q.async { if !self.held { self.updateServe() } }
    }

    // General › Bluetooth stability over battery, here or on the computer: a lost link is looked for all the time.
    var steady: Bool {
        get { core.store.flag("ble.steady", false) }
        set { core.store.setFlag("ble.steady", newValue); core.changed(); q.async { self.missingSince = nil; self.rescan?.cancel(); self.rescan = nil; self.scan() } }
    }
    private var often: Bool { looking || core.store.flag("ble.steady", false) || core.store.flag("ble.steadyHost", false) }
    private var missingSince: Date? // q: a paired computer isn't linked

    // Pairing this iPhone with a computer over Bluetooth, for its notifications there (ANCS): the computer's
    // QR code (twindesk://ancs?k=…&n=…) or its session gives a key; we advertise with it in INFO, the
    // computer finds us by it and asks to pair, and iOS shows its own question. Two minutes at most.
    struct Bond: Equatable { let name: String; var done = false }
    private(set) var bond: Bond? // main: what the sheet shows (RootView)
    private var bondKeyNow = ""
    private var bondKey: String { // "" when none; written here, read on BleServe's queue too
        get { lock.lock(); defer { lock.unlock() }; return bondKeyNow }
        set { lock.lock(); bondKeyNow = newValue; lock.unlock() }
    }
    private var bondEnds: DispatchWorkItem?

    // main
    func startBond(_ key: String, _ name: String) {
        guard key.range(of: "^[0-9a-f]{8,64}$", options: .regularExpression) != nil else { return }
        bond = Bond(name: name.isEmpty ? tr("the computer") : String(name.prefix(64)))
        core.changed()
        bondEnds?.cancel()
        let ends = DispatchWorkItem { [weak self] in if self?.bond?.done == false { self?.endBond() } }
        bondEnds = ends
        DispatchQueue.main.asyncAfter(deadline: .now() + 120, execute: ends)
        q.async { self.bondKey = key; self.updateServe() }
    }

    // main
    func endBond() {
        bondEnds?.cancel()
        bondEnds = nil
        bond = nil
        core.changed()
        q.async { self.bondKey = ""; self.updateServe() }
    }

    private func bondProved() {
        DispatchQueue.main.async {
            guard self.bond?.done == false else { return }
            self.bond?.done = true
            self.core.changed()
            NSLog("TwinDesk: paired over Bluetooth, for notifications")
            // The key is used up; the link stays.
            self.q.async { self.bondKey = ""; self.updateServe() }
        }
    }
    private var looking = false // q: Connection is on screen: unpaired computers are kept linked, for Pair
    // q: when the scan last (re)started. iOS reports a peripheral once per scan, so one that was read
    // and let go (unpaired then, a failed connect) is seen again only after a fresh scan.
    private var scanAt = Date.distantPast
    private var rescan: DispatchSourceTimer?
    private var downAt = Date.distantPast
    private let lock = NSLock()

    var on: Bool { core.store.flag("ble", true) }
    // When bytes last came through a pipe (Link's liveness counts them: a big message takes a while).
    var lastDown: Date {
        lock.lock(); let d = downAt; lock.unlock()
        return serving ? max(d, serve.lastRx) : d
    }

    // Peripheral → host id, to reconnect without scanning (retrievePeripherals).
    private var known: [String: String] {
        get { (UserDefaults.standard.dictionary(forKey: "ble.known") as? [String: String]) ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: "ble.known") }
    }

    // Started once there's a computer to link to (asks for Bluetooth the first time).
    func start() {
        guard on, !core.store.hosts().isEmpty else { return }
        q.async {
            // Already up: a computer paired since is linked to (a stopped scan starts again).
            if let cm = self.cm { if cm.state == .poweredOn { self.relink(); self.scan() }; return }
            self.cm = CBCentralManager(delegate: self, queue: self.q, options: [
                CBCentralManagerOptionRestoreIdentifierKey: "td.ble",
                CBCentralManagerOptionShowPowerAlertKey: false,
            ])
        }
    }

    // Connection on screen: computers not paired yet are found over Bluetooth too, for Pair (two
    // devices on different networks, or none). The Bluetooth question comes up the first time.
    func look(_ on: Bool) {
        guard self.on else { return }
        q.async {
            self.looking = on
            if on {
                self.tried.removeAll()
                if self.cm == nil {
                    self.cm = CBCentralManager(delegate: self, queue: self.q, options: [
                        CBCentralManagerOptionRestoreIdentifierKey: "td.ble",
                        CBCentralManagerOptionShowPowerAlertKey: false,
                    ])
                    return
                }
            } else {
                // Off Connection: the unpaired ones go, unless a pairing is going through one.
                for c in self.conns.values where c.guest && c.sock == nil && c.listener == nil { self.drop(c) }
            }
            self.scan()
            self.updateServe() // we advertise too while Connection looks: a computer that can't still finds us
        }
    }

    func stop() {
        q.async {
            guard let cm = self.cm else { return }
            cm.stopScan()
            for c in self.conns.values { self.closePipe(c, tell: false); cm.cancelPeripheralConnection(c.p) }
            self.conns.removeAll()
            self.publish()
            if self.serving { self.serving = false; self.serve.stop() }
        }
    }

    func setOn(_ v: Bool) {
        core.store.setFlag("ble", v)
        if v { start() } else { stop() }
        core.changed()
    }

    func has(_ hostId: String) -> Bool { near[hostId] != nil || (serve.has(hostId) && Store.shared.host(hostId) != nil) }

    // We advertise (BleServe) while a paired computer that can't isn't linked the usual way, or while
    // Connection looks (pairing with nothing but Bluetooth). Off for everything else: nothing changes
    // with a computer that advertises. On q.
    private func updateServe() {
        q.async {
            let linked = Set(self.conns.values.filter { $0.ready }.map { $0.hostId })
            let need = self.noAds.filter { Store.shared.host($0) != nil && !linked.contains($0) }
            let on = !self.bondKey.isEmpty || (self.on && self.cm?.state == .poweredOn && (self.looking || !need.isEmpty))
            if !self.held, UserDefaults.standard.bool(forKey: "ble.bonded"), self.on, self.cm?.state == .poweredOn { self.held = true; self.serve.hold() }
            if on == self.serving { return }
            self.serving = on
            self.serve.want(on)
        }
    }

    // ble.host {ads, ble} from the computer in the session: whether we advertise for it from now on.
    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        if t == Proto.T.ancsBond {
            let key = m.str("k", max: 64), name = m.str("n", max: 64), off = m.bool("off")
            DispatchQueue.main.async {
                if !off { self.startBond(key, name) } else if self.bond?.done == false { self.endBond() }
            }
            return true
        }
        guard t == Proto.T.bleHost else { return false }
        DispatchQueue.main.async {
            guard let id = self.core.link.host?.id, self.core.store.host(id) != nil else { return }
            if m.bool("steady") != self.core.store.flag("ble.steadyHost", false) { self.core.store.setFlag("ble.steadyHost", m.bool("steady")) }
            var s = self.noAds
            if m.bool("ble") && !m.bool("ads") { s.insert(id) } else { s.remove(id) }
            if s != self.noAds {
                self.noAds = s
                NSLog("TwinDesk: %@ %@ advertise over Bluetooth", self.core.link.host?.name ?? id, s.contains(id) ? "can't" : "can")
            }
            self.updateServe()
        }
        return true
    }

    // ---- central ----

    func centralManagerDidUpdateState(_ cm: CBCentralManager) {
        let s: String
        switch cm.state {
        case .poweredOn: s = "on"
        case .unauthorized: s = "unauthorized"
        case .unsupported: s = "unsupported"
        default: s = "off"
        }
        DispatchQueue.main.async { self.radio = s; self.core.changed() }
        guard cm.state == .poweredOn else {
            for c in conns.values { closePipe(c, tell: false) }
            conns.removeAll()
            publish()
            updateServe()
            return
        }
        relink()
        scan()
        updateServe()
    }

    // The computers we linked to before: connected again directly (a pending connection never
    // times out, so it waits for them, in the background too). Restored ones (willRestoreState) too:
    // left as they came back, they'd sit in conns and keep didDiscover from ever linking them.
    private func relink() {
        guard let cm = cm, cm.state == .poweredOn else { return }
        let ids = known.keys.compactMap(UUID.init(uuidString:))
        for p in cm.retrievePeripherals(withIdentifiers: ids) where conns[p.identifier]?.ready != true { link(p) }
        for p in cm.retrieveConnectedPeripherals(withServices: [Self.serviceId]) where conns[p.identifier]?.ready != true { link(p) }
        for c in conns.values where !c.ready && !c.guest && c.p.state != .connecting { link(c.p) }
    }

    func centralManager(_ cm: CBCentralManager, willRestoreState dict: [String: Any]) {
        for p in (dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral]) ?? [] {
            p.delegate = self
            conns[p.identifier] = Conn(p)
        }
    }

    // Scanning (with the service, so it works in the background) while a paired computer isn't linked.
    private func scan() {
        guard let cm = cm, cm.state == .poweredOn else { return }
        let paired = Set(Store.shared.hosts().map { $0.id })
        let linked = Set(conns.values.filter { $0.ready }.map { $0.hostId })
        if paired.subtracting(linked).isEmpty && !looking {
            cm.stopScan()
            rescan?.cancel()
            rescan = nil
            missingSince = nil
            return
        }
        // Started afresh now and then while something is still missing (see scanAt): every 20 s at first, then every
        // five minutes (a paired computer has its pending connection, which costs nothing), unless it's to be steady.
        let since = missingSince ?? Date()
        missingSince = since
        let every: TimeInterval = often || Date().timeIntervalSince(since) < 120 ? 20 : 300
        if !cm.isScanning || Date().timeIntervalSince(scanAt) > every - 1 {
            cm.stopScan()
            cm.scanForPeripherals(withServices: [Self.serviceId], options: nil)
            scanAt = Date()
        }
        if rescan == nil {
            let t = DispatchSource.makeTimerSource(queue: q)
            t.schedule(deadline: .now() + every, leeway: .seconds(often ? 1 : 10))
            t.setEventHandler { [weak self] in self?.rescan = nil; self?.scan() }
            t.resume()
            rescan = t
        }
    }

    func centralManager(_ cm: CBCentralManager, didDiscover p: CBPeripheral, advertisementData: [String: Any], rssi: NSNumber) {
        if let c = conns[p.identifier], c.ready || c.guest || p.state != .disconnected { return }
        if known[p.identifier.uuidString] == nil, let t = tried[p.identifier], Date().timeIntervalSince(t) < 15 { return }
        tried[p.identifier] = Date()
        link(p)
    }

    private func link(_ p: CBPeripheral) {
        let c = conns[p.identifier] ?? Conn(p)
        conns[p.identifier] = c
        p.delegate = self
        if p.state == .connecting { return } // asked already: it waits
        if p.state == .connected { p.discoverServices([Self.serviceId]) }
        else { cm?.connect(p, options: [CBConnectPeripheralOptionNotifyOnNotificationKey: false]) }
    }

    func centralManager(_ cm: CBCentralManager, didConnect p: CBPeripheral) {
        p.discoverServices([Self.serviceId])
    }

    func centralManager(_ cm: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
        gone(p, again: true)
    }

    func centralManager(_ cm: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
        gone(p, again: true)
    }

    // A link went: its pipe with it; to a paired computer it's asked for again at once (it waits).
    private func gone(_ p: CBPeripheral, again: Bool) {
        let c = conns.removeValue(forKey: p.identifier)
        if let c = c { closePipe(c, tell: false) }
        if again, on, let id = known[p.identifier.uuidString], Store.shared.host(id) != nil { link(p) }
        publish()
        scan()
    }

    private func drop(_ c: Conn) {
        conns.removeValue(forKey: c.p.identifier)
        closePipe(c, tell: false)
        cm?.cancelPeripheralConnection(c.p)
        publish()
    }

    // ---- GATT ----

    func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
        guard let s = p.services?.first(where: { $0.uuid == Self.serviceId }) else {
            if let c = conns[p.identifier] { drop(c) }
            return
        }
        p.discoverCharacteristics([Self.infoId, Self.ctrlId, Self.upId, Self.downId], for: s)
    }

    func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor s: CBService, error: Error?) {
        guard let c = conns[p.identifier], let info = s.characteristics?.first(where: { $0.uuid == Self.infoId }) else { return }
        c.ctrl = s.characteristics?.first { $0.uuid == Self.ctrlId }
        c.up = s.characteristics?.first { $0.uuid == Self.upId }
        p.readValue(for: info)
    }

    func peripheral(_ p: CBPeripheral, didUpdateValueFor chr: CBCharacteristic, error: Error?) {
        guard let c = conns[p.identifier], let v = chr.value else { return }
        switch chr.uuid {
        case Self.infoId: info(c, v)
        case Self.downId:
            lock.lock(); downAt = Date(); lock.unlock()
            c.sock?.send(content: v, completion: .contentProcessed { [weak self] e in
                if e != nil { self?.q.async { self?.closePipe(c, tell: true) } }
            })
        case Self.ctrlId:
            guard let o = (try? JSONSerialization.jsonObject(with: v)) as? JSON else { return }
            switch o["op"] as? String {
            case "invite":
                let id = c.hostId, asked = o["user"] as? Int == 1
                NSLog("TwinDesk: invited over Bluetooth%@", asked ? ", asked for there" : "")
                DispatchQueue.main.async { self.core.bleInvite(id, asked: asked) }
            case "closed": closePipe(c, tell: false)
            default: break
            }
        default: break
        }
    }

    // INFO: the computer's beacon. Paired with it: listen on CTRL and DOWN, and say who we are.
    private func info(_ c: Conn, _ v: Data) {
        guard let o = (try? JSONSerialization.jsonObject(with: v)) as? JSON, let id = o["id"] as? String, !id.isEmpty else { return drop(c) }
        c.hostId = id
        c.name = String(((o["name"] as? String) ?? "").prefix(64))
        if c.name.isEmpty { c.name = "Computer" }
        guard Store.shared.host(id) != nil else {
            // Not ours: kept linked only while Connection looks, for Pair through it.
            guard looking else { return drop(c) }
            c.guest = true
            for chr in c.p.services?.first(where: { $0.uuid == Self.serviceId })?.characteristics ?? [] where chr.uuid == Self.ctrlId || chr.uuid == Self.downId {
                c.p.setNotifyValue(true, for: chr)
            }
            ctrl(c, ["op": "hello", "id": core.store.deviceId, "name": core.store.deviceName, "os": Proto.os])
            NSLog("TwinDesk: %@ over Bluetooth, not paired", c.name)
            return publish()
        }
        var k = known
        k[c.p.identifier.uuidString] = id
        known = k
        for chr in c.p.services?.first(where: { $0.uuid == Self.serviceId })?.characteristics ?? [] where chr.uuid == Self.ctrlId || chr.uuid == Self.downId {
            c.p.setNotifyValue(true, for: chr)
        }
        ctrl(c, ["op": "hello", "id": core.store.deviceId, "name": core.store.deviceName, "os": Proto.os])
        c.ready = true
        NSLog("TwinDesk: Bluetooth link to %@", (o["name"] as? String) ?? id)
        publish()
        scan()
        DispatchQueue.main.async { self.core.bleLinked(id) }
    }

    private func ctrl(_ c: Conn, _ o: JSON) {
        guard let chr = c.ctrl, let d = try? JSONSerialization.data(withJSONObject: o) else { return }
        c.p.writeValue(d, for: chr, type: .withResponse)
    }

    func peripheral(_ p: CBPeripheral, didWriteValueFor chr: CBCharacteristic, error: Error?) {
        guard chr.uuid == Self.upId, let c = conns[p.identifier], c.sock != nil else { return }
        c.inflight = max(0, c.inflight - 1)
        if error != nil { // a lost chunk breaks the session's TLS: this pipe is over
            NSLog("TwinDesk: Bluetooth UP write failed: the pipe closes")
            return closePipe(c, tell: true)
        }
        if !c.reading, c.inflight < Self.maxUpInFlight / 2, let s = c.sock { read(c, s, c.gen) }
    }

    private func publish() {
        var m: [String: String] = [:]
        var u: [String: String] = [:]
        for c in conns.values where c.ready { m[c.hostId] = Store.shared.host(c.hostId)?.name ?? "Computer" }
        for c in conns.values where c.guest { u[c.hostId] = c.name }
        DispatchQueue.main.async {
            if self.near != m || self.unpairedLinked != u { self.near = m; self.unpairedLinked = u; self.core.changed() }
            self.updateServe()
        }
    }

    // Paired through Bluetooth (or with one linked here as unpaired): the link becomes a paired one.
    override func onWelcome(_ host: Computer, _ m: JSON) {
        // The first computer ever paired (its QR code opened the app: Connection was never on screen): at
        // launch there was nothing to link to, so Bluetooth isn't up yet. Without it now, the session had
        // nothing to go on with when TwinDesk was closed, and ended.
        start()
        q.async {
            guard self.cm != nil else { return }
            guard let c = self.conns.values.first(where: { $0.guest && $0.hostId == host.id }) else {
                // Not linked as a guest (paired over Wi-Fi, Connection left): look for it now.
                self.tried.removeAll()
                self.relink()
                return self.scan()
            }
            c.guest = false
            c.ready = true
            var k = self.known
            k[c.p.identifier.uuidString] = host.id
            self.known = k
            NSLog("TwinDesk: Bluetooth link to %@", host.name)
            self.publish()
            self.scan()
            DispatchQueue.main.async { self.core.bleUp() }
        }
    }

    // ---- the pipe ----

    // A 127.0.0.1 port whose one connection goes to the computer with this id (nil: no link to it).
    func openPipe(_ hostId: String, _ done: @escaping (UInt16?) -> Void) {
        q.async {
            guard let c = self.conns.values.first(where: { ($0.ready || $0.guest) && $0.hostId == hostId }) else {
                self.scan()
                // Linked to us instead (a computer that can't advertise): through BleServe, nil if not.
                return self.serve.open(hostId, done)
            }
            self.closePipe(c, tell: true)
            let params = NWParameters.tcp
            params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
            guard let l = try? NWListener(using: params) else { return DispatchQueue.main.async { done(nil) } }
            c.listener = l
            var answered = false
            let answer = { (port: UInt16?) in
                if answered { return }
                answered = true
                DispatchQueue.main.async { done(port) }
            }
            l.stateUpdateHandler = { st in
                switch st {
                case .ready: answer(l.port?.rawValue)
                case .failed, .cancelled: answer(nil)
                default: break
                }
            }
            l.newConnectionHandler = { [weak self] s in
                guard let self = self, c.listener === l else { return s.cancel() }
                l.cancel()
                c.listener = nil
                c.gen += 1
                c.sock = s
                c.inflight = 0
                let gen = c.gen
                s.stateUpdateHandler = { [weak self] st in
                    switch st {
                    case .failed, .cancelled: self?.q.async { if c.gen == gen { self?.closePipe(c, tell: true) } }
                    default: break
                    }
                }
                s.start(queue: self.q)
                self.ctrl(c, ["op": "open"])
                self.read(c, s, gen)
            }
            l.start(queue: self.q)
            self.q.asyncAfter(deadline: .now() + 15) { if c.listener === l { l.cancel(); c.listener = nil } }
        }
    }

    // The session's bytes to UP, in writes the link takes, a few in flight (acknowledged: one lost
    // byte would break the session's TLS).
    private func read(_ c: Conn, _ s: NWConnection, _ gen: Int) {
        guard c.sock === s, c.gen == gen, let up = c.up else { return }
        c.reading = true
        s.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] d, _, end, err in
            guard let self = self else { return }
            c.reading = false
            guard c.sock === s, c.gen == gen else { return }
            if let d = d, !d.isEmpty {
                let max = Swift.max(20, Swift.min(512, c.p.maximumWriteValueLength(for: .withResponse)))
                var i = 0
                while i < d.count {
                    let n = Swift.min(max, d.count - i)
                    c.p.writeValue(d.subdata(in: (d.startIndex + i)..<(d.startIndex + i + n)), for: up, type: .withResponse)
                    c.inflight += 1
                    i += n
                }
            }
            if end || err != nil { return self.closePipe(c, tell: true) }
            if c.inflight < Self.maxUpInFlight { self.read(c, s, gen) } // else: didWriteValueFor reads on
        }
    }

    private func closePipe(_ c: Conn, tell: Bool) {
        c.listener?.cancel()
        c.listener = nil
        guard let s = c.sock else { return }
        c.sock = nil
        c.gen += 1
        c.inflight = 0
        s.cancel()
        if tell, c.p.state == .connected { ctrl(c, ["op": "close"]) }
    }

    func piped(_ hostId: String) -> Bool {
        q.sync { conns.values.contains { $0.hostId == hostId && $0.sock != nil } } || serve.piped(hostId)
    }
}
