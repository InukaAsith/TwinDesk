// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What macOS tells an event tap that is turned off, and what happens when the tap answers by turning
// itself off again (Capture.swift handleWheel). Run it alone: swift mac-helper/dev/wheel-tap-off-test.swift
//
// The tap only listens to the wheel, so it needs no permission and can't hold the mouse. Each run ends
// by itself after a second; the count is what matters, one notice is right.
import CoreGraphics
import Foundation

var answersWithOff = false
var tap: CFMachPort?
var notices = 0

let callback: CGEventTapCallBack = { _, type, event, _ in
  if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
    notices += 1
    if answersWithOff, let t = tap { CGEvent.tapEnable(tap: t, enable: false) }
  }
  return Unmanaged.passUnretained(event)
}

func cpuSeconds() -> Double {
  var u = rusage()
  getrusage(RUSAGE_SELF, &u)
  return Double(u.ru_utime.tv_sec + u.ru_stime.tv_sec) + Double(u.ru_utime.tv_usec + u.ru_stime.tv_usec) / 1e6
}

/// Turns a tap off once, as stopCapture does when the pointer comes home, and counts the notices.
func run(answering: Bool) -> Int {
  answersWithOff = answering
  notices = 0
  guard let t = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .listenOnly,
                                  eventsOfInterest: CGEventMask(1) << CGEventType.scrollWheel.rawValue,
                                  callback: callback, userInfo: nil) else {
    print("no tap: run it in a logged-in session")
    exit(2)
  }
  tap = t
  let source = CFMachPortCreateRunLoopSource(nil, t, 0)
  CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
  CGEvent.tapEnable(tap: t, enable: true)
  RunLoop.main.run(until: Date().addingTimeInterval(0.2))
  let cpu = cpuSeconds()
  let start = Date()
  CGEvent.tapEnable(tap: t, enable: false)
  RunLoop.main.run(until: start.addingTimeInterval(1))
  let share = (cpuSeconds() - cpu) / Date().timeIntervalSince(start) * 100
  print(String(format: "%@: %d notices in a second, CPU %.0f%%",
               answering ? "answers by turning it off again" : "leaves it off", notices, share))
  CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes)
  CFMachPortInvalidate(t)
  tap = nil
  return notices
}

print(ProcessInfo.processInfo.operatingSystemVersionString)
let again = run(answering: true)
let once = run(answering: false)
print(once <= 1 ? "ok" : "FAIL: a tap left off is told more than once")
if again <= 1 { print("(this macOS doesn't answer a second tapEnable(false))") }
exit(once <= 1 ? 0 : 1)
