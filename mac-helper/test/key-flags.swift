// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// Injected keys carry the flags a Mac keyboard gives them, so Carbon hot keys such as Rectangle's
// ⌃⌥↑ match. Run: swiftc -o /tmp/key-flags Sources/macshare-helper/KeyCodes.swift test/key-flags.swift
import CoreGraphics

@main
struct KeyFlagsTest {
  static func main() {
    for code in ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"] {
      precondition(KeyCodes.keyFlags(KeyCodes.toMac[code]!) == [.maskSecondaryFn, .maskNumericPad], code)
    }
    for code in ["Home", "End", "PageUp", "PageDown", "Delete", "F1", "F12", "F20"] {
      precondition(KeyCodes.keyFlags(KeyCodes.toMac[code]!) == [.maskSecondaryFn], code)
    }
    for code in ["Numpad0", "NumpadEnter", "NumpadAdd"] {
      precondition(KeyCodes.keyFlags(KeyCodes.toMac[code]!) == [.maskNumericPad], code)
    }
    for code in ["KeyA", "Digit1", "Space", "Enter", "Escape", "Tab"] {
      precondition(KeyCodes.keyFlags(KeyCodes.toMac[code]!).isEmpty, code)
    }
    print("key flags: ok")
  }
}
