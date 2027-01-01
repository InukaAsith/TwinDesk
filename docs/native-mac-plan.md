# Task: finish the Mac app of TwinDesk 4 (native rewrite), port what is missing and join it all

Repository: `InukaAsith/TwinDesk`. You work on branch **`native-mac`**. You own everything of the Mac until it is finished, including `native/screen/mac`, `native/build-app-mac.sh` and `native-mac-screen`. The main session keeps Windows and Linux on `native-stitch`; don't change that branch, only merge it into yours.

TwinDesk 4 is today's Electron app without Electron and Node.js: the same pages (HTML, CSS, JavaScript) in the system's web view, and everything behind them native. `native/engine/app.cpp` joins the C++ pieces on all three systems. Most of the Mac is written and runs on GitHub's Mac. What is left is listed below, checked in the code on 1 January 2027. Where this text and `docs/native-mac-handoff.md` differ, this is newer, but the code is always right: **before each piece, search whether it is already there** (`git grep`), because several pieces are finished and only not joined.

Work through the steps in order, one at a time. Finish, test, commit and push a step before you begin the next. Go on from step to step without asking. Stop only if you are really blocked.

---

## Rules that always hold

1. **Today's JavaScript is the specification.** `mac/*.js` (one device), `mac/mesh/*.js` (several devices, "Multi-device") and `shared/*.js`. Port one to one: same messages, files, settings, texts, times, limits, order of events, fallbacks. Design nothing again, leave nothing out, add nothing of your own. If the JavaScript has a bug, do as it does and write it under *Found on the way* in `docs/native-progress.md`.
2. **Don't change the JavaScript, and don't change `mac-helper/`** unless nothing else works. The Swift helper stays as it is; today's app uses it too.
3. **Both modes.** The app runs in one of two modes (`several_` in `app.cpp`): one device (`mac/main.js`, class `mac::OneLink`/`MacLink`, `hosts.json`) and several (`mac/mesh/main.js`, `links`, `hosts-mesh.json`). Every feature has to work in both. Most mistakes come from doing only one.
4. **Nothing may hold up the mouse.** Mouse and keys have a thread and a lane of their own (`KvmInput`, `Input`). Main may wait for it, it never waits for main. No disk, osascript, process or big message on it. Files, pictures and osascript go to `Disk` or a program of their own, never on the main loop.
5. **App windows shown on another device use the same screen sharing as a whole screen**, with the same captures and the same fallbacks.
6. **Keep these working whatever you touch:** File Shelf (a native window), Flick with all its animations, wake and sleep.
7. In `app.cpp` keep your lines few and under `#ifdef __APPLE__`. The Mac's own code goes into `native/engine/appmac*.{h,cpp,mm}`. Don't move or tidy the rest of `app.cpp`: the other branch changes it every day.
8. **C++17, `-Wall -Wextra -Werror`.** Tests with `-fsanitize=address,undefined`. Every test has a time limit and takes about a minute at most. Never skip, weaken or switch off a test, or filter a log check, to get green.
9. **Commits** are by inukaasith alone; set the author as rule 2 of *Rules for working side by side* in `docs/native-progress.md` says, before your first commit. No co-author, session or "generated with" lines. No AI tool's name in branches, files, commits or comments.
10. No pull request, no release, no push to `main`, `native`, `native-stitch`. Don't delete any branch. Never force-push.
11. **Nobody has a Mac to try on.** GitHub's Macs are the only ones. Never write that something works when it was only compiled. Say: tried on GitHub's Mac / compared on Linux only / not tried.

### How to work

- Push often. Put `[skip ci]` in the message if the push is only to keep work safe; leave it out when a step is done. Mac minutes are few, so don't push five times to fix five warnings: on Linux, compile what you changed first.
- The pattern for a port: a class with `Hooks` for everything it asks and says, no knowledge of the app; a test that gives the C++ and today's JavaScript the same scripted and random input and compares everything said, saved and sent. Good examples: `native/engine/test/receive.js`, `dragin.js`, `fclip.js`, `screenset.js`. Put new tests into `native/engine/test/run.sh` and, if they need nothing of a Mac, `test/run-mac.sh`.
- App tests: `native/engine/test/app-*.js` start real engines with a stand-in window (`app-window.js`). `app-macpage.js` and `app-macpair.js` are the Mac's. Extend them, and make the others run on the Mac too where that is possible, instead of writing new ones.
- After changing a header, rebuild everything that includes it. An old `.o` gives crashes that look like something else.
- Traps: `Json[0]` is ambiguous, use `.at(0)`; don't loop over `.list()` or `.map()` of a temporary; copy a callback before it may replace itself; an answer of a helper or program can come after the object is gone (`alive_` and `weak_ptr` as the other classes do); don't `std::move(done)` into a lambda and use `done` after; two classes with the same name in namespace `td` link together and crash, so search for the name first.

### Read first, in this order

`docs/native-mac-handoff.md`, `docs/native-mac-screen.md` (on `native-mac-screen`), then in `docs/native-progress.md`: *Rules for working side by side*, *The mouse never waits*, *What "done" means*, *How to test*. Then skim `native/engine/app.cpp`, `filebox.{h,cpp}`, `appmac*.h`.

---

## Step 1. Put the three branches together

At the time of writing: `native-mac` at `4ed7467c`; `native-mac-screen` at `11e3dbe9`, 31 commits ahead of it and none behind; `native-stitch` with new commits that `native-mac` lacks. Fetch first.

1. `git checkout native-mac`, merge `origin/native-mac-screen` (it should go in without conflicts: viewer, package, file paste through Finder).
2. Merge `origin/native-stitch`. Expect conflicts in four files:
   - **`web.h`**: keep native-stitch's `void take(int fd);` (its body is in `web.cpp`), remove the Mac's inline one.
   - **`server.h`**: both are the same function, keep one.
   - **`appnear.cpp`** (`o.set("lan", …)`): the Mac uses its `ports_` (from `networksetup`, `mac::ports()`), the other systems `lantype::here()`.
   - **`app.cpp`**, three places:
     - discovery's options: keep `o.win = kWin, o.mac = kMac, o.reclaim = !several_`, and under it native-stitch's `#ifdef _WIN32` block with `o.gateways`.
     - the state: native-stitch's relay lines for every system; `bleAndroid` under `__APPLE__`; "Engines in use" from the Mac's own `engines(o)` (`mac::engines`) on the Mac and from `enginesView(o)` elsewhere.
     - the main window: the Mac's version (`kMac` for frame, vibrancy, sizes, `preload`, `kArch`, edges), with native-stitch's extra `more` (Full KVM's preload) kept where its version has it, for the other systems.
3. **What merges without a conflict and is still wrong.** Look for: members declared twice (`pulses_`, `FileBox::engines`, the engine's accessor in `fx2.h`); `td::Relay` of `relay.h` is now `HomeRelay`; `td::Packets` of `tetherrelay.h` is now `IpPackets`; Android's `waits(name, answer)` is now `droid().waits(name, a, answer)`; new engine files must be in `native/engine/build-mac.sh`'s list (it takes `*.cpp` but for its exceptions: check that the new Linux-only and Windows-only ones are left out).
4. Build and run on Linux: `native/engine/build-linux.sh`, `native/engine/test/run-mac.sh`, `node native/engine/test/app-pair.js`, `app-several.js`, `app-drag.js`. Linux must not get worse through your merge.
5. Push without `[skip ci]` and read all Mac runs.

Merge `native-stitch` again at least once a day and before you hand over.

## Step 2. Get what is red now green

Newest results, run `53079009746` (*Native Mac*, `4ed7467c`) and `53088617612` (*Mac viewer and package*, `65d6a59c`):

1. **`app-macpair.js`, several devices, "files, both ways at once"**: `y-m.bin`, sent by the Mac that was connected to, never arrives at the one that connected. With one device it passes. Probably goes with step 3; do step 3, then look again.
2. **Same test, several, "let go of, and Connect again"**: after `disconnect` and Connect the guest stays at a pairing code, the host's state is idle with no pairing. Hold `links`, `appmaclink` and the Connect action (`mac::settles`, `mac/connect-plan.js`, `mac/mesh/links.js`, `mac/mesh/autojoin.js`) against today's. It must connect with the saved token, without a code. Fix the cause, don't make the test wait longer.
3. **`run-mac.sh`, `appmacble`**: for a closed port the native code says "The phone didn’t answer", today's says "Nothing answers there. Is “Let computers connect” on?". Linux says it right, GitHub's Mac doesn't: look at how a refused connection comes back on macOS and keep today's two texts apart.
4. **`engine-mac` of the workflow *Native***: `test/mic.cpp` had an unused lambda capture that stopped the build. Fixed on `native-stitch` (`1757484d`); what comes after it in that job hasn't run, so read it again.
5. **`test/app-package-mac.sh`, strict log check**: `[discovery] send to 255.255.255.255 failed: EHOSTUNREACH`, and a plain UDP socket fails there too, so the runner may simply not allow broadcasts. Check what today's `mac/discovery.js` does and logs at that error and do the same. If it logs it too, the test should accept exactly this line only when the script's independent probe fails as well.
6. **The helper falls over when its engine goes** (`NSFileHandleOperationException … Broken pipe` in the same log). Find out whether today's app causes the same at quitting. If the engine closes the pipe sooner than `mac/helper.js` does, put that right in the engine.

*Native iPhone* fails too ("On its screen": the tone, the picture's colours). That is the iPhone app's test, not yours.

## Step 3. Files between a Mac and another computer

The biggest gap. `filebox.cpp` makes Linux's and Windows' `FileDrop` and `DragIn` on every system.

What is there and tested: `FileSend` and `FileSenders` (`drop.h`; `mac/filesend.js`, `mac/mesh/sendset.js`), `Receive` with the Mac's hooks and `Receivers` (`receive.h`; `mac/drop.js`, `mac/mesh/dropset.js`). Nothing in the app uses `FileSend`, `FileSenders` or the Mac's hooks.

1. **Sending.** On the Mac a `Unit`'s `sending` must be a `FileSend`. Change `Unit::sending` to `std::unique_ptr<FileSender>` and let `FileBox::sending()` return `FileSender &`; only the callers that need `prepareDrag`, `begin`, `cancelRelease` (`app.cpp`, `h.begin`, `h.unsent`) ask for a `FileDrop`, and only on Windows and Linux.
   - `opened()` when a session starts, **before** `connected()`.
   - `drag.policy` must reach `FileSend::message` (`FileBox::message` leaves it out today).
   - When our "Drag files across the screen edge" changes: `sendPolicy()` to every device.
   - `Recent (sent)` is one list for all devices.
   - The Mac has no "Send files: off" switch. Don't tell the other side that it has; that broke receiving once (`5eacfa57`).
2. **Receiving.** Fill the Mac's hooks of `Receive`: `point` (a drop at `{x, y}` on the shared screen: `mac/drop.js` `_destination` and `_destAt`, the helper's `windowAt`, Finder's windows by osascript, else the Files folder, and the Desktop when nothing is under it), `dragHold`, `dragPath`, `dragArrived` (step 4), and `asked` (`shared/asked-send.js`: one file taken with Take files off, only from the very connection that was asked).
3. **The page's state.** `FileBox::view()` on the Mac has to be what `sendset.js` and `dropset.js` make: `peerDrag, sending, sendingMore, outBatches, outbox, outboxPeer, sent` and `receiving, receivingMore, inBatches, recent, defaultFolder`. `FileSenders::view` and `Receivers::view` already make them.
4. **Queue, pause, stop, reorder, resume after a break, retry, clear recent**: each button of the Files page, both modes.

Done when: the comparison tests pass; `app-macpair.js` sends a file, a folder with subfolders, a name with accents, an empty file and a 200 MB file both ways in both modes, and one is paused, resumed and cancelled; a Mac engine with `mac` as its system and a Linux engine on the same machine exchange files too.

## Step 4. Files dragged across the screen edge

`mac/dragin.js` has no native code that the app uses; `dragin.cpp` is Windows' and Linux's.

1. New `native/engine/appmacdrag.{h,cpp}` with `mac::DragIn`, a port of all of `mac/dragin.js`: the checks on names and limits (10,000 files, 32 levels, names that differ only in case or accent), a `drag.start` that comes before its `kvm.take` (waits 1.5 s, offers held), `expectHome` (3 s), the private temp tree, `_tryWrite`, the 120 s end, and the order of `file.done`, `drag.end`, `dragWritten`. Moving between disks belongs on `Disk`, not on the main loop.
2. The helper's commands `dragStart`, `dragCancel`, `dragWritten` and events `dragStarted`, `dragEnded`, `dragWrite` go through the crossing's helper (`kvm_->helper`, `h.event` in `app.cpp`; today `h.event` passes everything that begins with `drag` to the other system's `DragIn`).
3. **Going out:** `KvmInput` has already made the drag's id when it crosses (`h.prepare`), while `FileSend::startDrag` makes one of its own. They must be the same: let `startDrag` take the id. After the crossing: look at the files off the mouse's thread, then `startDrag`, and don't send if the pointer came back before.
4. Call what exists and nobody calls: `Kvm`/`MeshKvm` `dragStarted()`, `dragDone(id)`, the hook `forgetDrag`. Set in `app.cpp`'s `known_`: `State::dragSides` (our switch is on and some connected device takes drags, `sendset.js` `anyPeerDrag`), `State::arming`, and each device's `takesDrags` (`peerDragOf`). The moves are held while `arming`.
5. File Shelf's portal: `kvm.portalDrag`, `canPortalDrag`, the helper's `placePortal` and `portalCapabilities`.

Done when: a comparison test like `test/dragin.js` holds `mac::DragIn` against `mac/dragin.js` on random scripts; two engines on the Mac with a stand-in helper drag files across both ways, let go of, Esc, back home with the button down, disconnect in the middle, in both modes.

## Step 5. Copy and paste of files, and Flick into what is open

`native-mac-screen` already asks Swift's `fileSource` for the app in front, asks Finder for its folder, and writes file URLs to the pasteboard. Still open:

1. **Copy:** Finder's selection when nothing was copied, as `mac/fclip.js` does (osascript; refused Automation must give today's behaviour and text).
2. **`pasteKeys()` in `app.cpp` presses Control+V.** The Mac needs Command+V (`MetaLeft`), and today's second look at which app is in front before pressing.
3. **`filebox.cpp`** asks for `frontFolder`, `pasteFiles`, `selectItems`, `clipFiles`. The Mac's helper knows none of these. Give `FileBox::Hooks` the Mac's `front`, `into`, `toClipboard`, `show`, `under` as `mac/drop.js`, `mac/main.js` (about line 663) and `mac/mesh/main.js` do them.
4. **Flick:** files thrown here go into the folder or app in front, or under the pointer, with today's fallbacks.

Done when: a real pasteboard test on GitHub's Mac passes, and the comparison with `fclip.js` covers refused Automation, no Finder window, a mail draft in front, and the app changing between copy and paste.

## Step 6. Desktops (Spaces) and their small pictures

`macspaces.{h,cpp}` (`SpaceSwitch`, `SpaceLook`, `DesktopRefresh`) and `displayshots.{h,cpp}` (`DisplayShots`) are written and tested, but **nothing in the app includes them**. Join them:

- `screen.state`'s `spaces`, `desktops`, `spaceHold`, `input`; answers to `screen.space`, `screen.desktops`, `screen.preview.want`; `screen.preview` out. Models: `mac/main.js` 340 to 420 and 862, `mac/services.js`, `mac/mesh/main.js` about 393 to 460 and 1010, `mac/mesh/services.js` about 96 to 120, `mac/stream.js` about 288 to 310.
- The helper's `spacesLook`, `spacesSwitch`, `spacesCommit`, `spacesAbort`, `displayShot`, `displayShotCancel`. `mac/console-lock.js`: an unknown lock counts as locked; `proximitylock.cpp` already reads the same thing.
- Answers only to the very connection that asked, and nothing while the screen is locked or sharing is off.

## Step 7. What the engine doesn't ask the Mac's helper for, or asks wrongly

Found by comparing both sides. Check each against today's file, then join it or write down why it isn't needed:

| What | Today | In the native app |
|---|---|---|
| `frontWatch` and its event `front` | `mac/main.js` 1294, `mac/mesh/main.js`: ReZume looks only when the app in front changed | Never asked. `ReZume`'s hook `watch` is there, `apprezume.cpp` doesn't set it |
| `deckDragWatch` and `winDrag` | `shared/plugin-services.js` 622 | Never asked |
| `crossAnimPlay` | `shared/crossanim.js` | Never asked; `app.cpp` draws it with `hud_` on the Mac. Check that it looks as today |
| `usbWatch` and `usbAdb` | `shared/usbadb.js`: a phone on the cable is known at once | `UsbAdb::event` and `answered` are there, nobody in the app calls them |
| `notifState` | `mac/notifs.js` 52: whether notifications can be read (Full Disk Access) | Not named anywhere |
| `frontActivity` | Windows' only | Asked in `app.cpp` for the clipboard's hooks: the Mac doesn't know it. Do what `mac/clipboard.js` does |
| `moveTo`, `pen`, `touch` | the Mac has `input` (`mac/input.js`) | `remoteinput.cpp` asks for them for app windows. Use `mac::ViewerInput`'s way |
| `screenStill` | Windows' only: today's Mac app gives Flick no still | `appflick.cpp` sets `w.still` on the Mac too (`#ifndef __linux__`): leave it unset there |
| `icons`, `activeWindow` | Mac: osascript or `appsList` | `decksys.cpp`, `deck.cpp`, `appwindows.cpp`: check that the Mac never gets there |

Then write a small script, used once, that lists every command today's `mac/` and `shared/` ask of the helper and every event they listen to, and look at what the native app doesn't name.

## Step 8. What else is only on the other systems

1. **Your own relay** (`relay.h`, `HomeRelay`; `mac/main.js` 1939 to 1942, `mac/pairing.js` 276): after the merge it has to start, change, stop and be in the welcome on the Mac too, one device only.
2. **The Phone apps page:** `phonemanage.{h,cpp}` and the sub-requests of `phoneApps` come with the merge. Pinning is "Keep in Dock" on the Mac (`PhoneViews.pin` in `mac/phoneview.js`, `mac/dockstub.js`, `appmacdock`), not Start.
3. **Sub-requests inside one channel:** `{do: …}`, `{a: …}`, `{op: …}` in `mac/ui-*.js`, `mac/mesh/ui-*.js`, `shared/ui-*.js` and the preloads. Every channel has something behind it (`app-macpage.js` proves that), but not every `do` was checked. List all of them and check each.
4. **The rest of the mesh settings**, recorded shortcuts, `phoneSound`, `soundOwn` with more than 8 entries, `ports.one`.
5. **The shell, `native/shell/mac`:** operations Linux and Windows have and the Mac lacks: `windows`, `shots`, `image` of a window or screen, and for plugin pages `within`, `root`, `full`, and their stream. Hold `native/shell/linux/{main,window,plugin}.cpp` and `native/shell/windows/{window,plugin}.cpp` against `native/shell/mac/*.mm`, with `docs/native-shell.md`. A plugin's page may reach only its own files and its own plugin's stream. Test as `native/shell/test/main.js` does.
6. **Viewer and toolbar** (`docs/native-mac-screen.md`, *Differences*): waiting texts of the Mac (`screenlook.cpp` has Windows'), the two separators that are always there, corners, colours and timing of the toolbar as in `mac/pcview.html` and `mac/pcview-renderer.js`.
7. **A pen in the viewer:** `native/screen/hands.h` now has `penDown`, `penMove`, `penUp`, `penAway` (today's `shared/viewer-pen.js`, compared in `native/screen/test/pen.js`). Feed them from `NSEvent` in `mac/view.mm`: pressure, tilt, rotation, eraser, side button, proximity; and let the mouse events the system makes of a pen say nothing. Today's Mac viewer does this (`mac/pcview-renderer.js` with `viewer-pen.js`).

## Step 9. Hold whole features against today's files

Most of these run through shared native pieces. Read each today's file to the end, list what it does, and check that the native Mac app does all of it. Fix what it doesn't. Write the result in a table in `docs/native-mac-handoff.md` (file, native counterpart, how it was checked, what wasn't tried).

- App: `main.js`, `ipc.js`, `services.js`, `multi.js`, `store.js`, and `mesh/{main,ipc,services,store}.js`
- Sessions: `control.js`, `link.js`, `peer.js`, `pairsync.js`, `mesh/{session,hub,server,peer,autojoin,layout-sync,links}.js`
- Screen: `stream.js`, `capture.js`, `displays.js`, `input.js`, `pcview*.js`, `viewer-keys.js`, `mesh/{stream,streams,displays}.js`. Extend's virtual display, the added displays 1 to 10, a display that goes while it's shared
- Mouse and keys: `kvm.js`, `mesh/kvm.js`, `gesture-mode.js` (macOS 27: swipes as keys), `emergency-shortcut.js`, dock swipes, desktop edges, the Escape rule
- Sound and calls: `audio.js`, `audio-rtc.js`, `audiohub.js`, `callaudio.js`, `mesh/audioset.js`, and the microphone (`mic`, `Mic::Hooks::ask`: macOS is asked first)
- Phones: `phone.js`, `phone-bridge.js`, `phoneview.js`, `scrcpy.js`, `wired.js`, `vcam.js`, `ble-android.js`, `mesh/{phones,phone-bridge,wired}.js`
- System: `wake.js`, `activity.js`, `finder.js`, `smb.js`, `hud.js`, `notifs.js`, `dockstub.js`, `permission-reset.js`, `proximity-lock.js`, `login.js`, `shared/universalcontrol.js`

Also add tests with two Mac engines and a stand-in helper for: mouse and keys crossing both ways, the clipboard (text, picture, rich text), a crossing while the main thread is stopped for 300 ms, the other side going away with a key held (everything must be let go of), and sleep and wake in the middle of a session.

## Step 10. The package, CI and the handoff

1. `native/build-app-mac.sh` makes the `.app` with shell, engine, screen, sound, helpers and extensions; no Node.js and no Electron in it; same bundle id, entitlements and signing as `mac/build-app.sh`, so that permissions and settings stay. `native/test/app-package-mac.sh` starts it from another folder. Extend that test: every page opens, quitting leaves no process behind, a copied profile of today's app keeps its settings and paired devices.
2. Move the jobs of `native-mac.yml` and `native-mac-screen.yml` into `.github/workflows/tdstream.yml` beside the others and take out the `branches-ignore` for the two Mac branches there. Keep the jobs short and run what is independent at the same time.
3. Merge `origin/native-stitch` once more. Run everything on Linux and on GitHub's Mac. Don't say it's done while a job you own is red.
4. Write `docs/native-mac-handoff.md` new: what works, what was tried where, what wasn't, what's left, and the list of things to try on a real Mac (permissions after an update, Bluetooth, a second screen, the camera extension, dragging across the edge, Finder and Mail pasting, calls, sleep, Universal Control next to it). Bring the Mac's rows in `docs/native-progress.md` up to date.
5. Then tell the owner that `native-mac` is ready to be merged into `native-stitch`. Don't merge it there yourself. Making windows use less memory and the download smaller comes later, not now.

---

## After every step, report in a few plain lines

What works now, which test shows it and where it ran (Linux, or GitHub's Mac with the run's number), what wasn't tried, and what comes next. Short and honest, no percentages without a count behind them.

Resume at the step recorded in native-mac-handoff.md.
