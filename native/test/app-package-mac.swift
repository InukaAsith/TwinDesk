// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import AppKit
let pid = Int(CommandLine.arguments[1])!
let windows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] ?? []
guard let w = windows.first(where: { item in
    guard item["kCGWindowOwnerPID"] as? Int == pid, item["kCGWindowLayer"] as? Int == 0,
          let bounds = item["kCGWindowBounds"] as? [String: NSNumber] else { return false }
    return (bounds["Width"]?.intValue ?? 0) > 250 && (bounds["Height"]?.intValue ?? 0) > 180
}), let number = w["kCGWindowNumber"] as? Int else { fatalError("No visible app window") }
let shot = Process()
shot.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
shot.arguments = ["-x", "-o", "-l", String(number), CommandLine.arguments[2]]
try shot.run()
shot.waitUntilExit()
guard shot.terminationStatus == 0, let bitmap = NSBitmapImageRep(data: try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[2]))) else {
    fatalError("Could not capture the window")
}
var colors = Set<Int>()
for y in stride(from: 70, to: bitmap.pixelsHigh - 24, by: 3) {
    for x in stride(from: 24, to: bitmap.pixelsWide - 24, by: 3) {
        if let c = bitmap.colorAt(x: x, y: y)?.usingColorSpace(NSColorSpace.deviceRGB) {
            colors.insert(Int(c.redComponent*255)*65536 + Int(c.greenComponent*255)*256 + Int(c.blueComponent*255))
        }
    }
}
precondition(colors.count > 32, "Blank window")
