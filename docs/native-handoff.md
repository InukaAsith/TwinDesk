# TwinDesk 4: handoff

For whoever takes over TwinDesk 4 as the main person or agent. Written 1 January 2027, about 10:30 UTC, at `753475c5` of `native-stitch`.
This replaces the older handoff, which had gone out of date (still there with `git show 753475c5:docs/native-handoff.md`, for the history of each part).

Also read: `docs/native-progress.md` (*Rules for working side by side*, *What "done" means*, *How to test*, *Handover* for each part; its tables of
who does what are old) and, for the Mac, `docs/native-mac-handoff.md` and `docs/native-mac-plan.md` **on branch `native-mac`**, which are newer than the copy here.

## In one minute

TwinDesk 4.0 is today's app (3.6.5) in native code: no Electron, no Node.js. The pages stay the same HTML, CSS and JavaScript in the system's web view.
The engine is C++ (`native/engine`, tied together in `app.cpp`), with Rust for the network's exposed parts (`tdstream`, `tdfast`, `tdvoice`).
`native/shell` is the window program, `native/screen` captures and shows screens and plays sound.

| System | State |
|---|---|
| Windows, normal | Installer built, tested over 3.6.5. **The owner hasn't confirmed yet that it starts on their PC** |
| Windows, Pro (Full KVM) | Installer built, tested over Pro 3.6.5 with its service on. The owner hasn't been given it yet |
| Linux | `.deb`, x64, tested over 3.6.5 on Ubuntu 22.04 and 24.04, Debian 12 and 13 |
| Android | APK with 3.6.5's signature, so it goes over it |
| iPhone, iPad | IPA built. The iPhone simulator's test passes, the iPad's fails |
| Mac | Not ready. Steps 1 to 3 of 10 done, 4 nearly. Somebody else works on it |

Nothing is released. `main` still has today's app; 3.6.6 is finished there and **not released**.

## The files to hand out

Each is an artifact at the bottom of its run's page. GitHub wants a login and keeps them until 1 April 2027 (the iPhone one too).

| File | Run | From |
|---|---|---|
| `TwinDesk-4-Windows-Installer`, `TwinDesk-4-Windows-Pro-Installer`, `TwinDesk-4-Android` | [53119610004](https://github.com/InukaAsith/TwinDesk/actions/runs/53119610004) | `753475c5` |
| `TwinDesk-4-Linux` | [53113796045](https://github.com/InukaAsith/TwinDesk/actions/runs/53113796045) | `9acb51d8` |
| `TwinDesk-4-iPhone` | [53103118500](https://github.com/InukaAsith/TwinDesk/actions/runs/53103118500) | before the crash fix, which isn't in its code |

**Don't hand out** the Windows installer of run 53104784566 (it crashes on Windows 11) or the Linux one of 53105200453 (without the same fix). All are
called 4.0.0, so an old download looks like a new one.

## Do this first

1. **Give the owner the Pro installer** (run 53119610004) and ask whether both the crash is gone and the lock screen works.
   Their PC: Windows 11 Pro, build 26300, several plugins, phones, glass look. It crashed there within a second; GitHub's Windows 11 crashed the same way
   with the old installer and runs the new one.
2. **If it crashes again:** ask for `%APPDATA%\MacShare\logs\TwinDesk.log` and the *Application Error* entries of the Event Viewer. Download the run's `engine-map` and
   `node native/engine/test/where.js` names the function at the fault's offset. The map only fits the installer of the same run.
3. **Red tests**, below.
4. **Merge the Mac** when its agent says it's ready, not before.

## Known problems

**Seen in the installers**
- The log says "Windows refused the Send to shortcut" again and again on GitHub's Windows, one device and several. TwinDesk's entry under right-click > Send to may be missing.
  Not looked into: `native/engine/filemenu.cpp` (`h_.link`), and the shell's answer to it. Whether it happens on a real PC isn't known.
- In the Pro test the login screen's program (`twindesk-machine.exe`) said the certificate's passphrase doesn't open it and made a new certificate. The test hands over the settings folder as it is,
  while the app hands over an unsealed copy (`FullKvm::stage()`), so it is probably the test. **Not proved:** if it happens in real use, paired devices have to pair again for the login screen.
  The test also shows the service refusing `twindesk-machine.exe` as a client; there it runs by hand while a person is signed in, when the service only takes the engine.

**Red on GitHub** (workflow *Native*, run [53113796046](https://github.com/InukaAsith/TwinDesk/actions/runs/53113796046), `9acb51d8`). None explained yet, and whether they are the
test or the app isn't known. The seed is in the log; the tests take it as an argument.

| Job | What |
|---|---|
| `engine` | a memory leak found by LeakSanitizer; `iossign` (seed 793273, scene 35 "late"); "too long a line" and "never up"; sending and receiving files (seed 793281) |
| `engine-windows` | `foldershare.js` (`GET /TOKEN/list?q=1`) and `phonesave.js`, seed 793789; "busy windows" and "busy linux", 2 of 33 |
| `lane-mac` | the mouse's lane while main stands still: 44 ms, slowest 101 ms. May be a busy machine |
| `engine-mac` | cancelled there; red the time before |
| `ipad` (*Native iPhone*, 53103118500) | the picture comes, the test fails at the end; not looked at |

Green there: `app-linux` (the app's own tests), `shell-windows`, `windows`, `linux`, `mac`, `android`, `kvm-real`, both `tdrtc`, all `safe` and `protocol`.

**Never tried on real devices**, only on GitHub's machines or with made-up devices: typing on a real lock or login screen from another device, Bluetooth, a call's sound, a real iPhone,
Wayland on GNOME and KDE, NVIDIA on Linux, two real computers, the plugins Notchie and Flick under the release build. Say so when you report.

**Left out so far:** ARM64 (all systems), TwinDesk Portable, Linux AppImage, Linux Pro, the Microsoft Store (the owner: there is no Store version). Window memory and download size come after the port.
Small: the debugging hook `penSeen` in `native/screen/windows/loop.cpp` can go.

## What changed last

- `5cd60ccd`, `e3341a24`: the 4.0 installers go **over** today's TwinDesk: same app id, folder, settings (`MacShare`), ports 47800/47801, pairings. A file `release` beside
  `resources/app/package.json` tells the engine so (`gRelease` in `app.cpp`); without it, it's "TwinDesk 4 Native" with settings and port 47820 of its own.
- `9acb51d8`: **the Windows 11 crash.** Windows 11's right-click menu asked for a translated text while the app's parts were being made, before the translations were there (`Words` through an empty `appSystem_`).
  `App` now has `words_`, made before any part. Use `words_`, never `appSystem_->words()`.
- `a5a1fcc1`: every installer is also tried on Windows 11's generation, one device and several.
- `753475c5`: Pro for Windows. It takes only Pro's updates, and the service of an installed Pro 3.6.5 goes over to the new engine (`Setup.Native()` in `windows/fullkvm/service/Service.cs`).

## The Mac

Another agent works on branch `native-mac` (last `c5238586`, tested up to `4b11d556`). Don't change these unless the owner gives them to you: `native/screen/mac`, `native/shell/mac`, `native/engine/*mac*`,
`native/build-app-mac.sh`, and the branches `native-mac` and `native-mac-screen`.

- Works on GitHub's Mac: the app and its pages, pairing and connecting again, files both ways in both modes, the viewer, the package.
- Files dragged over the edge (step 4): written, its last run [53115703971](https://github.com/InukaAsith/TwinDesk/actions/runs/53115703971) is red, and a change after it hasn't run.
- Left: 5 copy and paste of files, 6 Spaces, 7 the helper's commands, 8 what only the other systems have, 9 each feature against today's, 10 package, CI, handoff.
- None of it is on `native-stitch`. It is 60 commits, about 7,900 lines, and it has merged `native-stitch` up to `a45f0762`. Nobody has a real Mac to try it on.

## Branches

| Branch | What |
|---|---|
| `native-stitch` | **the work branch.** Push here |
| `native` | 251 commits behind it. Only on the owner's word each time, and with its checks green |
| `main` | today's app. Nothing of 4.0 goes there yet |
| `native-mac`, `native-mac-screen` | the Mac's |
| the other `native-*` | merged parts and old work. Don't delete any without asking |

## What the owner decided

- **Exactly as the app works today**, close to one to one. Improvements already made stay; nothing designed again, nothing left out.
- **Don't change today's JavaScript.** It runs the app people have, and it is what the native code is compared with.
- **Nothing on the main thread may hold up the mouse.** Mouse and keys have a thread and a lane of their own.
- File Shelf (a native window), Flick with all its animations, wake and sleep must keep working.
- App windows shown on another device use the same screen sharing as a whole screen, with the same fallbacks.
- 4.0 ships only without Node.js. Old versions still pair and connect.
- **Commits by inukaasith alone:** no co-author, session or "generated with" lines, no AI tool's name in branches, files or commits.
- No pull request, no release, no push to `main` or `native` unless they ask.
- Go on without asking unless really stuck. Answers short and plain, and say what wasn't tested. They care about time and cost: do what was asked, nothing beside it.

They have one PC, with Windows and Linux on it, an Android tablet, and no Mac.

## Building and testing

    native/engine/build-linux.sh        the engine; native/shell/build-linux.sh the window, native/screen/build-linux.sh the screen
    native/engine/test/run.sh           the engine against today's code (some minutes)
    native/engine/test/app-*.js         the whole app, in Xvfb; most take `several` for several devices

More under *How to test* in `docs/native-progress.md`. Each push that touches `native/` starts:

| Workflow | File | What |
|---|---|---|
| *TwinDesk 4 installers* | `native-release.yml` | Windows, Pro and Android, and their tests, about 45 minutes |
| *TwinDesk 4 for Linux* | `native-release-linux.yml` | the `.deb` and its tests |
| *Native* | `tdstream.yml` | all tests on every system |
| *Native iPhone* | | the IPA and the simulators, when its files change |

Cancel the ones you don't need; `[skip ci]` in the message starts none. The installers' own tests are `native/shell/test/installer.ps1`, `installer-pro.ps1` and `linux/installer/test-release.sh`.

## To start a session on this

> Work on TwinDesk 4 as the main session. Fetch, check out `native-stitch`, read `docs/native-handoff.md` and the rules in `docs/native-progress.md`, and go on from
> *Do this first*. Commit only as inukaasith, with no co-author or session lines. Push only to `native-stitch`.
