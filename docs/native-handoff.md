# TwinDesk 4: handoff

For whoever goes on with TwinDesk 4 if the main session ends in the middle, a person or an agent. It holds what isn't in the code:
what the owner decided, where main stands, what comes next. The pieces and jobs are in `docs/native-progress.md`; read both.
**The Mac app has a handoff of its own: `docs/native-mac-handoff.md`** (branch `native-mac`, made beside main's).
**Kept current by main:** in the same push as any change to where main stands. Last: 31 December 2026.

## In one minute

TwinDesk 4.0 is today's app moved to native code: no Electron, no Node.js. The pages stay the same HTML, CSS and JavaScript, shown by the
system's web view. The engine becomes C++ (`native/engine`), with the network's most exposed parts in Rust (`native/tdstream`,
`native/tdfast`). Of the engine's code that's on main's branch about 91% works in the app without Node.js (`native/engine/app.cpp`);
what's on other branches or not written yet isn't in that count.

- Work branch: `native`. `main` has 3.6.6, finished and **not released**.
- There's a **preview** people can run: today's app and Node.js under the native window, with native screen capture and TdStream.
- There's **the app without Node.js** (`TwinDesk 4 Native.exe`, on Linux `twindesk-engine` under `native/shell`): one device or several, Windows and Linux.
- Every job's branch as of 31 December is merged: sound, kvm, keyring, updates, phones, files, deck, windows-apps, shell-mac.

## What the owner decided

- 4.0 ships only when Node.js is gone too. 3.6.6 is closed: no work, no release without their word. Nothing of 4.0 goes to `main` yet.
- **A close rewrite, not a new design.** Nothing people have may break or be missing. C++ for everything but tdstream and tdfast.
- **Nothing holds up the mouse.** It has a lane and a thread of its own.
- TdStream has to be the fastest there is; people choose it or WebRTC. Where the other device has no TdStream, today's way by itself.
  Old versions still pair and connect.
- With the window closed only the engine runs, at a few MB. Window open: under 100 MB. Download: about 15 MB. No memory leaks.
- The Android viewer keeps all it has: gamepad, touch, stylus, sound.
- Linux gets the native app beside the Electron one until it's as good. The Mac comes after Windows and Linux. Plugins get a native API later.
- Every commit is by inukaasith alone: no co-author, session or "generated with" lines, no AI tool's name in branches, files or commits.
- Go on from step to step without waiting for them. Answers short and plain, and what wasn't tested is said.
- No pull requests, no release and no push to `main` unless they ask.

They have one PC, with Windows (preferred) and Linux on it, and an Android tablet. No Mac: GitHub's builds and tests those.

## Where main stands

**The main agent's branch is `native-stitch`; no branch carries an AI tool's name.**

**31 December: all nine branches are merged** on `native-stitch`, which goes to `native` on the owner's word. What clashed: `jstext.h` was written twice
(now one, with what both had) and the lists in `run.sh` and `build-windows.cmd`. Sending files is job 2's `drop` and `outbox`; main's `sending` is gone.
New since: the Deck, updates and the keyring in `app.cpp`; asked to end by the system, the window on Linux and the Mac quits properly;
`test/app-pair.js` (on Linux: paired by code, 1280x800 at about 60 pictures a second each way, let go of and back, forgotten).
**The owner's word, 31 December:** main joins to the app what is written; what isn't written yet comes from others.

**Joined since**, on `native-stitch` only (`native` is at `c6edb8a3`): notifications (`appnotifs`, `74177171`); files dragged over the edge, the file manager in front on Linux,
the notice on the screen and the glow at the edge (`apphud`, `filebox`, `dragging()` in `app.cpp`, `9df3e34f`), with `test/app-drag.js`: two apps on two virtual screens. Quitting while
connected as a guest crashed; mended. Not tried: a drag on Windows or Wayland, a real device. Windows' compiler has `near` and `far` as words of its own: not as names (`x86_64-w64-mingw32-g++ -fsyntax-only` finds that here).

**Bluetooth and its Wi-Fi are in**: `appnear.{h,cpp}` holds `BleHost`, `BleGuest`, `BlePhones`, `NetLink` and the Wi-Fi (`Wifi` on Linux; `WifiWin`, which is `windows/wifi.js` in C++,
`test/wifiwin.js`). `test/app-near.js`: two apps on networks that can't reach each other, a made-up radio between them (`test/app-radio.js`): paired, text and a file through it, a screen that
waits for Wi-Fi, onto a network that appears and back. Not tried: a real radio, a made Wi-Fi network between two apps, Windows. Not ported: `net.relay` (`shared/relay.js`), `proximitylock`.

**An iPhone with no app on it is in**: `appiphone.{h,cpp}` (`Ancs`, `AncsBook`, `AncsText`, `AncsCalls`, `AncsApp`, the call's sound by `CallAudioLinux` or `CallAudioWindows` and `CallBridge`),
and the call window `appcallwin.{h,cpp}`, which `phonehub` takes too (`AppCallWin::From`; not while `AppIphone::ringing()`). `test/app-iphone.js` has an iPhone made up byte for byte.
Not tried: a real iPhone, a call's sound, Windows. Not ported: Linux' *Set up* for its messages and contacts (`linux/iphonebt.js`, 133 lines; the page's `iphoneBt`).

**A phone's calls, messages, photos and files are in**: `appphone.{h,cpp}` holds `PhoneHub`; the calls' sound over Bluetooth is `appcallaudio.{h,cpp}`, the iPhone's too. `test/app-phone.js` has a
made-up Android phone. Not tried: a real phone, a call's sound, Windows. Its parts that need the phone's own piece (adb) or aren't ported stay out: shared folders (`foldershare`), internet over USB (`tether`, `phonenet`), items dragged out and videos played (`phoneout`), the backup of photos and contacts, pausing
what plays for a call (`callpause`), the phone in the tray (`phonetray`): about 2700 lines of today's.

**The iPhone's viewer** is written the way Android's is: `TdPicture` draws under the page, which keeps touch, the Pencil, the keyboard and the pads. The iPhone app has no zoom
of its own today, and doesn't here. The simulator decodes in software and takes minutes for things a phone does at once. Not tried: a real iPhone or iPad.

**Extend's extra monitor on Linux is in** (`vdd_linux`, `virtualMonitor()` in `app.cpp`; `test/app-extend.js` with a made-up `swaymsg`, `test/vdd-sway.sh` with a real Sway). `native-wayland` is
merged; KDE's own window moving waits for `peer-apps`. Not tried: GNOME, KDE, NVIDIA's driver, `pkexec`.

**The Mac's window is done and merged, by somebody else**.

**Chats, Keep history and going over to WebRTC by itself are merged and in** (`kept()` in `app.cpp`; `test/app-phone.js`). Not tried: a real keyring (there's none in the test), a phone's real chats.
Choosing WebRTC by hand (`pcScreen.webrtc`) is read but has no row on Share screen and isn't kept by `settings.cpp` yet.

**Debug** (`native-debug`) is merged and in. **On other branches**, not ready: plugins (`native-files`) and, on `native-phones`, the phones' other
parts (`foldershare`, `tether`, `phonenet`, `phoneout`, `phonetray`, the backups, `phonemount`: they go into `PhoneHub`'s hooks in `appphone.cpp`) and Wayland.

**An Android phone through wireless debugging or the cable is in**: `appandroid.{h,cpp}` holds `Adb`, `AdbUse`, `PhoneBridge`, `PhoneViews`, `NativeScreens`, `AdbQr` and, on input's thread, `PhoneKvm` with
`Scrcpy` sessions of its own (`Hand`; `phonedrive.*` is gone). Finding, pairing (code, QR) and setting it up, its screen, apps and camera in windows, clicks and keys there, the pointer over the edge
onto it, its copies here, a notification opening its app, its screen without wireless debugging, screenshots and recordings, apps and the full TwinDesk put on it. Its windows are today's `phoneview.html`,
which decodes in the web view (WebCodecs): **on Linux the package has to depend on `gstreamer1.0-libav` (or plugins that decode H.264)**, else a phone's window stays empty.
`test/app-android.js` has a made-up `adb` and phone (`fakephone.js`), `native/shell/test/native-android.js` a real H.264 picture in the real window (both Linux). Not tried: a real phone, sound, Windows.
Not in: the tray of its files (`phonetray`), Manage on its Apps page and work profiles (`phoneApps`, `users`, `sysApps`), an iPhone's screen by cable or AirPlay, the Mount page (`phonemount`), Windows Hello's
finger for its lock (`wired.js`), Open by itself (`autoPhone`), its camera as this computer's.
Mended on the way: quitting took the line to the window away before the parts were stopped (`run()` in `app.cpp`); with a phone's window open the engine hung and kept its port.

A call's sound over the connection is in too (`AppAndroid::sound`; `test/app-android.js` with a made-up helper; not tried: a real call, a real microphone).

**What's finished and could be joined is joined** (31 December). Several devices at once are joined too: row `several` in `native-progress.md` has what's left of them.

**Joined after that** (31 December, `apppairs`, `appdebug`, `appapi`, `controls()` and `looksForNew()` in `app.cpp`): the two-way switches, each pair's own with several devices, and the matrix; Debug and the other
devices' logs; the Local API; Overview's controls; updates put in by themselves; the link's line. `test/app-pairs.js` has three of the app. Not tried: any of it on real devices or Windows, a real update.

**The Mac app**: somebody else makes it, `docs/native-mac-handoff.md`; main goes on with Windows and Linux.

**Next**: the phones' extras (`native-phones`), plugins (`native-files`) and TwinDesk Web (`native-web-host`) when their branches say they're ready; what's left of several devices; the Mac's app.
**App windows wait** for the row `peer-apps`: free, nobody has it. The rest that's written and not joined: `front` (ReZume isn't ported), `macspaces`, `maclink` and `displayshots` (the Mac's).
What's in and what isn't: `docs/native-progress.md`, *Joined to the app, and not*.

**The previews** are the artifacts of the newest `Native` run on this branch: `TwinDesk-4-Preview` (Windows) and the Android one. **Don't hand out
`a8348327`**: TdStream starts over up to 18 times a second there. The Windows folder holds two programs: `TwinDesk 4 Preview.exe`
(Node behind it, everything works) and `TwinDesk 4 Native.exe` (**no Node**: `native/engine/app.cpp`, ports 47820/47821, its own settings folder). GitHub keeps
builds for a limited time and wants a login.

**Which way the picture goes:** Share screen, Statistics, *Encoder*: `TdStream`, `tdRTC` (our WebRTC), or another name: the web view's. A build
before `77d20e0c` leaves it empty for tdRTC. In the log: `[tdstream] session N: there`, with `through WebRTC` for tdRTC; `[sender]` is the web view's.

**From the owner's PC and tablet:** tdRTC works, "way more stable" than the web view's: 1920x1080, 52 pictures a second, 10.1 Mb/s, round trip
14 ms. All else in the preview worked too. **TdStream was never used there:** `windows/peer.js` and `windows/mesh/hub.js` left out that the tablet
has it. Mended in `77d20e0c`, with `native/shell/test/preview-share.js` on GitHub's Windows for both modes. *Frames dropped* counted each try, not each
picture: mended too.

**TdStream's freeze, then blur.** The owner's log showed it: 10 to 18 new starts a second with nothing lost. A viewer whose decoder needs a key
frame (each start, and when Android's decoder has no room) asks for one; a picture that was in the encoder at that moment undid the wish, and
the owner's card takes 10 to 37 ms a picture. `Sender::push` now leaves that picture out and the wish stands until it's answered
(`a_start_over_is_heard` in `native/tdstream/tests/lines.rs`: from 98 new starts and 538 ms still to 18 and 100 ms). An earlier try, `a8348327`, treated
pauses apart and made it worse; it's taken back. The owner on `9f9bbacf9`: Native (H.265) "extremely stable … crystal clear and so smooth", Preview (H.264) "extremely bad", and the build of `ab61b40ac`, before both changes, "super smooth", its only fault the freeze. So the preview shares as in `ab61b40ac` again, and only Native answers each wish (`tds_strict`). **Don't change how the preview shares; Native is where it goes on.** **Open:** the owner says Native slows down after a while of sharing. Not here: 600 s simulated and 66 s of the real app stay at 60 fps, the engine at 11.6 MB. Its log now has a line a minute (`the last minute … pictures a second sent, … ms a picture`): ask for it. The log still says `new starts` and `the network paused`.

**Settings are in C++** (`native/engine/settings`), the same as both JavaScript ones on 16,000 random files; nothing uses them yet, the swap will.
`engine` failed once more in `test/link.js` (2 of 90: `addresses windows` link 16, `random 641693`, seed 641691), not explained.

**Waiting for the owner:** whether the freeze is gone with both new builds; if not, those log lines.

**Next, in this order**
1. Their results. When the screen fails: the log's `[tdstream]` lines say which way it took and why it ended.
2. `settings` and `swap`, being written now:
   - `native/engine/settings.*`: `linux/settings.js` and `windows/settings.js` in C++; `test/settings.js` holds it against them. The Mac's `store.js` isn't in.
   - The engine as the program behind the window: `native/engine/app.cpp` (`twindesk-engine`), Windows first (the owner tests there). For now the shell still
     starts it, in Node's place (`<name> Engine.exe` beside it, or `--engine=`), over the same three pipes (`native/engine/window.h`). In: window and pages, tray, settings,
     found devices, pairing, a device's session, the screen, mouse and keys, the clipboard (text and pictures: `ClipOne`, `systemBoard`; `native/shell/test/native-clip.js`), files both ways (`filebox` joins `Files`, `Fx2`, `Receive`, `Sending`, `Outbox` and the Files page's list; `native/shell/test/native-{files,send}.js`), sound (job 3's, merged up to `f516917f4`: `sounds()` in `app.cpp`; `native/shell/test/native-sound.js`; not in: extra speakers of this device, microphone). A call that isn't in is in the log once: `not without Node.js yet: …`;
     its page shows the off state of `native/engine/page-state.json`. The PC's mouse and keyboard over the edge onto an Android device: `crossing()` in `app.cpp` (`KvmInput`, one device, on input's thread with its own helper) and `phonekvm` (`Hand` in `appandroid.cpp`), which turns it into what TwinDesk on the tablet presses and types (its Accessibility service has to be on; `native/shell/test/native-drive.js`). Files copied and pasted with the two shortcuts: `copied()` in `app.cpp` (`FileClip`, `pastefiles.*` for the disk; `native/shell/test/native-fclip.js`); on Windows a paste goes through Explorer's own copy window, on Linux into the folder or app in front (`fm`). Not in: Identify's numbers, the lock key at home. Connecting out to another computer: `out()` in `app.cpp` (`Link`); `now()` is the one session whichever side opened it, `tell()` sends to it; pair, connect by address, the code, forget, connect again, disconnect, and showing the other computer's screen (`native/shell/test/native-guest.js` against a stand-in; two of these apps on one Linux machine paired by code, one showed the other's screen through TdStream and clicked, scrolled and typed in it, by hand). The mouse and keys over a shown screen: `native/screen/hands.h` in the window, `Screens::input()` in the engine; F11 fills the monitor. Not in: the pen, the numbers on F9, dropping files on it, the Mac's window. Not tried: two real computers, today's app as the host, sound as the guest. Start with Windows is in (`startup()`); `native/shell/test/native-pages.js` opens every page on Windows and names what a page asks for that is missing.
   - Then the tray without the window toolkit, and each job's piece.
3. Red on GitHub: `engine-windows` (`docs/native-progress.md`, *Main: joining it*); `engine`, "silence: 8 s for the one in use" as Windows' settings on
   Linux; `mac`, `tdloop … window`, nothing arrives; none of the three explained. `android` fails now and then because Google Play services freeze in the
   emulator and Android ends our app with them.
4. Merging the jobs' branches as they say "ready to merge". All are in as of 31 December, morning.

**Known and open**
- Sound through TdStream: only from TwinDesk without Node.js. USB cable, Tailscale, one port and sharing a single window still use the web view's capture.
- The preview still starts Node.js; its size isn't what 4.0's will be.
- Not tried on real devices: Bluetooth, hardware encoders, Wayland, two computers.
- TdStream being the fastest isn't shown yet.
- `test/ble.js` seed 88 (from 625635) once differed; tdRTC's `drop` test is sometimes late on a busy machine.
- The blur under the title bar while scrolling and Home's "connect a device" are mended on `native` only. Whether 3.6.6 gets that too is the owner's to say.
- Today's app has two of the faults mended here: the helper's wait for Windows' question, and `tdfast`'s slow sleep on some Linux.

**Before anything of this goes to `main`:** squash the first TdStream commits (their wording isn't for `main`), and ask the owner.

**3.6.6, only on their word:** the text is `docs/release-3.6.6.md`. From `main`, with the tag `v3.6.6`: build-android, build-ios, build-mac,
build-linux and release-windows (these two also with full-kvm), build-aur. 22 files and `SHA256SUMS.txt`, then the README's links and `altstore.json`.

## The test

Both new apps. On the PC switch on Mouse, Remote, Pictures, Drag files and Flick; on the tablet Pictures. Normal Wi-Fi.

| Do | Should happen |
|---|---|
| Share the whole PC screen to the tablet | A picture, and the encoder in Share screen says `Hardware (TdStream)` or `Software (TdStream)` |
| Tap, drag, scroll on it | At the right place, without lag |
| Move the mouse while a video plays | It stays smooth |
| The tablet's Wi-Fi off and on | The picture comes back |
| Phone mirroring | Minimise, maximise and close are there |
| Remote touchpad, dragging, Flick, the deck | They work without unblocking the files |
| A picture copied each way | It arrives |

## Building and testing

    native/engine/test/run.sh             the engine against today's code (4 minutes)
    native/shell/build-linux.sh           the window; then native/shell/out/twindesk-shell --app=linux
    native/shell/test/run.sh              the window's test
    WS_MODULE=<ws> xvfb-run -a -s '-screen 0 1280x800x24' node native/shell/test/app.js native
                                          today's whole app under it, with a stand-in tablet

The rest is under *How to test* in `docs/native-progress.md`. GitHub's workflow *Native* (`.github/workflows/tdstream.yml`) does all of it on
Windows, Linux, the Mac and an Android emulator; its job `shell-windows` packs the Windows preview, `android` the other.

To start a new session on this, say:

> Work on TwinDesk 4 as the main session. Fetch, check out `native`, read `docs/native-handoff.md` and `docs/native-progress.md`, follow their
> rules, and go on from *Where main stands*. Commit only as inukaasith, with no co-author or session lines. You may push to `native`.
