// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Apple services an iPhone exposes to a bonded Mac, read over Bluetooth with no app on the phone:
// ANCS (notifications and incoming calls), AMS (now-playing) and the Battery Service. The Mac is the
// GATT central here — the opposite role to the TwinDesk pipe (BlePeripheral) — so it's a separate,
// opt-in link that only runs while a signal is switched on in General (it can disturb the main one,
// hence off by default). The bytes are not understood here: each notify is forwarded to main as
// ancs.data {uuid, data} and the protocol lives in shared/ancs.js + shared/ancsfeed.js, which decides
// what to write back (ancsWrite {uuid, data}). On macOS a peripheral is named by its CoreBluetooth
// identifier (not a MAC), so `addr` is that UUID string, taken from BlePhones.
//   ancsStart {addr, notif, call, media, battery}, ancsStop, ancsWrite {uuid, data}
//   events: ancs.ready, ancs.closed {why}, ancs.data {uuid, data}
import Foundation
import CoreBluetooth

final class Ancs: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
  static let shared = Ancs()

  static let ancsService = CBUUID(string: "7905F431-B5CE-4E99-A40F-4B1E122D00D0")
  static let notificationSource = CBUUID(string: "9FBF120D-6301-42D9-8C58-25E699A21DBD")
  static let controlPoint = CBUUID(string: "69D1D8F3-45E1-49A8-9821-9BBDFDAAD9D9")
  static let dataSource = CBUUID(string: "22EAC6E9-24D6-4BB5-BE44-B36ACE7C7BFB")
  static let amsService = CBUUID(string: "89D3502B-0F36-433A-8EF4-C502AD55F8DC")
  static let amsRemoteCommand = CBUUID(string: "9B3C81D8-57B1-4A8A-B8DF-0E56F7CA51C2")
  static let amsEntityUpdate = CBUUID(string: "2F7CABCE-808D-411F-9A0C-BB92BA96C102")
  static let batteryService = CBUUID(string: "180F")
  static let batteryLevel = CBUUID(string: "2A19")

  private let queue = DispatchQueue(label: "macshare.ancs")
  private var cm: CBCentralManager?
  private var peripheral: CBPeripheral?
  private var want: (ancs: Bool, ams: Bool, battery: Bool) = (false, false, false)
  private var pendingAddr: UUID? // an exact peripheral to use; nil → find a connected iPhone
  private var running = false // a signal is on and we should hold (or keep trying for) the link
  private var closedTold = false // ancs.closed already said for this waiting spell (don't repeat on each retry)
  private var writable = [String: CBCharacteristic]() // canonical lower-case uuid -> characteristic
  private var pendingServices = 0 // services still discovering characteristics
  private var readyEmitted = false
  private var notifyCount = 0

  // Expand a 16-bit CBUUID to the full Bluetooth base so it matches shared/ancs.js's UUIDs.
  private static func canon(_ u: CBUUID) -> String {
    let s = u.uuidString.lowercased()
    return s.count == 4 ? "0000\(s)-0000-1000-8000-00805f9b34fb" : s
  }

  // ---- commands ----

  func start(addr: String, notif: Bool, call: Bool, media: Bool, battery: Bool) {
    queue.async {
      self.stopLocked("restart")
      self.want = (notif || call, media, battery)
      if !self.want.ancs && !self.want.ams && !self.want.battery { return }
      // Windows/Linux pass a MAC; macOS has no central-role scan for the iPhone, so the address is
      // usually a placeholder. A real CBPeripheral UUID is used when it parses; otherwise we ask the
      // system for an already-connected iPhone that exposes these services (retrieveConnectedPeripherals
      // does not scan, so there's no battery cost), and keep checking while a signal is on.
      self.pendingAddr = UUID(uuidString: addr)
      self.running = true
      self.closedTold = false
      if self.cm == nil { self.cm = CBCentralManager(delegate: self, queue: self.queue) }
      if self.cm?.state == .poweredOn { self.connect() }
    }
  }

  func stop() { queue.async { self.stopLocked("stopped") } }

  func write(uuid: String, data: Data) {
    queue.async {
      guard let c = self.writable[uuid.lowercased()], let p = self.peripheral else { return }
      let type: CBCharacteristicWriteType = c.properties.contains(.write) ? .withResponse : .withoutResponse
      p.writeValue(data, for: c, type: type)
    }
  }

  // ---- internal ----

  private func wantedServices() -> [CBUUID] {
    var s = [CBUUID]()
    if want.ancs { s.append(Self.ancsService) }
    if want.ams { s.append(Self.amsService) }
    if want.battery { s.append(Self.batteryService) }
    return s
  }

  private func connect() {
    guard let cm = cm, running else { return }
    var p: CBPeripheral? = nil
    if let id = pendingAddr { p = cm.retrievePeripherals(withIdentifiers: [id]).first }
    if p == nil { p = cm.retrieveConnectedPeripherals(withServices: wantedServices()).first }
    guard let peer = p else {
      if !closedTold { closedTold = true; emit(["event": "ancs.closed", "why": "no iPhone connected over Bluetooth (pair it with this Mac and keep it connected)"]) }
      retryLater()
      return
    }
    peripheral = peer
    peer.delegate = self
    writable.removeAll()
    readyEmitted = false
    pendingServices = 0
    notifyCount = 0
    if peer.state == .connected { discover() } else { cm.connect(peer) }
  }

  // Check again for a connected iPhone while a signal stays on. retrieveConnectedPeripherals is a local
  // lookup, not a scan, so this keeps no radio busy — it just notices when the iPhone comes back.
  private func retryLater() {
    queue.asyncAfter(deadline: .now() + 6) { if self.running && self.peripheral == nil { self.connect() } }
  }

  private func discover() {
    var services = [CBUUID]()
    if want.ancs { services.append(Self.ancsService) }
    if want.ams { services.append(Self.amsService) }
    if want.battery { services.append(Self.batteryService) }
    if services.isEmpty { stopLocked("nothing requested"); return }
    peripheral?.discoverServices(services)
  }

  private func stopLocked(_ why: String) {
    running = false
    pendingAddr = nil
    if let p = peripheral { if let cm = cm, p.state != .disconnected { cm.cancelPeripheralConnection(p) }; p.delegate = nil }
    peripheral = nil
    writable.removeAll()
    want = (false, false, false)
  }

  // ---- CBCentralManagerDelegate ----

  func centralManagerDidUpdateState(_ c: CBCentralManager) {
    if c.state == .poweredOn, running, peripheral == nil { connect() }
    else if c.state != .poweredOn && peripheral != nil { emit(["event": "ancs.closed", "why": "Bluetooth off"]); peripheral = nil }
  }

  func centralManager(_ c: CBCentralManager, didConnect p: CBPeripheral) {
    if p == peripheral { discover() }
  }

  func centralManager(_ c: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
    if p == peripheral { peripheral = nil; if running { retryLater() } }
  }

  func centralManager(_ c: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
    if p == peripheral {
      emit(["event": "ancs.closed", "why": error?.localizedDescription ?? "disconnected"])
      peripheral = nil
      closedTold = true // already told; retries stay quiet until the next successful link
      if running { retryLater() }
    }
  }

  // ---- CBPeripheralDelegate ----

  func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
    guard p == peripheral, let services = p.services else {
      if p == peripheral { emit(["event": "ancs.closed", "why": error?.localizedDescription ?? "no Apple services"]) }
      return
    }
    pendingServices = services.count
    for svc in services {
      var chars = [CBUUID]()
      if svc.uuid == Self.ancsService { chars = [Self.notificationSource, Self.dataSource, Self.controlPoint] }
      else if svc.uuid == Self.amsService { chars = [Self.amsEntityUpdate, Self.amsRemoteCommand] }
      else if svc.uuid == Self.batteryService { chars = [Self.batteryLevel] }
      p.discoverCharacteristics(chars, for: svc)
    }
  }

  func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor svc: CBService, error: Error?) {
    guard p == peripheral else { return }
    for c in svc.characteristics ?? [] {
      if c.properties.contains(.write) || c.properties.contains(.writeWithoutResponse) {
        writable[Self.canon(c.uuid)] = c
      }
      if c.properties.contains(.notify) {
        p.setNotifyValue(true, for: c)
        notifyCount += 1
      }
    }
    pendingServices -= 1
    if pendingServices <= 0 && !readyEmitted {
      readyEmitted = true
      if notifyCount == 0 { emit(["event": "ancs.closed", "why": "no Apple services found (is the iPhone paired and unlocked?)"]) }
      else { closedTold = false; emit(["event": "ancs.ready"]) }
    }
  }

  func peripheral(_ p: CBPeripheral, didUpdateValueFor c: CBCharacteristic, error: Error?) {
    guard p == peripheral, error == nil, let v = c.value, !v.isEmpty else { return }
    emit(["event": "ancs.data", "uuid": Self.canon(c.uuid), "data": v.base64EncodedString()])
  }
}
