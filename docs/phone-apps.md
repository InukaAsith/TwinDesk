# Phone apps: other profiles, Manage, the tray, and screen shares

## Apps of a work profile and cloned apps

A work profile, Xiaomi's Dual apps (user 999), Samsung's Dual Messenger (95) and Secure Folder (150 and up) and Android's private space are Android users of their own next to user 0. `shared/phoneusers.js` names their apps `com.pkg@10`; a plain `com.pkg` is user 0's, so older pins, Dock icons and saved entries mean what they did.

- **Found** through wireless debugging when the Phone apps page is opened, after the phone's own apps are on it (`shared/phoneapps.js`, `users`): `pm list users`, and only when it names another user `dumpsys user`, then `cmd package query-activities --user N` for each one that's running. A clone space also holds the phone's own apps, so only its third-party packages are listed. Another person's user and guests aren't listed.
- **Names and icons**: the phone's own list (`phone.apps` `profiles`, from Android's LauncherApps, asked for only when an app has no name here), else user 0's app of the same package.
- **Opened** by `shared/appstart.js` with `am start --user N --display D`. scrcpy's own way starts user 0's app, so it's never the fallback here: the window says what's wrong instead.
- A paused or locked profile says so, with a **Check again** button. A profile the phone keeps from adb (`Shell does not have permission`, as Secure Folder often does) says that.

## Managing apps

The app's menu (right-click, a long press, the Menu key or Shift+F10) and **Manage…** are in `shared/ui/ui-papps.js`; everything is run and checked in the main process by `shared/phoneapps.js`.

| Action | adb |
| --- | --- |
| Force stop | `am force-stop --user N pkg` |
| Clear storage | `pm clear --user N pkg` |
| Turn off, Turn on | `pm disable-user`, `pm enable` |
| Uninstall, Keep its data | `pm uninstall [-k] --user N pkg` |
| Remove, Restore (preinstalled) | `shared/sysapps.js` |
| App info on the phone | `am start -a android.settings.APPLICATION_DETAILS_SETTINGS` |

- **Manage this phone's apps** is off, and kept for each phone (`settings.phone.manageApps`, a list of device ids). Without it nothing that changes an app runs. App info only opens a page on the phone and needs no switch.
- What loses something is asked again in the popup and only runs with `sure`.
- **Protected**, always: Android, System UI, Settings, the phone and telephony parts, permission controllers, package installers, WebView, Google Play services, TwinDesk (`KEEP` and `KEEP_LIKE` in `sysapps.js`), and what the phone uses now as its home screen, keyboard, SMS app, phone app and WebView, asked for again before each change. When the phone can't say, nothing is changed.
- Package names are checked against one pattern, users are numbers, and a request made for another phone than the one shown is refused.
- The size is Android's own daily count (`dumpsys diskstats`), for user 0.

## The phone window's tray

The side rail's **Files from the phone** button (the side panel or the title bar on Windows) opens a tray over the bottom of the picture: the 24 latest photos and videos, the 24 newest files in Download, and what the phone sent to this computer. Dragging a tile out is a real file drag (`webContents.startDrag`).

- `shared/phoneout.js` (main) does the same for the Photos and Phone Files pages: an item dragged out of the window, and a video played in Photos. It is loaded with the first of them. `UI.dragOut` (`shared/ui/ui-hub.js`) is its page side. A folder needs a phone whose `hub.state` files says `folders`. `shared/test/phoneout-window.js` runs it in Electron on the real pages.
- `shared/phonetray.js` (main) is loaded the first time a tray opens. Shut, it has no timers or listeners. `shared/phonetray-ui.js` is its page, which names a file by a key and never sees a path.
- It uses Photos' and Phone Files' requests (`media.list`, `media.thumb`, `media.backup`, `fs.list`, `fs.save` with a batch). `PhoneHub.taps` hands it its answers, so the main window's pages don't see them. A file comes as drop `backup`, which the receivers put in the tray's own folder with no window, Recent entry or notification.
- A file is fetched before its drag: on hover up to 5 MB, on a click, or when a drag starts. If it's still held when the file arrives, the drag starts then. **Stop** ends it.
- The copies are in `TwinDesk Tray` in the temp folder, each file in its own folder under a safe name. They go five minutes after the window closes, when TwinDesk quits, and any left by a run that ended badly go a day later.
- A section that can't show anything says what to switch on. In Multi-device the hub serves one phone at a time: the tray of another phone's window says so.
- An iPhone has no Downloads folder, so its tray has photos and what it sent.

## Hide TwinDesk from screen shares

**General › Privacy**, off. `shared/hideshare.js` calls `setContentProtection` on every window there is and, through `browser-window-created`, on every one made later, plugins' windows too. While it's on, what a window asks for itself is only noted: turning it off gives each window back its own, so the switching pop-up and the lock warning stay protected.

- Share screen keeps working and leaves TwinDesk's windows out like any other capture. Move windows can't show a TwinDesk window on another computer while it's on.
- Windows 10 2004 and later leave the window out; older versions show it black. On macOS 15 and later, apps that capture with ScreenCaptureKit can still see it.
- Linux has no such thing, so General says that instead of showing a switch.

## What it costs

Nothing here polls, and nothing runs while its page, popup or tray is shut.

| When | Asked of the phone |
| --- | --- |
| Phone apps opened, a phone with one user | 1 adb call, once for each connection (none before this existed) |
| The same with other users | 2, then 1 for each running work profile and 2 for each clone space; 1 message to the phone's app when a name is missing |
| Opened again, or any state change | nothing |
| Manage… opened, its switch off | 1, and `dumpsys diskstats` once for each connection |
| Manage… opened, its switch on | those, and 5 to 8 for the protected apps, kept for a minute |
| Turned off, System | 4, when first pressed |
| The tray opened | the lists it shows and up to 48 small pictures, let go when it's shut; a 500 ms timer only while a file is on its way |

The page's extra parts are made after its first frame, with one set of listeners for the whole grid. 200 apps are on the screen as soon as they were without them (median 16 ms both ways, measured in Electron).

## Tests

`shared/test/phoneapps.js`, `shared/test/phonetray.js` and `shared/test/hideshare.js` run in Node. `shared/test/papps-window.js` and `hideshare.js` also run in Electron, on the real pages and windows. No phone is needed or touched.
