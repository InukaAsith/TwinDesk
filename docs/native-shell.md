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

Not here yet on Linux: `desktopCapturer` and WebRTC in the pages (WebKitGTK has none: the native viewers replace it),
`protocol.handle` (what plugins stream to their pages), global shortcuts, the tray's click, positions on Wayland, KWallet.
The shells for the Mac (WKWebView) and Windows (WebView2) come next.
