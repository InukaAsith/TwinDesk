// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Bluetooth LE to a phone that advertises (Android's BleServe.kt): this Mac is the GATT central. It
// finds phones that advertise the TwinDesk phone service, links to one (says hello on CTRL), and opens
// a byte pipe on the link when asked: it writes UP, the phone notifies DOWN. main pipes that to a TCP
// socket (mac/ble-android.js), so the session runs through Bluetooth as over the network: the same
// TLS, pinned certificate and token. The link stays up between pipes.
//
// Commands: blpScan {on}, blpLink {dev, hello (JSON text)}, blpOpen {dev, as}, blpEnd {dev},
// blpSend {dev, data (base64)}, blpDrop {dev}.
// Events: blp.found {dev, info}, blp.linked {dev}, blp.opened {dev}, blp.want {dev}, blp.data {dev, data},
//         blp.sent {dev, bytes}, blp.close {dev, error?} (the pipe, or a link that didn't come up),
//         blp.gone {dev} (the link went away).
import CoreBluetooth
import Foundation

final class BlePhones: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
  static let shared = BlePhones()

  static let serviceId = CBUUID(string: "B7F30006-2C4E-4D1A-9A57-3E8C2F6D0A91")

  private enum Kind {
    case data(Data)
    case ctrl(String, opens: Bool)
  }

  // Bytes and control writes in one queue: a phone takes what follows its open as the new session's,
  // so the open waits for everything the pipe before it sent, and what's left of that pipe never goes.
  private struct Item {
    var kind: Kind
    var gen: Int
  }

  private final class Link {
    let p: CBPeripheral
    var hello = ""
    var info: CBCharacteristic?
    var ctrl: CBCharacteristic?
    var up: CBCharacteristic?
    var down: CBCharacteristic?
    var subscribed = Set<CBUUID>()
    var linked = false
    var items = [Item]()
    var gen = 0
    var waiting = false // a write with a response is out
    var opens = [Bool]() // per ctrl write waiting for its response: was it an open
    var timer: DispatchWorkItem?
    init(_ p: CBPeripheral) { self.p = p }
  }

  private let queue = DispatchQueue(label: "macshare.blp")
  private var cm: CBCentralManager?
  private var wanted = false
  private var known = [UUID: CBPeripheral]()
  private var infos = [UUID: String]()
  private var told = [UUID: Date]()
  private var reading = [UUID: Date]() // connecting to read INFO (or tried lately)
  private var links = [UUID: Link]()
  private let maxMerge = 8192

  // ---- commands ----

  func scan(_ on: Bool) {
    queue.async {
      self.wanted = on
      if on { self.manager() }
      self.apply()
    }
  }

  func link(dev: String, hello: String) {
    queue.async {
      guard let id = UUID(uuidString: dev) else { return }
      let cm = self.manager()
      guard let p = self.known[id] ?? cm.retrievePeripherals(withIdentifiers: [id]).first else {
        return emit(["event": "blp.close", "dev": dev, "error": "not found"])
      }
      self.known[id] = p
      if let old = self.links.removeValue(forKey: id) { old.timer?.cancel() }
      let l = Link(p)
      l.hello = hello
      self.links[id] = l
      p.delegate = self
      let t = DispatchWorkItem { self.fail(id, "timed out") }
      l.timer = t
      self.queue.asyncAfter(deadline: .now() + 20, execute: t)
      if p.state == .connected { p.discoverServices([Self.serviceId]) } else { cm.connect(p) }
    }
  }

  func open(dev: String, as role: String) {
    queue.async {
      guard let id = UUID(uuidString: dev), let l = self.links[id], l.linked else {
        return emit(["event": "blp.close", "dev": dev, "error": "not linked"])
      }
      var o: [String: Any] = ["op": "open"]
      if !role.isEmpty { o["as"] = role }
      self.next(l, o, opens: true)
    }
  }

  func end(dev: String) {
    queue.async {
      guard let id = UUID(uuidString: dev), let l = self.links[id], l.linked else { return }
      self.next(l, ["op": "close"], opens: false)
    }
  }

  func send(dev: String, data: Data) {
    queue.async {
      guard let id = UUID(uuidString: dev), let l = self.links[id] else { return }
      if case .data(var d)? = l.items.last?.kind, l.items.last?.gen == l.gen, d.count < self.maxMerge {
        d.append(data)
        l.items[l.items.count - 1].kind = .data(d)
      } else {
        l.items.append(Item(kind: .data(data), gen: l.gen))
      }
      self.pump(l)
    }
  }

  func drop(dev: String) {
    queue.async {
      guard let id = UUID(uuidString: dev), let l = self.links.removeValue(forKey: id) else { return }
      l.timer?.cancel()
      self.cm?.cancelPeripheralConnection(l.p)
    }
  }

  // ---- scanning ----

  @discardableResult
  private func manager() -> CBCentralManager {
    if let cm = cm { return cm }
    let m = CBCentralManager(delegate: self, queue: queue)
    cm = m
    return m
  }

  private func apply() {
    guard let cm = cm, cm.state == .poweredOn else { return }
    if wanted {
      cm.scanForPeripherals(withServices: [Self.serviceId], options: [CBCentralManagerScanOptionAllowDuplicatesKey: true])
    } else {
      cm.stopScan()
    }
  }

  func centralManagerDidUpdateState(_ c: CBCentralManager) {
    if c.state != .poweredOn {
      for id in Array(links.keys) { fail(id, "Bluetooth is off", gone: true) }
    }
    apply()
  }

  func centralManager(_ c: CBCentralManager, didDiscover p: CBPeripheral, advertisementData: [String: Any], rssi: NSNumber) {
    let id = p.identifier
    known[id] = p
    if let info = infos[id] {
      if let last = told[id], Date().timeIntervalSince(last) < 3 { return }
      told[id] = Date()
      emit(["event": "blp.found", "dev": id.uuidString, "info": info])
      return
    }
    if let started = reading[id], Date().timeIntervalSince(started) < 15 { return }
    reading[id] = Date()
    p.delegate = self
    c.connect(p)
  }

  // ---- the connection ----

  func centralManager(_ c: CBCentralManager, didConnect p: CBPeripheral) {
    p.discoverServices([Self.serviceId])
  }

  func centralManager(_ c: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
    if links[p.identifier] != nil { fail(p.identifier, error?.localizedDescription ?? "couldn't connect") }
  }

  func centralManager(_ c: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
    let id = p.identifier
    guard let l = links.removeValue(forKey: id) else { return }
    l.timer?.cancel()
    emit(["event": l.linked ? "blp.gone" : "blp.close", "dev": id.uuidString])
  }

  func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
    guard let svc = p.services?.first(where: { $0.uuid == Self.serviceId }) else {
      return links[p.identifier] != nil ? fail(p.identifier, "no TwinDesk service") : readDone(p)
    }
    if links[p.identifier] != nil {
      p.discoverCharacteristics([BlePeripheral.infoId, BlePeripheral.ctrlId, BlePeripheral.upId, BlePeripheral.downId], for: svc)
    } else {
      p.discoverCharacteristics([BlePeripheral.infoId], for: svc)
    }
  }

  func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor svc: CBService, error: Error?) {
    let chrs = svc.characteristics ?? []
    let id = p.identifier
    if let l = links[id] {
      l.ctrl = chrs.first { $0.uuid == BlePeripheral.ctrlId }
      l.up = chrs.first { $0.uuid == BlePeripheral.upId }
      l.down = chrs.first { $0.uuid == BlePeripheral.downId }
      guard let ctrl = l.ctrl, let down = l.down, l.up != nil else { return fail(id, "characteristic missing") }
      p.setNotifyValue(true, for: ctrl)
      p.setNotifyValue(true, for: down)
      return
    }
    guard infos[id] == nil, let info = chrs.first(where: { $0.uuid == BlePeripheral.infoId }) else { return readDone(p) }
    p.readValue(for: info)
  }

  func peripheral(_ p: CBPeripheral, didUpdateNotificationStateFor chr: CBCharacteristic, error: Error?) {
    let id = p.identifier
    guard let l = links[id] else { return }
    if let error = error { return fail(id, "subscribe: \(error.localizedDescription)") }
    l.subscribed.insert(chr.uuid)
    guard l.subscribed.count == 2, !l.linked, l.items.isEmpty, let data = helloData(l.hello) else { return }
    l.opens.append(false)
    l.waiting = true
    p.writeValue(data, for: l.ctrl!, type: .withResponse)
  }

  func peripheral(_ p: CBPeripheral, didUpdateValueFor chr: CBCharacteristic, error: Error?) {
    let id = p.identifier
    guard error == nil, let v = chr.value else { return }
    if chr.uuid == BlePeripheral.infoId, links[id]?.linked != true, let text = String(data: v, encoding: .utf8) {
      infos[id] = text
      told[id] = Date()
      emit(["event": "blp.found", "dev": id.uuidString, "info": text])
      if links[id] == nil { readDone(p) }
    } else if chr.uuid == BlePeripheral.downId {
      emit(["event": "blp.data", "dev": id.uuidString, "data": v.base64EncodedString()])
    } else if chr.uuid == BlePeripheral.ctrlId, let o = (try? JSONSerialization.jsonObject(with: v)) as? [String: Any] {
      switch o["op"] as? String {
      case "closed": emit(["event": "blp.close", "dev": id.uuidString])
      case "want": emit(["event": "blp.want", "dev": id.uuidString])
      default: break
      }
    }
  }

  func peripheral(_ p: CBPeripheral, didWriteValueFor chr: CBCharacteristic, error: Error?) {
    let id = p.identifier
    guard let l = links[id] else { return }
    l.waiting = false
    if chr.uuid == BlePeripheral.ctrlId, !l.opens.isEmpty {
      let wasOpen = l.opens.removeFirst()
      if let error = error { return fail(id, "write: \(error.localizedDescription)") }
      if !l.linked {
        l.linked = true
        l.timer?.cancel()
        emit(["event": "blp.linked", "dev": id.uuidString])
      } else if wasOpen {
        emit(["event": "blp.opened", "dev": id.uuidString])
      }
    } else if let error = error {
      return fail(id, "write: \(error.localizedDescription)")
    }
    pump(l)
  }

  func peripheralIsReady(toSendWriteWithoutResponse p: CBPeripheral) {
    if let l = links[p.identifier] { pump(l) }
  }

  // ---- writes ----

  private func helloData(_ text: String) -> Data? {
    var o = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] ?? [:]
    o["op"] = "hello"
    return try? JSONSerialization.data(withJSONObject: o)
  }

  // A pipe starts (open) or ends (close) on the link: what's still queued is the one before's.
  private func next(_ l: Link, _ o: [String: Any], opens: Bool) {
    guard let data = try? JSONSerialization.data(withJSONObject: o), let text = String(data: data, encoding: .utf8) else { return }
    l.gen += 1
    l.items.append(Item(kind: .ctrl(text, opens: opens), gen: l.gen))
    pump(l)
  }

  private func pump(_ l: Link) {
    guard l.linked, !l.waiting, let up = l.up, let ctrl = l.ctrl else { return }
    var sent = 0
    defer { if sent > 0 { emit(["event": "blp.sent", "dev": l.p.identifier.uuidString, "bytes": sent]) } }
    while !l.waiting, let first = l.items.first {
      if first.gen != l.gen { l.items.removeFirst(); continue }
      switch first.kind {
      case .ctrl(let text, let opens):
        l.items.removeFirst()
        l.opens.append(opens)
        l.waiting = true
        l.p.writeValue(Data(text.utf8), for: ctrl, type: .withResponse)
      case .data(let d):
        let plain = up.properties.contains(.writeWithoutResponse)
        if plain && !l.p.canSendWriteWithoutResponse { return } // peripheralIsReady comes back here
        let room = max(20, l.p.maximumWriteValueLength(for: plain ? .withoutResponse : .withResponse))
        let n = min(room, d.count)
        l.p.writeValue(d.prefix(n), for: up, type: plain ? .withoutResponse : .withResponse)
        sent += n
        if !plain { l.waiting = true }
        if n < d.count {
          l.items[0].kind = .data(Data(d.suffix(from: d.startIndex + n)))
        } else {
          l.items.removeFirst()
        }
      }
    }
  }

  // ---- ends ----

  private func fail(_ id: UUID, _ why: String, gone: Bool = false) {
    guard let l = links.removeValue(forKey: id) else { return }
    l.timer?.cancel()
    cm?.cancelPeripheralConnection(l.p)
    log("blp: \(why)")
    emit(gone && l.linked
      ? ["event": "blp.gone", "dev": id.uuidString]
      : ["event": "blp.close", "dev": id.uuidString, "error": why])
  }

  // Read the INFO of one that advertises, and let it go (a link is asked for).
  private func readDone(_ p: CBPeripheral) {
    if links[p.identifier] == nil { cm?.cancelPeripheralConnection(p) }
  }
}
