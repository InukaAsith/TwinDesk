# TwinDesk 4: the engine and the window

TwinDesk is C++ on every computer: the engine (`core/engine`) and the window (`core/shell`), with the pages of `mac`, `windows`, `linux` and `shared`.

## Rules

- **Old versions connect.** Pairing, keys, saved devices and the protocol (docs/protocol.md) don't change. What's new
  is a capability in hello/welcome; the other side not having it means today's way.
- **Screens and sound.** TdStream (docs/tdstream.md) only where both sides have it and it comes up; otherwise today's
  streams, by themselves. Every capture (Desktop Duplication, GDI, ScreenCaptureKit, X11, PipeWire; the sound of each
  system) and every fallback has a test of its own.
- **What comes from another device** is read by the Rust parts (core/tdfast, core/tdstream) or by one small strict
  reader, never by code all over the engine.
- **Memory** is owned by objects that free it. The address, leak and undefined-behaviour checkers run on it, and a leak
  of ours fails the build.

- **In the background only the engine runs.** The engine is the main program: connections, input, the tray. The window
  (web view and all) is a program of its own that the engine starts when it's opened and that ends when it's closed,
  not hidden. Nothing in the engine may load the web view or the window toolkit, not even for the tray or a menu.
  Screen, sound, camera and files load when used and are let go after.

## The shell (core/shell)

The engine is the program people start; it opens the shell, which has the windows (the system's web view in each), the tray,
menus, clipboard, notifications and dialogs, and does what the engine says.

    core/shell/build-linux.sh
    core/shell/out/twindesk-shell --app=linux
    core/shell/test/run.sh          the shell's test; ASAN=1 with the checkers

On Linux the windows with a page are in a program of their own, `twindesk-shell-pages` (`linux/pages.cpp`), there while one is open:
linking WebKit alone takes 11 MB, and what a page leaves behind some 20 more. The shell hands on what's asked of a window and what it
says (`Front` in `linux/shell.h`). What was copied on a page keeps it until something else is copied.

On Windows (`core/shell/windows`):

    core\shell\build-windows.cmd              needs Visual Studio; gets WebView2's SDK from NuGet
    core/shell/test/run-windows.sh

On the Mac (`core/shell/mac`: `main.mm` the program and its run loop, `window.mm` a window with its page, `system.mm` the rest):

    core/shell/build-mac.sh                   out/TwinDesk Shell.app, and out/twindesk-shell, a link into it; ASAN=1 with the checkers
    core/shell/out/twindesk-shell --app=mac
    core/shell/test/run-mac.sh

- macOS 12 and later. Below 14, every page but a plugin's shares one store of what pages remember (WebKit has no others there).
- A window has the system's title bar also without a frame, as Electron's: round corners, a shadow, full screen.
- Keys an open viewer takes (`before-input-event`) are held in the shell until the engine has said whether the page and the menus get them.
- What the engine asks goes on while a menu is open or a window is dragged (`Shell::post`): each job lets the next one in first.
- Notifications need a `.app` (the system knows a program by it); run otherwise they say `failed`.
- `safeStorage` uses Electron's own password in the Keychain, so what's saved is readable both ways. macOS asks once whether this program may use it.
