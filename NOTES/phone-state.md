# Changelog lines

All of these are off until you switch them on; until then everything works as it did.

- Notifications: **Follow the phone's Do Not Disturb**. While the phone is in Do Not Disturb, its notifications go in Recent only, and only calls it lets ring pop up. Each phone has its own state. (Windows, Mac, Linux; needs the new Android app.)
- Android, General > Connections: **When this phone isn't near**, for each computer: *Hold notifications while I'm away* and *Screen and control only while I'm near*. How near: on the same network (no Bluetooth), in the same room, or at the desk. Back near, what's still on the phone goes to Recent without pop-ups.
- General > Security: **Lock when the phone moves away**, by its Bluetooth signal, with the same 15 seconds to cancel.
- Messages: **Back up contacts**, all of the phone's contacts in one vCard file on the computer, now or once a day.

# Not tested

- Nothing here ran on a real phone, or with a real Bluetooth radio. The levels for "In the same room" and "At the desk", the time it takes to notice, and the battery cost are worked out, not measured.
- Mac: the helper's NearBeacon.swift was never compiled here (Swift 5 mode, no API newer than the rest of the helper uses). Whether macOS lets it announce beside BlePeripheral's own advertising is not known.
- Windows: the helper compiles, both builds; the announcement itself was never sent. The helper has to be rebuilt.
- Linux: ble.c ran against a pretend BlueZ on a private D-Bus, not a real adapter.
- The windows and pages were not opened in the app.
- iPhones have none of this.

# Limits

- "Screen and control" says that it doesn't cover browsing the phone's photos and files, or its sound.
- When Android won't let TwinDesk switch wireless debugging off, the computer could still open the screen through it. The phone's card says so.
- Texts that came while away show in Messages after it loads again.
- If the phone's session drops before it was measured as away, only the lock on disconnect applies.
