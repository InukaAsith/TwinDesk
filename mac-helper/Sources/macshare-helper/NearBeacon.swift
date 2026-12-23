// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The near beacon (shared/near.js, docs/phone-state.md): a service UUID that changes every few minutes,
// for the phone to measure (macOS advertises no manufacturer data). A manager of its own, with no
// service behind it: what Ble.swift advertises and its links are left alone.
//   bleNear {on, token (32 hex digits)} -> {state: on | btoff | cant}; event ble.near {state} when that changes
import CoreBluetooth
import Foundation

final class NearBeacon: NSObject, CBPeripheralManagerDelegate {
  static let shared = NearBeacon()
  private let queue = DispatchQueue(label: "macshare.near")
  private var pm: CBPeripheralManager?
  private var uuid: CBUUID?
  private var waiting: ((String) -> Void)?

  func set(on: Bool, token: String, done: @escaping (String) -> Void) {
    queue.async {
      self.answer("cant") // one still waiting: replaced
      guard on, let bytes = NearBeacon.hex(token) else {
        self.uuid = nil
        self.pm?.stopAdvertising()
        self.pm = nil
        return done(on ? "cant" : "off")
      }
      let id = CBUUID(data: bytes)
      self.uuid = id
      self.waiting = done
      if self.pm == nil {
        self.pm = CBPeripheralManager(delegate: self, queue: self.queue) // its state comes to the delegate
      } else {
        self.advertise()
      }
      self.queue.asyncAfter(deadline: .now() + 4) { if self.uuid == id { self.answer("cant") } }
    }
  }

  private static func hex(_ s: String) -> Data? {
    guard s.utf8.count == 32 else { return nil }
    var out = Data()
    var i = s.startIndex
    while i < s.endIndex {
      guard let j = s.index(i, offsetBy: 2, limitedBy: s.endIndex) else { return nil }
      guard let b = UInt8(s[i..<j], radix: 16) else { return nil }
      out.append(b)
      i = j
    }
    return out
  }

  // The one that asked, or an event when nobody is waiting.
  private func answer(_ state: String) {
    guard let w = waiting else { return }
    waiting = nil
    w(state)
  }

  private func say(_ state: String) {
    if waiting != nil { answer(state) } else { emit(["event": "ble.near", "state": state]) }
  }

  private func advertise() {
    guard let pm = pm, let id = uuid else { return }
    guard pm.state == .poweredOn else {
      if pm.state != .unknown && pm.state != .resetting { say(pm.state == .poweredOff ? "btoff" : "cant") }
      return
    }
    pm.stopAdvertising()
    pm.startAdvertising([CBAdvertisementDataServiceUUIDsKey: [id]])
  }

  func peripheralManagerDidUpdateState(_ p: CBPeripheralManager) {
    if uuid != nil { advertise() }
  }

  func peripheralManagerDidStartAdvertising(_ p: CBPeripheralManager, error: Error?) {
    if uuid != nil { say(error == nil ? "on" : "cant") }
  }
}
