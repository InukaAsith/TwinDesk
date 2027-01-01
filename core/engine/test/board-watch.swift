// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// For board.js: today's watcher (mac-helper's Pasteboard.swift, compiled beside this), and another program that copies
// what Electron can't: items with a password manager's marks, in steps, TIFF only, files.
import Cocoa

func emit(_ m: [String: Any]) {
  FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: m) + Data([10]))
}
let watch = PasteboardWatch()
DispatchQueue.global().async {
  while let l = readLine() {
    guard let m = try? JSONSerialization.jsonObject(with: Data(l.utf8)) as? [String: Any] else { continue }
    DispatchQueue.main.async {
      let pb = NSPasteboard.general
      switch m["op"] as? String {
      case "watch": watch.set(on: m["on"] as? Bool ?? false)
      case "info": emit(PasteboardWatch.info())
      case "fileSource": // as mac-helper's main.swift
        let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
        return emit(["files": urls.map { $0.path }])
      case "copy":
        pb.clearContents()
        for (type, data) in m["types"] as? [String: String] ?? [:] { pb.setData(Data(base64Encoded: data)!, forType: .init(type)) }
      case "tiff":
        pb.clearContents()
        pb.setData(NSImage(data: Data(base64Encoded: m["png"] as! String)!)!.tiffRepresentation!, forType: .tiff)
      case "image": // as Preview does
        pb.clearContents()
        pb.writeObjects([NSImage(data: Data(base64Encoded: m["png"] as! String)!)!])
      case "files":
        pb.clearContents()
        pb.writeObjects((m["files"] as! [String]).map { URL(fileURLWithPath: $0) as NSURL })
      default: break
      }
      emit(["ok": true])
    }
  }
  exit(0)
}
RunLoop.main.run()
