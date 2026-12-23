# Changelog lines

- Phone apps: right-click an app (or hold it, or press the Menu key) for Open, App info on the phone, Pin to Start or Add to Dock, Manage… and Force stop.
- Phone apps › Manage…: an app's version, size and state, with Force stop, Clear storage, Turn off and on, Uninstall (you can keep its data), and Remove or Restore for apps the phone came with. Off until you turn on "Manage this phone's apps", for each phone. The apps the phone needs can't be changed.
- Phone apps: lists of the apps that are turned off and the ones the phone came with.
- Phone apps: apps of a work profile, Xiaomi's Dual apps and Samsung's Dual Messenger are listed with a badge and open in windows of their own. Pins remember which one it is.
- Phone windows: a tray with the latest photos, the newest downloads and what the phone just sent. Drag one out onto the desktop, a folder or an app.
- General › Privacy: Hide TwinDesk from screen shares (Windows and Mac), off.
- Multi-device on Windows and Linux: a file dropped on one phone's window goes to that phone only.

# Not tested

- No real phone: every adb answer was made up from Android's formats. The profiles on Xiaomi and Samsung, Secure Folder's refusal, `am start --user` on a virtual display, and the manage commands on a real phone need a try.
- The native drag itself (letting go over Explorer, Finder or an app), and the late start of a drag whose file arrives while the button is held. On Wayland and macOS a late start may be refused; the tile is then ready and a second drag works.
- Mac: run only by the Node tests, as nothing here can open its windows. No Swift was changed.
- Linux: its pages ran in Electron on Windows, not on a Linux desktop.
- Android: compiled (standard and full), not run on a phone.
- Hide TwinDesk from screen shares: Electron says every window is protected and gives it back; no capture app was tried.

# To know

- `NEWSTRINGS/phone-apps.txt` has the new texts; they are in English until they're translated.
- Android's `phone.info` caps have `profiles` (asked with `phone.apps.list {profiles: true}`, never sent by itself) and `hub.state` has `files.one`. The tray's downloads need the new Android app, or wireless debugging with an older one.
- `phoneview.js` changes are small: `_tray`, the tray's line in `phoneview:in`, the drop filter, `v.tray.close()` in `closed`, and the app lookups through `phoneusers.js`.
