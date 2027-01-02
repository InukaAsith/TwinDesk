# TwinDesk 4 on the Mac: handoff · 1 January 2027

The Mac app without Electron and Node.js is written and joined: today's pages (`mac/`, `mac/mesh/`, `shared/`) in the system's web view, everything behind them native.
All ten steps of [the plan](mac-plan.md) are done. **Nobody has tried it on a real Mac.** What "tried" means below is GitHub's Mac (a virtual one: no Bluetooth, Wi-Fi, trackpad, camera or
second screen) or Linux. Older notes are in this file's history.

## Everything is on `native-all`

Since 1 January 2027, on the owner's word, all of TwinDesk 4 is collected on `native-all`: `native-mac`, `native-stitch`, `native-tdstream`, `native-plugins`, the memory and size work, and the mouse's tdv3. New work starts from it and is merged into it, not into the branches it came from. `main-backup` is `main` as it was (3.6.5, `30de8413`).

What's left, in this order:
1. `native-all` green on Linux, Windows and the Mac.
2. The old app's code goes (`docs/unused-code.txt`). The pages (`shared/web`, the windows' HTML and their scripts) stay. The tests compare with that code as it
   is here, which is 2357 lines more than on `main`: so right before it goes, `native-all` is kept as the branch `old-app`, and `node tools/old-app.js` puts
   the files back in their places from there, for the tests only (git doesn't see them; `--away` takes them away). No test has to change; each CI job that
   compares runs it first, the jobs that make packages don't, so they show if something still needs an old file. Tried here: 1073 files, 209379 lines, all put
   back byte for byte. What then can't be made from here any more, as only Electron's packages have it: the Microsoft Store's, Portable, AppImage, ARM, AUR, NixOS.
3. "native" goes out of the names: folders, workflows, programs. **Written**, on branch `plain-names`: the folder `native/` is `core/`, the run *Native* is *TwinDesk checks*
   (`checks.yml`), the packages come from `packages.yml` and `packages-linux.yml`, and these notes lost the word in front. Branches keep their names, and the word stays where it
   describes something (a display's `native` size, the phone's `mirror: 'native'`). `tools/old-app.js` puts the old `native/shell/node` into `core/shell/node`.
4. It becomes `main`, once the owner says so.

**In `plain-names` on 2 January**: the plugins (`native-plugins`, `native-plugins-rest`), the Connection page, the receiving window and the terminal on phones (`claude/optimistic-mendel-wtpgiw`), the memory work.
On Windows the helper's guard of the pointer runs now; that showed a helper without a console failing on every line it wrote to its error output (`LeaveConsole` in `Program.cs`), which ended a crossing halfway.

**38 of the old scripts stay** (the list starts from `COMMAND` in `tools/leave-unused.js`): the plugin TwinDesk CLI changes the settings of a TwinDesk that isn't running with them.

**Step 3 is prepared on `old-js-away`** (not merged): the 1,073 files of `docs/unused-code.txt` are gone; `tools/old-app.js` puts them back in the jobs that compare. The app's own tests
(`app-linux`, most of `app-mac`) and the package run without them. To do, in this order: `native-all` green → push it as `old-app` too → merge `old-js-away` → a full run and the packages.
Here, without the helpers built, eight `app-*.js` gave the same with the files and without. Still written for Electron only, to be redone with the packages that are missing: the AppImage and the other
parts of `linux/installer/build.js` and `windows/installer/build.js` beside `release`, `mac/build-app.sh`, `flake.nix`, `nix/`, the AUR package, `linux/fullkvm/install.sh`.

## Where it stands

Steps 1 to 9 and the page test, on GitHub's Mac (`f354975d`): engine, pages and two Macs [green](https://github.com/InukaAsith/TwinDesk/actions/runs/53138266516); the package and the viewer on Apple's chips [green](https://github.com/InukaAsith/TwinDesk/actions/runs/53138266534), the viewer on
Intel red there: on a still screen nothing came after a start (fixed in `share.mm`, see [the screen's notes](mac-screen.md)); the window program [green](https://github.com/InukaAsith/TwinDesk/actions/runs/53138266561).

The run of `15bc34af` ([here](https://github.com/InukaAsith/TwinDesk/actions/runs/53144369531)): the viewer on Intel green. Two things red, put right after it and first tried by the next push's run:
- The viewer on Apple's chips: the encoder let a picture go, and on a still screen no other followed. It goes again now (`lost()` in `share.mm`).
- The Windows engine didn't link: `appmac.cpp` and `appmacdrag.cpp`, which the shared code uses, weren't in `build-windows.cmd`. It links since, on GitHub's Windows. **A new file of the engine goes into that list too**; Linux and the Mac take every file by themselves.

The run of `b4d283a9` ([here](https://github.com/InukaAsith/TwinDesk/actions/runs/53148681129)): the app tests, the viewer on Apple's chips, clipboard, safe and lane green on the Mac; the Windows installers all green ([here](https://github.com/InukaAsith/TwinDesk/actions/runs/53148681725)). Red, and put right since: two tests that raced (a phone call's sound on Linux, files let go at once on the Mac), Linux' comparisons out of memory (12 at once now), the Intel viewer (pictures went twice while the screen moved), the package (`tccutil` didn't know the copied app). `debug-mac` hung once; its test says where if it does again.
The run of `4279e2bb` ([here](https://github.com/InukaAsith/TwinDesk/actions/runs/53157030826)): package, debug, app and the viewer on Apple's chips green. Found with it and put right: signing expired iPhone apps again began afresh when the saved session was read late, and could say there was nothing to refresh (`iossign`, red now and then since it was made); `hub.js` looked too early. `foldershare.js` on Windows: an address with two slashes answered 404 instead of 500, and too many tests at once; `receive.js` didn't wait for a slow disk. `notifs`: after 200 shown notifications the oldest was forgotten, also one still on the screen, so it stayed when it went on the phone.
The viewer on GitHub's Intel Mac swings widely, and has since it was made (12 to 124 pictures in 8 s). Measured 16 times ([here](https://github.com/InukaAsith/TwinDesk/actions/runs/53161373699)): all 8 without sanitizers well (59 to 106 pictures), 7 of 8 with them, where once macOS didn't start the capture for 3 s. So `tdloop` is built without them there and has a second go.
**For who does TdStream:** on the same computer, with 0 % lost, it starts over 17 to 121 times in 8 s there. It seems to take a stall of a busy computer (over 5 ms within a picture, a resend not back within the round trip and 8 ms: `recv.rs`, `nacks`) for loss. Not looked into further, nothing changed.
The run of `83e0a689` ([here](https://github.com/InukaAsith/TwinDesk/actions/runs/53164191449)): 22 of 25 green, with the package, both viewers and Linux' whole engine. Red, all three put right in the tests since:
- `app-mac`: a text copied on one Mac didn't come to the other, once. Supposed, not shown: the Mac stood still between clearing its clipboard and writing (*Found on the way* in `docs/progress.md`). The test says how long that took if it comes again.
- `engine-mac`: `iosmesh.js` looked for Xcode's image on today's side alone, and GitHub's Mac has it. Four comparisons after it in the same step (AirPlay twice, `iossign`, `phonepicture`) didn't get their turn in that run.
- `engine-windows`: five that didn't wait long enough for a busy computer; one of them, `filesmesh.js` (today's hub counted a file of 9 MB twice), isn't explained and has a second go.

Once `native-mac` is green: the memory and size work (`claude/stoic-noether-78vj87`) is merged, with a full run of its own.

With that push also: the Windows helper's drag to the edge (*Found on the way* in `docs/progress.md`).

On Linux, the same code: the full build with `-Werror`, `run-mac.sh`, all 43 runs of the app tests, `run.sh` (four comparisons ran out of memory there and passed by themselves; one was the clock of its
test, put right).

## What works, and where it was tried

| What | Tried on GitHub's Mac | Only compared with today's code, on Linux |
|---|---|---|
| Starting, every page of the window, quitting; a profile of today's app keeps its settings, certificate and devices | `real-pages-mac.js`, also on the package moved to another folder | |
| Finding, pairing, connecting, coming back, forgetting; one device and several | `app-macpair.js` (two engines on one Mac), `app-relay.js` | Against phones and PCs: today's protocol, `hub.js`, `links.js`, `meshserver.js` |
| Mouse and keys both ways, a computer that goes with a key held, sleep, a main thread that's stuck | `app-mactwo.js`, with a stand-in helper | The gestures, Escape, portals: `kvm.js`, `kvm1.js` |
| Clipboard, history | `app-mactwo.js`, `board_mac` | `clip.js`, `clipone.js` |
| Files: sending, folders of 200 MB, dragging over the edge, copy and paste through Finder, Flick | `app-macpair.js`, `app-macdrag.js`, `app-macfiles.js` (Finder is real) | Partial transfers, queues: `test/files.sh` |
| The Mac's helper, started again when it ends; ReZume's look at what's in front; plugins | `app-machelper.js` | `appmachelper.js` |
| Sharing the screen and one window; the viewer; sound | `tdloop`, `window-mac.mm`, `view-mac.mm`, `soundreal` | |
| Microphone and a phone's call | `mic-mac.mm`, over two virtual cables | `mic.js`, `callaudio.js` |
| Spaces, Extend, added displays | It builds | `appmacspaces.cpp`, `appmacpage.cpp`, with made-up answers |
| Phones, Bluetooth, unlocking, notifications, Drive | It builds | Their own comparisons, see *Step 9* |

## To try on a real Mac

1. Over today's app: do the permissions stay (Screen Recording, Accessibility, Input Monitoring, Bluetooth, Microphone, Full Disk Access)? Only a copy signed with the same certificate keeps them.
2. Mouse and keys to a PC and back: trackpad gestures on macOS 26 and 27, Mission Control, the edge with a full-screen app, Escape, a second screen, desktops.
3. Share screen and Receive screen: Extend, added displays, full screen, a pen, a Mac without a screen, H.265, sleep and wake in the middle.
4. Files dragged over the edge into Finder, Mail and Slack; ⌘C and ⌘V between the two; Flick; File Shelf; Finder's *Send with TwinDesk*.
5. A phone: on Wi-Fi, on the cable, its screen and apps, a call with the Mac's microphone and speakers, its apps in the Dock, unlocking and locking by nearness.
6. Bluetooth: a phone and an iPhone without Wi-Fi.
7. The microphone with the speakers on: does the other side hear an echo? macOS may show its screen-recording sign then, as the speakers' sound is taken through ScreenCaptureKit, and only if that's allowed already.
8. The camera extension and OBS (a release build only), Universal Control next to it, waking a PC and being woken, opening at login, an update.

## Different from today, known

- A display that macOS lists but can't capture is left out today and the next one is taken; the native one shares the first one macOS gives.
- A display picked while Extend is on, and then unplugged: today goes to the virtual one, native to the main one.
- *Capture engine: system* (Audio) was Chromium's own. There is one engine.
- The viewer's toolbar has no blur behind it: see [the screen's notes](mac-screen.md), *Differences*.

## Where things are

| Piece | Files |
|---|---|
| Window, pages, tray, menus, dialogs, keychain | `core/shell/mac/` |
| Screen, viewer, sound | `core/screen/mac/`, `tdscreen`, `tdsound` |
| The engine, and what's the Mac's in it | `core/engine/app.cpp`, `appmac*`, `*_mac.mm`, `maclink`, `macspaces`, `displayshots` |
| The helper (Swift, unchanged) | `mac-helper/` |
| The package | `core/build-app-mac.sh`, `core/test/app-package-mac.sh` |
| CI | `.github/workflows/checks.yml`: `app-mac`, `mixed-files`, `viewer-mac`, `package-mac`, `engine-mac`; `shell-mac.yml` |

**On Linux, without a Mac:** `core/engine/test/run-mac.sh` has the comparisons. To check the app's Mac half, copy `core/engine/*.{h,cpp}` to a scratch folder, write `TD_MAC` for `__APPLE__` there, make an empty `xlocale.h` that includes `locale.h`, and
`g++ -std=c++17 -fsyntax-only -DTD_MAC -U__linux__ app.cpp`. It finds what would otherwise wait an hour for a Mac.

## Step 6, Spaces

Who watches this Mac gets `spaces`, `desktops`, `spaceHold`, `input` in `screen.state`, and with one device the displays to pick from; `screen.space`, `screen.desktops` and
`screen.preview.want` are answered on the connection that asked; a display picked there (`screen.ctl` `displayId`) is shown and kept as today; no pictures behind the lock. `PcScreen::seen()` says what a viewer
is shown, `Hooks::state` adds to `screen.state`. Not tried: the helper's real answers, a phone's *Displays & desktops* sheet, a real second display.

## Step 9: settings, sessions, screen, mouse

| Today | Native | How it was checked | Not tried |
|---|---|---|---|
| `ipc.js`, `mesh/ipc.js` | `appmacpage.cpp` `asked()`, `app.cpp` | Read line by line, both files. Put right: a viewer hears `stream.input` when *Receive input* changes and when it connects; a display picked while Extend is on is the one shown, and the page says so (`custom`); *Full Disk Access* shows TwinDesk in Finder; a woken computer is called again after 8 s. Mapping tested in `test/appmacpage.cpp` | On a Mac. A picked display that's unplugged while Extend is on: today goes to the virtual one, native to the main one |
| `displays.js`, `stream.js`, `input.js` and the mesh's | `appmacpage.cpp` `VirtualDisplay`, `ExtraDisplays`, `ViewerInput`, `pcscreen.cpp`, `screens.cpp`, `app.cpp` | Read line by line. Put right: *Receive input* off, or our pointer away, really stops a viewer's mouse and keys; what it held is let go of when its window loses the focus; a Mac without any screen shares the virtual one (`App::headless`, three tries); Extend takes the size of a computer's viewer in full screen. `test/appmacpage.cpp` has the size | On a Mac: all of it, a Mac without a screen above all. Today also leaves out displays that macOS lists but can't capture (`uncapturable`): native doesn't |
| `pcview.js`, `viewer-keys.js` | `core/screen/mac/view.mm`, `hands.h`, `screens.cpp` | Put right: *Open full screen* and *Control it* on Receive screen work, also while the window is open; each key tells which modifiers are really down, so a Shift whose release macOS kept doesn't stay down over there | On a Mac: all of it. `pcview-renderer.js`: `mac-screen.md` |
| `gesture-mode.js`, `emergency-shortcut.js`, `kvm.js` and the mesh's | `app.cpp` `crossing()` and `held()`, `kvmparts.cpp`, `kvm.cpp`, `meshkvm.cpp` | The rules were there and are tried against today's files by `test/kvm.js` and `kvm1.js`. What was missing was the app's side: Mission Control, the launcher and the macOS 27 way for a trackpad's gestures; the edge doesn't cross while the other computer's screen or app window has the keys (`App::held`; with one device a phone's window holds its side too) | On a Mac: the gestures, on macOS 26 and 27, and the edge with a window in front |
| `main.js` and `mesh/main.js`: the window, the Dock, the menus, the look | `app.cpp`, `appsystem.cpp` `bar()`, `tray.cpp` `menuBar()`, `roled()` | The menu bar was written and never shown: without it ⌘C, ⌘V and ⌘Q do nothing in our window. Now it is, with the tray's own items. The Simple style's see-through background follows a change at once. `test/tray.js` has the menus | On a Mac: the menu bar, its shortcuts, the look. Of `main.js` the rest is unread: from *previewShots* on (line 860) |
| All commands of the Mac's helper, all message types, all a page may ask (searched for by name, not read) | `core/engine` | Of 114 helper commands, 312 message types and 227 words of the Mac's preloads, none is missing but: Finder's *Send with TwinDesk* with several devices now asks which ones, as today (`sysWatch` and `deckDragWatch` are in `plugnode/app.h`) | On a Mac: Finder's menu. A name being there doesn't say it does the same |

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

The comparisons ran on Linux.

## Steps 5, 7 and 9: files, the helper, sound, phones and the system

"Compared" means: the C++ next to today's JavaScript in random scenes. Nobody has tried any of it on a real Mac.

### Step 7: what the Mac's helper is asked

Every command `core/` sends was held against what `mac-helper` answers, and every command today's JavaScript sends against `core/`.

| Command or event | On the Mac |
|---|---|
| `frontActivity`, `activeWindow`, `windows`, `icons` | Not asked there. What's in front comes from `frontWatch` (`appmachelper`), what's open in it from `osascript` (`front.cpp`, `mac()`) |
| `frontFolder`, `clipFiles`, `pasteFiles`, `selectItems` | Not asked there. `appmacfiles` does it: Finder by `osascript`, the pasteboard, then Command+V |
| `screenStill` | Not asked there (`appflick.cpp`) |
| `moveTo`, `pen`, `touch` | Never reached: windows of a Mac's own apps use `appmacown.h`, screens and web devices `ViewerInput` |
| `deckAppOpen`, `deckDesks`, `deckMedia`, `wifiLowLatency`, `a2dp*`, `toast*` | Windows' or Linux' only, not reached |
| `clipboardWatch`, `clipboardText` | `board_mac.mm` does it in the engine |
| `audioCapture` | `core/screen/mac/sound.mm` does it in `tdsound` |
| `displayShotCancel` | Step 6 |
| `usbWatch`, `notifState`, `crossAnim`, `crossingPreviews` | Were missing, joined now |

**Not changed:** plugins hear only the events of the crossing's helper on Windows and Linux. What the other helper tells (`sysWatch`'s `sys`) doesn't reach them there; on the Mac it does now.

### Step 9: today's files and their native counterparts

| Today | Native | How it was checked | Not tried |
|---|---|---|---|
| `audio.js`, `audio-rtc.js`, `mesh/audioset.js` | `sound`, `soundmesh`, `soundroute`, `tdsound` | Compared with Linux' file, which does the same (`test/sound.js`); the Mac's read line by line: its `m2w` and `w2m` are turned round by `role.h`, as `shared/protocol.js` does | Heard on a Mac |
| `audiohub.js` | `soundlocal`, `mac/sound.mm` | Compared (`test/soundlocal.js`); the capture tried on GitHub's Mac (`soundreal`) | *Capture engine: system* was Chromium's own and has no counterpart; there is one engine |
| `shared/mic.js` on the Mac | `mic`, `appmic`, `tdsound` (`linux/{mic,voice,call}.cpp`, `mac/sound.mm`) | **Didn't work at all**: `tdsound` had it on Linux only, and macOS wasn't asked. Compared (`test/mic.js`); real Core Audio over two virtual cables: `core/screen/test/mic-mac.mm` | A real microphone, the echo, headphones that change their rate |
| `callaudio.js`, `shared/callsound.js` | `callaudio`, `callsound`, `appandroid` | Compared (`test/callaudio.js`, the Mac's too); a call's sound over the cables in `mic-mac.mm`; macOS is asked for the microphone now | A real call |
| `phone.js`, `mesh/phones.js` | `phonehub`, `appandroid`, `appmacpage` | The Linux app tests with a made-up phone; the differences between the Mac's and Linux' files read. Put right: the phone the pages show is the last one picked, selected or connected (one picked while another was selected did nothing) | A phone on a Mac |
| `phone-bridge.js`, `mesh/phone-bridge.js` | `phonebridge`, `phonekvm` | Compared, the Mac's two files too (`test/phonebridge.js`, `test/phonekvm.js`) | A phone on a Mac |
| `phoneview.js`, `scrcpy.js` | `phoneview` | Compared, the Mac's too (`test/phoneview.js`) | The same |
| `wired.js`, `mesh/wired.js` | `wired`, `appcable`, `usbadb` | Compared with the Mac's own two files and Linux' (`test/wired.js`). The Mac's lacked three later fixes, which today's app has now too: a phone without TwinDesk on the cable isn't taken for the connected one, a phone that comes through another phone gets the relay, and the phone's preview app is asked by its own name. Plugging in is heard from the helper, no more asking every 2 s only | A phone on a cable of a Mac |
| `vcam.js` | `camdriver` | Compared (`test/cameras.js`, the Mac's too) | The camera extension, OBS |
| `ble-android.js` | `appmacble` | Compared (`test/appmacble.js`) | Bluetooth on a Mac |
| `wake.js` | `wakes`, `appplays` | Read line by line. Put right: the address macOS gives out instead of the real one isn't sent; who doesn't say its address is where it's connected from | Waking a Mac |
| `activity.js` | `front` | Compared (`test/front.js`, the Mac's too); Finder by real `osascript` on GitHub's Mac (`app-macfiles.js`) | Browsers and editors on a Mac |
| `finder.js` | `appmacdock`  | Compared there | The menu in Finder |
| `smb.js`, `mesh/smbset.js` | `smb`, `apptools` | Compared (`test/smb.js`, kind `mac`). On Windows and Linux, Open now connects a folder that's left out under *Show shared folders from*, as today | A real share |
| `hud.js` | `apphud` | Read line by line. Put right: its width, over full-screen apps, made when a session starts | Seen over a full-screen app |
| `notifs.js`, `mesh/notifs.js` | `notifs`, `appnotifs` | Compared, the Mac's too (`test/notifs.js`) | Full Disk Access, a notification's Reply |
| `shared/rezume.js` on the Mac | `rezume`, `apprezume`, `appmachelper` | **Ended at its first look** at what's in front: whether documents may be offered was never answered. Put right; `app-machelper.js` watches for it | Another device taking what's offered |
| `dockstub.js` | `appmacdock`  | Compared (`test/appmacdock.js`) | |
| `permission-reset.js` | `app.cpp` `stalePermissions` | Read line by line. Put right: its log line | After an update |
| `proximity-lock.js` | `proximitylock`, `appguard`, `appmacsystem` | **Crashed**: nothing said whether the screen is unlocked. Now read from the system, held against `ioreg` (`test/appmacsystem.js`) | A phone that leaves a real Mac |
| `login.js` | `startlogin`, `appsystem` | Compared (`test/systembits.js`). Put right: a copy that moved is set again at start. The login item of versions before the LaunchAgent is taken away | A login |
| `shared/universalcontrol.js` | `appmacsystem` | Was missing. Compared (`test/appmacsystem.js`), in the app by `app-macfiles.js` | |

Also put right: the Debug tab ran Linux' tools on the Mac.
