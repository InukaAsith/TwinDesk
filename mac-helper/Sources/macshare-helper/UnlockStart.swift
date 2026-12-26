// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Starts an unlock attempt at this Mac's own lock screen, after the phone's yes (docs/mac-unlock.md): macOS asks
// TwinDesk's add-on only when someone tries to unlock. It wakes the screen and presses 1 and Return: never the
// password, which TwinDesk doesn't know. Without the add-on's yes that is one wrong password, and the Mac stays locked.
//   unlockWake {}  → {}         the screens on, the password box there
//   unlockPress {} → {pressed}  the keys, only while the screen is locked: looked at again before each one, so that
//                               they never land in an app. pressed false: unlocked meanwhile
// It needs what TwinDesk's keyboard sharing needs, Accessibility.
import ApplicationServices
import Foundation
import IOKit

enum UnlockStart {
  static let keys = [18, 36] // 1, Return

  // As the unlock service looks (mac-helper/unlock/service/System.swift).
  static func locked() -> Bool {
    let root = IORegistryGetRootEntry(kIOMainPortDefault)
    defer { IOObjectRelease(root) }
    let users = IORegistryEntryCreateCFProperty(root, "IOConsoleUsers" as CFString, nil, 0)?.takeRetainedValue() as? [[String: Any]] ?? []
    return users.contains { ($0["kCGSSessionUserIDKey"] as? Int) == Int(getuid()) && $0["kCGSSessionOnConsoleKey"] as? Bool == true && $0["CGSSessionScreenIsLocked"] as? Bool == true }
  }

  // Each key down only while locked; a key that went down always comes up.
  static func press(locked: () -> Bool, key: (Int, Bool) -> Void, pause: () -> Void) -> Bool {
    for k in keys {
      if !locked() { return false }
      key(k, true); pause()
      key(k, false); pause()
    }
    return true
  }
}
