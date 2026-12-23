# Changelog

- Plugins can add pages to the sidebar, cards to TwinDesk's own pages and sections to General, on Windows, Mac and Linux, one-to-one and in Multi-device. After installing, updating, switching or uninstalling one of these, Plugins & Modules says Restart needed, with a Restart button.
- Plugins can ask for more, each shown before you install one: run actions, know what happens (calls, notifications, battery, the app in front…), use your phones, read and change TwinDesk's settings, ask you first, keyboard shortcuts, windows of their own, and buttons and key mapping in a phone's window. What lets another device in, and Calls, Messages, Photos and Files, only you can switch on.
- General: one section at a time. Pressing a section in the list shows only that one; search and links open the right one.
- With no plugin on, TwinDesk does nothing extra: even the check for plugin updates only runs once a plugin is installed.

# Not tested

- Swift isn't compiled here: `mac-helper/Sources/macshare-helper/FrontWatch.swift` and `main.swift` (frontWatch takes `who`).
- Nothing ran on a real Mac or Linux computer, nor with a real phone: messages to phones, phone windows and system events there were checked with stand-ins.
- `windows-helper/src/SysWatch.cs` compiles for both helpers with this PC's compiler; see the report for what of it was run.
- SysWatch.cs was also run on its own here: the media and power words came; no window change happened while it ran, so app.front wasn't seen for real.
