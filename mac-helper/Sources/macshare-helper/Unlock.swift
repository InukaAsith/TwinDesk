// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock from this Mac (shared/unlock-client.js): Touch ID unlocks another computer of the mesh
// (or the one-to-one partner) when that one allows computers. Per computer it unlocks, two Secure Enclave
// keys made with CryptoKit: one signs (P-256 ECDSA), one opens K for Windows (P-256 key agreement). Both
// need Touch ID now and are gone when the fingerprints change (.biometryCurrentSet). Only the Secure
// Enclave's sealed form is kept (~/Library/Application Support/TwinDesk/unlock/<key>.sign/.open): it opens
// on this Mac's Secure Enclave and nowhere else. One Touch ID prompt covers both keys (one LAContext).
//   touchCan {}                          → {can}
//   touchCreate {key}                    → {pub}         (raw P-256 point, base64)
//   touchWrap {key, k}                   → {wrapped}     (K for this Mac only: no prompt)
//   touchSign {key, data, reason, wrapped?}  → {sig, k?}  (DER; asks Touch ID once)
//   touchDelete {key}
import CryptoKit
import Foundation
import LocalAuthentication

enum TouchUnlock {
  static let queue = DispatchQueue(label: "twindesk.unlock")
  static let keyId = try! NSRegularExpression(pattern: "^[A-Za-z0-9_-]{8,64}$")

  static func dir() throws -> URL {
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    let d = base.appendingPathComponent("TwinDesk/unlock", isDirectory: true)
    try FileManager.default.createDirectory(at: d, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    return d
  }

  static func name(_ msg: [String: Any]) throws -> String {
    let k = (msg["key"] as? String) ?? ""
    guard keyId.firstMatch(in: k, range: NSRange(k.startIndex..., in: k)) != nil else { throw Fail("bad key") }
    return k
  }

  struct Fail: Error { let message: String; init(_ m: String) { message = m } }

  static func access() throws -> SecAccessControl {
    var err: Unmanaged<CFError>?
    guard let a = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .biometryCurrentSet], &err) else {
      throw Fail("no access control")
    }
    return a
  }

  static func can() -> Bool {
    var e: NSError?
    return SecureEnclave.isAvailable && LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &e)
  }

  static let salt = Data("twindesk-unlock-wrap-v1".utf8)

  static func handle(_ cmd: String, _ msg: [String: Any], _ id: Any?) {
    queue.async {
      do {
        switch cmd {
        case "touchCan":
          reply(id, ["can": can()])
        case "touchCreate":
          let k = try name(msg)
          guard can() else { throw Fail("Touch ID isn’t set up on this Mac") }
          let sign = try SecureEnclave.P256.Signing.PrivateKey(accessControl: access())
          let open = try SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: access())
          let d = try dir()
          try sign.dataRepresentation.write(to: d.appendingPathComponent(k + ".sign"), options: [.atomic, .completeFileProtection])
          try open.dataRepresentation.write(to: d.appendingPathComponent(k + ".open"), options: [.atomic, .completeFileProtection])
          reply(id, ["pub": sign.publicKey.x963Representation.base64EncodedString()])
        case "touchWrap":
          let k = try name(msg)
          guard let plain = Data(base64Encoded: (msg["k"] as? String) ?? ""), plain.count == 32 else { throw Fail("bad k") }
          let blob = try Data(contentsOf: dir().appendingPathComponent(k + ".open"))
          // The public half only: no prompt. An ephemeral key and ours give the AES key.
          let ours = try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: blob).publicKey
          let eph = P256.KeyAgreement.PrivateKey()
          let shared = try eph.sharedSecretFromKeyAgreement(with: ours)
          let aes = shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: salt, sharedInfo: Data(k.utf8), outputByteCount: 32)
          let box = try AES.GCM.seal(plain, using: aes)
          guard let combined = box.combined else { throw Fail("seal") }
          reply(id, ["wrapped": (eph.publicKey.x963Representation + combined).base64EncodedString()])
        case "touchSign":
          let k = try name(msg)
          guard let data = Data(base64Encoded: (msg["data"] as? String) ?? "") else { throw Fail("bad data") }
          let d = try dir()
          guard let signBlob = try? Data(contentsOf: d.appendingPathComponent(k + ".sign")) else { throw Fail("gone") }
          let ctx = LAContext()
          ctx.localizedCancelTitle = "Cancel"
          let reason = ((msg["reason"] as? String) ?? "").isEmpty ? "unlock another computer" : (msg["reason"] as! String)
          let sem = DispatchSemaphore(value: 0)
          var authErr: Error?
          ctx.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) { ok, e in
            if !ok { authErr = e ?? Fail("cancelled") }
            sem.signal()
          }
          sem.wait()
          if let e = authErr {
            let code = (e as? LAError)?.code
            throw Fail(code == .userCancel || code == .appCancel || code == .systemCancel ? "cancelled" : (code == .biometryLockout ? "Touch ID is locked for now" : "gone"))
          }
          let sign: SecureEnclave.P256.Signing.PrivateKey
          do { sign = try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: signBlob, authenticationContext: ctx) }
          catch { throw Fail("gone") } // a new fingerprint: the key is no more
          var out: [String: Any] = ["sig": try sign.signature(for: data).derRepresentation.base64EncodedString()]
          if let w = msg["wrapped"] as? String, !w.isEmpty {
            guard let all = Data(base64Encoded: w), all.count > 65 + 28,
                  let openBlob = try? Data(contentsOf: d.appendingPathComponent(k + ".open")) else { throw Fail("bad wrapped") }
            let open = try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: openBlob, authenticationContext: ctx)
            let eph = try P256.KeyAgreement.PublicKey(x963Representation: all.prefix(65))
            let shared = try open.sharedSecretFromKeyAgreement(with: eph)
            let aes = shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: salt, sharedInfo: Data(k.utf8), outputByteCount: 32)
            let plain = try AES.GCM.open(AES.GCM.SealedBox(combined: all.dropFirst(65)), using: aes)
            out["k"] = plain.base64EncodedString()
          }
          reply(id, out)
        case "touchDelete":
          let k = try name(msg)
          let d = try dir()
          try? FileManager.default.removeItem(at: d.appendingPathComponent(k + ".sign"))
          try? FileManager.default.removeItem(at: d.appendingPathComponent(k + ".open"))
          reply(id, [:])
        default:
          replyError(id, "unknown")
        }
      } catch let f as Fail {
        replyError(id, f.message)
      } catch {
        replyError(id, error.localizedDescription)
      }
    }
  }
}
