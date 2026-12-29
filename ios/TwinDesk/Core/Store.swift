// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the iPhone remembers: its identity, the computers it paired with (hosts) and its settings.
// Hosts (with their tokens) live in the Keychain; switches in UserDefaults.
import Foundation
import Security
#if canImport(UIKit)
import UIKit
#endif

// A paired computer this phone connects to (it hosts the session).
struct Computer: Codable, Identifiable, Equatable {
    let id: String
    var name: String
    let os: String
    var address: String
    var port: UInt16
    let fp: String
    let token: String
    var lastSeen: Double
}

final class Store {
    static let shared = Store()
    private let d = UserDefaults.standard
    private let lock = NSLock()

    let deviceId: String

    private init() {
        if let id = d.string(forKey: "deviceId"), Proto.isHex(id, min: 32, max: 32) {
            deviceId = id
        } else {
            deviceId = Proto.randomHex(16)
            d.set(deviceId, forKey: "deviceId")
        }
    }

    // iOS 16 and later tell apps only "iPhone" without a special entitlement, so the person names it
    // once (Settings › Name). Until then: "iPhone" or "iPad".
    var deviceName: String {
        get {
            if let n = d.string(forKey: "deviceName"), !n.trimmingCharacters(in: .whitespaces).isEmpty { return n }
            #if canImport(UIKit)
            return UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone"
            #else
            return "iPhone"
            #endif
        }
        set { d.set(String(newValue.trimmingCharacters(in: .whitespaces).prefix(64)), forKey: "deviceName") }
    }

    var model: String {
        var u = utsname()
        uname(&u)
        return withUnsafeBytes(of: &u.machine) { p in String(cString: p.bindMemory(to: CChar.self).baseAddress!) }
    }

    // The model as Apple sells it ("iPhone 16 Pro" for iPhone17,1: the hardware's numbers run a
    // generation ahead of the names, #448); a model not in the list keeps its identifier.
    var modelName: String { Self.models[model] ?? model }
    static let models: [String: String] = [
        "iPhone12,1": "iPhone 11", "iPhone12,3": "iPhone 11 Pro", "iPhone12,5": "iPhone 11 Pro Max", "iPhone12,8": "iPhone SE (2nd generation)",
        "iPhone13,1": "iPhone 12 mini", "iPhone13,2": "iPhone 12", "iPhone13,3": "iPhone 12 Pro", "iPhone13,4": "iPhone 12 Pro Max",
        "iPhone14,4": "iPhone 13 mini", "iPhone14,5": "iPhone 13", "iPhone14,2": "iPhone 13 Pro", "iPhone14,3": "iPhone 13 Pro Max",
        "iPhone14,6": "iPhone SE (3rd generation)", "iPhone14,7": "iPhone 14", "iPhone14,8": "iPhone 14 Plus",
        "iPhone15,2": "iPhone 14 Pro", "iPhone15,3": "iPhone 14 Pro Max", "iPhone15,4": "iPhone 15", "iPhone15,5": "iPhone 15 Plus",
        "iPhone16,1": "iPhone 15 Pro", "iPhone16,2": "iPhone 15 Pro Max",
        "iPhone17,1": "iPhone 16 Pro", "iPhone17,2": "iPhone 16 Pro Max", "iPhone17,3": "iPhone 16", "iPhone17,4": "iPhone 16 Plus", "iPhone17,5": "iPhone 16e",
        "iPhone18,1": "iPhone 17 Pro", "iPhone18,2": "iPhone 17 Pro Max", "iPhone18,3": "iPhone 17", "iPhone18,4": "iPhone Air",
    ]

    // ---- hosts (Keychain) ----

    private let service = "com.twindesk.ios.hosts"

    // list: "hosts" (computers), or "peerHosts" (phones, Peer.swift), kept apart.
    func hosts(_ list: String = "hosts") -> [Computer] {
        lock.lock(); defer { lock.unlock() }
        return readHosts(list)
    }

    // Kept once read: the Keychain is another process, asked at every redraw otherwise.
    private var kept: [String: [Computer]] = [:] // under lock
    private func readHosts(_ list: String = "hosts") -> [Computer] {
        if let k = kept[list] { return k }
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: list, kSecReturnData as String: true]
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        if status == errSecItemNotFound { kept[list] = []; return [] } // none paired (phones, for most): kept as well. Locked, it's asked again
        guard status == errSecSuccess, let data = out as? Data else { return [] }
        guard let l = try? JSONDecoder().decode([Computer].self, from: data) else { return [] }
        kept[list] = l
        return l
    }

    private func writeHosts(_ list: [Computer], _ account: String = "hosts") {
        guard let data = try? JSONEncoder().encode(list) else { return }
        kept[account] = nil // not written: read again, what the Keychain really has
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: account]
        // After first unlock: the app reconnects in the background while the phone is locked.
        let attrs: [String: Any] = [kSecValueData as String: data, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        var status = SecItemUpdate(q as CFDictionary, attrs as CFDictionary)
        if status == errSecItemNotFound {
            var add = q
            for (k, v) in attrs { add[k] = v }
            status = SecItemAdd(add as CFDictionary, nil)
        }
        if status == errSecSuccess { kept[account] = list }
    }

    func host(_ id: String, _ list: String = "hosts") -> Computer? { hosts(list).first { $0.id == id } }

    func putHost(_ h: Computer, _ list: String = "hosts") {
        lock.lock(); defer { lock.unlock() }
        writeHosts([h] + readHosts(list).filter { $0.id != h.id }, list)
    }

    func forgetHost(_ id: String, _ list: String = "hosts") {
        lock.lock(); defer { lock.unlock() }
        writeHosts(readHosts(list).filter { $0.id != id }, list)
        d.removeObject(forKey: "sync.\(id)")
    }

    // ---- settings ----

    func flag(_ key: String, _ def: Bool) -> Bool { d.object(forKey: key) == nil ? def : d.bool(forKey: key) }
    func setFlag(_ key: String, _ on: Bool) { d.set(on, forKey: key) }
    func string(_ key: String, _ def: String) -> String { d.string(forKey: key) ?? def }
    func setString(_ key: String, _ v: String) { d.set(v, forKey: key) }

    // Two-way switches remembered per pair (pair.sync), as JSON by host id.
    func pairSync(_ hostId: String) -> JSON? { d.dictionary(forKey: "sync.\(hostId)") }
    func setPairSync(_ hostId: String, _ v: JSON) { d.set(v, forKey: "sync.\(hostId)") }

    // The last computer used: reconnected to in the background.
    var lastHostId: String? {
        get { d.string(forKey: "lastHost") }
        set { d.set(newValue, forKey: "lastHost") }
    }
    // Disconnect was pressed here: no computer brings us back by itself until a person connects, here or there. Kept: iOS may
    // end the app meanwhile, and a computer's call over Bluetooth starts it again.
    var left: Bool {
        get { d.bool(forKey: "left") }
        set { d.set(newValue, forKey: "left") }
    }
}
