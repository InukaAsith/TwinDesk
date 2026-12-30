// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock (shared/fullkvm/unlock-host.js, docs/full-kvm.md; android/…/Unlock.kt): Face ID or
// Touch ID on this iPhone or iPad unlocks a computer running TwinDesk's Full KVM service. Off on a new
// install (General › Biometric unlock).
//   - For each computer two Secure Enclave keys made with CryptoKit: one signs (P-256 ECDSA), one opens K
//     for Windows (P-256 key agreement). Both need Face ID or Touch ID now and are gone when the enrolled
//     faces or fingers change (.biometryCurrentSet). Only the Secure Enclave's sealed form is kept here.
//   - One prompt covers both keys (one LAContext). The prompt names the computer as this phone knows it.
//   - Three no's in ten minutes: that computer's requests are refused for ten minutes.
//   - Only the connected computer: no other computer of its mesh (a phone manages nothing there).
import CryptoKit
import Foundation
import LocalAuthentication
import UserNotifications

final class Unlock: Feature {
    struct State { let on, set, locked: Bool; let name, key, off: String }
    struct Pending { let host, id: String; let enroll: Bool; let user, nonce, wrapped, wrap: String }

    private static let prefix = "twindesk-unlock-v1"
    private static let salt = Data("twindesk-unlock-wrap-v1".utf8)
    private(set) var states: [String: State] = [:] // computer id → what it said (main thread)
    private(set) var pending: Pending?
    private(set) var note = ""
    private var said = Set<String>()
    private var hostId = ""
    private var hostName = ""
    private var staged: [String: String] = [:]
    private var refusals: [String: [Date]] = [:]
    private var quiet: [String: Date] = [:]

    var on: Bool {
        get { core.store.flag("unlock", false) }
        set {
            core.store.setFlag("unlock", newValue)
            if !newValue { pending = nil }
            said = []
            hi(hostId)
            core.changed()
        }
    }

    // Face ID or Touch ID set up, and a Secure Enclave.
    var supported: Bool { biometry().ok }
    var kind: String { biometry().face ? "face" : "touch" }

    // Asked of iOS once, then again after TwinDesk was away (Face ID set up in Settings): every ask waits for another
    // process, and pages read this each time they're drawn.
    @Synced private var bio: (ok: Bool, face: Bool)? = nil
    func recheck() { bio = nil }
    private func biometry() -> (ok: Bool, face: Bool) {
        if let b = bio { return b }
        let c = LAContext()
        var e: NSError?
        let can = c.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &e) // first: biometryType is set by it
        let b = (ok: SecureEnclave.isAvailable && can, face: c.biometryType == .faceID)
        bio = b
        return b
    }
    var state: State? { states[hostId] }
    var connected: Bool { !hostId.isEmpty && core.connected } // and no state from it: not TwinDesk Professional there
    var canUnlockHost: Bool {
        guard let s = state, on, s.on, s.set, s.locked, !s.key.isEmpty else { return false }
        return FileManager.default.fileExists(atPath: file(s.key, "sign").path)
    }
    func stateOf(_ id: String) -> State? { states[id] }

    private func keyFor(_ host: String) -> String { UserDefaults.standard.string(forKey: "unlock.host.\(host)") ?? "" }
    private func setKey(_ host: String, _ key: String?) { UserDefaults.standard.set(key, forKey: "unlock.host.\(host)") }

    override func onWelcome(_ host: Computer, _ m: JSON) {
        DispatchQueue.main.async {
            self.hostId = host.id
            self.hostName = host.name
            self.states = [:]
            self.said = []
            self.hi(host.id)
        }
    }

    override func onClosed() {
        DispatchQueue.main.async { self.states = [:]; self.said = []; self.pending = nil; self.core.changed() }
    }

    // To the connected computer only: an iPhone unlocks no other computer of its mesh.
    private func send(_ host: String, _ m: JSON) {
        guard !host.isEmpty, host == hostId else { return }
        _ = core.send(m)
    }

    private func hi(_ host: String) {
        send(host, msg("unlock.hi", ["key": on ? keyFor(host) : ""]))
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        guard t.hasPrefix("unlock.") else { return false }
        DispatchQueue.main.async { self.handle(t, m, self.hostId) }
        return true
    }

    private func shown(_ host: String) -> String {
        if host == hostId, !hostName.isEmpty { return hostName }
        if let d = core.mesh.devices.first(where: { $0.id == host }) { return d.name }
        let n = states[host]?.name ?? ""
        return n.isEmpty ? tr("the computer") : n
    }

    private func handle(_ t: String, _ m: JSON, _ host: String) {
        switch t {
        case "unlock.state":
            let was = states[host]
            let s = State(on: m.bool("on"), set: m.bool("set"), locked: m.bool("locked"), name: m.str("name", max: 64), key: m.str("key", max: 64), off: m.str("off", max: 120))
            states[host] = s
            if s.set, !s.key.isEmpty, !FileManager.default.fileExists(atPath: file(s.key, "sign").path) {
                note = tr("Add this phone again on {name}: its key is gone (a new face or fingerprint?)", ["name": shown(host)])
            }
            if host == hostId, on, s.on, s.set, s.locked, was?.locked != true, !core.inFront {
                notify(tr("{name} is locked", ["name": shown(host)]), tr("Open TwinDesk to unlock it with Face ID or Touch ID"))
            }
        case "unlock.ask":
            let nonce = m.str("nonce", max: 80)
            if !on || keyFor(host).isEmpty { return no(host, nonce, "off") }
            if let q = quiet[host], q > Date() { return no(host, nonce, "busy") }
            if pending != nil { return no(host, nonce, "busy") }
            pending = Pending(host: host, id: nonce, enroll: false, user: m.str("user", max: 64), nonce: nonce, wrapped: m.str("wrapped", max: 1000), wrap: "")
            if core.inFront { prompt() } else { notify(tr("Unlock {name}?", ["name": shown(host)]), tr("Open TwinDesk to confirm with Face ID or Touch ID")) }
        case "unlock.enroll":
            let rid = m.str("rid", max: 40)
            if !on { return send(host, msg("unlock.no", ["rid": rid, "why": tr("Turn on Biometric unlock on this phone first")])) }
            if !supported { return send(host, msg("unlock.no", ["rid": rid, "why": tr("Face ID or Touch ID isn’t set up on this phone")])) }
            if pending != nil { return send(host, msg("unlock.no", ["rid": rid, "why": "Busy"])) }
            pending = Pending(host: host, id: rid, enroll: true, user: m.str("user", max: 64), nonce: m.str("nonce", max: 80), wrapped: "", wrap: m.str("wrap", max: 80))
            if core.inFront { prompt() } else { notify(tr("Add this phone to {name}?", ["name": shown(host)]), tr("Open TwinDesk to confirm with Face ID or Touch ID")) }
        case "unlock.saved":
            let key = m.str("key", max: 64)
            guard !key.isEmpty, staged[host] == key else { break }
            staged[host] = nil
            if m.bool("ok") {
                let old = keyFor(host)
                if !old.isEmpty, old != key { remove(old) }
                setKey(host, key)
                note = tr("{name} can now be unlocked from this phone. Key {fp}", ["name": shown(host), "fp": m.str("fp", max: 24)])
            } else { remove(key) }
        case "unlock.done":
            note = m.bool("ok") ? tr("Unlocked {name}", ["name": shown(host)]) : tr("{name} wasn’t unlocked: {why}", ["name": shown(host), "why": tr(m.str("why", max: 120))])
        case "unlock.end":
            if let p = pending, p.host == host, !p.enroll, p.nonce == m.str("nonce", max: 80) { pending = nil }
        case "unlock.forget":
            let key = m.str("key", max: 64)
            if !key.isEmpty, key == keyFor(host) { remove(key); setKey(host, nil) }
        default:
            break
        }
        core.remote.pushUnlock()
        core.changed()
    }

    private func no(_ host: String, _ nonce: String, _ why: String) {
        send(host, msg("unlock.no", ["nonce": nonce, "why": why]))
    }

    // Unlock (Overview, or the mesh manager for another computer): a nonce comes back (unlock.ask) and the prompt follows.
    func want(_ host: String? = nil) {
        let h = host ?? hostId
        let k = keyFor(h)
        guard on, !k.isEmpty else { return }
        send(h, msg("unlock.want", ["key": k]))
    }

    // The app came to the front: a request that arrived meanwhile asks now.
    func resumed() { if pending != nil { prompt() } }

    private func refused(_ host: String) {
        let now = Date()
        var list = (refusals[host] ?? []).filter { now.timeIntervalSince($0) < 600 }
        list.append(now)
        if list.count >= 3 { quiet[host] = now.addingTimeInterval(600); list = [] }
        refusals[host] = list
    }

    private func decline(_ p: Pending, _ why: String) {
        if pending?.id == p.id { pending = nil }
        if p.enroll { send(p.host, msg("unlock.no", ["rid": p.id, "why": why])) }
        else { refused(p.host); no(p.host, p.nonce, "declined") }
        core.changed()
    }

    // ---- the Secure Enclave ----

    private func dir() throws -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let d = base.appendingPathComponent("unlock", isDirectory: true)
        try FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }

    private func file(_ key: String, _ ext: String) -> URL {
        ((try? dir()) ?? FileManager.default.temporaryDirectory).appendingPathComponent("\(key).\(ext)")
    }

    private func access() throws -> SecAccessControl {
        guard let a = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .biometryCurrentSet], nil) else {
            throw NSError(domain: "unlock", code: 1)
        }
        return a
    }

    private func remove(_ key: String) {
        try? FileManager.default.removeItem(at: file(key, "sign"))
        try? FileManager.default.removeItem(at: file(key, "open"))
    }

    private func aes(_ shared: SharedSecret, _ key: String) -> SymmetricKey {
        shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: Self.salt, sharedInfo: Data(key.utf8), outputByteCount: 32)
    }

    // ---- the prompt ----

    func prompt() {
        guard let p = pending else { return }
        let ctx = LAContext()
        ctx.localizedCancelTitle = tr("Cancel")
        let reason = p.enroll ? tr("Let {name} be unlocked from this phone?", ["name": shown(p.host)]) : tr("Unlock {name}", ["name": shown(p.host)])
        ctx.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) { ok, _ in
            DispatchQueue.main.async {
                guard self.pending?.id == p.id else { return }
                guard ok else { return self.decline(p, tr("Not confirmed on the phone")) }
                DispatchQueue.global(qos: .userInitiated).async { self.finish(p, ctx) }
            }
        }
    }

    private func finish(_ p: Pending, _ ctx: LAContext) {
        let data = Data("\(Self.prefix)\n\(p.user)\n\(p.nonce)".utf8)
        var out: JSON
        do {
            if p.enroll {
                let key = "k" + UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(24).lowercased()
                let sign = try SecureEnclave.P256.Signing.PrivateKey(accessControl: access(), authenticationContext: ctx)
                let open = try SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: access(), authenticationContext: ctx)
                try sign.dataRepresentation.write(to: file(key, "sign"), options: [.atomic, .completeFileProtection])
                try open.dataRepresentation.write(to: file(key, "open"), options: [.atomic, .completeFileProtection])
                out = msg("unlock.key", ["rid": p.id, "key": key, "pub": sign.publicKey.x963Representation.base64EncodedString(),
                                         "sig": try sign.signature(for: data).derRepresentation.base64EncodedString(),
                                         "kind": kind, "name": core.store.deviceName])
                if let k = Data(base64Encoded: p.wrap), k.count == 32 {
                    let eph = P256.KeyAgreement.PrivateKey()
                    let box = try AES.GCM.seal(k, using: aes(try eph.sharedSecretFromKeyAgreement(with: open.publicKey), key))
                    out["wrapped"] = (eph.publicKey.x963Representation + (box.combined ?? Data())).base64EncodedString()
                }
                DispatchQueue.main.async { self.staged[p.host] = key }
            } else {
                let key = keyFor(p.host)
                guard let blob = try? Data(contentsOf: file(key, "sign")) else { throw NSError(domain: "unlock", code: 2) }
                let sign = try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: blob, authenticationContext: ctx)
                out = msg("unlock.sign", ["nonce": p.nonce, "key": key, "sig": try sign.signature(for: data).derRepresentation.base64EncodedString()])
                if !p.wrapped.isEmpty {
                    guard let all = Data(base64Encoded: p.wrapped), all.count > 65 + 28, let ob = try? Data(contentsOf: file(key, "open")) else { throw NSError(domain: "unlock", code: 3) }
                    let open = try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: ob, authenticationContext: ctx)
                    let eph = try P256.KeyAgreement.PublicKey(x963Representation: all.prefix(65))
                    let k = try AES.GCM.open(AES.GCM.SealedBox(combined: all.dropFirst(65)), using: aes(try open.sharedSecretFromKeyAgreement(with: eph), key))
                    out["k"] = k.base64EncodedString()
                }
            }
        } catch {
            DispatchQueue.main.async {
                if p.enroll { self.send(p.host, msg("unlock.no", ["rid": p.id, "why": tr("This phone couldn’t make a key")])) }
                else { self.note = tr("Add this phone again on {name}: its key is gone (a new face or fingerprint?)", ["name": self.shown(p.host)]); self.no(p.host, p.nonce, "gone") }
                if self.pending?.id == p.id { self.pending = nil }
                self.core.changed()
            }
            return
        }
        DispatchQueue.main.async {
            self.send(p.host, out)
            if self.pending?.id == p.id { self.pending = nil }
            self.core.changed()
        }
    }

    private func notify(_ title: String, _ body: String) {
        let c = UNMutableNotificationContent()
        c.title = title
        c.body = body
        c.sound = .default
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "unlock", content: c, trigger: nil))
    }

    func clearNote() { note = ""; core.changed() }
}
