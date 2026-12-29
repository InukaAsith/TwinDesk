// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Bluetooth LE the other way round (Android's BleServe.kt, the same protocol): for a computer whose
// Bluetooth can't advertise (Windows aborts it on some adapters, a Realtek one among them), this
// iPhone advertises the phone service and serves INFO, CTRL, UP and DOWN; the computer connects to
// it (shared/blepipe.js BlePhones), says hello on CTRL with its beacon, and a pipe opens when it
// writes {op: open}: because we asked ({op: want}: Ble.openPipe for a computer only this way) or
// because it invites us back. The session (TLS, pinned certificate, token) is still ours, through
// a 127.0.0.1 port here as for Ble.swift's pipes.
//
// Only while Ble wants it (Ble.updateServe): a paired computer said ble.host {ads: false} and isn't
// linked the usual way, or Connection is on screen (pairing with nothing but Bluetooth). A computer
// that advertises (a Mac) never starts it, so nothing changes there.
import Foundation
import CoreBluetooth
import Network

final class BleServe: NSObject, CBPeripheralManagerDelegate {
    static let phoneService = CBUUID(string: "B7F30006-2C4E-4D1A-9A57-3E8C2F6D0A91")
    // Readable only over an encrypted link: a computer that reads it has paired with this iPhone, which
    // is what iOS gives a computer its notifications for (ANCS; the PC's Bond.cs).
    static let proofId = CBUUID(string: "B7F30007-2C4E-4D1A-9A57-3E8C2F6D0A91")

    // One computer connected to us (a central), once it subscribed or wrote.
    private final class Peer {
        let central: CBCentral
        var hostId = ""
        var name = ""
        var listener: NWListener?
        var sock: NWConnection?
        var gen = 0
        var pending = Data() // UP before the session's socket connected
        var asked: ((Bool) -> Void)? // our want: waiting for its {op: open}
        var reading = false
        init(_ c: CBCentral) { central = c }
    }

    private let q = DispatchQueue(label: "td.blp")
    private var pm: CBPeripheralManager?
    private var ctrl: CBMutableCharacteristic?
    private var up: CBMutableCharacteristic?
    private var down: CBMutableCharacteristic?
    private var added = false
    private var wanted = false // q: advertising asked for
    private var peers: [UUID: Peer] = [:] // q
    // q: what goes out, in order; a pipe's bytes only while that pipe is on (gen).
    private var notes: [(c: CBMutableCharacteristic, d: Data, to: CBCentral, peer: Peer?, gen: Int)] = []
    private let lock = NSLock()
    private var rxAt = Date.distantPast

    private let hello: () -> JSON // {id, name, os}
    private let onChange: () -> Void
    // A computer opened a pipe without our asking (its invite): the port the session can connect to.
    // False: not taken (not paired, busy): the pipe closes.
    private let onOpen: (String, UInt16) -> Bool
    var onProof: (() -> Void)? // q: a computer read the proof: paired
    var onBonded: ((String) -> Void)? // q: …or says so, with our key

    // main: computers that said hello here: host id -> name
    private(set) var found: [String: String] = [:]
    private(set) var blocked = false // main: Bluetooth off, or not allowed for TwinDesk

    init(hello: @escaping () -> JSON, onChange: @escaping () -> Void, onOpen: @escaping (String, UInt16) -> Bool) {
        self.hello = hello
        self.onChange = onChange
        self.onOpen = onOpen
        super.init()
    }

    // Bytes from a computer through a pipe count as alive (Link.bleRx).
    var lastRx: Date { lock.lock(); defer { lock.unlock() }; return rxAt }

    // ---- on or off (Ble.updateServe) ----

    func want(_ on: Bool) {
        q.async {
            self.wanted = on
            if on, self.pm == nil {
                // Created only now: an iPhone with computers that advertise never makes one.
                self.pm = CBPeripheralManager(delegate: self, queue: self.q, options: Self.options)
                return // peripheralManagerDidUpdateState goes on
            }
            self.advertise()
        }
    }

    // The service there without advertising: a computer paired with this iPhone finds it on the paired link, also when
    // iOS stopped the advertising, and what it writes wakes the app. Costs nothing while nobody asks.
    func hold() {
        q.async {
            guard self.pm == nil else { return }
            self.pm = CBPeripheralManager(delegate: self, queue: self.q, options: Self.options)
        }
    }

    private static let options: [String: Any] = [CBPeripheralManagerOptionShowPowerAlertKey: false, CBPeripheralManagerOptionRestoreIdentifierKey: "td.ble.serve"]

    // iOS ended the app and started it again for a computer's request: the service is still there.
    func peripheralManager(_ pm: CBPeripheralManager, willRestoreState dict: [String: Any]) {
        let all = ((dict[CBPeripheralManagerRestoredStateServicesKey] as? [CBMutableService]) ?? []).first { $0.uuid == Self.phoneService }?.characteristics ?? []
        func find(_ id: CBUUID) -> CBMutableCharacteristic? { all.first { $0.uuid == id } as? CBMutableCharacteristic }
        guard let c = find(Ble.ctrlId), let u = find(Ble.upId), let d = find(Ble.downId) else { return }
        ctrl = c; up = u; down = d
        added = true
    }

    // Bluetooth off for TwinDesk: nothing advertised, every computer let go.
    func stop() {
        q.async {
            self.wanted = false
            self.pm?.stopAdvertising()
            for p in self.peers.values { self.closePipe(p, tell: false) }
            self.peers.removeAll()
            self.notes.removeAll()
            self.publish()
        }
    }

    func has(_ hostId: String) -> Bool { found[hostId] != nil }

    func piped(_ hostId: String) -> Bool {
        q.sync { peers.values.contains { $0.hostId == hostId && $0.sock != nil } }
    }

    private func advertise() {
        guard let pm = pm, pm.state == .poweredOn, added else { return }
        if wanted && !pm.isAdvertising {
            pm.startAdvertising([CBAdvertisementDataServiceUUIDsKey: [Self.phoneService]])
        } else if !wanted && pm.isAdvertising {
            pm.stopAdvertising() // the computers already linked stay
        }
    }

    // ---- the service ----

    func peripheralManagerDidUpdateState(_ pm: CBPeripheralManager) {
        let off = pm.state == .poweredOff || pm.state == .unauthorized || pm.state == .unsupported
        DispatchQueue.main.async { if self.blocked != off { self.blocked = off; self.onChange() } }
        guard pm.state == .poweredOn else {
            for p in peers.values { closePipe(p, tell: false) }
            peers.removeAll()
            notes.removeAll()
            added = false
            publish()
            return
        }
        if added { return advertise() }
        let info = CBMutableCharacteristic(type: Ble.infoId, properties: [.read], value: nil, permissions: [.readable])
        let c = CBMutableCharacteristic(type: Ble.ctrlId, properties: [.write, .notify], value: nil, permissions: [.writeable])
        let u = CBMutableCharacteristic(type: Ble.upId, properties: [.write, .writeWithoutResponse], value: nil, permissions: [.writeable])
        let d = CBMutableCharacteristic(type: Ble.downId, properties: [.notify], value: nil, permissions: [])
        let s = CBMutableService(type: Self.phoneService, primary: true)
        let proof = CBMutableCharacteristic(type: Self.proofId, properties: [.read], value: nil, permissions: [.readEncryptionRequired])
        s.characteristics = [info, c, u, d, proof]
        ctrl = c; up = u; down = d
        pm.removeAllServices()
        pm.add(s)
    }

    func peripheralManager(_ pm: CBPeripheralManager, didAdd service: CBService, error: Error?) {
        if let e = error { NSLog("TwinDesk: Bluetooth (we advertise): %@", e.localizedDescription); return }
        added = true
        advertise()
    }

    func peripheralManagerDidStartAdvertising(_ pm: CBPeripheralManager, error: Error?) {
        if let e = error { NSLog("TwinDesk: advertising over Bluetooth failed: %@", e.localizedDescription) }
        else { NSLog("TwinDesk: advertising over Bluetooth (the computer can't)") }
    }

    private func peer(_ c: CBCentral) -> Peer {
        if let p = peers[c.identifier] { return p }
        let p = Peer(c)
        peers[c.identifier] = p
        return p
    }

    func peripheralManager(_ pm: CBPeripheralManager, didReceiveRead r: CBATTRequest) {
        if r.characteristic.uuid == Self.proofId {
            guard r.offset <= 1 else { return pm.respond(to: r, withResult: .invalidOffset) }
            r.value = Data([1]).subdata(in: r.offset..<1)
            pm.respond(to: r, withResult: .success)
            onProof?()
            return
        }
        guard r.characteristic.uuid == Ble.infoId else { return pm.respond(to: r, withResult: .readNotPermitted) }
        let v = (try? JSONSerialization.data(withJSONObject: hello())) ?? Data()
        guard r.offset <= v.count else { return pm.respond(to: r, withResult: .invalidOffset) }
        r.value = v.subdata(in: r.offset..<v.count)
        pm.respond(to: r, withResult: .success)
    }

    func peripheralManager(_ pm: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
        for r in requests {
            let p = peer(r.central)
            let v = r.value ?? Data()
            switch r.characteristic.uuid {
            case Ble.upId: upBytes(p, v)
            case Ble.ctrlId: onCtrl(p, v)
            default: break
            }
        }
        if let first = requests.first { pm.respond(to: first, withResult: .success) }
    }

    func peripheralManager(_ pm: CBPeripheralManager, central: CBCentral, didSubscribeTo c: CBCharacteristic) {
        _ = peer(central)
    }

    // Its subscription went (it disconnected or let go): that computer is gone.
    func peripheralManager(_ pm: CBPeripheralManager, central: CBCentral, didUnsubscribeFrom c: CBCharacteristic) {
        guard c.uuid == Ble.ctrlId || c.uuid == Ble.downId, let p = peers.removeValue(forKey: central.identifier) else { return }
        closePipe(p, tell: false)
        p.asked?(false)
        p.asked = nil
        notes.removeAll { $0.to.identifier == central.identifier }
        publish()
    }

    // ---- CTRL ----

    private func onCtrl(_ p: Peer, _ v: Data) {
        guard let o = (try? JSONSerialization.jsonObject(with: v)) as? JSON else { return }
        switch o["op"] as? String {
        case "hello":
            let id = o.str("id", max: 64)
            guard !id.isEmpty else { return }
            p.hostId = id
            p.name = o.str("name", max: 100)
            if p.name.isEmpty { p.name = "Computer" }
            NSLog("TwinDesk: %@ linked to us over Bluetooth", p.name)
            publish()
        case "open":
            if let a = p.asked { p.asked = nil; return a(true) } // the answer to our want
            guard !p.hostId.isEmpty else { return note(p, ["op": "closed"]) }
            let id = p.hostId
            listen(p) { [weak self] port in
                guard let self = self else { return }
                guard let port = port else { return self.q.async { self.closePipe(p, tell: true) } }
                DispatchQueue.main.async {
                    if !self.onOpen(id, port) { self.q.async { self.closePipe(p, tell: true) } }
                }
            }
        case "close": closePipe(p, tell: false)
        case "bonded": onBonded?(o.str("k", max: 64)) // the computer paired with this iPhone (Ble.startBond)
        default: break
        }
    }

    private func note(_ p: Peer, _ o: JSON) {
        guard let c = ctrl, let d = try? JSONSerialization.data(withJSONObject: o) else { return }
        notes.append((c, d, p.central, nil, 0))
        flush()
    }

    // ---- our Pair or Connect: a pipe through a computer linked only this way ----

    // A 127.0.0.1 port whose one connection goes to that computer (nil: none linked, or it didn't open).
    func open(_ hostId: String, _ done: @escaping (UInt16?) -> Void) {
        q.async {
            guard let p = self.peers.values.first(where: { $0.hostId == hostId }) else { return DispatchQueue.main.async { done(nil) } }
            self.closePipe(p, tell: false)
            var finished = false
            let finish = { (port: UInt16?) in
                if finished { return }
                finished = true
                DispatchQueue.main.async { done(port) }
            }
            p.asked = { [weak self] ok in
                guard let self = self else { return }
                guard ok else { return finish(nil) }
                self.listen(p) { port in finish(port) }
            }
            self.note(p, ["op": "want"])
            self.q.asyncAfter(deadline: .now() + 15) {
                if p.asked != nil { p.asked = nil; finish(nil) }
            }
        }
    }

    // The session's socket connects here; its bytes go DOWN, UP's come back to it. done: the port (q).
    private func listen(_ p: Peer, _ done: @escaping (UInt16?) -> Void) {
        closePipe(p, tell: false)
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        guard let l = try? NWListener(using: params) else { return done(nil) }
        p.listener = l
        var answered = false
        l.stateUpdateHandler = { st in
            switch st {
            case .ready: if !answered { answered = true; done(l.port?.rawValue) }
            case .failed, .cancelled: if !answered { answered = true; done(nil) }
            default: break
            }
        }
        l.newConnectionHandler = { [weak self] s in
            guard let self = self, p.listener === l else { return s.cancel() }
            l.cancel()
            p.listener = nil
            p.gen += 1
            p.sock = s
            let gen = p.gen
            s.stateUpdateHandler = { [weak self] st in
                switch st {
                case .failed, .cancelled: self?.q.async { if p.gen == gen { self?.closePipe(p, tell: true) } }
                default: break
                }
            }
            s.start(queue: self.q)
            if !p.pending.isEmpty {
                let d = p.pending
                p.pending = Data()
                s.send(content: d, completion: .contentProcessed { _ in })
            }
            self.read(p, s, gen)
        }
        l.start(queue: q)
        q.asyncAfter(deadline: .now() + 15) { if p.listener === l { l.cancel(); p.listener = nil } }
    }

    private func upBytes(_ p: Peer, _ v: Data) {
        lock.lock(); rxAt = Date(); lock.unlock()
        guard let s = p.sock else {
            if p.pending.count < 1 << 20 { p.pending.append(v) }
            return
        }
        s.send(content: v, completion: .contentProcessed { [weak self] e in
            if e != nil { self?.q.async { self?.closePipe(p, tell: true) } }
        })
    }

    // The session's bytes to DOWN, as the link takes them (a few notifications ahead at most).
    private func read(_ p: Peer, _ s: NWConnection, _ gen: Int) {
        guard p.sock === s, p.gen == gen, let d = down, !p.reading else { return }
        if notes.count > 64 { return } // flush reads on once the link took them
        p.reading = true
        s.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, end, err in
            guard let self = self else { return }
            p.reading = false
            guard p.sock === s, p.gen == gen else { return }
            if let data = data, !data.isEmpty {
                let max = Swift.max(20, Swift.min(512, p.central.maximumUpdateValueLength))
                var i = 0
                while i < data.count {
                    let n = Swift.min(max, data.count - i)
                    self.notes.append((d, data.subdata(in: (data.startIndex + i)..<(data.startIndex + i + n)), p.central, p, gen))
                    i += n
                }
                self.flush()
            }
            if end || err != nil { return self.closePipe(p, tell: true) }
            self.read(p, s, gen)
        }
    }

    // Notifications in order; when iOS's queue is full, the rest wait for peripheralManagerIsReady.
    private func flush() {
        guard let pm = pm else { return }
        while let n = notes.first {
            if let peer = n.peer, peer.gen != n.gen { notes.removeFirst(); continue } // that pipe is over
            if !pm.updateValue(n.d, for: n.c, onSubscribedCentrals: [n.to]) { return }
            notes.removeFirst()
        }
        // Drained: the pipes that stopped reading for it read on.
        for p in peers.values { if let s = p.sock { read(p, s, p.gen) } }
    }

    func peripheralManagerIsReady(toUpdateSubscribers pm: CBPeripheralManager) { flush() }

    private func closePipe(_ p: Peer, tell: Bool) {
        p.listener?.cancel()
        p.listener = nil
        p.pending = Data()
        guard let s = p.sock else { return }
        p.sock = nil
        p.gen += 1
        s.cancel()
        NSLog("TwinDesk: Bluetooth pipe (we advertise) closed%@", tell ? "" : " by the computer")
        if tell { note(p, ["op": "closed"]) }
    }

    private func publish() {
        var m: [String: String] = [:]
        for p in peers.values where !p.hostId.isEmpty { m[p.hostId] = p.name }
        DispatchQueue.main.async {
            if self.found != m { self.found = m; self.onChange() }
        }
    }
}
