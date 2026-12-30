// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock on the Mac (docs/mac-unlock.md): the check itself, as shared/fullkvm/unlock.js does it. The
// same signed message, key file lines, one-time codes and cool-down, so a phone needs nothing new.
// It is a second copy, as Windows' Unlock.cs is, because a root process can't run unlock.js safely here:
// TwinDesk.app and its Node belong to the person who installed them, so any of their programs could change
// what root runs. test/unit.js checks this copy against unlock.js.
// P-256 keys only (phones and Macs); Windows Hello's RSA keys are refused for now.
import CryptoKit
import Foundation
import Security

enum Check {
  static let prefix = "twindesk-unlock-v1"
  static let maxKeys = 10

  static func matches(_ s: String, _ range: ClosedRange<Int>, _ extra: String) -> Bool {
    range.contains(s.utf8.count) && s.utf8.allSatisfy {
      (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || extra.utf8.contains($0)
    }
  }
  static func isKeyId(_ s: String) -> Bool { matches(s, 8...64, "_-") }
  static func isNonce(_ s: String) -> Bool { matches(s, 32...64, "_-") }
  static func isUser(_ s: String) -> Bool { matches(s, 1...64, "._@\\-") }

  static func message(_ user: String, _ nonce: String) -> Data { Data("\(prefix)\n\(user)\n\(nonce)".utf8) }

  // base64 SPKI DER, or a raw 65-byte point (iOS), or nil when it isn't a P-256 key.
  static func publicKey(_ b64: String) -> P256.Signing.PublicKey? {
    guard b64.utf8.count <= 1000, let d = Data(base64Encoded: b64) else { return nil }
    if d.count == 65, d.first == 4 { return try? P256.Signing.PublicKey(x963Representation: d) }
    return try? P256.Signing.PublicKey(derRepresentation: d)
  }

  static func verify(_ pub: String, user: String, nonce: String, sig: String) -> Bool {
    guard isUser(user), isNonce(nonce), sig.utf8.count <= 800, let key = publicKey(pub), let raw = Data(base64Encoded: sig),
          let s = try? P256.Signing.ECDSASignature(derRepresentation: raw) else { return false }
    return key.isValidSignature(s, for: message(user, nonce))
  }

  struct Key { let id: String, kind: String, added: Int, pub: String, name: String }

  // "<id> <kind> <added> <pub> <name…>" per line, as Linux's /etc/twindesk/unlock/<uid>.keys.
  static func parseKeys(_ text: String) -> [Key] {
    var keys: [Key] = []
    for line in text.split(whereSeparator: \.isNewline) {
      let f = line.split(whereSeparator: \.isWhitespace).map(String.init)
      guard f.count >= 4, isKeyId(f[0]), publicKey(f[3]) != nil, !keys.contains(where: { $0.id == f[0] }) else { continue }
      keys.append(Key(id: f[0], kind: f[1], added: Int(f[2]) ?? 0, pub: f[3], name: String(f.dropFirst(4).joined(separator: " ").prefix(64))))
      if keys.count == maxKeys { break }
    }
    return keys
  }
}

// Milliseconds that go on while the Mac sleeps, and that setting the clock doesn't move.
func nowMs() -> Int { Int(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) / 1_000_000) }

// 32 random bytes, in letters that need no quoting.
func oneTimeCode() -> String? {
  var b = [UInt8](repeating: 0, count: 32)
  guard SecRandomCopyBytes(kSecRandomDefault, b.count, &b) == errSecSuccess else { return nil }
  return Data(b).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
}

// One-time codes, each for one person, gone after Times.code or once used.
struct Challenges {
  private var open: [String: (uid: uid_t, until: Int)] = [:]

  mutating func make(_ uid: uid_t) -> String? {
    sweep()
    // A person needs one at a time; more than a few open is a program gone wrong.
    if open.values.filter({ $0.uid == uid }).count >= 8 { return nil }
    guard let n = oneTimeCode() else { return nil }
    open[n] = (uid, nowMs() + Times.code)
    return n
  }

  mutating func owner(_ nonce: String) -> uid_t? { sweep(); return open[nonce]?.uid }
  mutating func take(_ nonce: String) { open[nonce] = nil }
  private mutating func sweep() { let t = nowMs(); open = open.filter { $0.value.until > t } }
}

// failMax wrong answers within Times.fail lock a person's unlocking for Times.fail.
struct Limiter {
  static let failMax = 5
  private var fails: [uid_t: [Int]] = [:]
  private var until: [uid_t: Int] = [:]

  func locked(_ uid: uid_t) -> Bool { (until[uid] ?? Int.min) > nowMs() }
  mutating func fail(_ uid: uid_t) {
    let t = nowMs()
    let list = (fails[uid] ?? []).filter { $0 > t - Times.fail } + [t]
    if list.count >= Limiter.failMax { until[uid] = t + Times.fail; fails[uid] = nil } else { fails[uid] = list }
  }
  mutating func ok(_ uid: uid_t) { fails[uid] = nil }
}
