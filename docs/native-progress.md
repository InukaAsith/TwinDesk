# TwinDesk 4: progress and open pieces

Where the move to native stands, and what can be worked on side by side. Read `docs/native-shell.md` (the rules) first.
Whoever finishes or starts a piece changes its row here in the same commit.

**4.0 ships without Node.js and without Electron.** What still needs them keeps 4.0 from going out.

Work branch: `native`. 3.6 is closed: nothing here goes to `main` or into a release yet.

## Rules for working side by side

1. **Claim first.** Put your branch name in the piece's row, push that, then begin. A row with a name in it is taken.
2. **One branch for each piece**, from the newest work branch: `native-<piece id>`. Merge the work branch into yours before
   you hand it over, and run the tests again then.
   **Every commit is by inukaasith**, author and committer, with no co-author, session or "generated with" lines. No AI
   tool is named in branches, files, commits or their authors; a branch a tool made for itself (`<tool>/…`) isn't pushed.
   Before the first commit: `git config user.name inukaasith && git config user.email inukaasith7@gmail.com`
3. **Stay in your own files.** The shared ones, `loop`, `json.h`, `web`, `crypto.h`, `store.h`, `test/run.sh` and
   `.github/workflows/tdstream.yml`, may be added to, not reshaped: others stand on them.
4. **Don't change the JavaScript.** It still runs the app, and it's what the C++ is held against. If it has a bug, write it
   under *Found on the way* and do as it does.
5. **C++17, no new libraries** without asking; only tdfast and tdstream are Rust. Code taken from others has to be MIT or
   BSD, with its notice in a `THIRD_PARTY.md` beside it.
6. **Every pull of the network, a file or another program is checked** for length and kind before it's used.

## The mouse never waits

Nothing may hold up the pointer, clicks or keys: not files, the clipboard, a shared screen, sound, a slow disk or a busy engine.

- **On the network** input has a lane of its own: its own socket and thread, marked urgent (`native/tdfast`). That's so today.
- **In the engine it isn't so yet. Open, for `kvm`, before it's called done.** `LaneCalls::call` in `native/engine/lane.cpp` hands
  every move, click and key to the engine's main thread (`loop.post`). While that thread is busy, they wait. Seen in the code, not
  measured. Today's app doesn't have this: its helper is a program of its own.
- **What it has to be:** input on a thread of its own from end to end, on both computers: taking it from the system, the lane,
  clicks and keys in their order, putting it into the system. The main thread may wait for the input thread, never the other way.
  No disk, no big message and no lock held for long on it.
- **The test:** freeze the main thread for 300 ms at a time while the mouse moves and clicks. The moves and clicks have to arrive as
  fast as without it, in the same order, each once. It has to fail with the code as it is now.
- **Every other piece:** big work (pictures, files, encoding) goes on a thread of its own, not on the main one, and never on input's.

## What "done" means

- The C++ and today's JavaScript get the same input, scripted and random, and what they say, save and send is the same.
  `native/engine/test/link.js` is the pattern: `guest.js` and `guest.cpp` are both sides behind the same words.
- It runs under the address, leak and undefined-behaviour checkers without a word, and builds with `-Wall -Wextra -Werror`.
- It's in `run.sh` and in CI. A test finishes in about a minute and is never switched off to get green.
- What it does differently on purpose is listed under *Different on purpose*.

## Done

| Piece | Now in | Was | Test |
|---|---|---|---|
| Loop, JSON, settings files, crypto | `native/engine/{loop,json,store,crypto}` | Node, `store.js` | `test/json.js` |
| HTTPS and WebSockets | `native/engine/web` | `ws`, `https` | `test/server.js` |
| Pairing, the host's side | `native/engine/pairing` | `hostpair.js`, `pairfail.js`, `reclaim.js` | `test/pairing.js` |
| Sessions, the host's side | `native/engine/server` | `server.js` (one device) | `test/server.js`, with `link.js` of 5 old releases |
| Files over HTTPS on the session's port, and in parallel ranges that go on where they stopped (fx2) | `native/engine/{files,fx2,fx2engine,http,disk}` | `shared/{fastfile,fx2,fx2-engine}.js` | `test/files.js`, on Linux and macOS |
| Quiet links | `native/engine/quiet` | `shared/quiet.js` | in the two around it |
| Finding devices | `native/engine/discovery` | `{linux,windows}/discovery.js`, `shared/{ifaces,ports}.js` | `test/discovery.js` |
| Multi-device: a link for each computer, who dials whom, its files | `native/engine/links` | `{linux,windows}/mesh/{links,store}.js` | `test/links.js` |
| The host's side with several devices: a session each, the primary one, moving between networks, pairing, vouching for a device, and their files | `native/engine/{meshserver,meshpairing,meshstore}` | `{linux,windows,mac}/mesh/server.js`, `{linux,windows}/mesh/hostpair.js`, `mac/mesh/{pairing,store}.js` | `test/{meshserver,pairing}.js` |
| The two-way switches of each pair, with one device and with several, and asking before a shell | `native/engine/pairsync` | `{linux,windows,mac}/pairsync.js`, `shared/{pairsync-mesh,consent}.js` | `test/pairsync.js` |
| Everything through one port, on the host's side, and the relay (TURN) it, a cable and Tailscale use, on a thread of its own | `native/engine/{turn,oneport.h}` | `shared/{turn,oneport}.js` | `test/{turn,oneport}.js` |
| Sessions through Bluetooth: the pipes, who's near, when it runs, and the helper programs (the radio stays in them, they're native) | `native/engine/{ble,helper}` | `shared/{blepipe,blepolicy}.js`, `{linux,windows}/helper.js` | `test/ble.js` |
| Wi-Fi made for a session on Bluetooth: who hosts, swapping, files that wait, Network fallback | `native/engine/netlink` | `shared/netlink.js` | `test/netlink.js` |
| … its Linux radio, through NetworkManager. The Windows one (`windows/wifi.js`) and the Mac's joining go with their systems | `native/engine/wifi` | `linux/wifi.js` | `test/wifi.js` |
| The computer's certificate on all three systems, and what the system seals (passwords, tokens), as Electron wrote it | `native/engine/{identity,safe}` | `*/identity.js`, Electron's `safeStorage`, `shared/seal.js` | `test/safe.js`, `test/safe-real.js` on GitHub's Mac and Windows |
| Sessions, the guest's side | `native/engine/link`, `routes.h`, `bleinput.h` | `link.js`, `mesh/link.js` (Linux, Windows), `pairlimit.js`, `tailnet.js`, `bleinput.js` | `test/link.js` |
| The clipboard with several devices: text and pictures, what's queued, its history | `native/engine/{clip,cliprules}`, without the systems' own clipboards | `{linux,windows}/mesh/clip.js`, `mac/mesh/clipboard.js`, `shared/clip{image,queue,put,recent,sync}.js` | `test/clip.js` |
| The input lane: offered in hello and welcome, driving, driven, a lane for each device | `native/engine/lane`, over `native/tdfast` | `shared/inputlane.js` | `test/lane.js` (`test/lane.sh` runs it alone) |
| tdRTC: WebRTC of our own | `native/tdrtc` | Chromium's | `test/run.sh`: bad lines, and a real Chromium |
| TdStream: the protocol | `native/tdstream` (Rust) | new | `cargo test`, `tests/real.sh` |
| One screen shared, both ways, through TdStream | `native/engine/{pcscreen,screen,screens,child}`, `native/screen/tdscreen.cpp` | `pcscreen.js`, `screen.js` (Linux) | `test/pcscreen.js`; `native/screen/test/run.sh`: two engines, the picture read back |
| The window on Linux | `native/shell` | Electron | `test/run.sh` |

**Written, not joined to the app:** capture, encoding, decoding and viewing in `native/screen/windows` (Linux's and the Mac's run in
`tdscreen`, a program of its own, gone when nothing is shared or watched). Not tried on
real NVIDIA, AMD or Intel encoders, nor on Wayland.

None of this runs in the app people have: the engine there is still JavaScript in Electron.

## Open pieces

*Needs* is what has to be finished first. Those with a dash can start now, side by side.

### Connections

| Id | Piece | Today's code | Needs | Taken by |
|---|---|---|---|---|
| `mac-link` | The Mac's own server, pairing, link and discovery | `mac/{server,pairing,link,discovery}.js`, `mac/mesh/link.js` | – | |
| `sockets-win` | Loop and web on Windows: `WSAPoll`, Winsock | – | – | |
| `files-mesh` | Files over HTTPS with several devices: `Files` for each session, `meshserver` hands over requests as `server` does | `shared/meshfx.js` | – | |
| `files-receive` | Who takes the files: Send files' receivers, and the half-received ones kept to go on with | `*/filerecv.js`, `mac/drop.js`, `shared/{partials,received,atomicfile}.js` | – | |
| `rtc-turn` | tdRTC through a relay: a TURN client over TCP. A phone on the cable or Tailscale, and everything through one port, have no other way | Chromium's | `share-rtc` | |
| `ble-real` | Bluetooth between real devices through the C++ engine: a computer and a phone, two computers, on each system. Needs somebody with the devices | – | `swap` | |
| `keyring` | The Linux keyring for `Safe::System::passwords` without the window (the lookup is in `native/shell/linux/system.cpp`, `secrets`). On the Mac the Keychain may ask once, as the program isn't the one that saved it | – | – | |

### Screens and sound

| Id | Piece | Today's code | Needs | Taken by |
|---|---|---|---|---|
| `share-rtc` | A screen through tdRTC, for older versions, phones and browsers: `Screens::start` says "has no TdStream" where it goes | `linux/{sender,sender-renderer,screen}.js` | – | |
| `share-pick` | Choosing TdStream or WebRTC, and falling back by itself | new | `share-rtc` | |
| `view-android` | Android's viewer: TdStream in the app (the Rust library through the NDK), the phone's own decoder (MediaCodec) onto a SurfaceView, touch and sound back. WebRTC in the page stays for older computers. The phone's own screen goes out the same way | `android/…/PeerScreen.kt` draws like this already (H.264 over HTTPS), `assets/web/viewer.js` is WebRTC | `share-one` | |
| `sound` | Sound both ways with Opus, in time with the picture | `*/sound.js`, `shared/sound-mesh.js` | – | |
| `speed` | Measured against others at the same settings: TdStream has to be the fastest. **Not shown yet** | – | – | |

### Input and clipboard

| Id | Piece | Today's code | Needs | Taken by |
|---|---|---|---|---|
| `clipboard` | Text, pictures and files | `*/clip.js`, `*/mesh/clip.js`, `shared/clipimage.js` | – | `native-clipboard` |
| `kvm` | Mouse and keyboard crossing between computers, on a thread of their own: *The mouse never waits*, above | `*/kvm.js`, `*/mesh/kvm.js`, `shared/layout*.js` | – | `native-kvm` |

### Windows of the app

| Id | Piece | Today's code | Needs | Taken by |
|---|---|---|---|---|
| `shell-mac` | The window and tray on the Mac: WKWebView | `native/shell/linux` is the pattern | – | |
| `shell-win` | The same on Windows: WebView2 | the same | – | |
| `swap` | The engine is the main program; the window starts when opened and ends when closed | `docs/native-shell.md` | most of the above | |

### Later

Files and folders · phones (mirroring, AirPlay, notifications, calls) · settings, updates, languages · Node deleted · the native
plugin API · window open under 100 MB, download about 15 MB · packages, on Linux beside the Electron one until it's as good.

These get their own rows when the ones they stand on are done. Phones, input and hardware encoding need a real device before
they count as done; so does the Mac, whose CI machine has no Bluetooth, trackpad or second monitor.

## How to test

    native/engine/test/run.sh [seed]     the engine; a seed repeats the random parts
    native/engine/test/files.sh [seed]   of those, only the files over HTTPS
    native/screen/test/run.sh            a screen from one engine to another, start to finish
    native/tdrtc/test/run.sh             tdRTC; ELECTRON=<path to electron> for the one with Chromium
    native/shell/test/run.sh             the window on Linux; ASAN=1 with the checkers
    cargo test --release --manifest-path native/tdstream/Cargo.toml

`native/engine/test/run.sh` gets `ws` from npm the first time (`WS_MODULE=<folder>` to use one that's there). It needs the
release tags for the old clients: `git fetch --tags`.

## Different on purpose

- Messages before pairing or hello may be 256 KB at most, not 16 MB.
- A route has to be a real IPv4 address (`127.0.0.300` was taken before).
- 1,000 devices found at most: a flood of made-up ones ends there.
- The list of devices is sorted by a small table of ours (Latin letters with their accents, signs, digits), not by ICU.
- A name cut at its limit isn't cut through the middle of an emoji.
- Files: the ranges' engine is a thread, not a process of its own, so there's no crash to come back from. One whose size changed
  since it was offered ends at once ("the file changed", "the file shrank"): today's sends too much, or stands still for half a minute.
  No byte for 30 s ends a connection while it's being made too. A range with too few bytes is hung up on, not left waiting.
  A 200 that comes before everything was sent isn't taken for "done". A request without an HTTP version is refused.
- Clipboard: a stamp whose device isn't text, or is over 128 letters, or whose number, hops or list aren't what they should
  be, isn't taken; at most 500 devices' copies are remembered; a number written as text isn't taken for one.
- Several devices, Linux: one whose welcome still waits for the files engine as the computer falls asleep is refused, as on the
  Mac; today it's let in. An id over 128 letters can't be vouched for. The round trip is the session's own socket's everywhere.

## Not moved yet inside finished pieces

- `clip`: the systems' own clipboards, the one with a single device (`*/clip.js`), and files (`*/fclip.js`, `shared/fclip-mesh.js`).
- `server`: files with several devices (`files-mesh`). `mesh/session.js`, which hands each device's messages out, comes with `swap`.
- `link`: a host typed by name, not by number, isn't looked up yet.
- `lane`: no mouse, keyboard or helper is joined to it: that's `kvm`, which gives `LaneMesh` its answers as `*/mesh/kvm.js` does,
  and hands over `Lane::helloField`, `accept` and `LanePool::offer` where `test/lane.cpp` `session()` does. A Mac's lane doesn't follow
  a session that moves to another address yet (`mac/mesh/link.js`: `mac-link`).
  **Tested:** the same made-up packets and messages to it and to `inputlane.js`, lost, twice, reordered or broken: the same clicks, at the
  same places; a lane that goes down and comes back; two devices; the C++ link and server agreeing on one; threads.
  **Not tested:** two real computers, real Wi-Fi, Windows.
- `files`: `receiverHook`, `streamPressure` and `streamReady` of `fastfile.js` come with `files-receive`. `Server::Hooks` has a place for the
  files (`request`, `welcome`, `fx2Port`, `fx2Wait`), and `link` for its part of hello; the app that joins them comes with `swap`.
- `share-one`: how far it is. **Tested** on Linux with X11 (virtual screens, x264): today's `pcscreen.js` and `screen.js` line for line
  with 1500 random scripts; two engines paired over a real session, both ways, the picture's colours read back from the
  viewer's window; another size, stop and start, the capture killed, the connection gone and back, quitting in the middle, an
  older device. **Not tested**: two real computers, hardware encoders, a real window manager, minimizing by hand. The Mac's
  part is built and tried by CI only. Below: what isn't there yet.
- `share-one`: Wayland's picker (the portal over D-Bus; `pcscreen` has its side of it, `pipewire.cpp` takes the stream), the virtual
  monitor for Extend (`vdd.js`; until then Extend is Mirror, as where a desktop can't add one), sound (`sound`), pointer and
  keys from the viewer's window (`kvm`), its bar, full screen and Playback › Steady, several streams of multi-device, Windows.
- `share-one`: a monitor's id is its name on Linux, Electron's number before: a chosen monitor has to be found again by `swap`.

## Found on the way

- `discovery.js`: a phone whose beacon has no name gets none, and with a second device in the list sorting throws
  (`undefined.localeCompare`). The C++ one gives it an empty name.
- `linux/mesh/clip.js`: on Wayland `availableFormats()` is a promise, so a picture that isn't sent never logs that it stays here.
- `shared/mesh.js`: the clipboard remembers any number of devices a peer makes up. The C++ one stops at 500.
- `mac/mesh/clipboard.js`: `destroy()` leaves the timer for what waits running.
- `{linux,windows}/mesh/clip.js`: a removed device's waiting copies are kept until the app ends; the Mac drops them.
- `tdfast`, **mended**: on a Linux whose clock ticks 250 times a second, new pointer moves left every 8 ms, not every 2, as its thread's
  sleep of 1 ms is rounded up. A move that's due now goes from the one that comes next: 2.4 ms measured. What's sent is the same.
- `tdfast`: a move and a click that arrive on the lane and on the session in the same few microseconds: the click may count just before
  the lane's thread has handed that move over. Seen in the code, not in a test; today's helpers have it too.
- `*/mesh/kvm.js` never tells the helper's lane that it isn't driven any more (`LaneDriven.home`, which the one-device `kvm.js` calls), so
  a late move may still come after the pointer went home. The C++ `LaneMesh` has `home` for `kvm` to call.
- `fx2-engine.js`: a host whose guest went after some of a file's ranges, before it asked for the rest, notices nothing for 10 minutes
  (no connection is open to break). The receiver's `file.done {again}` ends it, but only for a file that can go on where it stopped
  (`filedrop.js`). The C++ one waits as long.
- `linux/settings.js` `pairSync()`: with one device, the switches fill its limit of 10 and the shared values (Playback, gestures,
  Bluetooth…) come 11th, so they're lost at every start. Windows allows 20, and also keeps `rezume`, `res`, `syncPads` and `ble`.
  For whoever does the settings: Windows' way on both.
- `mac/mesh/main.js`: with several devices, `ble` and `res` from another device go to `setSharingOpts`, not to where they're read
  (`setKvm`, `setStreamMaxHeight`): the switch doesn't move, and `sharing` gets a value nobody reads. For `swap`: as `mac/main.js` does.
- `shared/blepipe.js` `BleGuest.open()`: the same host asked for twice within 15 s: the first one's time running out ends the second too,
  though it may be open already. The C++ one tells the first at once that it was asked for again.
- Bluetooth is made up in `test/ble.js` (a helper that isn't one, real connections on this computer). No radio was tried.
- Wi-Fi in `test/wifi.js` is made up too: an `nmcli` that's a script. No adapter was tried.

## Handover

Each piece: what's there, what isn't, where to go on. One heading a piece.

### files

Branch `native-files-https`, with `native` merged in. Finished as listed under *Done*; nothing of it is joined to the app yet.

**Done**
- `http`: HTTP/1.1 as server and client, on the session's port (`Server::Hooks::request`) and unencrypted on one of its own.
- `files`: `fastfile.js`, one stream a file. `fx2`, `fx2engine`: ranges in parallel that go on where they stopped. `disk`: files read and
  written on threads. The app makes one `Net` for `Files` and for `Server::Hooks::net`.

**Tested**
- `test/files.sh` (in `run.sh`; on macOS the CI job `engine-mac`): C++ and today's JavaScript in all four pairs of host and guest: sizes,
  many at once, missing and changed files, wrong tokens, refused, cancelled, cut, stalled, gone on with, broken requests and
  answers, random storms. The thread checker over both ways: storm, sizes, cut, cancelled, going on.

**Not tested:** two real computers, real Wi-Fi, a phone, Windows, how fast it is next to today's.

**Off the main thread:** a file's connections are on a thread of their own (`Net` in `http.h`): reading, writing, encryption. `Disk`'s threads
read and hash it, the ranges' engine is a thread too. Measured on one computer, 100 MB as one stream over HTTPS, ordinary build: the main
thread's work went from about 80 to 12 ms where it's sent, from about 65 to 40 where it comes in (what's left hands the bytes to the
receiver, 64 KB at a time). `load` in `test/files.js` fails if it comes back. **Still there:** the TLS handshake of a connection
to the session's port, as that port is `web`'s; once for each connection, not for each file.

**What comes next, in this order**
1. `files-mesh`, then `files-receive`.
2. Windows, after `sockets-win`.
