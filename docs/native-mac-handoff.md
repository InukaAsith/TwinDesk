# Mac builds: start here · 1 January 2027, step 6

**The newest notes are at the top; the sections under the line are older.** Updated with every step. Order of work: [the plan](native-mac-plan.md), who does what: [the split](native-mac-split.md).

## Main's work is handed over (1 January 2027, about 12:20 UTC)

Whoever reads this is main now: you own `native-mac`, the merging and step 10. The former main has stopped. Everything of its own is pushed, nothing waits elsewhere.

**Where it stands**
- *Native Mac* was green at `30c7a607`. [Run 53136942031](https://github.com/InukaAsith/TwinDesk/actions/runs/53136942031) tries `6de18dc0`, with all later fixes; it was queued. A push without `[skip ci]` to `native-mac` cancels it.
- Main's part of step 9 is done (tables below). Nobody has tried anything on a real Mac.
- Neither helper's branch is marked ready. Their newest *Native Mac* runs, on `cbf32318` (files) and `ef00cae6` (window), hadn't finished. The files run before those failed two tests (*no folder set: into Downloads*, *a helper that crashed is asked again*); `4d19b7b7` was made for both.

**What's left, in this order**
1. Read run 53136942031's `app-mac`; put right what's red. Logs: `gh api repos/inukaasith/twindesk/actions/jobs/<id>/logs`.
2. Merge `origin/native-mac-files` once it is ready and green. On trial against `6de18dc0` only `native/engine/app.cpp` conflicts, in two places; **keep both sides** each time: `still();` beside the `macCross_` lines, and `std::string at_;` beside `macCross_` and `universal_`.
3. Merge `origin/native-mac-window` likewise. On trial against `6de18dc0`, without the files branch in it, nothing conflicts.
4. On Linux after the merges: `run-mac.sh`, the full `build-linux.sh` and the app tests under Xvfb. The last two were **not** run since main's step 6 and 9 changes, only syntax checks with warnings as errors. Then a push without `[skip ci]`.
5. Step 10 of [the plan](native-mac-plan.md): package test, the Mac jobs into `tdstream.yml`, `origin/native-stitch` merged once more, this file written new, the Mac's rows in `native-progress.md`.
6. Tell the owner that `native-mac` is ready. Don't merge it into `native-stitch` yourself.

**Also open, not the Mac's** (`native-stitch`, `3f5bad8d`)
- The [Windows installer run 53134004301](https://github.com/InukaAsith/TwinDesk/actions/runs/53134004301) is red: `windows-helper/test/edge-drag.js`, *right: there before the drag began*, with one device and with several. Files are caught and cross, but *let go* stays 0. Its other ten cases pass. Cause not looked into. The Windows installer of that run can't be taken as good.
- *Native* 53134004255 still had `engine-windows` and the Mac jobs to go. Reds of older runs, not checked again: the pen test on Windows, `picture.cpp` (protocol on macOS), `window-mac.mm` line 51, LeakSanitizer at `fetch_curl.cpp:138`, `lane-mac` at 44 ms, the `ipad` test, `engine-mac`.

**The owner's rules:** commits by inukaasith (inukaasith7@gmail.com) alone, no co-author or "generated with" lines, no AI tool's name anywhere, no `claude/` branches, no PR or release, never force-push, don't delete branches, no test skipped or weakened. This handoff is updated with every step. Answers to the owner short and plain, with what wasn't tested.

---

| Step | State |
|---|---|
| 1–4 | Done, *Native Mac* green at `d6c6d3f0` |
| 5, 7, 9's sound, phones, system | On `native-mac-files` (not marked ready yet). Its notes: the top of that branch's own `docs/native-mac-handoff.md` |
| 8, 9's two-Mac tests | On `native-mac-window` (not marked ready yet, *Native Mac* green at `b33f57b3`) |
| 6 Spaces | **Written and joined** (`appmacspaces.{h,cpp}`), tried with a made-up helper (`test/appmacspaces.cpp`, in `run-mac.sh`); builds on GitHub's Mac, green at `30c7a607`. See *Step 6* |
| 9's settings, sessions, screen, mouse | Done, see the tables below |
| 10 package, CI | Open, yours |

**Merged:** `native-stitch` through `3f5bad8d`: TdStream or WebRTC chosen on Share and Receive screen, H.264 or H.265 really used, a text field's keyboard on a phone. The Mac's own pages and settings have
them since `6d8c1121` (`sharing.webrtc`, `receive.webrtc`). `textfield_mac.mm` has never been built on a Mac: look there first if *Native Mac* on `6d8c1121` is red.

**Step 6, what it does.** Who watches this Mac gets `spaces`, `desktops`, `spaceHold`, `input` in `screen.state`, and with one device the displays to pick from; `screen.space`, `screen.desktops` and
`screen.preview.want` are answered on the connection that asked; a display picked there (`screen.ctl` `displayId`) is shown and kept as today; no pictures behind the lock. `PcScreen::seen()` says what a viewer
is shown, `Hooks::state` adds to `screen.state`. Not tried: the helper's real answers, a phone's *Displays & desktops* sheet, a real second display.

**Step 9, main's part** (the helpers have tables of their own for theirs)

| Today | Native | How it was checked | Not tried |
|---|---|---|---|
| `ipc.js`, `mesh/ipc.js` | `appmacpage.cpp` `asked()`, `app.cpp` | Read line by line, both files. Put right: a viewer hears `stream.input` when *Receive input* changes and when it connects; a display picked while Extend is on is the one shown, and the page says so (`custom`); *Full Disk Access* shows TwinDesk in Finder; a woken computer is called again after 8 s. Mapping tested in `test/appmacpage.cpp` | On a Mac. A picked display that's unplugged while Extend is on: today goes to the virtual one, native to the main one |
| `displays.js`, `stream.js`, `input.js` and the mesh's | `appmacpage.cpp` `VirtualDisplay`, `ExtraDisplays`, `ViewerInput`, `pcscreen.cpp`, `screens.cpp`, `app.cpp` | Read line by line. Put right: *Receive input* off, or our pointer away, really stops a viewer's mouse and keys; what it held is let go of when its window loses the focus; a Mac without any screen shares the virtual one (`App::headless`, three tries); Extend takes the size of a computer's viewer in full screen. `test/appmacpage.cpp` has the size | On a Mac: all of it, a Mac without a screen above all. Today also leaves out displays that macOS lists but can't capture (`uncapturable`): native doesn't |
| `pcview.js`, `viewer-keys.js` | `native/screen/mac/view.mm`, `hands.h`, `screens.cpp` | Put right: *Open full screen* and *Control it* on Receive screen work, also while the window is open; each key tells which modifiers are really down, so a Shift whose release macOS kept doesn't stay down over there | On a Mac: all of it. `pcview-renderer.js` is step 4 (the window branch) |
| `gesture-mode.js`, `emergency-shortcut.js`, `kvm.js` and the mesh's | `app.cpp` `crossing()` and `held()`, `kvmparts.cpp`, `kvm.cpp`, `meshkvm.cpp` | The rules were there and are tried against today's files by `test/kvm.js` and `kvm1.js`. What was missing was the app's side: Mission Control, the launcher and the macOS 27 way for a trackpad's gestures; the edge doesn't cross while the other computer's screen or app window has the keys (`App::held`; with one device a phone's window holds its side too) | On a Mac: the gestures, on macOS 26 and 27, and the edge with a window in front |
| `main.js` and `mesh/main.js`: the window, the Dock, the menus, the look | `app.cpp`, `appsystem.cpp` `bar()`, `tray.cpp` `menuBar()`, `roled()` | The menu bar was written and never shown: without it ⌘C, ⌘V and ⌘Q do nothing in our window. Now it is, with the tray's own items. The Simple style's see-through background follows a change at once. Universal Control's note is in `native-mac-files` already. `test/tray.js` has the menus | On a Mac: the menu bar, its shortcuts, the look. Of `main.js` the rest is unread: from *previewShots* on (line 860) |
| All commands of the Mac's helper, all message types, all a page may ask (searched for by name, not read) | `native/engine` with both helper branches | Of 114 helper commands, 312 message types and 227 words of the Mac's preloads, none is missing but: Finder's *Send with TwinDesk* with several devices now asks which ones, as today (`sysWatch` and `deckDragWatch` are in `plugnode/app.h`) | On a Mac: Finder's menu. A name being there doesn't say it does the same |

**Sessions and `main.js`, held against the native app on 1 January 2027:**

| Today | Native | How it was checked | Put right |
|---|---|---|---|
| `link.js`, `mesh/links.js`, `mesh/link.js` | `maclink`, `link`, `links` | Compared: `maclink.js`, `links.js`, seed 11, the same | |
| `mesh/server.js`, `mesh/session.js` | `meshserver` | Compared with the Mac's file: `meshserver.js <test> mac 11`, the same | |
| `pairsync.js` | `pairsync` | Compared, the Mac's too: 900 scripts, the same | |
| `mesh/layout-sync.js` | `layoutsync` | Compared: 90 meshes, the same | |
| `mesh/hub.js`, `mesh/autojoin.js` | `hub` | Compared for the first time with the Mac's own files: `hub.js <test> - 11 mac`, 16 mixes, two seeds, the same | **With several devices a Mac's app windows could never reach a PC or phone**: every `app.…` message to one that isn't a Mac was dropped, which is right only for a PC. Also: a paired device reached through another says *via …*, and a forgotten one doesn't come back as one |
| `kvm.js`, `mesh/kvm.js` | `kvm`, `meshkvm` | Compared: 90 scenes with one device, 90 with several, the same | |
| `main.js`, `mesh/main.js`: what joins them (who may connect, Bluetooth, Wi-Fi links, TwinDesk Web, popups, notes, the menu bar's percentages) | `app.cpp`, `appnear`, `appweb`, `appprogress` | Read line by line | Three things that were missing: a permission switched on in System Settings shows within 3 s without a click on the window, a new network address shows by itself, and a moved window's copy shows this Mac's pointer while it is used from the other computer |

The comparisons ran on Linux. *Native Mac* was green at `30c7a607` ([run 53134063647](https://github.com/InukaAsith/TwinDesk/actions/runs/53134063647), 1 January): the app builds there with step 6, and its page, pairing and dragging tests pass. What came after it, this table's fixes included, was started by hand as its own run; look at the newest *Native Mac* on `native-mac`.

**Step 9 is done on main's side.** What's left of it is in the helpers' branches.

**Checking the app's Mac half on Linux:** copy `native/engine/*.{h,cpp}` to a scratch folder, write `TD_MAC` for `__APPLE__` there, make an empty `xlocale.h` that includes `locale.h`, and
`g++ -std=c++17 -fsyntax-only -DTD_MAC -U__linux__ app.cpp`. It finds what would otherwise wait an hour for a Mac.

**How to go on**
1. `git fetch`, be on `native-mac`, commit as inukaasith without trailers, push only `native-mac`. A push cancels the branch's running CI; `[skip ci]` in the message starts none.
2. Merge a helper's branch when a commit of it starts with `Ready: step N`: look with `git log origin/native-mac..origin/native-mac-files`. Both merged cleanly on trial at `6d8c1121`.
3. **Next for main:** see that *Native Mac* is green with steps 6 and 9, merge the helpers' branches, then step 10 (the package, CI into `tdstream.yml`, `docs/native-progress.md`), and tell the owner it's ready to merge.
4. On Linux before a push: `native/engine/test/run-mac.sh`, and `CXXFLAGS="-Werror -O0" native/engine/build-linux.sh`. The Mac's own code compiles only in *Native Mac*.

## Files and helper: session 2 (steps 5, 7 and 9's sound, phones and system parts)

Written by session 2 on `native-mac-files`. "Compared" means: the C++ next to today's JavaScript in random scenes. Nobody has tried any of it on a real Mac.

### Step 7: what the Mac's helper is asked

Every command `native/` sends was held against what `mac-helper` answers, and every command today's JavaScript sends against `native/`.

| Command or event | On the Mac |
|---|---|
| `frontActivity`, `activeWindow`, `windows`, `icons` | Not asked there. What's in front comes from `frontWatch` (`appmachelper`), what's open in it from `osascript` (`front.cpp`, `mac()`) |
| `frontFolder`, `clipFiles`, `pasteFiles`, `selectItems` | Not asked there. `appmacfiles` does it: Finder by `osascript`, the pasteboard, then Command+V |
| `screenStill` | Not asked there (`appflick.cpp`) |
| `moveTo`, `pen`, `touch` | Never reached: windows of a Mac's own apps use `appmacown.h`, screens and web devices `ViewerInput` |
| `deckAppOpen`, `deckDesks`, `deckMedia`, `wifiLowLatency`, `a2dp*`, `toast*` | Windows' or Linux' only, not reached |
| `clipboardWatch`, `clipboardText` | `board_mac.mm` does it in the engine |
| `audioCapture` | `native/screen/mac/sound.mm` does it in `tdsound` |
| `displayShotCancel` | Step 6, main's |
| `usbWatch`, `notifState`, `crossAnim`, `crossingPreviews` | Were missing, joined now |

**For main, not changed:** plugins hear only the events of the crossing's helper on Windows and Linux. What the other helper tells (`sysWatch`'s `sys`) doesn't reach them there; on the Mac it does now.

### Step 9: today's files and their native counterparts

| Today | Native | How it was checked | Not tried |
|---|---|---|---|
| `audio.js`, `audio-rtc.js`, `mesh/audioset.js` | `sound`, `soundmesh`, `soundroute`, `tdsound` | Compared with Linux' file, which does the same (`test/sound.js`); the Mac's read line by line: its `m2w` and `w2m` are turned round by `role.h`, as `shared/protocol.js` does | Heard on a Mac |
| `audiohub.js` | `soundlocal`, `mac/sound.mm` | Compared (`test/soundlocal.js`); the capture tried on GitHub's Mac (`soundreal`) | *Capture engine: system* was Chromium's own and has no counterpart; there is one engine |
| `shared/mic.js` on the Mac | `mic`, `appmic`, `tdsound` (`linux/{mic,voice,call}.cpp`, `mac/sound.mm`) | **Didn't work at all**: `tdsound` had it on Linux only, and macOS wasn't asked. Compared (`test/mic.js`); real Core Audio over two virtual cables: `native/screen/test/mic-mac.mm` | A real microphone, the echo, headphones that change their rate |
| `callaudio.js`, `shared/callsound.js` | `callaudio`, `callsound`, `appandroid` | Compared (`test/callaudio.js`, the Mac's too); a call's sound over the cables in `mic-mac.mm`; macOS is asked for the microphone now | A real call |
| `phone.js`, `mesh/phones.js` | `phonehub`, `appandroid`, `appmacpage` | The Linux app tests with a made-up phone; the differences between the Mac's and Linux' files read. Put right: the phone the pages show is the last one picked, selected or connected (one picked while another was selected did nothing) | A phone on a Mac |
| `phone-bridge.js`, `mesh/phone-bridge.js` | `phonebridge`, `phonekvm` | Compared, the Mac's two files too (`test/phonebridge.js`, `test/phonekvm.js`) | A phone on a Mac |
| `phoneview.js`, `scrcpy.js` | `phoneview` | Compared, the Mac's too (`test/phoneview.js`) | The same |
| `wired.js`, `mesh/wired.js` | `wired`, `appcable`, `usbadb` | Compared with Linux' file (`test/wired.js`). The Mac's lacks three later fixes of it (a phone's second address on the cable, a phone without the app): the native one has them. Plugging in is heard from the helper now, no more asking every 2 s only | A phone on a cable of a Mac |
| `vcam.js` | `camdriver` | Compared (`test/cameras.js`, the Mac's too) | The camera extension, OBS |
| `ble-android.js` | `appmacble` | Compared (`test/appmacble.js`) | Bluetooth on a Mac |
| `wake.js` | `wakes`, `appplays` | Read line by line. Put right: the address macOS gives out instead of the real one isn't sent; who doesn't say its address is where it's connected from | Waking a Mac |
| `activity.js` | `front` | Compared (`test/front.js`, the Mac's too); Finder by real `osascript` on GitHub's Mac (`app-macfiles.js`) | Browsers and editors on a Mac |
| `finder.js` | `appmacdock` (session 3) | Compared there | The menu in Finder |
| `smb.js`, `mesh/smbset.js` | `smb`, `apptools` | Compared (`test/smb.js`, kind `mac`). On Windows and Linux, Open now connects a folder that's left out under *Show shared folders from*, as today | A real share |
| `hud.js` | `apphud` | Read line by line. Put right: its width, over full-screen apps, made when a session starts | Seen over a full-screen app |
| `notifs.js`, `mesh/notifs.js` | `notifs`, `appnotifs` | Compared, the Mac's too (`test/notifs.js`) | Full Disk Access, a notification's Reply |
| `shared/rezume.js` on the Mac | `rezume`, `apprezume`, `appmachelper` | **Ended at its first look** at what's in front: whether documents may be offered was never answered. Put right; `app-machelper.js` watches for it | Another device taking what's offered |
| `dockstub.js` | `appmacdock` (session 3) | Compared (`test/appmacdock.js`) | |
| `permission-reset.js` | `app.cpp` `stalePermissions` | Read line by line. Put right: its log line | After an update |
| `proximity-lock.js` | `proximitylock`, `appguard`, `appmacsystem` | **Crashed**: nothing said whether the screen is unlocked. Now read from the system, held against `ioreg` (`test/appmacsystem.js`) | A phone that leaves a real Mac |
| `login.js` | `startlogin`, `appsystem` | Compared (`test/systembits.js`). Put right: a copy that moved is set again at start. The *system login item* of versions before the LaunchAgent isn't taken away: the shell has no call for it | A login |
| `shared/universalcontrol.js` | `appmacsystem` | Was missing. Compared (`test/appmacsystem.js`), in the app by `app-macfiles.js` | |

Also put right: the Debug tab ran Linux' tools on the Mac.

---

# TwinDesk 4 Mac handoff · 1 January 2027, 08:43 UTC

**Step 3 passed. Continue at step 4 of [the plan](native-mac-plan.md).** Work solo on native-mac, push only there, no PR or release. This update supersedes the earlier resume instructions.

- [Native Mac 53113407010](https://github.com/InukaAsith/TwinDesk/actions/runs/53113407010), fb2266a, passed. Two real engines on GitHub’s Mac paired, exchanged 200 MB folder trees with accented and empty files both ways, paused, stopped, retried, cancelled, cleared history, reordered while disconnected, resumed interrupted files and reused saved tokens in both modes. The Linux job used two processes with one built for Mac identity and file transfers. Both ran Linux system services.
- Linux rebuilt the engine with warnings as errors, the screen programs and helper. Pair, several and drag passed under Xvfb. Pair needed a rerun with SDL software rendering after one low frame rate. Mac comparisons passed, including simulated Finder refusal and late replies. File tests with seed 792381 matched sending, receiving, queueing and partial transfers. All 1,015 files arrived through 38 cuts. Drive showed a millisecond difference on Node 24 and passed on CI’s Node 22. The Linux SMB mock passed outside NoNewPrivs. Record these as separate reruns.
- [Package 53111063651](https://github.com/InukaAsith/TwinDesk/actions/runs/53111063651) passed its package job at f19b6b1. Apple silicon missed a newly opened window and Intel decoded too few frames. Check [53113821487](https://github.com/InukaAsith/TwinDesk/actions/runs/53113821487) for the changes at 5a77a41. No physical Mac tests. The upstream engine-mac job 164445432087 got beyond mic and differed on socket byte counts.
- Integrated native-stitch through a45f076. Fetch again before handover. The older notes below explain the architecture.

---

# TwinDesk 4 Mac handoff · 1 January 2027, 07:31 UTC

**Resume at step 3 of the [ten-step brief](native-mac-plan.md).** This branch is unfinished. Use this update and that brief over the older numbered sections below. Work solo. Independent commands can run in parallel. Fetch and fast-forward `native-mac` before starting. Push only there as inukaasith, without trailers. No PR or release.

## What is on the branch

- `e9e317d7` joined the Mac viewer and package from `11e3dbe9` with native-stitch through `f65b4682`. On Linux the engine built with warnings as errors and the real-engine pair, several and drag tests passed at this stage.
- `4745ac1e` changed saved endpoint reconnect, BLE refused connections, helper shutdown and the UDP broadcast probe. On Linux the Mac comparisons passed including 120 BLE scripts, 3,000 Connect cases and 1,280 engine states. Mac results still need review.
- `b9939dfe` is a **partial** file transfer checkpoint. FileBox uses Mac FileSend, shared sent history, per-device policy, socket-bound requested sends and Mac receive destinations. The page test now exercises large folders and pause, resume and cancel. On Linux 1,200 destination comparisons passed. The sanitizer FileBox test exchanged files in both directions in four configurations, including mixed Mac and Linux policies. It runs in one process. This does not demonstrate two real engines exchanging files.
- `02b0c3a8` merged native-stitch through `e3341a24`. Check app.cpp release defaults, profile path and Mac settings initialization after the conflict resolution. The latest merged tree has **not** had a full rebuild or Mac run. These checkpoints use skip CI.

## First actions

1. Inspect [Native Mac 53105962208](https://github.com/InukaAsith/TwinDesk/actions/runs/53105962208) and [viewer and package 53105961241](https://github.com/InukaAsith/TwinDesk/actions/runs/53105961241). Both target the earlier step 2 commit. Check the actual SHA. Review app-macpair, BLE, shutdown and package logs. The earlier mesh host-to-guest file failure was `y-m.bin`. Verify saved-token reconnect independently. Check the Native engine-mac job after the upstream mic fix too.
2. Rebuild all dependents from source. From the root run `CXXFLAGS="-Werror -O0" native/engine/build-linux.sh`, `native/engine/test/run-mac.sh`, `native/engine/test/files.sh` and the pair, several and drag app tests under Xvfb with the Linux helper and screen built. The long files suite was still running at handoff. Do not reuse stale objects or assume temporary SDK paths exist.
3. Run `gh workflow run native-mac.yml --ref native-mac` once the previous Mac run finishes. A new run cancels the old one. Run `gh workflow run native-mac-screen.yml --ref native-mac` for package and viewers. Read the first failure and keep the existing assertions. Check that app-macpair sees outgoing transfer IDs and that both devices use the intended selected peer. Check Finder access denial, screen selection with several devices, and late callbacks on quit. Exercise the Files page actions and mixed-system engines from step 3 before marking it done.
4. Continue steps 4–10 in order. The old DragIn is still constructed. Mac edge dragging, Shelf portal, Finder selection, Command-V and Flick into the front app are outstanding. Then join Spaces, audit helper commands and remaining platform gaps, compare complete features, test packaging and consolidate CI. Preserve the existing viewer, File Shelf, Flick and wake paths. See the brief for exact acceptance criteria. No physical Mac testing has been done.

---

# TwinDesk 4: the Mac app, handoff

For whoever makes the Mac app. Written 1 January 2027, at `2622af73` of `native-stitch`. Read this, then `docs/native-handoff.md` (what the owner
decided) and `docs/native-progress.md` (*Rules for working side by side*, *What "done" means*, *How to test*). Where they differ, this one is newer.

## Where it stands (1 January 2027, `a203f8fb`): read this first

Not ready to merge. Steps 1 to 3 are done, step 4 is about half done, steps 5 to 7 are joined in parts, step 8 is on `native-mac-screen`. **Nothing was tried on a real Mac.**

**Tested on GitHub's Mac** (run 53073761192, commit `04af8f22`): the helper and the engine build, `test/run-mac.sh`, the state its pages get, `test/app-macpage.js`
(pages and their buttons), the window builds and draws. `test/app-macpair.js`: two engines find each other, pair, connect, keep each other, come back after a restart,
forget. It is red in the three steps under *Red now*.

**Written since, never built on a Mac** (`d6513110` to `a203f8fb`; on Linux `test/run-mac.sh` passes and the changed files compile as a Mac's with stand-in headers):
a web device's hand and screen, the Mac's Bluetooth and Wi-Fi beside the session, an iPhone over Bluetooth, calls' sound, Photos' share menu (`system.mm`), files' progress
beside the menu bar icon, Finder's Quick Actions, Engines in use. Not run after them: `build-linux.sh`, the Linux app tests, Windows. `test/run.sh` was started on `a203f8fb`, no result.

**Red now**
1. `app-macpair.js`, *files, both ways at once*: the other Mac stopped taking files as soon as they connected, because the native Mac told it Linux's "Send files: off"
   (today's Mac has no such switch). Put right in `apppairs.cpp` and `appmac.cpp`; whether it's green now is in the newest run of *Native Mac*.
2. The same test, *let go of, and Connect again* with several devices: it stays at the code (`pairing.phase: code`) and doesn't connect.

**The package's engine build** (`build-app-mac.sh` on `native-mac-screen`) takes warnings for errors, `build-mac.sh` doesn't. It stopped at `app.cpp` and `apphud.cpp`; all six warnings of run 53073761192
are put right here, one of them a real fault (opening System Settings after a refused permission). Merge `native-mac` into that branch and run the package again.

**Next, found by holding what the engine asks the Mac's helper against what `mac-helper` answers. None of it is written yet:**
1. **Files between the two are still Linux'.** `filebox.cpp` makes a `FileDrop` and `DragIn` on every system. The Mac needs `FileSend` (`drop.h`, made and tested) and the Mac's side of
   `Receive`, with its `point`, `dragHold`, `dragPath`, `dragArrived`, `asked`. `FileSend::opened()` comes before `connected()`; `drag.policy` has to reach it (`FileBox::message` leaves it out);
   its `startDrag` makes an id of its own, `KvmInput` has made one already: they must be the same. `view()` then has to be `mac/mesh/sendset.js` + `dropset.js`'.
2. **`mac/dragin.js` has no native code** (files dragged in from another computer): `dragStart`, `dragCancel`, `dragWritten`, and the events `dragStarted`, `dragEnded`, `dragWrite`, through
   the crossing's helper. `Kvm::dragStarted`, `dragDone` and `forgetDrag` are there but nothing calls them; nothing sets `State::dragSides`, `arming`, `takesDrags` in `app.cpp` (`known_`).
3. **Copy and paste of files, and Flick into what's open:** the helper knows `fileSource` (`{front, files}`), not `frontFolder`, `pasteFiles`, `selectItems`, `clipFiles`. `app.cpp`'s `FileClip::Hooks::front`
   and `source`, and `FileBox`'s `front`, `into`, `toClipboard`, `show`, need `mac/fclip.js`' way: Finder's selection and folder by `osascript`, `board_->putFiles`, then Command+V (`pasteKeys()` presses Control).
   Where files are dropped: `mac/drop.js` `_destAt` with the helper's `windowAt`.
4. **Other commands it doesn't know:** `frontActivity` (`app.cpp:440`, `front.cpp:889`), `activeWindow` (`front.cpp:781`), `icons` (`front.cpp:920`), `moveTo`, `pen`, `touch` for app windows
   (`remoteinput.cpp:155`), `screenStill` (`appflick.cpp`). Each may have another way on the Mac already: look first.

**Then:** tests with two engines for mouse and keys, clipboard and drags; the rest of the mesh settings; recorded shortcuts; `phoneSound`; `soundOwn` with more than 8 in its lists; `ports.one`; step 5's
sharing side, steps 6 and 7 held against *What's missing* below. `state.engines` is missing on Linux and Windows too.

**Branches.** `native-mac-screen` has the viewer, the package (`native/build-app-mac.sh`) and their tests: merge it here when its session says it's done, and don't change its files.
`native-stitch` has 3 commits that aren't here. Before handing over, put `native-mac.yml`'s job into `tdstream.yml` and take out the `branches-ignore` that's there for these two branches.

## The job in one minute

TwinDesk 4 is today's app without Electron and Node.js: the same pages (HTML, CSS, JavaScript) in the system's web view, and everything behind
them native. On Windows and Linux one program, `native/engine/app.cpp`, ties the C++ pieces together. **The Mac has most pieces, but nothing
ties them together there.** `app.cpp` was made for Windows and Linux and had never been built on a Mac when this was written. Your job: a Mac app that does all today's Mac app does
(`mac/`, `mac/mesh/`), built, packaged and tested on GitHub's Macs.

Today's JavaScript is the model. Same messages, files, settings, texts, times and order of events. Nothing designed again, nothing left out.

## What the owner wants

- **Exactly as the app works today**, close to one to one. An improvement already made stays; a change of your own doesn't go in.
- Nobody has a Mac or a second device to try on. Be careful, test on GitHub's Macs, and always say what wasn't tried on a real one.
- Nothing on the main thread that can hold up the mouse. Mouse and keys have a thread and a lane of their own (`KvmInput`, `Input`).
- App windows shown elsewhere use the same screen sharing as a whole screen, with the same captures and the same fallbacks.
- Flick with all its animations, File Shelf (a native window), wake and sleep must all work.
- Don't change the JavaScript. It still runs the app people have. A bug in it: do as it does, and write it under *Found on the way*.
- Commits by inukaasith alone, set up as in rule 2 of `native-progress.md`. No co-author, session or "generated with" lines. No AI tool's name in
  branches, files or commits. No pull request, no release, nothing to `main` or `native`.
- Go on from step to step without waiting. Answers short and plain.
- Window memory and download size come after the port, not now.

## Who does what

The main session goes on with Windows and Linux on **`native-stitch`** at the same time.

| You | The main session |
|---|---|
| Branch **`native-mac`**, made from `native-stitch` | Branch `native-stitch` |
| `native/screen/mac/`, `native/shell/mac/`, `native/engine/*_mac.*`, new `native/engine/appmac*.{h,cpp,mm}`, `native/engine/build-mac.sh`, `mac-helper/` if it must | Windows' and Linux' parts of `app.cpp`, `screens.cpp`, `tdscreen.cpp` |
| The Mac's settings (`mac/store.js`) | Windows' virtual monitor, and the small calls all systems have (below) |
| The Mac's jobs in `.github/workflows/tdstream.yml` | The other jobs there |

- `app.cpp` is changed by both. Keep your lines there few: the Mac's own goes in `appmac*` files, `app.cpp` only makes them and hands them their
  hooks, under `#ifdef __APPLE__`. Don't move or tidy what's there.
- **Merge `native-stitch` into yours at least once a day** and before handing over. The main session merges yours back when you say it's ready. Push often.
- **Being changed right now, leave alone:** the `#ifdef __linux__` blocks in `app.cpp` about the virtual monitor (`virtualMonitor`, `extendFree`,
  `webExtend`, `vdd_`): they're being opened for Windows.
- **The main session writes these, use them when they come:** `openClip`, `setModules`, `dragReceived`, `padState`, `phoneBtPick`, `recordPresetKey`,
  `soundOwn` with the own sounds, `callsound-*`, `sound-outs`, `speakers-last`, `mesh-shadow`, `hideshare`.

- **The microphone (Audio › Microphone) is joined in `app.cpp`** (`mic`, `appmic`). The Mac's side is yours: `Mic::Os` has `Mac`, `AppMic::open()` picks what
  does it. WKWebView has WebRTC but asks for the microphone its own way, so either today's page as on Windows, or `native/screen/linux/mic.cpp`, which only needs
  `outputs()`, `microphones()` and `listen()` of `SoundSystem` (`sound.h`) from `mac/sound.mm`, and `native/tdvoice` for the echo. Today's app asks macOS
  for the microphone first (`askMic`): `Mic::Hooks::ask`.

## What's there

**Made for the Mac**

| Piece | File | State |
|---|---|---|
| Windows, pages, tray, menus, dialogs, notifications, keychain, shelf window | `native/shell/mac/` (`window.mm`, `system.mm`, `shelf.mm`, `main.mm`) | Runs today's whole Mac app with Node behind it: `native/shell/test/app-mac.js`. Takes `--engine=<program>` for the native engine |
| Capture, encoder, TdStream | `native/screen/mac/share.mm` | Tested on GitHub's Macs, whole screen and one window |
| Viewer window | `native/screen/mac/view.mm` | Shows the picture. Lacks what the last week added: see step 5 |
| Sound | `native/screen/mac/sound.mm` | Tested |
| Clipboard | `native/engine/board_mac.mm` | Tested (job `clipboard-mac`) |
| Downloads | `native/engine/fetch_mac.mm` | Tested |
| The link with one device; it keeps every computer it paired with (`hosts.json`) | `maclink` | Tested alone, not in any app |
| Desktops (Spaces) for a viewer, small pictures of them | `macspaces`, `displayshots` | The same |
| Another Mac's app windows cut out of its screen | `macapps`, `appmacapps` | In the app on Windows and Linux |
| The helper: mouse, keys, windows, displays, AWDL | `mac-helper/` (Swift) | **Stays as it is.** `native/engine/helper.h` talks to helpers in the same way |

**Already knows the Mac** (an enum, a flag or a comment says where): `server`, `discovery` (several addresses for a device), `links`, `meshstore`, `drop`
(`FileSend`), `dragin`/`receive`, `soundlocal`, `kvminput` (drag sides, dock swipes), `clip`, `clipone`, `smb`, `terminals`, `proximitylock`, `startlogin`, `peerapps`, `adb`.

**The rest of the engine** is joined in `app.cpp` through its `app*` parts (phones, near, iPhone, drive, chats, plugins, Deck, Flick, File Shelf, ReZume,
Debug, guard and so on). Most is the same on each system, so the Mac gets much of it once `app.cpp` builds there.

## What's missing

Today's Mac files that no native code names as its model. Some are short because a shared piece does the work; look at each before you call it done.

| What | Today's files |
|---|---|
| **The app itself** | `main.js` 1943, `mesh/main.js` 2029, `ipc.js` 935, `mesh/ipc.js` 1078, `services.js`, `mesh/services.js`, `multi.js` |
| **Settings** | `store.js` 183 (`native/engine/settings.*` has only Windows' and Linux'), `own-sound` |
| **Sessions** | `control.js` 474, `mesh/session.js` 377, `mesh/hub.js` 520, `mesh/server.js` 455, `peer.js`, `mesh/peer.js`, `mesh/autojoin.js`, `mesh/layout-sync.js` |
| **Sharing the screen** | `stream.js` 363, `mesh/stream.js` 379, `mesh/streams.js`, `capture.js`, `displays.js` 333 (the virtual display too), `mesh/displays.js`, `input.js`, `connect-plan.js` |
| **Watching a screen** | `pcview.js` 328, `pcview-renderer.js`, `viewer-keys.js` |
| **Sound** | `audio.js`, `audio-rtc.js`, `mesh/audioset.js`, `callaudio.js` |
| **Phones** | `ble-android.js`, `phone.js`, `phone-bridge.js`, `mesh/phone-bridge.js`, `mesh/phones.js`, `phoneview.js`, `wired.js`, `mesh/wired.js`, `vcam.js` |
| **Flick and File Shelf** | `shared/flick-live.js`, the shelf's portal (`kvm.portalDrag`, `canPortalDrag`) |
| **The system** | `wake.js`, `activity.js`, `finder.js` (Finder's menu, `macshare://` links), `smb.js`, `hud.js`, `console-lock.js`, `permission-reset.js`, `gesture-mode.js`, `emergency-shortcut.js`, `dockstub.js`, `shared/universalcontrol.js`, ReZume's watch and Dock icon |

Counterparts worth reading first: `screens` with `pcscreen` and `screenset` (sharing and watching), `appseveral`, `hub`, `meshkvm` and `layoutsync`
(several devices), `callaudio`, `appcallaudio`, `appphone`, `appandroid`, `appcable`, `wakes`, `appsystem`, `smb`. If one already does what the Mac's file
does, use it and hold it against the Mac's file with a test.

## In this order

Each step ends pushed, with a green job on GitHub's Mac.

1. **Build it.** `native/engine/build-mac.sh`, as `build-linux.sh`, making `out/twindesk-engine`. `.mm` files need `-fobjc-arc`; leave out `*_win.cpp` and what
   needs xcb. `app.cpp` takes "not Windows" for Linux in many places (`kWin ? … : …`): go through all of them and give the Mac its own answer.
   Add the build to the job `engine-mac`, or a job `app-mac` beside `app-linux`.
2. **Settings** as `mac/store.js` and `mac/mesh/store.js` read and write them, from the files people have now. Test as `test/settings.js`.
3. **The window on top:** `twindesk-shell --engine=…/twindesk-engine --app=mac`. Every page opens, every button answers. A script that lists the
   channels of `mac/ipc.js` and `mac/mesh/ipc.js` the native code doesn't name finds most gaps in a minute, but a channel's name being there doesn't mean
   it does the Mac's thing.
4. **One device, then several:** found, paired, connected, mouse and keys both ways through the Swift helper, clipboard, files, drags across the edge.
   One device keeps `maclink`; several devices use `links`.
5. **Screens:** sharing (each display, the virtual display, desktops) and watching. The viewer (`view.mm`) lacks: the toolbar and texts over the picture (`over`,
   drawn by `overlay.cpp`, which needs a `Fonts` made with CoreText, see `linux/fonts.cpp`), `onPress`, `onDrop`, `onAt`, `cell`, `generate` (frame generation) and
   `how`. `linux/view.cpp` is the pattern; `screen.h` says what each means. New files go into `native/screen/build-mac.sh`.
6. **Sound, calls, phones, camera**, then app windows both ways.
7. **Flick, File Shelf, ReZume, wake and sleep, Finder, links, Dock, permissions, Universal Control.**
8. **The package:** the `.app` with shell, engine, helpers and extensions, as `mac/build-app.sh` makes today's, with the same bundle id, entitlements and signing, so that
   permissions and settings stay. No Node.js inside. Test the packaged one, not only the one in the folder.

## How to work

- **Each piece against its JavaScript.** Both get the same input, scripted and random, and have to say, save and send the same. Newest patterns:
  `native/engine/test/screenset.js/.cpp` and `screenlook.js/.cpp`, on `test/pretend.js` and `test/world.h`. Put new tests in `test/run.sh` and in the workflow.
- **The app as a whole:** `native/engine/test/app-*.js` start one or two real engines with a stand-in window (`app-window.js`). They take Linux for granted; make them
  run on the Mac too, rather than writing others.
- **No Mac at hand?** Write on Linux, and let GitHub build. A push that touches `native/**` starts the workflow *Native*; `[skip ci]` in the message when it's only to
  keep work safe. Mac minutes are slow: build and test one thing in a small job while you work, the whole at the end.
- Build with `-Wall -Wextra -Werror`, and run the tests with `-fsanitize=address,undefined`. Every test has a time limit.
- `git grep -n "__APPLE__" native` and `git grep -n "Mac" native/engine/*.h` show where a piece has the Mac in mind.

**Traps met so far**
- A GitHub Mac has no Bluetooth, no second screen, and nobody to answer a permission question. `tdloop … window` has failed there with nothing arriving.
- A notification needs a `.app`; a bare program gets `failed`.
- Callbacks: copy what you need before one replaces itself; a helper's or a program's answer can come after the object is gone.
- `Json[0]` is ambiguous, use `.at(0)`. Don't loop over `.map()` of a temporary.
- After changing a header, rebuild everything that includes it: an old `.o` gives crashes that look like something else.

## Known red on the Mac

In GitHub's run of `3010b8cd`: `engine-mac`, `test/plugservices.js:431` "fell over" (`[1, []]`, expected `[0, [["scene", null, false]]]`). In the run of `7281294d`:
`debug-mac`, only because the test compares `ping`'s times, which differ from one run to the next (`test/debuglocal.js`, `diag reach`); its other Mac jobs hadn't all finished when this was written. `view.mm` in that run is the first build with the new viewer interface: look at
the job `mac` first.

## When you hand over

Merge `native-stitch`, run the tests again, push `native-mac`, and write in this file: what works, what was tested where, what wasn't, and what's left.
Then tell the owner it's ready to merge.
