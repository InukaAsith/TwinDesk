// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick's strip (FlickEdge in Drag.swift) with a real file drag: a small window whose view is a file, dragged by posted
// mouse events. Moves the pointer. Run by flick-drag-test.py, beside a helper told `flickSides right`.
//   swiftc flick-drag-test.swift -o drag && ./drag plain|near|throw|back|slow <file>
import AppKit

let what = CommandLine.arguments[1], file = URL(fileURLWithPath: CommandLine.arguments[2])
let screen = CGDisplayBounds(CGMainDisplayID())

final class Source: NSView, NSDraggingSource {
  func draggingSession(_ s: NSDraggingSession, sourceOperationMaskFor c: NSDraggingContext) -> NSDragOperation { .copy }
  func draggingSession(_ s: NSDraggingSession, endedAt p: NSPoint, operation: NSDragOperation) { print("ended \(operation.rawValue)"); fflush(stdout) }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func mouseDown(with e: NSEvent) {
    let i = NSDraggingItem(pasteboardWriter: file as NSURL)
    i.setDraggingFrame(bounds, contents: NSWorkspace.shared.icon(forFile: file.path))
    beginDraggingSession(with: [i], event: e, source: self)
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let size = CGFloat(120), x0 = screen.maxX - 400, y0 = screen.minY + 300
let w = NSWindow(contentRect: NSRect(x: x0 - 60, y: screen.height - y0 - 60, width: size, height: size), styleMask: [.borderless], backing: .buffered, defer: false)
w.level = .floating
w.contentView = Source(frame: NSRect(x: 0, y: 0, width: size, height: size))
w.backgroundColor = .orange
w.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps: true)

var at = CGPoint(x: x0, y: y0)
func post(_ t: CGEventType) { CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: at, mouseButton: .left)?.post(tap: .cghidEventTap) }
func go(_ x: CGFloat, _ y: CGFloat) {
  let from = at
  for i in 1...15 {
    let k = CGFloat(i) / 15
    at = CGPoint(x: from.x + (x - from.x) * k, y: from.y + (y - from.y) * k)
    post(.leftMouseDragged)
    usleep(12000)
  }
}
Thread.detachNewThread {
  sleep(1)
  post(.mouseMoved); usleep(100_000)
  post(.leftMouseDown); usleep(150_000)
  let border = screen.maxX - 1
  go(x0 - 5, y0) // the drag begins
  if what != "plain" { go(x0 - 200, y0) }
  if what == "slow" { go(x0, y0); sleep(2) }
  go(what == "near" ? border - 30 : border, y0 + 40)
  usleep(400_000)
  go(what == "near" ? border - 30 : border, y0 + 80)
  if what == "back" { go(x0, y0) }
  usleep(200_000)
  post(.leftMouseUp)
  sleep(1)
  exit(0)
}
app.run()
