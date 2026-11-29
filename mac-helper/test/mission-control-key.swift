// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// F3 on an Apple keyboard (Mission Control) has a name, so it crosses to the other device instead
// of being swallowed; F3 with Fn stays F3.
import CoreGraphics

@main
struct MissionControlKeyTest {
  static func main() {
    precondition(KeyCodes.code(0xA0) == "MissionControl")
    precondition(KeyCodes.vk("MissionControl") == 0xA0)
    precondition(KeyCodes.code(0x63) == "F3")
    print("mission control key: ok")
  }
}
