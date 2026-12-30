# TwinDesk 4: handoff

For whoever goes on with TwinDesk 4 if the main session ends in the middle, a person or an agent. It holds what isn't in the code:
what the owner decided, where main stands, what comes next. The pieces and jobs are in `docs/native-progress.md`; read both.
**Kept current by main:** in the same push as any change to where main stands. Last: 30 December 2026.

## In one minute

TwinDesk 4.0 is today's app moved to native code: no Electron, no Node.js. The pages stay the same HTML, CSS and JavaScript, shown by the
system's web view. The engine becomes C++ (`native/engine`), with the network's most exposed parts in Rust (`native/tdstream`,
`native/tdfast`). By a rough count a quarter of today's code is replaced, many of the hardest parts among it.

- Work branch: `native`. `main` has 3.6.6, finished and **not released**.
- There's a **preview** people can run: today's app and Node.js under the native window, with native screen capture and TdStream.
- There's an **engine by itself**, without Node (`TwinDesk 4 Engine.exe`): pairs, shares its screen, is controlled. Not joined to the window.
- Four jobs run beside main: kvm, files, sound, phones.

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

**The newest preview**, commit `83e858a03`: [the build](https://github.com/InukaAsith/TwinDesk/actions/runs/52761566518), at the bottom of the
page: `TwinDesk-4-Preview` (Windows) and `TwinDesk-4-Preview-Android`. GitHub keeps builds for a limited time and wants a login; any push that
touches `native/` makes new ones. Android's is an app of its own, `com.twindesk.android.preview`: the owner's tablet refused the one before,
which had the ordinary app's name, even with that app uninstalled. The computer's preview sets up the preview app by adb, not the ordinary one.

**Waiting for the owner:** the test on the PC and tablet. The table is under *The test* below. What they said about the preview before it: once
its files were unblocked, all worked but the screen's sharing, which went through the web view there. This one has `tdscreen` instead, and a
helper that no longer waits for Windows' question about downloaded files. Both pass on GitHub's Windows; neither was confirmed on their PC.

**Next, in this order**
1. Their results. When the screen fails: the log's `[tdstream]` lines say which way it took and why it ended.
2. `engine-windows` red on GitHub, listed in `docs/native-progress.md`, *Main: joining it*.
3. `swap`: `native/engine/engine.cpp` is the start: `Server`, `Pairing`, `Discovery`, `Screens`, `RemoteInput`, `Helper` joined, no window.
   To do: the tray, starting the window (`native/shell`) when it's opened and ending it when it's closed, answering its pages as
   `node/electron.js` and `*/ipc.js` do, then the clipboard, then each job's piece.
4. Settings (`settings`).
5. Merging the jobs' branches as they say "ready to merge".

**Known and open**
- Sound doesn't go through TdStream. USB cable, Tailscale, one port and sharing a single window still use the web view's capture.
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
| Share the whole PC screen to the tablet | A picture, and the encoder in Share screen says `TdStream` |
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
