# TwinDesk 4: native

TwinDesk without Electron, and then without Node.js. The pages stay as they are.

## Rules

- **A close rewrite.** Each piece of the engine moves to C++ as it is: the same messages, settings files, names and
  order of events. Nothing is designed again on the way.
- **One piece at a time.** The JavaScript one stays until the C++ one passes the same tests.
- **Old versions connect.** Pairing, keys, saved devices and the protocol (docs/protocol.md) don't change. What's new
  is a capability in hello/welcome; the other side not having it means today's way.
- **Screens and sound.** TdStream (docs/tdstream.md) only where both sides have it and it comes up; otherwise today's
  streams, by themselves. Every capture (Desktop Duplication, GDI, ScreenCaptureKit, X11, PipeWire; the sound of each
  system) and every fallback has a test of its own.
- **What comes from another device** is read by the Rust parts (native/tdfast, native/tdstream) or by one small strict
  reader, never by code all over the engine.
- **Memory** is owned by objects that free it. The address, leak and undefined-behaviour checkers run on it, and a leak
  of ours fails the build.

- **In the background only the engine runs.** The engine is the main program: connections, input, the tray. The window
  (web view and all) is a program of its own that the engine starts when it's opened and that ends when it's closed,
  not hidden. Nothing in the engine may load the web view or the window toolkit, not even for the tray or a menu.
  Screen, sound, camera and files load when used and are let go after.

## The shell (native/shell)

Today the shell is the program people start; it changes places with the engine (above) as the engine moves to C++.
It has the windows (the system's web view in each), the tray, menus, clipboard,
notifications, dialogs. The engine runs beside it and says what to do over three pipes (`engine.h`, `node/wire.js`);
`node/electron.js` answers its `require('electron')`, and `page/bridge.js` is what a preload gets in the page.

    native/shell/build-linux.sh
    native/shell/out/twindesk-shell --app=linux
    native/shell/test/run.sh          the shell's test; ASAN=1 with the checkers

On Linux the windows with a page are in a program of their own, `twindesk-shell-pages` (`linux/pages.cpp`), there while one is open:
linking WebKit alone takes 11 MB, and what a page leaves behind some 20 more. The shell hands on what's asked of a window and what it
says (`Front` in `linux/shell.h`). What was copied on a page keeps it until something else is copied.

On Windows (`native/shell/windows`):

    native\shell\build-windows.cmd              needs Visual Studio; gets WebView2's SDK from NuGet
    native/shell/test/run-windows.sh
    node windows/installer/build.js native       the preview: a folder with today's app, the shell and Node.js

The preview (`preview.json` beside the app) has a name, settings folder and ports of its own (47810, 47811), and leaves the
right-click menus and Send to of an installed TwinDesk alone. Android's is an app of its own too
(`gradlew -Ppreview assembleFullDebug`, `com.twindesk.android.preview`), always signed with `android/preview.keystore`; `shared/androidapp.js`
is what adb calls it. `native/shell/test/preview.ps1` starts it in CI.

Not here yet on Linux: `desktopCapturer` and WebRTC in the pages (WebKitGTK has none: the native viewers replace it),
`protocol.handle` (what plugins stream to their pages), global shortcuts, the tray's click, positions on Wayland, KWallet.
On Windows: `sharedTexture` (the picture goes through the browser's own capture instead), monitors only in
`desktopCapturer`, `protocol.handle`.

On the Mac (`native/shell/mac`: `main.mm` the program and its run loop, `window.mm` a window with its page, `system.mm` the rest):

    native/shell/build-mac.sh                   out/TwinDesk Shell.app, and out/twindesk-shell, a link into it; ASAN=1 with the checkers
    native/shell/out/twindesk-shell --app=mac
    native/shell/test/run-mac.sh
    WS_MODULE=<ws> node native/shell/test/app-mac.js     today's whole Mac app under it, with a stand-in device

- macOS 12 and later. Below 14, every page but a plugin's shares one store of what pages remember (WebKit has no others there).
- A window has the system's title bar also without a frame, as Electron's: round corners, a shadow, full screen.
- Keys an open viewer takes (`before-input-event`) are held in the shell until the engine has said whether the page and the menus get them.
- What the engine asks goes on while a menu is open or a window is dragged (`Shell::post`): each job lets the next one in first.
- Notifications need a `.app` (the system knows a program by it); run otherwise they say `failed`.
- `safeStorage` uses Electron's own password in the Keychain, so what's saved is readable both ways. macOS asks once whether this program may use it.

Not here yet on the Mac: `desktopCapturer` and `getDisplayMedia` in the pages (the native viewers replace it), `protocol.handle`, a plugin's page
inside another window (`WebContentsView`), `setIgnoreMenuShortcuts`, `setJumpList`.
