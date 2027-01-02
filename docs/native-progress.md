# TwinDesk 4: progress and open pieces

Where the move to native stands, and what can be worked on side by side. Read `docs/native-shell.md` (the rules) first.
Whoever finishes or starts a piece changes its row here in the same commit.
What the owner decided and where the main session stands: `docs/native-handoff.md`.

**4.0 ships without Node.js and without Electron.** What still needs them keeps 4.0 from going out.

Work branch: `native`. 3.6 is closed: nothing here goes to `main` or into a release yet.

## Now: who does what

**The owner's word to every agent, 31 December, afternoon:** "we need this batch working and rest of the features ready before the next limit hit". So: what you have now working and pushed first, then the rest of your features.
Also: "keep up with main first and work": merge `origin/native` into your branch and read what main wrote before you go on.
And: "all must be out of main thread": pictures, sound, files and encoding go on threads of their own.

Written 30 December 2026; on 31 December every job's branch was merged (`docs/native-handoff.md`). Four sessions beside the main one. Everything from the earlier branches is in `native`: start from there.
Were you told a number? That's your job. If not, fetch, and take the first job whose rows
under *Open pieces* still say "job" and its number in *Taken by*: a branch's name there means somebody has it.

| Job | Branch | In short |
|---|---|---|
| Main | `native` | Joins the engine to the window (`swap`), settings, the previews, Windows' failing engine tests, merges the others |
| 1 | `native-kvm` | Mouse and keyboard crossing between computers |
| 2 | `native-files` | Files, received files, what's dragged here, and the clipboard's open parts |
| 3 | `native-sound` | Sound, then tdRTC through a relay |
| 4 | `native-phones` | Android phones: adb, scrcpy, control, their screen |

**To begin**

    git fetch origin && git checkout -B <branch> origin/native
    git config user.name inukaasith && git config user.email inukaasith7@gmail.com

`native-kvm` is there from before with nothing `native` lacks, so this only moves it forward. If it has commits `native` doesn't,
somebody is on it: ask. Then read *Rules for working side by side*, *The mouse never waits*, *What "done" means* and `docs/native-shell.md`,
put your branch in your row, push, begin. Your tool may add co-author or session lines, or want a branch named after itself: rule 2 goes first.

**For all four**

- **Classes, not programs.** Your piece is a class with `Hooks` for what it needs and says, as `screens.h` and `clip.h` are, and doesn't
  know the app. Only main edits `engine.cpp`, `native/shell` and what joins pieces. Need something changed in another job's file? Write
  what and why under your heading in *Handover*, and go on with a stand-in.
- **Your files are new ones**, named in your job. In the shared ones (rule 3, `test/run.sh`, `tdstream.yml`) only add lines.
- **Linux, Windows and the Mac**: the engine now builds on all three, so write for all three at once.
- **Push constantly** (the owner's word, 31 December: finished pieces sat unpushed for hours, and two were written again by somebody else). Commit and push to your
  own branch after every piece or step that builds, **before** a long test run, and before you stop for any reason. Say in the commit or under *Handover* what isn't
  tested yet: pushed doesn't mean ready to merge. Each push starts about 18 jobs on GitHub, which runs few Macs at once: put `[skip ci]` in the message of a push that's
  only to keep the work safe, and leave it out when a step is done. Before you write something, `git fetch` and look on the others' branches whether it's there.
- **In this file** change only your row and your heading in *Handover*. Say what was tested, what wasn't, what's next.
- **Handing over:** merge `origin/native` in, test again, push, and write "ready to merge" under your heading. Main merges it. Don't push
  to `native` or `main`, don't open a pull request, don't release. Then go on with the next step of your job without waiting.
- **No session has the devices.** The owner has one PC (Windows and Linux on it) and an Android tablet. What needs a real device is
  written down as not tested, never as done.

### Job 1: mouse and keyboard

Rows: `kvm`. Files: `native/engine/{kvm,meshkvm,presets}.*`, `test/kvm.*`. Where it stopped: *Handover*, `kvm`.

1. `shared/{key-presets,preset-input}.js`.
2. `*/mesh/kvm.js` and `shared/kvm-edges.js`, then `*/kvm.js` for one device: classes that live on `Input`'s thread (`input.h`).
3. Joined to the lane: `LaneMesh`'s answers, `Lane::helloField`, `accept`, `LanePool::offer`, `home`.
4. Taking input and putting it in stays in today's helpers (`windows-helper`, `linux-helper`, `mac-helper`): speak to them through
   `helper.h`, but never by way of the main thread.
5. Movements, clicks and scrolls on lanes of their own, the keyboard first.

Done when the same made-up steps give the same answers as today's, and `test/input.cpp`'s measure holds with the crossing in it: the main
thread stopped for 300 ms, and moves, clicks and keys no later for it.

### Job 2: files and clipboard

Rows: `files-mesh`, `files-receive`, `clipboard`. Files: `native/engine/{filesmesh,receive,drop,fclip}.*`, their tests, and `files`, `http`,
`fx2*`, `disk`, `clip*`, `board*`. Where it stopped: *Handover*, `files` and `clipboard`.

1. `files-mesh`: `Files` for each session, `meshserver` handing over requests as `server` does.
2. `files-receive`: `*/filerecv.js`, `mac/drop.js`, `shared/{partials,received,atomicfile}.js`.
3. Sending: `*/filedrop.js`, `shared/filedrop-mesh.js`.
4. The clipboard with a single device, then files copied and pasted: `*/fclip.js`, `shared/{fclip-mesh,pastefiles}.js`.
5. The one stream's encryption off the main thread. **Done**, on `native-files`.
6. `board_win.cpp` on a real Windows: in CI's `engine-windows`, "a picture that comes in pieces, a password manager's mark, nothing,
   rubbish" fails in `test/board.js`. That one is yours, not main's.

Names of files come from other devices: no path out of the folder, no reserved Windows name, nothing overwritten. Test those first.

### Job 3: sound

Rows: `sound`, then `rtc-turn`. Files: `native/screen/sound*` and each system's folder there, `native/engine/{sound,soundmesh}.*`,
`native/tdrtc` for the relay.

1. Capturing and playing on each system: PipeWire or PulseAudio (`linux/loopback.js`), WASAPI (`windows-helper/src/SoundCapture.cs`),
   the Mac's (`mac/audio*.js` and its helper). In a program of its own, as `tdscreen` is, gone when nothing sounds. With Opus.
2. Through TdStream: `tds_sound` and the `sound` callback are in `tdstream.h`, nothing calls them yet. In time with the picture; a lost
   packet is filled in, the wait stays short. Then the Android viewer, which has no sound over TdStream.
3. Through WebRTC for every older device: `audio.offer` and `audio.policy` as `*/sound.js` has them, over `tdrtc`.
4. Several devices, which one sounds where: `shared/{sound-mesh,sound-route,sound-outs,sound-local}.js`.
5. `rtc-turn`: a TURN client over TCP in `tdrtc`. A phone on the cable, Tailscale and one port have no other way.

Done when a tone played into one side comes out of the other, measured (level, gaps, delay), over both ways, with loss, and against
today's app in a real Electron, as `native/screen/test/today.js` does for the picture.

### Job 4: Android phones

Rows: `phones-adb`, then `phones-hub`. Files: `native/engine/{adb,scrcpy,phoneinput,phonebridge,phoneview}.*`, their tests.

1. `*/adb.js` and `shared/{adbmdns,adbqr,adbrest,adbtrack}.js`: finding, pairing, connecting. Speak to the `adb` program as today.
2. `*/scrcpy.js`: a session's three streams, its messages and its picture.
3. `*/phone-bridge.js`, `shared/{phoneinput,phonemodes}.js`, `*/android-keys.js`. What moves the pointer goes on `Input`'s thread.
4. `*/phoneview.js`: which windows there are, their sizes and states. The picture goes to `native/screen`'s viewer (`View`), a
   program of its own, with minimise, maximise and close.
5. `phones-hub`: `shared/{phonehub,phonehub-link,ancs*,callbridge,callring}.js`, `*/{notifs,callaudio}.js`.

Tested against a stand-in `adb` and scrcpy server with the same made-up answers for the C++ and the JavaScript, broken and cut off ones too.

### Main: joining it

1. `swap`: the engine as the main program with the tray, the window started when it's opened and ended when it's closed. First with
   pairing, one screen and the clipboard; each job's piece as it's ready.
2. Settings and their messages to the pages.
3. `engine-windows` red on GitHub: `test/server.js` "asleep", `test/links.js` "busy", `test/discovery.js` "ask", and now and then
   `test/link.js`. Whether it's the C++, the test's timing or Windows isn't known yet.

**Free, for whoever finishes first:** `shell-mac`, `keyring`, `updates`. Claim it as in rule 1.

## Rules for working side by side

1. **Claim first.** Put your branch name in the piece's row, push that, then begin. A row with a name in it is taken.
2. **One branch for each job**, from the newest work branch (*Now*, above): `native-<name>`. Merge the work branch into yours before
   you hand it over, and run the tests again then.
   **Every commit is by inukaasith**, author and committer, with no co-author, session or "generated with" lines. No AI
   tool is named in branches, files, commits or their authors; a branch a tool made for itself (`<tool>/…`) isn't pushed.
   Before the first commit: `git config user.name inukaasith && git config user.email inukaasith7@gmail.com`
3. **Stay in your own files.** The shared ones, `loop`, `json.h`, `web`, `crypto.h`, `store.h`, `test/run.sh` and
   `.github/workflows/tdstream.yml`, may be added to, not reshaped: others stand on them.
4. **Don't change the JavaScript.** It still runs the app, and it's what the C++ is held against. If it has a bug, write it
   under *Found on the way* and do as it does.
5. **C++17. Any library that's needed** may be used, and nothing today's app does may be lost; only tdfast and
   tdstream are Rust. Code taken from others has to be MIT or BSD, with its notice in a `THIRD_PARTY.md` beside it.
6. **Every pull of the network, a file or another program is checked** for length and kind before it's used.

## The mouse never waits

Nothing may hold up the pointer, clicks or keys: not files, the clipboard, a shared screen, sound, a slow disk or a busy engine.

- **On the network** input has a lane of its own: its own socket and thread, marked urgent (`native/tdfast`). That's so today.
- **In the engine, taken from it whole:** `KvmInput` (`native/engine/kvminput.h`) takes input from its helper, decides and sends it on the lane, and
  the other way round, without the main thread. Every engine that shares a mouse makes one; no lane is made on the main thread's loop.
- **Movements, clicks and scrolls each go on a lane of their own** (done, *Handover*, `kvm`), so that movements stay the fastest. A click still lands where the
  pointer was when it was made.
- **The keyboard gets the priority** as well.
- **The thread** is `Input` in `native/engine/input.h`: the main thread may wait for it (`ask`), and it only leaves things for the main one (`tell`).
  **Still open:** `Server` and `Link` have to get their lanes from it (`KvmInput::lane`, `offer`) when `swap` joins them.
- **What it has to be:** input on a thread of its own from end to end, on both computers: taking it from the system, the lane,
  clicks and keys in their order, putting it into the system. The main thread may wait for the input thread, never the other way.
  No disk, no big message and no lock held for long on it.
- **The test**, `test/input.cpp`: the main thread stops for 300 ms at a time while the mouse moves and clicks a thousand times a second.
  Through one computer, 95 of 100 took less than: moves 2.2 ms and clicks and keys 0.4 ms, the same as without the stops, in order, each
  once. On the main thread, as it was: 288 and 285 ms, which the test has to see too.
- **The crossing itself** goes on the lane as well (`Lane::cross`, `docs/protocol.md` `il`): over, back and let go of no longer wait for either main
  thread. Only between two native engines, and not with files, whose work is the main thread's. Without a lane (Input protocol: TCP, one port for
  all, Bluetooth) it waits for the session as before. `test/kvminput.cpp`: 100 times over and back with the main thread stuck all along.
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
| … its Linux radio, through NetworkManager. The Mac's joining goes with its system | `native/engine/wifi` | `linux/wifi.js` | `test/wifi.js` |
| A Windows PC's Wi-Fi for that: hosting with Wi-Fi Direct, joining with `netsh`, Location switched off, Wi-Fi that was off | `native/engine/wifiwin` | `windows/wifi.js` | `test/wifiwin.js` |
| The computer's certificate on all three systems, and what the system seals (passwords, tokens), as Electron wrote it | `native/engine/{identity,safe}` | `*/identity.js`, Electron's `safeStorage`, `shared/seal.js` | `test/safe.js`, `test/safe-real.js` on GitHub's Mac and Windows |
| The Mac's own: its link with one device, its discovery (several addresses for a device, the best network first), a session moving to a better network by itself, which network an address is on | `native/engine/{maclink,upgrade,lantype}`, and in `server`, `pairing`, `link`, `links`, `discovery` | `mac/{server,pairing,link,discovery}.js`, `mac/mesh/{link,links}.js`, `shared/lantype.js` | `test/{maclink,link,links,server,pairing,discovery}.js` |
| Sessions, the guest's side | `native/engine/link`, `routes.h`, `bleinput.h` | `link.js`, `mesh/link.js` (Linux, Windows), `pairlimit.js`, `tailnet.js`, `bleinput.js` | `test/link.js` |
| The clipboard with several devices: text and pictures, what's queued, its history | `native/engine/{clip,cliprules}`, without the systems' own clipboards | `{linux,windows}/mesh/clip.js`, `mac/mesh/clipboard.js`, `shared/clip{image,queue,put,recent,sync}.js` | `test/clip.js` |
| The clipboard with a single device: the same, and the copies made while it's away | `native/engine/clipone`, over the same rules | `{linux,windows}/clip.js`, `mac/clipboard.js` | `test/clipone.js` |
| Files dragged here across the edge, Explorer's own copy of a paste, and Linux' file manager: the folder in front or under the pointer, files shown in it | `native/engine/{dragin,fm}` | `{windows,linux}/dragrecv.js`, `linux/fm.js` | `test/dragin.js` |
| Files copied on one computer and pasted on another, with one device and with several: the shortcuts, offers, asking for them, where they go | `native/engine/fclip`, without the disk and the system's clipboard | `{linux,windows,mac}/fclip.js`, `shared/{fclip-mesh,pastefiles}.js` | `test/fclip.js` |
| The input lane: offered in hello and welcome, driving, driven, a lane for each device | `native/engine/lane`, over `native/tdfast` | `shared/inputlane.js` | `test/lane.js` (`test/lane.sh` runs it alone) |
| The layout: the grid, the monitor map, where the pointer crosses | `native/engine/layout` | `shared/layout.js`, `shared/layout-world.js` | `test/layout.js` |
| Settings: what a file may hold, and a change to it | `native/engine/settings` | `linux/settings.js`, `windows/settings.js`, but folder names aren't put in NFC yet | `test/settings.js` (runs on Linux for both systems' files; not in `run-windows.sh` yet) |
| The app without Node: window, tray, settings, pairing, screen, mouse | `native/engine/{app,window}`, `page-state.json` | `*/main.js` (`buildState`), `*/ipc.js`, `native/shell/node` | `native/shell/test/{preview-share.js,preview.ps1}` |
| Key presets and the modifier table, for whichever computer drives this one | `native/engine/presets` | `shared/{preset-input,modmap}.js`, the checks of `shared/key-presets.js` | `test/presets.js` |
| The one map of the mesh: kept, edited, sent to the others, with every device's monitors | `native/engine/layoutsync` | `{linux,windows,mac}/mesh/layout-sync.js`, `normalizeDisplays` of `shared/screen-mesh.js` | `test/layoutsync.js` |
| What `kvm` stands on: keys across layouts, the lock and jump keys, Caps Lock, summed moves, portals | `native/engine/keys`, `moves.h`, `portals` | `shared/{keylayout,cursorlock,jumpkeys,crossing,capsync,kvm-moves,silence,cursor-portals}.js` | `test/keys.js` |
| The crossing between several computers (`kvm`): taking and being taken, portals, the lock, drags, gestures, a phone through another computer | `native/engine/meshkvm`, `moves.h` | `{linux,windows,mac}/mesh/kvm.js`, `shared/{kvm-edges,wheelscale}.js` | `test/kvm.js` |
| The crossing on input's own thread (`kvm`), with its helper, its lanes and the layout: what the main thread knows goes in, what comes of it is told | `native/engine/kvminput` | the wiring in `linux/mesh/main.js` | `test/kvminput.cpp`, `test/kvmreal.sh` |
| The crossing with one device (`kvm`): the same, and where the other computer's monitors touch ours | `native/engine/{kvm,kvmmap,kvmparts}` | `{linux,windows,mac}/kvm.js`, `shared/{kvm-map,kvm-geom}.js` | `test/kvm1.js` |
| Android phones, the first part: finding `adb`, pairing (code and QR), connecting, commands, the phones on the network and by cable; programs run on a thread | `native/engine/{adb,program}` | `{linux,windows,mac}/adb.js`, `shared/{adbtrack,adbmdns,adbqr}.js` | `test/adb.js` |
| A session with a phone: its screen, sound and control through `adb`, or straight over Wi-Fi (Skip adbd); keys, touches, scrolls, its clipboard, app windows, cameras. And the mouse and keyboard through TwinDesk on the phone, and which of the two ways | `native/engine/{scrcpy,phoneinput}` | `{linux,windows,mac}/{scrcpy,android-keys}.js`, `shared/{phoneinput,phonemodes}.js` | `test/scrcpy.js` |
| The way to a phone: finding it on Wi-Fi, on the cable and in TCP mode, pairing with its code, setting it up, its one control session, letting go of `adb` while nothing uses it, where its sound comes from, the full app onto it, its copies in the background | `native/engine/phonebridge` | `{linux,windows,mac}/{,mesh/}phone-bridge.js` but for the driving, `shared/{adbrest,listenerfix,clippoll}.js` | `test/phonebridge.js` |
| A phone's screen without wireless debugging, as it sends it itself | `native/engine/nativescreen` | `shared/nativescreen.js` | `test/phoneapps.js` |
| A phone's apps in windows, what's under them: whose app it is (work profile, clone), its display's size, turning with it, starting it | `native/engine/phoneapps` | `shared/{phoneusers,appsize,appturn,appstart}.js` | `test/phoneapps.js` |
| A phone's windows: its screen, its apps, its camera, an iPhone's by cable or through another computer, sound and microphone; their sizes, buttons, keys, swipes, the lock screen, and on the Mac the phone's own screen left dark | `native/engine/{phoneview,phoneshow,apppanel,phonelock,phonekeys}` | `{linux,windows,mac}/phoneview.js`, `mac/app-panel.js`, `shared/{devadb,phonetype,phonechat,uhidkbd}.js` | `test/phoneview.js` |
| Calls, Messages, Photos and Files of a phone: what each page asks and gets, a call and where its sound goes, which of several phones it's for, texts marked or deleted, the backup of texts and calls | `native/engine/{phonehub,appphone}` | `shared/{phonehub,phonehub-link,textbackup,smsmanage}.js` | `test/phonehub.js` |
| An iPhone with no app on it, over Bluetooth: its notifications, calls (who, Answer, End, its sound here or there), what it plays, its battery, contacts and past calls, answering its texts, pairing it, and what the TwinDesk app there is told | `native/engine/{ancs,ancspeople,ancscall}` | `shared/{ancs,ancsfeed,ancslog,ancsmanager,ancsapp,ancsbook,ancstext,ancscall}.js` | `test/ancs.js` |
| Notifications between devices, both ways, with one device and with several: what's sent and shown, quiet hours, apps kept quiet, codes copied, answers and buttons, progress, the cards and capsules of our own, and Linux' own side of it (not joined yet: *Handover*) | `native/engine/{notifs,notifpop,notifrules,notifylinux}` | `{linux,windows,mac}/{,mesh/}notifs.js`, `shared/{notifacts,notifrules,notifpop,notif-guard,notificon,otp,linuxnotify,imgsize}.js` | `test/notifs.js` |
| Backups of a phone's photos and contacts here, the disk on a thread of its own (joined: `appphone`) | `native/engine/{phonebackup,vcard,inorder}` | `shared/{photo-backup,contacts-backup,vcard}.js` | `test/phonebackup.js` |
| Photos and files dragged out of the phone's pages and the tray, videos played, the tray itself; the copies are deleted on a thread (`phoneout` joined: `appphone`; the tray not yet) | `native/engine/{phoneout,phonetray,jspath.h}` | `shared/{phoneout,phonetray}.js` | `test/phoneout.js` |
| Internet over USB: the switch, the cable, the handshake, the relay of the phone's packets, on a thread of its own (joined: `appphone`) | `native/engine/{tether,tetherrelay,sockets}` | `shared/{tether,tetherrelay}.js` | `test/tether.js` |
| The phone's internet here: the proxy (HTTP, SOCKS5) on a thread of its own, this computer's proxy setting on Windows and GNOME, put back after a crash (joined: `appphone`) | `native/engine/{phonenet,weburl,sockets}` | `shared/phonenet.js` | `test/phonenet.js` |
| Shared folders with a phone, both ways: its folder here as a volume, this computer's there; the servers on a thread of their own (joined: `appphone`) | `native/engine/{foldershare,shareserver,mounter}` | `shared/foldershare.js`, `shared/drive-folders.js` (`forDevice`), the mounters of `*/phonedrive.js` | `test/foldershare.js` |
| The Mount page: the phone's storage as a drive, through `adb`; whether a phone is on the cable (joined in `app.cpp`) | `native/engine/{phonemount,usbadb}` | `{shared,linux,windows,mac}/phonedrive.js`, `shared/usbadb.js` | `test/phonemount.js` |
| The phone window's Screenshot and Record on the disk; the full Android app from the release, checked and kept | `native/engine/{mirrorsave,androidfull}` | `shared/{mirror-save,androidfull}.js` | `test/phonesave.js` |
| Audio › Microphone: this computer's microphone on another one and back, following the selected device or the mouse. Linux does it in `tdsound`, without the echo of what any program plays (today only TwinDesk's own sound is taken out), and plays into the TwinDesk microphone; Windows keeps today's hidden page for it | `native/engine/{mic,appmic}`, `native/screen/{mic.h,linux/mic.cpp,linux/voice.cpp}`, `native/tdvoice` (Rust: WebRTC's echo canceller, noise and gain) | `shared/{mic,mic-renderer}.js`, `linux/mesh/hub.js`, `shared/mesh-shadow.js` | `test/mic.js`, `test/app-mic.js`, `native/screen/test/mic.js`; not heard on a real microphone, nor on Windows |
| A phone over Tailscale gets a relay for its pictures and sound | `native/engine/tailturn.h` | `shared/tailturn.js` | by hand |
| A phone's calls heard and spoken here: over Bluetooth on Linux (BlueZ, PipeWire), Windows and the Mac (`macshare-calls`), over TwinDesk's own connection, and an iPhone's through the microphone and speaker picked | `native/engine/{callaudio,callsound}` | `{linux,windows,mac}/callaudio.js`, `shared/{callsound,callbridge}.js` | `test/callaudio.js` |
| This computer's mouse and keyboard on a phone, for all six versions, with the PIN pad and typing as a hardware keyboard. | `native/engine/phonekvm` | the driving half of `{linux,windows,mac}/{,mesh/}phone-bridge.js`, `shared/{phonewake,phonechat,phonetype,uhidkbd,pinch}.js` | `test/phonekvm.js` |
| tdRTC: WebRTC of our own | `native/tdrtc` | Chromium's | `test/run.sh`: bad lines, and a real Chromium |
| TdStream: the protocol | `native/tdstream` (Rust) | new | `cargo test`, `tests/real.sh` |
| One screen shared, both ways, through TdStream | `native/engine/{pcscreen,screen,screens,child}`, `native/screen/tdscreen.cpp` | `pcscreen.js`, `screen.js` (Linux) | `test/pcscreen.js`; `native/screen/test/run.sh`: two engines, the picture read back |
| A screen through WebRTC, both ways: older versions, phones, browsers | `native/engine/{sender,role}`, `native/screen/rtc` | `sender.js`, `sender-renderer.js`, `monitor.js` (rtc), `swapRole` | `test/sender.js`; `native/screen/test/today.js`: with today's app in a real Electron |
| KDE's own moving of windows on Wayland: dragged to the edge, on at the other computer, and back; the part in KWin and what installs it stay as they are (joined in `apppcapps`, for the Full KVM edition as today; never tried on a real KDE) | `native/engine/kdemoves*` | `linux/kde/{moves,component,geometry}.js` | `test/kde.js` |
| One window's picture on Linux, X11 and KDE on Wayland, with its menus, through WebRTC (not joined: `peer-apps`) | `native/screen/kdeframes`, `native/screen/linux/{kde,x11}` | `linux/sender.js` with a window, `linux/kde/{frames,layers}.js` | `native/screen/test/{windows,kdeframes}.js` |
| The screen on Wayland: the desktop's own picker, asked once until sharing is stopped, and its monitors as Wayland has them | `native/screen/linux/{portal,portalask,outputs,pipewire}`, `native/engine/screens` | Electron's | `native/screen/test/portal.js`: a real PipeWire and compositor (Weston), a stand-in for the desktop's portal |
| Extend's virtual monitor on Linux: GNOME, Sway, X11, NVIDIA's driver. Joined | `native/engine/vdd_linux` | `linux/vdd.js` | `test/vdd.js`; `test/vdd-sway.sh`: a real Sway; `test/app-extend.js`: in the app |
| The window on Linux | `native/shell` | Electron | `test/run.sh` |
| The window on Windows: WebView2, all that Linux's has, global shortcuts, screen capture in a page | `native/shell/windows` | Electron | `test/run-windows.sh`, in CI |
| Messages' chat apps from a phone, each phone's kept | `native/engine/chats` | `shared/chats.js` | `test/chats.js` |
| Keep history: the clipboard's Recent and the notifications, encrypted, and the page's card | `native/engine/history` | `shared/{histkeep,histkeeper}.js` | `test/history.js` |
| What Search knows of the pages, for plugins | `native/engine/searchindex.h`, made from today's | `shared/search-index.js` | `test/searchindex.js` |
| The log, crash.log, the verbose log, link-stats | `native/engine/applog` | `shared/applog.js` | `test/debug.js` |
| Logs of the other devices, kept here | `native/engine/peerlogs` | `shared/peerlogs.js` | `test/debug.js` |
| Debug between devices: asking, answering, passing on, by the rules | `native/engine/meshdebug` | `shared/meshdebug.js` | `test/debug.js` |
| The main thread stuck: said, started again | `native/engine/watchdog` | `shared/watchdog.js` | `test/debug.js`, `test/watchdog.cpp` |
| This computer's debug tools: status, diagnostics, commands, pictures, an update that's sent | `native/engine/debuglocal` | `shared/debuglocal.js` | `test/debuglocal.js` |
| The Debug tab, phones in it, an update sent to another device, the Local API's debug | `native/engine/debugdesk` | `shared/{debug-start,debug-settings,phone-debug}.js` | `test/debugdesk.js` |
| The other device's controls on Overview, and this computer's for it, with one device or several; which TwinDesk the other one has | `native/engine/devctl` | `shared/{devctl,devctl-mesh,appinfo}.js`, `viaAdb` of `shared/devadb.js` | `test/devctl.js` |
| This computer rung, locked, asleep, its Bluetooth, Do not disturb, volume and battery; restarted or shut down by a mesh manager | `native/engine/devlocal` | `shared/devlocal.js` | `test/devctl.js` |
| How busy this computer is, for a phone's widget | `native/engine/perf` | `shared/perf.js` | `test/devctl.js` |

| What a viewer does on the screen, for the helper: pointer, stylus, fingers, wheel, keys | `native/engine/remoteinput` | `windows/remote-input.js` | `test/remoteinput.js` |
| The Android viewer: TdStream onto a SurfaceView; WebRTC in the page for older computers and when TdStream finds no way | `android/`, `native/tdstream` through the NDK | the page | CI's `android` (an emulator); no real device yet |
| The iPhone and iPad viewer: TdStream decoded by VideoToolbox under the page, its sound; WebRTC in the page for older computers, on the cable, over Bluetooth and when TdStream finds no way | `native/screen/ios`, `ios/TwinDesk/Core/TdPicture.swift` | the page | the workflow *Native iPhone* (an iPhone and an iPad in the simulator); no real device. Built in only when `native/screen/ios/build.sh` has run, so today's releases stay as they are |

**In the preview on Windows,** this computer's screen goes out by `tdscreen` for every device: TdStream, or WebRTC (`tdrtc`, now on Windows
too) where there's none. The page's own capture is left for what needs a relay (cable, Tailscale, one port). No sound with it yet.

**Tried by the owner** on the PC with the tablet, in the preview before this one: all of it worked once Windows no longer held up the helper (a
question it asks for downloaded files; the helper now goes on without the answer, `StartCursorGuard`), but the screen's sharing, which was the
page's there. `tdscreen` between those two hasn't been tried yet.

**To try, without Node:** `native/engine/engine.cpp`, the engine by itself: a device finds the computer, pairs, sees its screen through
TdStream and controls it. The mouse and keys go through today's Windows helper. No window, clipboard, files, sound or Bluetooth in it.
In the preview's folder as `TwinDesk 4 Engine.exe`; `test/engine.js` tries it on Linux.

**Written, not joined to the app:** capture, encoding, decoding and viewing in `native/screen/windows` (Linux's and the Mac's run in
`tdscreen`, a program of its own, gone when nothing is shared or watched). Not tried on
real NVIDIA, AMD or Intel encoders, nor on Wayland.

None of this runs in the app people have: the engine there is still JavaScript in Electron.

## Open pieces

*Needs* is what has to be finished first. Those with a dash can start now, side by side.

### Connections

| Id | Piece | Today's code | Needs | Taken by |
|---|---|---|---|---|
| `sockets-win` | Loop, web, files and helper programs on Windows. **Written**, builds and mostly passes on a real Windows; what fails there is under *Now* | – | – | `native` |
| `files-mesh` | Files over HTTPS with several devices: `Files` for each session, `meshserver` hands over requests as `server` does | `shared/meshfx.js` | – | `native-files` |
| `files-receive` | Who takes the files: Send files' receivers, and the half-received ones kept to go on with | `*/filerecv.js`, `mac/drop.js`, `shared/{partials,received,atomicfile}.js` | – | `native-files` |
| `rtc-turn` | tdRTC through a relay: a TURN client over TCP. A phone on the cable or Tailscale, and everything through one port, have no other way | Chromium's | – | `native-sound` |
| `ble-real` | Bluetooth between real devices through the C++ engine: a computer and a phone, two computers, on each system. Needs somebody with the devices | – | `swap` | |
| `keyring` | The keyring on Linux for `Safe` without the window. **Written**, with KDE's wallet, which the window doesn't know; ready to merge (*Handover*). On the Mac the Keychain may ask once, as the program isn't the one that saved it | – | – | `native-keyring` |

### Screens and sound

| Id | Piece | Today's code | Needs | Taken by |
|---|---|---|---|---|
| `share-pick` | Choosing TdStream or WebRTC, and falling back by itself | new | – | done: `native-share-pick` |
| `view-android` | **Written.** Left: a real device, sound, a zoomed-in part in full detail, touches on TdStream's own lane, the phone's own screen going out the same way | – | `sound` | `native` |
| `view-ios` | **Written.** Left: a real device, a line that goes to Wi-Fi and back, the hardware decoder's own quirks | – | `view-android` | `native-stitch` |
| `sound` | Sound both ways with Opus, in time with the picture | `*/sound.js`, `shared/sound-mesh.js` | – | `native-sound` |
| `speed` | Measured against others at the same settings: TdStream has to be the fastest. **Not shown yet** | – | – | |

### Input and clipboard

| Id | Piece | Today's code | Needs | Taken by |
|---|---|---|---|---|
| `clipboard` | **Several devices done, on Linux and the Mac.** Windows' own clipboard (`board_win`) is written, its test on a real Windows is in `engine-windows`. The one with a single device and the rules for copied files are done too. Open: those files on the disk and on the system's clipboard | `*/clip.js`, `*/fclip.js`, `shared/fclip-mesh.js` | – | job 2; the copied files: `native-clipboard` |
| `kvm` | Mouse and keyboard crossing between computers, on a thread of their own: *The mouse never waits*, above. **Begun**: what it stands on and the crossing are done, with several computers and with one, for all three systems, on that thread with the helper and the lane; `swap` joins it to the sessions | `*/kvm.js`, `*/mesh/kvm.js`, `shared/kvm-edges.js` | – | `native-kvm` |

### Windows of the app

| Id | Piece | Today's code | Needs | Taken by |
|---|---|---|---|---|
| `shell-mac` | The window and tray on the Mac: WKWebView. **Done and merged**; what isn't tried is under *Handover* | `native/shell/linux` is the pattern | – | `native-shell-mac` |
| `preview-win` | TwinDesk 4's preview: today's app under the native window with Node.js, beside an installed TwinDesk (`node windows/installer/build.js native`). For the first try with a real Android tablet | – | – | `native` |
| `swap` | The engine is the main program; the window starts when opened and ends when closed | `docs/native-shell.md` | most of the above | `native` |

### Phones and the rest

| Id | Piece | Today's code | Needs | Taken by |
|---|---|---|---|---|
| `phones-adb` | Android phones through adb: finding and pairing, scrcpy, control, the phone's screen and apps in windows | `*/{adb,scrcpy,phone-bridge,phoneview,android-keys}.js`, `shared/{adb*,phoneinput,phonemodes}.js` | – | `native-phones` |
| `phones-hub` | Calls, messages, photos, notifications of phones | `shared/{phonehub*,ancs*,callbridge,callring}.js`, `*/{notifs,callaudio}.js` | `phones-adb` | `native-phones` |
| `settings` | Settings, languages, and what the pages ask the engine | `*/{settings,ipc}.js`, `mac/store.js` | – | `native` |
| `deck` | The deck: its keys, what they do, its pages on other devices | `shared/deck*.js` | – | `native-deck` |
| `updates` | Looking for a new version, getting it, checking it, putting it in. **Written** for all three systems; `swap` joins it (*Handover*) | `shared/{updates,selfupdate}.js` | – | `native-updates` |

**31 December 2026: every branch looked through (90), also by what's in the files.** What had no C++ anywhere is shared out like this. Whoever starts one writes *started*, whoever
finishes one *ready to merge*, in its row and in the same push.

**Since the evening of 31 December the main agent has every row below** (the owner: the other agent isn't there any more). Nobody else starts one.

| Part | Today's code | Whose |
|---|---|---|
| 1. Mesh managers | `shared/{mesh-mgr,mesh-view,mesh-layout-api}.js` | **joined** (`appmeshmgr`), but for Full KVM's unlock |
| 2. Another computer's apps here | `{linux,windows}/peerapps.js`, `shared/papps-mesh.js`; the capture of one window in `native/screen` | **joined** (`apppeerapps`; `test/app-peerapps.js`) |
| 3. ReZume | `shared/{rezume,rezume-solo,rezume-shelf,rzlive,rzpick,mediapos}.js` | **Joined** (`rezume`, `rzlive`, `rzshelf`, `apprezume`; `test/rezume.js`, `test/rzlive.js`, `test/app-rezume.js`, one device and several). The Mac's watch (`appmachelper`) and Dock icon (`appmacdock`) are joined. Untried: Windows' button on a real taskbar, a document opened in place through a real mount |
| 4. File Shelf | `shared/{file-shelf,shelf-watch}.js` | **joined**: `fileshelf`, `appshelf`; its window is the shell's own on each system (`native/shell/shelf.h`, `{linux,windows}/shelf.cpp`, `mac/shelf.mm`). `test/fileshelf.js`, `test/app-shelf.js` |
| 4b. Share by QR code, the file managers' menus, what a copy was started with, a phone's files for another computer | `shared/{qrshare,qrshare-host,zipstream,foldermenu,files-relay,phonelinks,menuitems}.js`, `{linux,windows}/sendto.js`, `windows/{explorer,shellmenu}.js` | **joined**: `zipstream`, `qrshare`, `filemenu`, `apphand`. `test/{qrshare,filemenu,app-hand}.js`. Left: a plugin's `--plugin=` command (with its shortcuts), the Mac's Finder |
| 5. Flick | `shared/{flick,flick-window,flick-edge,flick-live,flick-land}.js` | **joined** (`appflick`; `test/app-flick.js`, `real` draws it); `flick-live.js` is in `appprogress`, the Mac's way into the app in front in `appmacfiles` |
| 6. Sound that's left | `shared/{own-sound,sound-outs,speakers-last,btaudio,callsound-*,callring,callpause}.js` | `native-rest` |
| 7. What plays, waking, sleeping | `shared/{pcnow,ownmedia,nowplaying,callpause,sleepwake,keepawake,autophone}.js`, `*/wake.js` | **joined**: `plays`, `wakes`, `appplays`. `test/plays.js`, `test/app-plays.js` (one device and several). `phone.mac` (the hotkey's name) goes too. Untried: a real computer woken, a real sleep, Windows' `wake-set` prompt |
| 8. Screens that are left | `shared/{pcscreen-set,screen-viewers,screen-place,screen-ch,sysapps,dialphone,mesh-shadow,hideshare}.js`, `mac/dragin.js` | `native-rest` |
| Phone near and away, battery, disconnect and task alerts | `shared/{phonestate,near,battery-alerts,disconnect-alerts,task-alerts}.js` | main: **joined** with the lock and Lock together (`appguard`; `test/app-guard.js`, with one device and several) |
| 9. What finished pieces still leave out | *Not moved yet inside finished pieces*, below; `linux/{iphonebt,liveprogress}.js`, `shared/phonetray.js` | `native-rest` |
| Joining everything in `app.cpp` (each part brings its own new `app<part>.{h,cpp}`, as `apptools` is) | | main, on `native-stitch` |

### Not in a row until now

Found by looking for files of today's app that neither this file nor `native/` names; the sizes are lines of JavaScript, roughly. Pages and languages stay
JavaScript and aren't counted. Claim one as in rule 1.

| Id | Piece | Today's code | Needs | Taken by |
|---|---|---|---|---|
| `folders` | Shared folders and drives: SMB on each system, a device's drives here, folders offered to others (2200) | `*/smb.js`, `shared/{smb-mesh,drive-link,drive-host,folders-host,foldermenu}.js`, `mac/mesh/smbset.js` | – | `native-files`: written, held against today's on Linux |
| `airplay` | AirPlay: an iPhone's screen and sound here (800) | `shared/airplay/*` | `phones-hub` | `native-phones`: written, tested on Linux; joined on `native-stitch` |
| `iphone-cable` | An iPhone on the cable: its network, screen, links (1500) | `shared/{iosnet,ios-links,ios-mesh,ios-cable,rzlive,tetherrelay,usbadb}.js` | `phones-hub` | `native-phones`: written, tested on Linux |
| `iphone-apps` | Signing and putting apps on phones (2300) | `shared/{iossign,iossign-host,devlocal,ios-ddi,apkinstall}.js` | `iphone-cable` | `native-phones`: written, tested on Linux |
| `plugins` | Plugins, and the interface for other apps (6200): the host, the store and the Local API are written (the host on the branch); what the store's plugins use of the computer and of TwinDesk isn't yet | `shared/plugin*.js`, `shared/{localapi,layout-api,mesh-control-api}.js` | `swap` | `native-files` |
| `web-host` | The browser version's server (1800) | `shared/web/*.js` | – | `native-web-host`: written, tested on Linux; joined on `native-stitch` |
| `unlock` | Unlocking and locking: from a phone, by nearness, Linux' login screen (2400) | `shared/fullkvm/*`, `linux/fullkvm/service.js`, `shared/{unlock-client,proximity-lock*,locksync}.js` | – | `native-unlock`: **written, tested on Linux**, see *Handover* |
| `cameras` | The virtual camera, a camera shared, photos from a phone (1600) | `*/vcam.js`, `shared/{vcam*,cam-multi,camshare,camera-*,phonephoto}.js` | `phones-adb` | `native-phones` |
| `terminals` | Terminals and SSH (1500) | `*/{terminal,sshd}.js`, `mac/ssh-client.js`, `shared/term-*.js` | – | session 3, `native-web-host` |
| `windows-apps` | Moving windows between computers, Mac Spaces, what runs, monitors' own apps and bars (2600) | `*/{movewin,activity,monitor-*}.js`, `shared/{movewin,mac-spaces}.js`, `mac/{space-switch,display-shots}.js` and `*/pcapps.js`, `mac/appsend.js`, `shared/{browsertabs,docfind}.js` | – | `native-windows-apps`; KDE's own moving on Wayland: `native-wayland`, written |
| `send-to` | Send to, File Shelf, a QR code to share, Rezume, Explorer's menu (2500) | `*/sendto.js`, `windows/{explorer,shellmenu}.js`, `shared/{file-shelf,qrshare*,rezume-*,pad-share}.js` | `files-receive` | `native-files` |
| `alerts` | Pop-ups, what's shown over the screen, battery and other alerts, Flick (2500) | `*/hud.js`, `shared/{notifpop,callpop,*-alerts,flick-*}.js` | – | `native-files` |
| `history` | Chats, history, search, the timeline (1500) | `shared/{chats,histkeep,histkeeper,timeline,search-index}.js` | – | done: `native-history`. The timeline and the search box run in the page and stay as they are |
| `debug` | The Debug tab, logs, a device's log on another (2600) | `shared/{debuglocal,meshdebug,devctl,applog,peerlogs,watchdog}.js` | – | done: `native-debug`, with `devlocal` of `iphone-apps`, its other half |
| `several` | Several devices at once in the app: what ties the finished pieces together (about 4,700). **`hub` is done** (a session for each device whoever dialled, who's linked to whom, the selected one, introducing two that aren't linked: `hub.js`, `session.js`, `autojoin.js` and the registry of `mesh.js`; `test/hub.js` runs whole computers, C++ and today's in every mix). **Joined** (`appseveral`, `app.cpp`; `test/app-several.js`: three of the app on one computer): General › Multi-device switches it, `mesh/app.html` is its window, and the helper for several sides runs. Each device at once: pairing and introducing, the clipboard, files (now, or once it's back), copied files, screens both ways, sound, notifications, the deck, the map and the pointer over each side. Every phone has its screen, apps, wireless debugging, pointer and chats of its own at the same time (`test/app-phones.js`); the pages show the selected one, else the one that connected last; calls, messages, photos and files are that one's, and stay with a phone while it has a call (`phonehub-link.js`). Wi-Fi made when it's needed goes with the selected device. What each may do with the others (`apppairs`: a switch off for one stays on for the rest), the matrix (`meshedges`), Debug with the others' logs (`appdebug`): `test/app-pairs.js`. Left: `mesh-mgr`, `mesh-graph`, `mesh-view`, `pad-share` (sharing a phone's screen through another computer), `term-names` | `*/mesh/{hub,session,autojoin,main,ipc}.js`, `shared/{mesh,mesh-mgr,mesh-graph,mesh-edges}.js` | – | main: begun |
| `peer-apps` | **Free.** The other computer's app windows here (424), and in `native/screen` the capture of one window, each system's. This computer's side is written (`appwindows`); neither shows anything without this. A window here is `appview.html`, as `AppPage` makes the phones' | `{linux,windows}/peerapps.js`, `shared/papps-mesh.js`, the window part of `sender.js` | – | |
| `system-bits` | The tray's menu, starting at login, the firewall, gamepads, KDE's own parts (about 2000) | `shared/traymenu.js`, `*/{autostart,login,firewall,gamepad}.js`, `linux/kde/*` | – | `native-system-bits`: merged on `native-stitch` (`tray`, `words`, `startlogin`, `firewall`, `inputaccess_linux`, `pads`, `paddriver`, `phoneremote`, `applaser`); not joined to the app yet |

### Later

Node deleted · window open under 100 MB, download about 15 MB · packages, on Linux beside the Electron one until it's as good.

These get their own rows when the ones they stand on are done. Phones, input and hardware encoding need a real device before
they count as done; so does the Mac, whose CI machine has no Bluetooth, trackpad or second monitor.

## How to test

    native/engine/test/run.sh [seed]     the engine; a seed repeats the random parts
    native/engine/build-linux.sh         TwinDesk without Node.js, for `twindesk-shell --engine=`
    node native/engine/test/app-pair.js  two of those: paired, each shows the other its screen. `app-window.js` stands in for the window
    native/screen/test/run.sh            a screen from one engine to another, start to finish; ELECTRON=<path>: and with today's app
    native/engine/test/board-{linux,mac}.sh   the system's own clipboard; ELECTRON=<path to electron>
    native/engine/test/files.sh [seed]   of those, only the files over HTTPS
    native/screen/test/run.sh            a screen from one engine to another, start to finish
    native/tdrtc/test/run.sh             tdRTC; ELECTRON=<path to electron> for the one with Chromium
    native/shell/test/run.sh             the window on Linux; ASAN=1 with the checkers
    cargo test --release --manifest-path native/tdstream/Cargo.toml

`native/engine/test/run.sh` gets `ws` from npm the first time (`WS_MODULE=<folder>` to use one that's there). It needs the
release tags for the old clients: `git fetch --tags`.

## Different on purpose

- `kvm`: the pointer crosses at once. A push no longer has to last 150 ms, and Edge resistance starts at None on a new install; who has it
  set, or from before, keeps theirs (120 px is 30 ms of a quick hand). Measured with `test/kvmlatency.sh`. **Stop quick flicks** on the Mouse
  page (`kvm.stopFlicks`, off) brings the 150 ms back, also with no resistance and for the way back. Today's app has no such row.
- `kvm`: between two native engines the lane is tdv3 (`docs/protocol.md`): moves go as often as the network carries them, and are
  shown evenly where it's unsteady. Once the pointer is over, moves go from the lane's thread straight to the helper (`Lane::direct`).
- `kvm`: while the engine's own main thread is stuck and the other computer's lane still answers, that isn't taken for the other computer's
  silence, and the pointer stays there. Today's app would bring it home after two seconds.
- `kvm`: keys and scrolls don't hold up the pointer, so it may be a pixel or two further on when one arrives; a click is always where it was
  made. The lane sends the last eight events in each packet instead of four, and asks every 50 ms once an answer is missing while in use
  (`native/tdfast`; today's helpers get that last part too when they're built again).
- `kvm`: with one device on Linux, a jump starts the helper's capture (*Found on the way*).
- `kvm`: with one device on a Mac, Caps Lock comes home with the pointer (*Found on the way*).
- `phonehub`: unread is said of the newest one that came in, text or picture message (PR 994); a backup leaves out a message without an id that
  comes twice (PR 996). `vcard`: a line break in an address goes (PR 998). `pairing`: `::1` is never locked out (PR 997). `zipstream`: a file that
  goes while its folder is listed is left out (PR 999). `terminals`, `startlogin`, `filemenu`, `adb`: PRs 991 to 993 and 995.
- `deck`: a slider at rest for 300 ms has the levels told again, or the device goes back to what it was told before (#686).
- `phoneapps`: a lock screen that only needs a swipe is opened first (#894). `pcmedia`: a look that fails leaves what was playing (#915).
- `link`, `web`, `http` on Windows: a VPN that takes the local network's route is gone around, by starting from our own address there (`ownnet.h`, `test/ownnet.cpp`, #1008).
- `appmacdrag`: a folder isn't put over one of that name that has something in it, and a file that never came isn't taken for moved (#932).
- `updates`: a release taken back, or a newer one, while its file is on the way: that file isn't installed.
- `devlocal`: a ringing stopped after its two minutes is told to the other devices. `settings`: the Deck's GitHub token is kept.
- `screenlook` on a Mac: a line that's back after a picture takes "Reconnecting…" away.
- `kvm`: files that cross with the pointer are counted by their paths; whether they can be read is looked at off the mouse's thread.
- Messages before pairing or hello may be 256 KB at most, not 16 MB.
- A route has to be a real IPv4 address (`127.0.0.300` was taken before).
- 1,000 devices found at most: a flood of made-up ones ends there.
- The list of devices is sorted by a small table of ours (Latin letters with their accents, signs, digits), not by ICU.
- A name cut at its limit isn't cut through the middle of an emoji.
- Clipboard on Wayland: where wl-clipboard can't be used, and on GNOME, it's X11's (Xwayland), not Electron's. Not tried on a real GNOME.
- `adb`: a length from its server that's half rubbish (`00zz`) ends the feed; today's reads 0. No port over 65535 is taken from it. At most 256
  announced services are remembered. On Windows it's looked for on a thread; commands asked for meanwhile wait.
- `scrcpy`: a connection that breaks while the session is still starting ends it; today's never notices when it goes through the relay.
  A frame or clipboard over 64 MB, or a sealed one over 4 MB, ends the session. The Mac's error for a session that ended while it connected says why, as
  on Linux and Windows, not only "closed". An option that isn't one plain word isn't put into the phone's command line.
- `phonebridge`: while `adb` is still being looked for it waits, instead of saying that it's missing. With several devices, a phone that leaves
  while it's looked for ends that look quietly (*Found on the way*).
- `phoneview`: H.264 made out of HEVC on Linux for a window that can't show it isn't there: the native viewer shows HEVC itself. Pictures
  and sound go from the session to the window, not through this.
- `phonehub`: a request that no answer comes to fails after 30 s as today, but ends quietly when the app does.
- `ancscall`: Here or Phone pressed with a microphone picked, while an iPhone rings and there's no hands-free: nothing more happens; today's throws there.
- `ancspeople`: the iPhone's contacts are read on another thread.
- `notifs`: an icon that isn't a text is left out. A text that's cut never ends in half a letter. A pool's stamp that's malformed is refused.
  A notification shown is let go of a minute later, as today, but at most 200 are remembered.
- `phonebackup`: a phone that leaves while a file is written to the disk gives up at once, not after two minutes; a contacts backup that's cut short by quitting leaves no `.tmp`
  file; a new folder chosen while the phone is asked what's still on it doesn't end the pass with an error. Two phones whose names are the same but for how an accent is
  written: a second file only on the Mac, where the disk takes both for one.
- `phoneout`, `phonetray`: a small picture without an id isn't given to the tray's other items; that the tray is gone is said once; a few letters
  in a file's address (`^ | ~ [ ]`) are always escaped, which Node does by its version.
- `tether`: switched off while `adb` still works on it, and on again: it starts anew; today's then offers the phone a port nothing is behind. The proof and
  the first packets may come in one piece of over 512 bytes. The DNS server is read from the system for each question. A line that hadn't said who it is ends
  with the server.
- `phonenet`: what a server says at once, in the same piece as the phone's OK, isn't lost (*Found on the way*). A side that ended still gets what waits for it
  (30 s at most). Quitting while the system's proxy is being set puts it back. A name in other letters than ASCII is refused in a plain request (programs send `xn--`).
- `foldershare`: a phone that's back while its folder is still being unmounted keeps what it's served (*Found on the way*). A whole disk (`D:\`) can be shared. A phone that goes in
  the middle of a file ends that request. The phone's certificate is held against its fingerprint alone, not its dates too. Names that aren't UTF-8 are left out.
- `phonemount`: switched off while it's still being mounted, the volume is unmounted again (*Found on the way*). A file that comes shorter than it was said to be ends the
  connection, so it's seen; a file of the system's own (`.DS_Store`) over 64 MB is refused, as those are kept in memory.
- `androidfull`: older versions' files go once the new one is there and checked, not before it's fetched. `mirrorsave`: the disk is on a thread, so a note comes when it's written.
- `callaudio`, `callsound`: a paired phone without a name doesn't stop the Mac's. A call's sound stopped while its helper starts doesn't ask for its port any more.
  `macshare-calls` that lets go is ended after 2 s, not 1.5.
- `notifylinux`: whether `notify-send` can show buttons is asked off the loop, once, with the first that has any. `dbus-monitor` that ends is started again after
  5 s only if it had run a minute, otherwise when something changes; both programs end with us.
- `phonekvm`: coming home from a phone whose screen's size is no longer known just comes home; today's throws there.
- Files: the ranges' engine is a thread, not a process of its own, so there's no crash to come back from. One whose size changed
  since it was offered ends at once ("the file changed", "the file shrank"): today's sends too much, or stands still for half a minute.
  No byte for 30 s ends a connection while it's being made too. A range with too few bytes is hung up on, not left waiting.
  A 200 that comes before everything was sent isn't taken for "done". A request without an HTTP version is refused.
- Copied files, on Linux with several devices: an offer without a list of names is left alone. Today's, broken off halfway, sends the next paste to
  that device instead of the one the files are on. A paste that's no longer wanted doesn't make an empty folder first.
- Clipboard: a stamp whose device isn't text, or is over 128 letters, or whose number, hops or list aren't what they should
  be, isn't taken; at most 500 devices' copies are remembered; a number written as text isn't taken for one.
- Several devices, Linux: one whose welcome still waits for the files engine as the computer falls asleep is refused, as on the
  Mac; today it's let in. An id over 128 letters can't be vouched for. The round trip is the session's own socket's everywhere.
- Sound: a saved route has Chromium's own names for the speakers (64 digits), which nobody else can tell apart: such a one plays on the
  default speaker at its volume, instead of nowhere.
- `loopback`: the last release while it still loads, and an acquire while it still unloads, wait for it to be done. Today's leaves its
  modules behind there. `pactl` is asked in English: today's finds no app's stream where the computer's language is another.
- Sound that comes is played in stereo. Today's window plays it in mono (*Found on the way*).
- The Deck: "Send clipboard" with no device says "Not on this computer", and a window placed with no display "No display"; today's show
  JavaScript's own error there.
- The Deck on Linux: SVG icons are drawn by librsvg when it's there (every GTK desktop has it), not by a hidden window; without it that app has no icon.
- A Mac's desktops: while one is being moved, whether who asked is still there is looked at every 5 ms, not at every turn of the program.
- The Mac's opened windows are looked at in one round, every so often; today each look asked for while one is out starts another round
  beside it, for as long as an app is open (`mac/appsend.js`, `_poll`).
- What's in front, the Mac and Windows: an app's icon comes from the helper or the system's tool as today, on Windows at 32 px from the helper.

- `keyring`: on a desktop Electron doesn't know (sway, Hyprland …) it seals nothing and passwords are kept plain. Ours uses the keyring when there's
  one, as the native window already does. Going back to 3.6 there, passwords saved by 4 have to be typed again.

- `updates`: a download on which nothing comes for a minute ends; today's waits for good. Only `https://` is asked, also after a redirect.
  What a failed copy left in Applications is removed (*Found on the way*). An answer of GitHub's that can't be read is said so in plain words.
- `updates` on Linux: the desktop's proxy is taken from GNOME's settings or KDE's file when it's one address; one found by a script (PAC) isn't.

- `pcscreen` on Wayland: a first share whose TdStream line doesn't come up goes over to WebRTC, as elsewhere (`otherWay`). The desktop isn't asked again.
- The monitors on Wayland are read from the compositor, not through SDL, which gave other numbers with a scale.
- An app window's menus go out as H.264 also where its window is H.265, and an H.265 window too small for the encoder is sent at twice its size.

- `history`: sealing, its files and the keychain's question are on a thread of their own. When no key can be made, the page says that history can't
  be kept and it's off, where today's app stops at its start. What was still being opened when Clear is pressed doesn't come back.
- `history`: `chats.json` is written off the main thread.
- `applog`: lines are written by a thread of their own; a crash waits until they're in the file.
- `watchdog`: what's said about a stuck TwinDesk has its own memory and the computer's, not Electron's list of processes.
- `debuglocal`: a command sent from another device that waits for something typed ends at once; today's runs into its time limit. On Windows it's run from a
  file, so its quotes stay as they are. Without systemd, a line of the system's log with no time stays, as today's comment says it should.
- `firewall`: whether the Portable runs as administrator is asked of Windows itself, not by running `fltmc`. A download that fails always says why in a sentence.
- `paddriver`: what the pad's own program says on its error output isn't in the log.
- `apppairs`: a two-way switch flipped here just as one of the other side's arrives is still told; today's takes it for told and it's lost.
- `web-host`: a new camera, microphone or screen from the same device goes on; today's forgets whose it is and drops the rest of its addresses. The screen isn't sent larger than asked, in even numbers.
  Pictures come and go in programs of their own, not hidden windows.
- `web-host`: listens on IPv4 only, as everything it's reached by is one (its names, the QR code, the page's addresses). Files of one name that come at the
  same moment each get a name of their own. Devices, chats and files are read and written off the main thread.
- `phones`: with several devices `adb` is started only for a linked Android phone. Phones on their cable but not through it are looked for among all connected phones. A phone's window that's shut lets go of the picture it asked for
  (today's leaves it open and shows it to nobody). After `adb` has rested, one look at the phones, not two at once. Another computer is told when the helper for an iPhone's cable can't start (`ios-cable.js` says nothing).
- `airplay`: a property list whose names aren't texts is refused; an identity file without its key is made anew; a mirror's second connection starts its counter anew; at most 64 connections, and 64 answers to one network question; a
  length must be plain digits; what follows a close in the same bytes is dropped; a title cut in the middle of an emoji loses it whole.
- `iossign`: the keyring is asked without waiting for it, so "Keep a copy" shows up a moment after the switch, and an automatic refresh that needs the copy starts then. An IPA being kept is under its name only when it's whole. A copy
  from before its dates were written down that has run out isn't offered as a saved session. A sign-in server's address with `/.` or odd signs in it is refused.
- **Unlocking:** a key whose curve isn't named is refused; a session with the service ends when more than 16 MB wait or a line is over 4 MB. The installer doesn't fall
  back to running a whole AppImage it can't unpack. The machine program at the login screen writes only the settings that changed, today's writes all of them.

## Joined to the app, and not

`native/engine/app.cpp`, one device at a time. **In:** window, tray, settings, pairing both ways, the screen both ways, mouse and keys, clipboard, files,
sound, the Deck, new versions (put in by itself for an AppImage, a package and Windows' installer; a copy in a folder only opens the download), Linux's keyring, notifications (`appnotifs`), files dragged
over the edge and Linux's file manager (`dragin`, `fm`), the notice on the screen and the glow at the edge (`apphud`), Bluetooth and its Wi-Fi (`appnear`), an iPhone with no app on it and the call window (`appiphone`, `appcallwin`),
a phone's calls, messages, photos and files (`appphone`; what it leaves out is in `native-handoff.md`), a phone's chats and Keep history (`chats`, `history`),
an Android phone through `adb`: its screen, apps, camera, mouse and keys on it (`appandroid`; what it leaves out is in `native-handoff.md`),
the log in today's files and words (`applog`), the watchdog that starts a stuck TwinDesk again (`watchdog`), the two-way switches (`apppairs`), Overview's controls of the other device (`DevCtl`, `DevLocal`, `Perf`), the Local API (`appapi`),
the link's line in the log (`LinkStats`, with `TWINDESK_LINK_STATS=1`), and with several devices each pair's own switches, the matrix, Debug and the other devices' logs (`appdebug`).
**Joined (31 December):** `appwindows` and `kdemoves` on Linux and Windows as `apppcapps`: this computer's apps on another one, and Move windows (`test/app-apps.js`, one device and several: real windows, a made-up computer). On Windows only compiled, and windows have a picture there once `native-rest`'s capture is merged. Mended on the owner's word: on Linux a moved window now has a picture with *Share my apps* off too (`linux/pcapps.js:397` forgets moved windows). `AppPcApps::Hooks` `returnWindow` and `returnFocused` wait for `apppeerapps`; `MacApps` for the Mac.
**The other computer's app windows here (the owner, 31 December): they use Share screen's own stack**, `screens.cpp` with `tdscreen share` and `tdscreen view`: captured and encoded as a screen is, TdStream first, and the same falls to WebRTC. No way of their own, and not `appview.html`. The main agent does this, on top of `peerapps`.
**Merged, tested by itself, not in the app:** `macspaces`, `displayshots`, `front`;
`plugmodel`, `plugstore`; the Mac (`app.cpp` is Windows' and Linux'). How to join each is under *Handover*.

## Not moved yet inside finished pieces

- `server`: files with several devices (`files-mesh`). `mesh/session.js`, which hands each device's messages out, comes with `swap`.
- `link`: a host typed by name, not by number, isn't looked up yet.
- `lane`: no mouse, keyboard or helper is joined to it: that's `kvm`, which gives `LaneMesh` its answers as `*/mesh/kvm.js` does,
  and hands over `Lane::helloField`, `accept` and `LanePool::offer` where `test/lane.cpp` `session()` does. A Mac's lane doesn't follow
  a session that moves to another address yet (`upgrade.cpp` tells it with `transport`).
  **Tested:** the same made-up packets and messages to it and to `inputlane.js`, lost, twice, reordered or broken: the same clicks, at the
  same places; a lane that goes down and comes back; two devices; the C++ link and server agreeing on one; threads.
  **Not tested:** two real computers, real Wi-Fi, Windows.
- `clip`: copied files are in the app (`pastefiles.*`, `copied()` in `app.cpp`). Explorer's own copy window for a paste isn't tried on Windows.
  **How far:** the rules for one device and for several are done; Linux's clipboards on X11 (`board_x11`) and Wayland (`board_wl`) and the Mac's (`board_mac.mm`) are there.
  **Tested:** the same copies, messages and slow, failing or lost clipboards to it and to today's six: the same messages, writes, lists
  and logs. X11's against Electron's on a virtual screen; the Mac's against Electron's and the helper's watcher on a real pasteboard, in CI.
  A clipboard works on its own thread (`apart.h`): with a picture of 12 MB coming and going the engine's isn't held (`test/board.js` measures it).
  **Not tested:** two real computers, a clipboard manager, Universal Clipboard from a real iPhone, Windows, a real KDE.
- `kvm`: the crossing with several computers (`meshkvm`) and with one (`kvm`) runs on input's own thread (`kvminput`) and moves a real pointer
  through today's Linux helper. It isn't joined to `Server` and `Link`, and Windows' and the Mac's helpers haven't been tried with it.
  **Tested:** made-up maps, edits, messages from other devices, keyboards, portals and times to the C++ and the JavaScript: the same answers, in the same order.
  **Not tested:** a real mouse or keyboard, two real computers. Export and import of portals stay in the window's page.
  On a Mac all of these are tested too.
- `files`: `receiverHook`, `streamPressure` and `streamReady` of `fastfile.js` come with `files-receive`. `Server::Hooks` has a place for the
  files (`request`, `welcome`, `fx2Port`, `fx2Wait`), and `link` for its part of hello; the app that joins them comes with `swap`.
- `share-one`: how far it is. **Tested** on Linux with X11 (virtual screens, x264): today's `pcscreen.js` and `screen.js` line for line
  with 1500 random scripts; two engines paired over a real session, both ways, the picture's colours read back from the
  viewer's window; another size, stop and start, the capture killed, the connection gone and back, quitting in the middle, an
  older device. **Not tested**: two real computers, hardware encoders, a real window manager, minimizing by hand. The Mac's
  part is built and tried by CI only. Below: what isn't there yet.
- `share-rtc`: how far it is. **Tested** on Linux with X11 (virtual screens, x264): `sender.js`, `swapRole` and the detail sizes line
  for line with 1800 random scripts; two C++ engines both ways, stop and start, the capture killed; today's app and the C++
  both ways, the picture's colours read back, another size, Steady, and a phone's zoom (`rtc.detail`). **Not tested**: a real phone or
  browser, a bad line (tdrtc's own tests have those), H.265, two real computers. The Mac's part is built and tried by CI only.
- `share-rtc`: a Mac's `tdscreen` has Homebrew's OpenSSL in it, built for the builder's macOS. The package has its own, built for macOS 13 (`native/mac-libs.sh`).
- `share-rtc`: relays (`ice`: the USB cable, one port) come with `oneport`, sound with `sound`, app windows (the picture's border,
  KDE's frames) are done for Linux (*Handover*, `wayland`), not for Windows and the Mac; the viewer's F9 numbers, frame generation and Smooth are for its window's bar.
- `share-one`: the virtual monitor for Extend on Linux is there, not joined (*Handover*, `wayland`; until then Extend is Mirror, as where a
  desktop can't add one). Not there yet: sound (`sound`), pointer and
  keys from the viewer's window (`kvm`), its bar, full screen and Playback › Steady, several streams of multi-device, Windows.
- `share-one`: a monitor's id is its name on Linux, Electron's number before: a chosen monitor has to be found again by `swap`.

## Found on the way

- Windows' helper, in 3.6.5 too: while the mouse is on another device, each move was measured from the middle, where the pointer is parked. Put elsewhere by another
  program in that time, it was wrong by that much on every move: the pointer there shot to one side and never came home. Now measured from where the pointer is, which is
  parked again (`Capture.cs`). Found by `native-drive.js` in CI, which now does it on purpose.
- Android, in 3.6.5 too: the computer's screen left and opened again at once could stay empty. The app had told the computer to stop, its "off" wasn't here yet,
  so the app took the screen for shared and didn't ask for it. It now waits for that "off" and then asks (`Web.kt`, `stopping`). Found by *The tablet* in CI.
- `mac/pcview-renderer.js`: after a session that broke off and came back, "Reconnecting…" stays over the picture until `playing` comes again. The C++ one takes it away.
- `windows-helper` (today's app and ours have the same): a file held at the edge nudged the mouse every 15 ms from the thread that answers the mouse hook. Let go at that moment, each waited for the other: the mouse stood still for a second and the release was lost. And as it moved by 0 px, the file crossed only once it was let go. **Put right** (`DragSource.cs` `Step`, `DropEdge.cs` `Nudge`; 48 of 48 drags on GitHub's Windows, `windows-helper/test/edge-drag.js`).
- `mac/wired.js`, `mac/mesh/wired.js`: three later fixes of Linux' were missing (a phone without TwinDesk on the cable, a phone hop's relay, the preview app's name). **Put right in today's files.** `windows/wired.js` and `windows/mesh/wired.js` still lack the first two.
- `mac/mesh/ui-multi.js` `setMapWhole(selected, v)`: the Mac's preload sends one argument of a call, so the switch itself is always lost on the way; `flickPreview` with one device and several too. **Put right**, for both apps (`preload-control.js`).
- `devlocal.js`: a ringing that ends by itself leaves its two-minute timer, which can cut the next one short (the C++ one clears it). Stopped after two minutes, the other device isn't told until
  the next state; the C++ one tells it.
- `test/front.js` (seed 77, `detect`) and `test/obs.js` (seed 78) failed once each in a whole `run.sh` and passed when run again by themselves: they come and go. For their owners.
- `test/iosmesh.js` (seed 4711, scene 55): Shift goes down in a window while the phone's picture starts anew; today's forgets it, the C++ one doesn't
  and is right. Seldom; for its owners.
- `test/ble.js` (as a host, seed 86) and `test/meshserver.js` ("silence", Linux) failed once each beside other work and passed when run again by
  themselves: they come and go. For their owners.
- `foldershare.js`: a phone that comes back while its folder is still being unmounted (up to 15 s after it went) is told where this computer's folder is, and then that server is
  closed. Also: a whole disk as the shared folder shows nothing (on Windows nothing is shared then: making the folder `C:\` fails), and a phone that goes in the middle of a file leaves the file manager's request open for good.
- **Put right, for today's app too** (`linux-helper/src/drop.c`): files thrown at a border on the left and held there came onto the strip twice within a millisecond, and the helper said `hold` twice.
  The other computer took the first and, 250 ms not being over, not the second: the picture there stayed where it was and didn't go when the files were taken back. `app-flick.js several` showed it only when
  the other computer was on the left, which the ids decide.
- `macshare-helper` (`Pasteboard.swift`), and ours as it: a copy whose program stops for over 250 ms between clearing the Mac's clipboard and writing to it is taken for an empty one,
  and what's written after isn't noticed, as macOS counts only the clearing. Not seen outside GitHub's slow Mac, and there only supposed.
- `phonedrive.js`: the Mount page switched off while it's still mounting leaves a volume without a server, which hangs the file manager.
- `phonenet.js` `dial()`: what comes from a server in the same piece as the phone's OK is lost: `unshift` gives it to a stream that flows with nobody listening. Seen in
  `test/phonenet.js`; servers that speak first (SSH, mail) are the ones hit. The C++ one hands it on.
- `phonenet.js` `_pipe()`: when the phone's side closes, the program's side is destroyed at once, with what wasn't written yet: a big answer can lose its end on a busy computer. Seen on
  GitHub's Mac (2,995,932 of 3,000,000 bytes); the C++ one gave all of them. `test/phonenet.js` asks today's again then.
- `tether.js`: stopped while `adb reverse` runs, the phone is offered a port whose server is closed. The C++ one starts anew.
- `{linux,windows}/settings.js` leave out `deckGitHub`: the Deck's GitHub token is forgotten at the next start. The C++ ones keep it.
- `discovery.js`: a phone whose beacon has no name gets none, and with a second device in the list sorting throws
  (`undefined.localeCompare`). The C++ one gives it an empty name.
- `linux/x11clip.js` (KDE on Wayland): **pictures from another computer stop arriving.** Once something else was copied it connects to X
  anew, but goes on counting its requests (`seq`), so no answer is ever matched: 3 s of waiting, then Electron's clipboard, which KDE
  drops from the background. Seen on a real X server; with `seq` back at 0 on connecting it works. The C++ one doesn't have it.
- `shared/drive-host.js` `setFolder()`, `setFolderPath()`: **choosing another folder for Drive deletes its files on the other devices** (to
  their trash). The new folder is in the settings before the old engine stops, so the old index is saved as the new folder's, and what
  isn't there counts as deleted. Seen with two engines. The folder has to be the one the engine started with.
- `linux/mesh/clip.js`: on Wayland `availableFormats()` is a promise, so a picture that isn't sent never logs that it stays here.
- `shared/mesh.js`: the clipboard remembers any number of devices a peer makes up. The C++ one stops at 500.
- `mac/mesh/clipboard.js`: `destroy()` leaves the timer for what waits running.
- `{linux,windows}/mesh/clip.js`: a removed device's waiting copies are kept until the app ends; the Mac drops them.
- `tdfast`, **mended**: on a Linux whose clock ticks 250 times a second, new pointer moves left every 8 ms, not every 2, as its thread's
  sleep of 1 ms is rounded up. A move that's due now goes from the one that comes next: 2.4 ms measured. What's sent is the same.
- `tdfast`: a move and a click that arrive on the lane and on the session in the same few microseconds: the click may count just before
  the lane's thread has handed that move over. Seen in the code, not in a test; today's helpers have it too.
- `test/lane.js` on GitHub's Mac, once in about eight runs: a C++ lane never came up in 8 s, and the same seed passed when run again. Not
  explained yet; on Linux never seen.
- `*/mesh/kvm.js` never tells the helper's lane that it isn't driven any more (`LaneDriven.home`, which the one-device `kvm.js` calls), so
  a late move may still come after the pointer went home. The C++ `LaneMesh` has `home` for `kvm` to call.
- **On a Mac the input lane now and then never comes up**: macOS gives a socket for IPv6 with IPv4 a port that another program has on IPv4
  (51 of 900 on the CI's Mac, `test/ports.js`), and that one gets the packets, so the mouse goes on the session's slower way. Seen in CI as "never
  up". `native/tdfast` takes two sockets there now, as on Windows, which today's Mac helper gets too when it's built again.
  `shared/inputlane.js`' own lane, used where the helper has none, still has it.
- `linux/kvm.js` `jumpTo`: with one device it never starts the helper's capture (Windows' `_take` does, and so does `linux/mesh/kvm.js`), so
  the other computer waits for a mouse and keyboard that stay here. The C++ one starts it.
- `mac/kvm.js`: with one device, coming home never takes the other computer's Caps Lock along: it asks whether we're home before the
  crossing is over. The C++ one asks after.
- `{linux,windows,mac}/mesh/phone-bridge.js`: a phone that leaves while its `adb` is being looked for makes it read `server.current.deviceId` of
  nothing: a rejection nobody takes. The C++ one stops there.
- `{linux,windows}/phone-bridge.js`: a phone that leaves during a look is still set up and given its control session afterwards, since only
  another phone counts as a change (`phoneEpoch`); the Mac's stops. The C++ one does as each does.
- `shared/keylayout.js` `press()`: a Mac that drives a phone throws on a key pressed before the helper's first answer about the keyboard
  (`this.dead` isn't there yet), and the key is lost. The C++ one sends it.
- **`fx2-engine.js` `_stop()`: a cancelled file can spoil the next one.** It closes the file 50 ms after, also when a write still waits for a slow disk; the next file gets the same number and
  the old bytes land in it. The hashes are made of what came, so nothing is said. Seen once on GitHub's Windows; made to happen on Linux with slow writes, 3 of 3 times, between two of today's too.
  `fx2engine.cpp` closes a file once its last write is done. The tests' stand-in for today's does so too (`test/lateclose.js`).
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
- The Mac with several devices kept dialling a computer's old address after it got another one on the same network, for good. An address that fails now waits its turn, in `mac/mesh/link.js` and in `native/engine/link`.
- Sound from another device is mono in today's app: both channels come out as their middle, on a sender and a receiver of today's alike
  (`node native/screen/test/sound.js tdsound electron`). Likely, not proven: Chromium decodes Opus in stereo only if the answer it makes
  itself says `stereo=1`, and `*/sound-renderer.js` and `mac/audio-rtc.js` change only the one that comes.
- `deck.js`: `api.state: (obs) => …` drops its second value, so the Deck page's look at each app's volume (`deckState('mix')`) never gets one.
  The C++ `Decks::state` takes both.
- `deck-model.js`: a tile's colour given as a list, or a macro's `steps` that is no list, makes `normalize` throw. The C++ one drops them.

- **The preview on KDE can't open what today's app saved there**: Electron keeps its password in KWallet, `secrets` in
  `native/shell/linux/system.cpp` only asks the Secret Service (*Handover*, `keyring`).

- `updates`: when the copy out of a Mac's disk image fails, today's app leaves the half-copied, hidden `.TwinDesk-update-….app` in Applications.
- `updates`: a release taken back while its file is on the way is still installed (`shared/updates.js`). The C++ one leaves it.
- `shared/web/webrecv.js`: an offer from the device that has it already ends with `dev` empty (the window's `off` for the old one comes after), so its later ICE candidates and its stop are ignored.
- `shared/web/webhub.js`: files of one name sent at once are written over each other, and all but one are answered with an error (`freeName` looks before any is there).
- `shared/iossign.js`: with a copy of the session kept by an older version (no `keptFacts` yet), Refresh all writes down that there is none before it has read the vault, and the saved session is gone from the page. `iossign.cpp` reads first.
- `shared/ios-cable.js`: when the helper can't start for another computer's session, the viewer there is never told.

## Handover

### sound

- **Done**, on `native-sound`, one to one with today's: who sends to whom and when, the speakers' routes, one device and several
  (`engine/{sound,soundroute,soundmesh}`; `test/{sound,soundmesh}.js`: random scripts against `linux/sound.js` and `shared/sound-*.js`).
- **Done on Linux**: the sound's program, `native/screen/tdsound`. It has the words of today's hidden window, through WebRTC, so it speaks
  with every older device. `screen/test/sound.cpp`: a simulated line (loss, stops, clocks that drift). `screen/test/sound.js`: a real tone
  between two PulseAudio servers, with today's app in a real Electron: no gaps, 58 ms late, where today's app is 156 ms late.
- **Done on Linux**: `loopback.js`, what makes the `TwinDesk-Sound` source (`engine/loopback`, `loopback_linux`: `Loopback::system`).
  `test/loopback.js`: random scripts against today's, and a real PulseAudio. `pids` has to have the engine's and `tdsound`'s.
- **Done on Linux**: this computer's sound with its screen (`screen/screensound`, in `tdscreen`): TdStream's own lane, and a track beside the
  picture through WebRTC. `both.js`: a tone in one PulseAudio comes out of the other's, 51 to 56 ms late, muted when it should be.
- **Done on the Mac**, on GitHub's (its speaker is a virtual one): the speakers and the capture (`mac/sound.mm`, `test/soundreal.cpp`):
  another program's tone comes in at its level, nothing of our own does, also not from a program of ours that starts later. A Mac can leave
  out only apps with a window, so what plays sound calls `SoundSystem::known()` first: a window nobody sees.
- **Written, builds and runs on Windows** (`windows/sound.cpp`), but GitHub's Windows has no speakers, so nothing was heard there.
- **Ready to merge** (all before it is in `native`): tdRTC goes slower while a full queue in the line drains (`Bwe::drains_`). `line.cpp`
  "drop" sometimes stood still for 1.26 s on GitHub, over its limit; here 0.54 to 0.76 s in six runs, where it was 0.54 to 1.18 in four.
  "slow" and "gone" are no worse.
- **Done**: `rtc-turn`, a relay over TCP (`tdrtc/relay`): `Peer::ice` before `offer()` or `answer()`; `tdscreen` and `tdsound` take `ice` as
  today's windows do. `tdrtc/test/relay.js`: through today's `shared/turn.js` and the C++ one, and a real Chromium through today's. Not
  tried with a phone on a cable or Tailscale. The Android viewer still asks the page for these.
- **Done**: the speakers' volume on the Audio page (`sound-local.js`) and "Mute while sending" on Windows and the Mac
  (`syscapture.js`, `audiohub.js`): `engine/soundlocal`, `test/soundlocal.js`. It asks today's helpers, as today.
- **For main**: `Sound::Hooks::{acquire,release,setMute}` are `Loopback`'s on Linux and `SoundLocal`'s elsewhere; `carried` on the Mac:
  its sound goes with its screen now.
- **Written**: sound over TdStream in the Android viewer (`screen/android/sound.cpp`, AAudio; Opus built with the app). CI's `android` plays a
  tone on the computer and looks at how loud the tablet plays it. Not on a real phone. It doesn't ask for the audio focus, which the page did:
  music on the phone goes on beside it.
- Not heard by anyone on real speakers yet, on any system.
- **For main**, the screen's sound: `Screens::Hooks::sound` and `soundOff` are `Loopback`'s acquire and release (Linux; elsewhere a label that
  isn't empty: Windows leaves out the program with that number, or for any other word the engine's own), `playing` is `{on, volume}`
  from `monitor.mute` and `monitor.volume`, and `applyAudio()` when those change. Without them all is as before.
- **For main**: one `tdsound` for all devices, as `Child`; each line has the device's `id`. `Sound::Hooks::open` says `{t:'open', id}` to it (and
  starts it if it isn't there), `toWin` says its words with the `id` put in, what it says goes to the `fromWin` of its `id`, `close` says
  `{t:'close', id}`; the last one closed: end it. If it ends by itself: `gone()` of each.

### deck

**Ready to merge.** The newest `native` is in it; its tests pass on Linux, Windows and a Mac.

- **All of the computer's side**, on `native-deck`, one to one with today's. For the app it is one class, `engine/deckhere.h` (`DeckHere`): it takes
  the settings, the helper, the clipboard, the displays, how a website or a file is opened, and `Safe`'s `keep` and `unkeep`. `decks.add()` for
  each device that connects gives a `Deck`: `client()`, `closed()`, `message()` for each `deck.*`, `near` and `surface`. `decks.view()`, `save`,
  `turn`, `exec`, `apps`, `state`, `obsConfig`, `setObs` and `gitHub` are the Deck page's. The page itself stays the same JavaScript.
- In pieces, each against today's with random scripts: `deckmodel` (the layout, keys, addresses; `native/ada` is Node's own address parser), `deck`
  (running tiles, sliders, the window space), `decksys` (`deck-sys.js` on all three systems), `obs` (with made-up OBSs), `deckagents` (Claude Code's
  and Codex's logs, GitHub), `desktopapps` (Linux's app menu, icons and starts: phones' Apps need it too), `deckhost`, `https` (a page from the
  internet with the system's certificates, as `fetch()`: `updates` can use it).
- **For main:** joining it to `app.cpp` and the page's calls. `open` is the shell's `open`. `displays` is where windows can be, without the
  taskbar, in the helper's numbers: Windows and X11 in pixels. `DeckHere` has to end before the loop, which has to be there 10 s after the last question to GitHub.
- **Not tried on a real computer:** a real OBS, a Mac's desktops, a real screen's brightness, Bluetooth. What is asked of the helper and the tools
  is the same as today's; what they do with it is their own code, unchanged.

### wayland

**Ready to merge: `native-wayland`**, with `native` as of `6e94eb55` in it. The engine's and the screen's whole tests pass here (two others' that go by the clock failed once beside other work and pass alone: `debuglocal`, `link`);
Windows' and the Mac's compilers take it. GitHub's machines were still queued when this was written.

- **KDE's moving** (`KdeMoves`, hooks at the top of `kdemoves.h`), one for the app and before every `AppWindows`, which gets it as `Hooks::kde` with `device` and
  `geometry`. `act("check")` at the start if moving is on, `suspend` when locked or asleep, `modeChanged` with the mouse's, `quit()` at the end.
  The package has to bring `linux/kde`'s `bridge.py`, `component.py`, their neighbours and `kde-capture`, as today's.
- **A window's picture:** `AppWindows`' `start` is `Screens::window(opts)`, with `windowInset`, `windowGeometry`, `windowStop`, `windowLive`; its news comes by
  the hooks `windowState` and `windowStats`; `kdeCapture` is `KdeMoves::binary`. **Linux only:** Windows and the Mac can't capture one window yet.
- **Extend:** one `Vdd` for all devices: `Vdd(loop, Vdd::here(data, packaged), hooks)`, `Vdd::real(loop)` with `ask` and `change` added; `check()` at the
  start; `Screens::Hooks::extend = [&](auto &h) { vdd.join(h); }`. The settings page's Install and Remove are `install()` and `remove()`, its state `view()`.
  The .deb brings the files of `Vdd::files`.
- **The picker** needs nothing but the hook `popup`, which says what to choose. `tdscreen portal` holds what was picked, for all devices, until sharing stops.
- **The package depends on** `libxcomposite1`, `libglib2.0-0`, `libwayland-client0` and `libpipewire-0.3-0` too.
- **Tested:** `kdemoves` and `vdd` against today's JavaScript with random scripts; the picker with a real PipeWire and Weston, the picture read back: asked once,
  kept through another size, a killed capture, a new connection and WebRTC, asked again after Stop, a person who says no, the desktop ending it, a desktop that
  remembers nothing, and none at all; the memory checkers on. Extend's monitor on a real Sway.
- **Not tested:** a real KDE or GNOME (KWin, their portals and Mutter's monitor are stand-ins), X11's virtual monitor and NVIDIA's on a real card, two real computers.

### system-bits

**Merged on `native-stitch`. Joined to the app (`appsystem`, `test/app-system.js`):** the tray and what a click does, the media icon, starting at login (an entry of its own beside an installed TwinDesk's), the firewall, Linux's input access (both copies of the helper), Setup and Skip, the window's language as the system's. In the tray still without a hand: File Shelf, ReZume, bringing windows back; Windows' Setup doesn't ask for the virtual display's driver yet.

**Joined too (`appremote`, `test/app-pair.js`, `test/app-phone.js`):** controllers shared between computers, the phone as a remote, the laser. All of it
runs on a thread of its own, the drivers too. A controller's state goes from the window straight to that thread, from there onto the lane, and from
the other computer's lane straight into its driver: never by the main thread. Its second copy (`pad.state`) goes on the session, as today, and so do a
phone's messages, which come in on the main thread and are only handed over there. **Different from today, on purpose:** the lane carries controllers with one device as
well, not only with several. An older version drops what it doesn't know and plays from the session's copy.

- **The tray** (`tray`, `words`): `tray::menu` and `menuBar` (the Mac) make today's menu out of the app's state; a click comes back as `do: [what, args…]`, whose
  names are at the top of `tray.h`. `words` are the app's own texts in the person's language.
- **Starting at login** (`startlogin`): Linux's autostart entry and the Mac's LaunchAgent. Windows' is the shell's `app.login`. An old Mac login item goes through `app.login` (`appsystem`).
- **The firewall** (`Firewall`): `check()` at the start and when a port changes, `fix()` from the page, `view()` is today's `fw`. `Firewall::runner(loop)` is its `run`; Windows needs `ps` and `scripts`.
- **Linux's rights for the mouse and keyboard** (`InputAccess`): `state`, `missing`, `blocker`, `note`, `fix`, `leave`, `remove`, `helper` (the copy that may read the devices).
- **Controllers** (`PadShare`, `pads::uinput` and `pads::vigem` as `load`). On the fast lane they're packets of type 5
  (a number and 12 bytes): `Lane::pad` and `Lane::pads`, from and to any thread (`test/lane.js`).
- **The phone as a remote** (`PhoneRemotes`, one `PhoneRemote` for each phone): made while `remote.allow` or `kvm.keyboard` is on (`load()`); a phone without one
  is told `PhoneRemote::off()` on `remote.hello`. `helper` is the mouse: it belongs on input's own thread, not the main one. `laser` is `AppLaser::set`.
- **Tested:** the same made-up settings, answers, firewalls, devices, messages and clicks to it and to today's code, each main.js's own menu among them; the pad's
  driver with a program in its place. **Not tested:** a real tray, `pkexec`, UAC, a real firewall, a controller, ViGEm, the laser's window, a phone.

### unlock

**`native-unlock`** (`native-system-bits` is in it): all of `unlock`, written and tested on Linux. Each class says at its top what it's given.

- **Unlocking this computer** (`UnlockHost`, `UnlockKeys`) and **others** (`UnlockClient`): messages `unlock.*` to `took()`, a session to `welcome()` and `closed()`.
  The service is asked through `kvm_->request` and `kvm_->helper`.
- **Locking by nearness** (`ProximityGuard` in `proximitylock`) and **Lock together** (`LockSync`). The question before it locks is `AppLockPrompt`: its `show`,
  `update` and `hide` are the guard's hooks of the same names.
- **Full KVM** (`FullKvm`): `watch()` once at the start in the Full KVM edition; what the page sends on `fullkvm` goes to `op()`; the page's preload is `fullkvm/preload.js`.
  With it on, the crossing's helper is the service: give `KvmInput::Options::makeHelper` a `FullKvmHelper`. The service takes one client at a time, so nothing else may connect to it.
- **Two programs of their own**, both made by `build-linux.sh`: `twindesk-fullkvmd` (the service, root's) and `twindesk-machine` (`machine.cpp`, today's
  `headless.js`: the login screen; also Windows). Packages have to carry them, `fullkvm-install.sh` and `pam_twindesk.so`. Windows' `Service.cs` starts
  `<runtime> "<headless.js>"`: its runtime path has to become `twindesk-machine.exe`, which ignores the argument.
- **Two things of today's Linux nobody had moved** (`desktopinput`): following the desktop's own mouse speed on Wayland, and switching Fcitx 5 and IBus for the
  other side's language. `KvmInput` does both by itself now.
- **For main:** `app.cpp`'s `p.welcome` tells every address and no Tailscale one. Today's tells up to three of real adapters, and `tail`: use
  `lanaddrs::welcome(w, server_->port())` (`lanaddrs.h`); `AppSeveral` does already. The Mac gives a computer that dials it `direct`.
- **Tested** against today's code: phones and computers that unlock with real keys, and lie; the service as a whole program beside today's; the installer really run as
  root, in a covered `/etc`; the login screen's program whole beside today's, with devices that connect, drive, are driven and unlock.
- **Not tested:** a real login screen, real PAM, Windows' service and credential provider, `twindesk-machine.exe`, a real phone, `pkexec`, UAC, a desktop with Fcitx or IBus.

### windows-apps

- On `native-windows-apps`, one to one with today's, with `native-deck` merged in (`js::when` moved from `deckagents` to `jstext.h`).
- `macspaces`: a Mac's desktops for a viewer: `SpaceSwitch` (`screen.space`), `SpaceLook` and `DesktopRefresh` (`screen.desktops`), the catalog of
  `screen.state`, and the gates that say whose message may move one (`streamInputGate`; several devices: `meshSource`, `meshGate`).
- `displayshots`: the small picture of each desktop, `DisplayShots`: `watch`, `cancel`, `kick`.
- `appwindows`: this computer's apps on the other one and moved windows. `AppWindows` is Linux and Windows (`*/pcapps.js`), `MacApps` the Mac
  (`mac/appsend.js`), both with `movewin.js` and `apps-offer.js` inside: `message()` for each `papp.*` and `in.*` with a `wid`, `welcome` or
  `client`, `closed`, `apply`, `own`, `moveOut`, `bringBack`, `adopt`, `unadopt`, `view`, `shutdown`. `startApps` reads Windows' Start menu
  list. `MeshMoves` picks the device a window goes to.
- `front`: what's in front, for ReZume (`*/activity.js`, `browsertabs.js`, `docfind.js`): `Front::detect`, `appIcon`, `stop`. Files are read on
  `Disk`'s threads.
- **For main:** joining it to `app.cpp`: the hooks are at the top of each class. `AppWindows`' `list`, `icon`, `launch` are `desktopapps` on Linux;
  on Windows `scripts/pcapps-list.ps1` through `startApps`, the helper's `icons`, and explorer.exe with `shell:AppsFolder\…`. `start` is a window's
  stream (`share`), with the options today's gives. **The Linux package has to depend on `libsqlite3-0`**: a Chromium browser's
  history is read with it when it's there (Windows and the Mac have their own). `Front` has to end before the loop.
- `monitor-{apps,bar,drop,input}.js` are the viewer window's own page: they stay JavaScript.
- KDE's own moving on Wayland came after: *Handover*, `wayland`.
- **Not tried on a real computer:** real windows, a real Mac's desktops, real browsers' profiles, a real accessibility bus. What the helper and the
  tools are asked is the same as today's.

### share-pick

**Ready to merge** (`native-share-pick`, on top of `native-history`). In `screens` and `pcscreen`:

- **TdStream finds no way:** WebRTC starts at once, where it waited two seconds before, as after a broken capture.
- **Its line breaks after it came up:** another try; the second time within a minute it's WebRTC, until the next session or another way to the device
  (cable, Wi-Fi).
- **Chosen:** `PcScreen::Config::webrtc`. A change starts the picture anew by itself.
- **For main:** the setting (`pcScreen.webrtc`, say) into `config()` in `app.cpp`, and a row for it on Share screen: today's page has none.

**Tested** on Linux with virtual screens (`native/screen/test/run.sh`, all of it): no way, two breaks, chosen and back, the picture's colours after each.
**Not tested:** a real firewall, two real computers, a Mac and Windows with this change.

### share-rtc

- **Done**, on `native-share-rtc`: a screen through WebRTC both ways, wherever the other device has no TdStream. What was tested and
  what wasn't is under *Not moved yet*, at `share-rtc`.
- **The mouse:** nothing of it is on the engine's main thread but small messages. Capturing, encoding, the connection and the
  window are in `tdscreen`, a program of its own.
- **`tdrtc`'s timed tests** (`clean`, `loss`, `drop`) failed now and then on GitHub's Linux, every picture a little late; 30 of 30 pass
  elsewhere. They now run three at a time, away from the others. That a crowded machine was the cause is likely, not proven.
- **On a Mac** a capture sometimes starts and gives nothing, without an error, after the program that had one was killed: 1 or 2 times in
  80. It's started again after 3 seconds (`again()` in `mac/share.mm`). Seen happening and mending itself on GitHub's Mac
  (`KILLS=40 native/screen/test/run.sh`); the usual run kills it three times.
- **Seen, not looked into:** `test/meshserver.js` fails now and then as today's Mac one (`random 622752` on GitHub, `forgotten; vouched
  for; the last two tokens` here); the same seeds pass when run again. `test/turn.js`
  once too (seed 625168). `test/pairsync.js out/pairsync-test 900 625098` differs every time (script 30, Linux, one device, op 47).
- **Next:** `share-pick` (falling back to WebRTC by itself), then `sound`; relays with `oneport`. By hand: a phone, a browser, two
  real computers, H.265.

Each piece that stops halfway: what's there, what isn't, where to go on. One heading a piece.

### phones

**Where it stands (31 December 2026).** **On GitHub now**, on `native-phones` (`7038af5b`, with `native` of `6e94eb55` in it): `phonebackup`, `vcard`, `phoneout`, `phonetray`, `tether`,
`tetherrelay`, `phonenet`, `weburl`, `sockets`, `foldershare`, `shareserver`, `mounter`, `usbadb`, `phonemount`, `mirrorsave`, `androidfull`. Written and held against today's code on Linux; not joined to the app.
**Written twice:** `appandroid.cpp` has its own screenshots, recordings and full app from GitHub, made while `mirrorsave` and `androidfull` weren't pushed. The app uses main's; what `mirrorsave` has
besides is the disk on a thread of its own. Main decides which stays. The owner's word since: the better one, so `appandroid` on `native-phones` uses `mirrorsave` and `androidfull`.

**Newer, on `native-phones` (31 December, afternoon):**

- **Phones' pictures and sound are off the main thread** (the owner: "all must be out of main thread"): `ShowThread` and `AwayShow` (`phoneshow.h`), joined in `appandroid`. The connections, the unsealing and making them what
  the page takes have one thread for all phones; screenshots and recordings are read on the disk's. `test/app-android.js`: all of it passes on Linux. Still on the main one: the bytes of a screen the phone sends itself, and a call's sound.
- **`cameras` is written, and joined on `native-stitch`:** `vcam.h` (`VirtualCam`), `camdriver.h`, `camshare.h` (`CamShare`, `CamMulti`), `phonephoto.h`; `test/cameras.js`, Linux only so far, no real camera. A frame is 1.4 MB, 30 a second: the page's
  message with it must not be decoded on the main thread.
- **`iphone-cable` is written and tested** on Linux: `wired`, `iosnet`, and `iosusb`, `phonerelay`, `androidrelay`, `iosmesh` (`test/iosmesh.js`). `rzlive.js` in that row is ReZume's: not done here. **To join it** as `main.js` does:
  `makeRelay`, `cableFor` (the iPhone's first, then Android's), `onUsbScreen`, `iosnet`'s change → `Wired::relay`, `ScreenHost.request` on the session's server.
- **`airplay` is written and tested** on Linux: `playfair` (the key unlocking, UxPlay's C, compiled in: no wasm), `airplaykeys`, `airplaynet`, `airplay` (`airplay::Receiver`), `airplayhost` (`AirPlayHost`). `test/airplay.js` plays the
  same senders over real connections to both; `test/airplayhost.js` holds the window, music and switches against `viewer.js`, then runs it with its thread. No real iPhone yet. **To join it:** one `AirPlayHost(loop, settings, hooks)`; `Window::teller()` is the
  page's own pipe, for any thread: **pictures and sound go to it from the receiver's thread and never pass the main one.** Bytes in a message are `{"$b": base64}`; `preload-viewer.js` makes them a `Uint8Array`. The page, its decoder and `alac.js` stay as
  they are. `state.web.airplay` is `view()`; `web`'s `airplay` actions are `set`, `end`, `ctl`, `options`.
- **`iphone-apps` is written and tested** on Linux: `iossign` (`IosSign`), `iossignhost` (`IosSignHost`: settings, the vault, the dialogs). `test/iossign.js`: random iPhones, pages, helper answers and settings to both, then the host with a helper that runs. No
  real Apple ID or iPhone. `apkinstall` is in `appandroid`, `devlocal` was session 3's. **To join it:** `sign.*` messages go to `sign().message`, a session's start and end to `welcome` and `closed`, the page's actions to `act` and `pickIpa`, `view()` is what
  it shows. The vault (it may ask to unlock the keyring) has a thread of its own, big files are copied on the disk's.
- **Windows:** `far` and `near` are taken by its headers: don't call anything that.
- **An iPhone's screen in a window is in `appandroid`** (`Want::kind` `usb`, `relay`): `phonepicture` (`PhonePicture`) is `hevc-h264.js` and what `phoneview.js` does around it, on the pictures' thread; `test/phonepicture.js`, with the real ffmpeg too. The Mac's
  own cables work with one device already (`Shared::iphones()`, made when first asked for). **To join the rest, with several devices:** `AppAndroid::Hooks::cable`, `usbScreen` and `relay` from `IosMesh` and `AndroidRelay` (iPhone's first), both on
  `Shared::iphones()`; `IosMesh`'s `borrow` is `AppAndroid::usbSession`, `openCable` and `openRelay` are there too. Without them everything is as before. On the main thread still: taking the bytes of these pictures in, not what's done with them.
- **Tests on Linux, 31 December:** `app-android`, `app-phone`, `app-iphone`, `app-phones` pass with all of this in. No real iPhone, cable or relay between two computers yet.
- **Next:** what GitHub finds on Windows and the Mac.

Branch `native-phones`, with `native` merged in. What's in `native` already stands by itself; the newer pieces are **ready to merge** once GitHub has passed on Windows and the Mac. Part 1 of the suite passed on Linux (seed 412345) before `6e94eb55` was merged in, and is running again with it.

- **Done:** `adb`, `program` (a program run once or for long, its output, a time limit; Node's `execFile` and `spawn`).
- **Tested** (`test/adb.js`, in `run.sh` and `engine-mac`): against today's three `adb.js` with a stand-in for `adb`: 9,354 answers a run. The network
  search once with a made-up phone over real multicast on Linux.
- **Not tested:** a real phone, Windows (built there, its test needs `sh`), the Mac's Bonjour part with a phone.
- **Done:** `scrcpy` (a session, all three streams, the relay, every message) and `phoneinput` (keys, phone.in, ADB or Native). A `Scrcpy` lives on the
  loop of the `Adb` it's given: the one that moves the pointer gets an `Adb` of its own on `Input`'s loop, the pictures' never do. Both ways to a
  phone's input are a `PhoneHand`, so the bridge needn't know which it has.
- **Tested** (`test/scrcpy.js`, in `run.sh` and `engine-mac`): every session once with today's class and once with ours against the same made-up
  phone: commands, frames, every byte sent, errors, how it ended. No real phone and no real scrcpy server yet.
- **Done:** `phonebridge`, on the main thread: everything of `phone-bridge.js` but the driving, for one device and for several, on each system.
  Its control session is a `Scrcpy` on input's thread, asked for through `PhoneBridge::Hand` and never waited for. `AdbUse` is `adb`'s use on each
  phone (`adbrest.js`): one for all bridges that share an `Adb`, joined with `Adb::watch`.
- **Tested** (`test/phonebridge.js`, in `run.sh`, `run-windows.sh` and `engine-mac`): today's six, with the real `adbrest`, `listenerfix`, `clippoll` and
  `phonemodes` under them, against ours: phones that come and go, `adb`'s answers in any order of events, settings, windows, codes, time. After
  every step what it did and in which order, what the page shows and what the pointer's half knows. The phone, `adb` and scrcpy are made up.
- **Joined** by `appandroid`; `phonedrive`, main's own first piece for this, is gone.
- **To join `phonebridge`:** `Calls` from `PhoneBridge::of(adb)`; `Hand::know` posted to `PhoneKvm::know`; `Hand::session` makes a control-only `Scrcpy` on input's
  loop, and its end comes back with `ended`. `Hooks::views` is `phoneview` below.
- **Done, under the phone's windows:** `nativescreen` and `phoneapps` (the table above). To join `nativescreen`: a POST on `NativeScreens::kPath` whose header names one goes
  to its `stream`, `feed` and `end`; without one it's a 403.
- **Done:** `phoneview`, on the main thread: which windows there are and all they do, but their picture. `test/phoneview.js` (in `run.sh`, `run-windows.sh`
  and `engine-mac`) holds it against the three `phoneview.js` with the real `app-panel`, `devadb`, `appstart`, `appturn`, `phonetype`, `phonechat` and
  `uhidkbd` under them. Windows and sessions are made up. `phonekvm` takes its keys from `phonekeys` now, and `Scrcpy::options` reads the JavaScript's options.
- **To join `phoneview`:** `Hooks::window` makes a `PhoneWindow` on `native/screen`'s viewer, and what happens to that goes to `window(id, "shown" | "loaded" | "focus" |
  "blur" | "moved" | "resize" | "resized" | "minimize" | "restore" | "show" | "close" | "closed")`; false: it stays open (the camera's, which only hides). What it says goes to
  `said`, files let go over it to `dropped`. `Hooks::show` makes a `ScrcpyShow` or a `NativeShow` (`phoneshow.h`) by `Want::kind`, with `ShowTo` for the viewer's thread; an
  iPhone's (`usb`, `relay`) isn't written yet. `PhoneBridge`'s views are `sound`, `netSound`, `mic`, `netMic`, `anyAdb`; its changes go to `bridged`, the phone's messages
  to `message`. `Hooks::wifi` is `viaWifi` in `main.js`.
- **Left to the windows themselves:** saving and recording the picture (`mirror-save`, `mirror-rail`), the tray of files (`phonetray`), icons and names in the taskbar and
  Dock, a plugin's turned window (`size` in `phoneview.js`).
- **Done:** `phonehub`, on the main thread: `PhoneHub` and `HubLink` (several devices: which phone it's for). `test/phonehub.js` holds it against today's
  `phonehub.js` and `phonehub-link.js`, with the real `textbackup` and `smsmanage` under them; every line of it is reached. What stands beside it is made up.
- **Joined** with one device (`appphone`). For the rest of `phonehub`: what's beside it are small classes in `phonehub.h`, each made when first needed: `Audio` (`callaudio.js`), `Sound` (`callsound.js`), `Part`
  (`foldershare`, `tether`, `phonenet`), `Backup` (photos, contacts), `Out` (`phoneout`). `Audio` is joined, `Sound` is written, the others aren't; one that's missing is left out as on a computer
  that hasn't it. With several devices, `HubLink` gives it its phone, `held` is `bool(hub.call())`, and `refresh` follows a call's end. `Hooks::readable` and `copy`
  get a photo's bytes (up to 30 MB) and an answer now: read its header there, and make the picture for the clipboard on a thread.
- **Done:** `ancs`, `ancspeople`, `ancscall`, on the main thread. `test/ancs.js` holds all three, joined as `main.js` joins them, against today's eight files:
  broken bytes, contacts, an inbox that has two people of one name, calls from both links, six time zones. The helper, the hands-free and the iPhone are made up.
- **To join `ancs`:** `Ancs::Hooks::helper` is the Bluetooth helper's `send(cmd, args)`; what it says goes to `event`, its start to `up`, its end to `exit`: `ancs`
  hands them on to `AncsBook` and `AncsText`. `call` goes to `AncsCalls::ring`, `change` to `AncsCalls::apply`, `AncsApp::tell` and the page, as in `main.js`.
  `AncsBook::Hooks::work` runs a job on a thread and then the second on the loop. The Mac makes `AncsCalls` without `audio` and neither contacts nor texts.
- **Done:** `notifs` (one class for all six), `notifpop`, `notifrules`, `notifylinux`, on the main thread. `test/notifs.js` holds them against today's files; the two
  Linux programs are tried as scripts too. The system's notifications and the windows are made up.
- **To join `notifs`:** `Hooks::note` shows a system notification and says whether its buttons hold it open; what's done to it goes to `noted`. On Linux that's `NotifyButtons` (its
  `plain` is one without buttons), and `watch` goes to `NotifyWatch::want`, whose `said` goes to `local` and `readable` to `readable`. On Windows and the Mac `watch` is the helper's.
  A note without `icon` gets TwinDesk's own. `Codes::quiet` is the clipboard's `quiet`: a code we copied isn't sent on. `NotifPop` needs a `PopWindow` for `notifpop.html`; what
  its page says goes to `said`, its closing to `closed`. `Ancs::Hooks::notif` goes to `phone`. `fresh`, `cleared` and `history` are for the history kept on disk
  (`shared/historykeeper.js`, `histkeep.js`), which nobody has ported.
- **Done:** `callaudio` (`CallAudioLinux`, `CallAudioWindows`, `CallAudioMac`) and `callsound` (`CallSound`, `CallBridge`), on the main thread, their programs on threads.
  `test/callaudio.js` holds them against today's files, with answers in any order; the programs under them are tried for real too.
- **To join `callaudio`:** these are what `PhoneHub::Hooks::audio`, `sound` and `AncsCalls::Hooks::audio`, `bridge` make. Linux: `CallAudioLinux::programs(loop)`, for an iPhone
  with `picks`. Windows: `callProgram(loop, macshare-calls.exe)`, `CallAudioWindows::registers`, `guard` and `picks` for an iPhone, one `no` for both, and none in the Store's
  version. `CallSound::phone` fills in what goes through `adb`; its `begin` and `end` are `AdbUse`'s. **Joined**, with their two hidden windows (`AppAndroid::sound`, `appiphone`). `callring.js` belongs to the call window's page and stays as it is.
- **Done:** `phonebackup`: `PhotoBackup` and `ContactsBackup`, for `PhoneHub::Hooks::backup` and `contacts`; `backupOn` and `contactsOn` are their `on(file)`. Their own files are
  `photo-backup.json` and `contacts-backup.json` in the settings folder, as today. `can` is `settings.hub.media` and `hub.state()["media"]["backup"]`, `state` is
  `hub.state()["contacts"]`; `expect` is `Receivers::expect` with `backup` set and its `on`. `PhoneHub` hands on `contacts.dump` now.
- **Done:** `phoneout` and `phonetray`: `PhoneOut` is `PhoneHub::Hooks::out`, `PhoneTray` the phone window's strip of files. `root` is "TwinDesk Pages" and "TwinDesk Tray" in
  the system's folder for temporary files, one each. `data` is the page's, `tap` is `PhoneHub`'s, `expect`, `progress` and `stopBatch` are `Receivers`'; `drag` is the window's
  own (a file that's there, with a small picture), `open` the system's program for it. `PhoneTray::handle` takes the window's `tray.*`; `close` when the window goes.
- **Done:** `tether` and `phonenet`, the `Part`s for `PhoneHub::parts`, given `Loop`, so each has its thread. `tether`: `cable` is the phone's USB serial (`PhoneBridge`), `adb` is
  `Adb::run`. `phonenet`: `SysProxy::windows` with `Helper::request`, `SysProxy::gnome(&loop, XDG_CURRENT_DESKTOP)`, none on the Mac; `file` is `phonenet-proxy.json` in the
  settings folder. It has to be deleted before the engine ends: that's what puts the proxy back. `PhoneHub` hands on `tether.state`, `tether.set` and `phonenet.state`; as today,
  a phone that says it can makes the hub load. `sockets.h` is Node's `net` and `dgram` for whoever carries other programs' connections (each half ends on its own).
- **Tested** (`test/{phoneout,tether,phonenet}.js`, in `run.sh`, `run-windows.sh`, `engine-mac`): the relay byte for byte against today's; then all of it once over real
  connections, half a megabyte through the relay and thirty requests through both proxies at once.
- **Done:** `foldershare`, a `Part` for `PhoneHub::parts`. `mounter` is `systemMounter(loop)`; `cable` and `adb` as `tether`'s; `tls` the session server's key and certificate; `wifi` is
  `net.need('folder')` and `release('folder')`; `fallback` is `~/MacShare`; `set` goes into `settings.hub`.
- **Done:** `phonemount`: `PhoneMount` is `ctx.phoneDrive`: `mount`, `unmount`, `stop`, `view`, `shutdown` as in `ipc.js` and `main.js`. `wifi` is `PhoneBridge`'s serial while it's ready, `use` is
  `AdbUse::begin` and `end`, `present` is `UsbAdb::present`. On the Mac the helper's `usbWatch` goes to `UsbAdb::answered`, its `usbAdb` to `event`. `usbadb.js` is also what `*/wired.js` asks:
  that file (a phone's whole session on the cable) is in no row and isn't written.
- **Joined (31 December):** `foldershare`, `tether`, `phonenet`, both backups and `phoneout` in `AppPhone` (made with the first phone; `phonenet` at the start if a crash left the
  system's proxy), and `phonemount` as the Mount page (`App::mounts`). `test/app-drive.js`, with one device and `several`: made-up phone, `adb`, `gio` and `gsettings`, the rest real.
  Not tried: a real phone, `net use`, Finder, Windows' proxy. `phonetray` is `native-rest`'s; `CallPause` comes with what plays.
- **Done:** `mirrorsave` (`MirrorSave`: `shot`, `begin`, `part`, `end`, `closed` by window) and `androidfull` (`AndroidFull::file` is `PhoneBridge::Hooks::apk`; `cache` is `android` in the settings folder).
- **Tested on Linux only so far** (`test/{foldershare,phonesave,phonemount}.js`; they are in `run-windows.sh` and `engine-mac` too, which haven't run with them yet): made-up sessions against
  today's classes; then some 450 requests to both share servers and about 1000 to both WebDAV servers, the folders compared as they change. No volume was mounted (what `gio`, `net use` and
  `mount` say is made up), no real phone, no download from GitHub. `phonemount`'s real requests run on Linux only.
- **The whole suite, seed 412345, before `phonemount`:** part 2 passed. Part 1: `notifs` failed by a race in its test (two scripts wrote into one file; mended). Part 3: `meshserver`'s "silence
  (mac)" once, a matter of milliseconds; not run again yet. Part 4: `joined` left a `.macshare-part`; `native` without this branch does so too with that seed (once in three runs; mine: once in four), so it's open for `files`.
- **CI:** `engine` and `engine-mac` were cut off at 15 minutes and never got to their end; on `native-phones` they have 30, and `engine-windows` 40. `engine-mac` lost `CXX` between two steps: no phone's test had run on the
  Mac since the pieces were merged (`native` has mended that by itself meanwhile).
- `http.h`: `tlsServer`, `HttpServer::onAccept`, `Asked::start`, `HEAD` in `HttpClient`. `Program`: `write`, `pause` and `flow`, for a program that's given or says more than fits in memory.
- `Program::letGo` (new): a program whose stdin was held open has it closed.
- **Not tested:** a real phone, a real scrcpy server, a television, Xiaomi's refusals, a real Mac or Windows with `adb`.

### clipboard

Branch `native-clipboard`, with `native` merged in. **Ready to merge:** everything under *Done*: it stands by itself, nothing of it is joined to
the app yet. Copied files on the disk and the system's clipboard (*What comes next*, 1) follow on the same branch.

**Done**
- `clip`, `cliprules`: the rules with several devices, for Linux, Windows and Mac: text, pictures, what waits for a device that's away, history.
- `clipone`: the same with a single device, for all three; what it has in common with `clip` is `ClipBase` in `clip.h`.
- `fclip`: files copied and pasted, one class for the three systems, with one device and with several (`mesh`).
- `board_wl.cpp`: Linux's on Wayland, chosen as `linux/wlclip.js` does: wl-clipboard; on KDE Klipper for texts, X11 for pictures; else X11.
- `board_x11.cpp`: Linux's clipboard on X11 (xcb). `board_mac.mm`: the Mac's. `png`: pictures on Linux, over libpng. `board.h` is what they share.
- `apart.h`: a system's clipboard on a thread of its own; on X11 pictures are opened, shrunk and written on yet another. While a received
  picture is opened, `Clip` keeps what comes next waiting (`open()`, `later_`), so the order is the JavaScript's.

**Tested**
- `test/clip.js` (in `run.sh`): the same made-up conversations to it and to today's three files, also with things happening while a picture opens.
  `test/clipone.js`: that for a single device; its 250 conversations reach every line of `clipone.cpp` but one (another Apple device's copy is replaced
  by one made here while its text is fetched). Both run in `test/clipworld.{js,h}`.
  `test/fclip.js`: that for copied files, against all six of today's; its 250 conversations reach every line of `fclip.cpp` but one.
- `test/board-linux.sh`, `test/board-mac.sh` (CI: `clipboard-linux`, `clipboard-mac`): against Electron's clipboard, the Mac's against today's
  watcher, Wayland's against `wlclip.js` on a real compositor (sway), and as on KDE with a stand-in for Klipper.
- A picture of about 12 MB there and back took 600 ms on Linux, and the engine's main thread was held 1.2 to 1.4 ms at most (ordinary build, three runs).

**Not tested:** two real computers, a clipboard manager, Universal Clipboard from a real iPhone, Windows, a real KDE.

**Still on the engine's main thread:** the rules, and a picture's pieces of 256 KB: about 1.2 ms to pack one, 2.2 ms to take one, measured
without the link's encryption, and two are packed in a row when the link is free. That's why input can't depend on that thread (`kvm`).

**What comes next, in this order**
1. `fclip` to the disk and the system's clipboard: `Board::files` has to give the paths and take them (`toClipboard`), and what `pasteInto`
   and "TwinDesk Paste" do on the disk goes on a thread. What it wants from `files-receive` and the sender is in `FileClip::Hooks`:
   `plan`, `sendBatch`, `expect`, `startPaste`.
2. Joining it to the app comes with `swap`: `Clip`, `ClipOne` and `FileClip` want their `Hooks`, and `systemBoard()` for the board. `FileKeys` (the
   copy and paste shortcuts while driving) stands by itself, for `kvm` to ask on `Input`'s thread.

### kvm

- **Done**, all on `native-kvm`: `layout`, `layoutsync`, `keys`, `moves.h`, `portals`, `presets`, `input`, `meshkvm` (`*/mesh/kvm.js`) and
  `kvm` (`*/kvm.js`, one device, with `kvmmap`): each one class for all three systems, for `Input`'s thread. What the two have in common is in
  `kvmparts`. The lane (`lane`) is in `native`.
- **Joined** (`kvminput.h`, class `KvmInput`): the crossing, its layout, its lanes and a helper of input's own (a second copy of the program:
  the radio and the clipboard stay with the main thread's, so no picture comes this way) all live on `Input`'s thread.
- **For `swap`:** make one `KvmInput`. `know` whenever a device, a pair's switch, a phone or a drag changes; `lane`/`offer`/`accept` for hello's
  and welcome's `il`; `up`, `down`, `message` for the sessions; `line(id)->heard` whenever a session says something (while `busy` is on it has
  to be asked every 250 ms, as today); settings by `change`, never by writing `kvm` yourself; `shutdown(then)` before the sessions end.
  `Hooks::begin` gets the paths of a drag: what can't be read is found out there, not on the mouse's thread.
- **Lanes of their own** (`lane.h`, `EventOrder`; `ka` in `docs/protocol.md`): movements wait for clicks only; keys wait for keys and clicks,
  never for a scroll; scrolls wait for keys and clicks, not for each other; a click, a gesture, Shift and the like wait for all before them.
  They still share one socket: what held them up was the order, not the socket. An older version keeps the strict order.
- **Not done:** `FileKeys` (job 2) given as `Options::fileKeys`.
- **Tested:** 90 made-up scenes a run (24,000 steps: crossings, portals, drags, keys, gestures, monitors that change, links that go, helpers
  that stop) for Linux, Windows and Mac in turn give the same messages, helper calls, saves and log lines in the same order as the JavaScript:
  `test/kvm.js` (several computers) with 20 seeds, `test/kvm1.js` (one device) with 12, and 22 before its last steps were added. Mistakes
  planted: 47 and 59, all but two and three caught (the lane's `idle` in both and the shortcut recorder, which these tests can't show; two that
  change nothing anyone sees).
  `test/kvminput.cpp`, from one helper to the other, 3000 moves a millisecond apart with 500 clicks, scrolls and keys between them: 95 of 100
  took less than 2.3 ms (moves) and 0.6 ms (the rest), and the same with the main thread stopped, once for 2.3 s and then 300 ms at a time; each
  once, in order, a click where the pointer was; also with the thread checker. Moves sent by way of the main thread, and a silence of ours
  taken for the other computer's, make it fail.
  `test/kvmreal.sh`, on two X displays with today's two Linux helpers: a real pointer goes over the edge, a click and a key arrive once, and
  it comes back at the height it left.
  **Not tested:** two real computers, Wi-Fi, Wayland, Windows, the Mac's helper.
  With 15 of 100 packets lost and the main thread stopped (Linux, one computer), 95 of 100 moves took under 5.3 ms in all of 36 runs; before
  the lanes of their own, 6 of 12 runs stood still for 0.1 to 1.3 s. `test/laneorder.cpp`: 3000 made-up orders with lost, late and double
  packets, four mistakes planted, all seen. `run.sh` runs `kvminput` with one packet in ten lost too.
- **Ready to merge** once CI says the same. **Next:** what `swap` finds when it joins it.

Each piece: what's there, what isn't, where to go on. One heading a piece.

### files

Branch `native-files`, merged into `native` up to `67f555df`; `origin/native` is merged into it up to `0af80298`.

**For main, at the merge:** sending was written twice, on `native` (`sending`, `outbox`) and here (`drop`, `outbox`) at the same time. The
branch has one of each: `drop.*` and this `outbox.*`; `sending.*` and `test/outbox.cpp` are gone. Why these: they have the Mac's
sender, what's dragged, and several devices, and each is held against today's step by step. To make that work the branch changes files that are yours,
and only as far as needed: `filebox.*` (its own list of transfers is `TransferQueue` now, `outbox.h`), two lines of `app.cpp`, one of
`pastefiles.cpp`. `outbox.json` is the same file. `native/shell/test/native-send.js` is unchanged and tries it through the app, on
GitHub's Windows only.
"leaves, one stream, hub and devices" of `filesmesh.js` failed once on Windows (run 52769910806); in the two runs looked at since, not again.
Better than today's on Windows: a half-received file that a virus scanner or the indexer has open for a moment is moved and removed a moment
later, as `store.js` does for the settings; today's leaves it lying (run 52829903937 had one left; that this was why is a guess, the log
now says when it happens). A PNG cut short is refused there too, as Electron does.

**Done**
- `http`: HTTP/1.1 as server and client, on the session's port (`Server::Hooks::request`) and unencrypted on one of its own.
- `files`: `fastfile.js`, one stream a file. `fx2`, `fx2engine`: ranges in parallel that go on where they stopped. `disk`: files read and
  written on threads. The app makes one `Net` for `Files` and for `Server::Hooks::net`.
- `filesmesh`: `shared/meshfx.js` and `meshfx2.js`, files with several devices at once. A `FilesMesh` has a `Files` for each device, and
  one ranges engine for all (`Fx2(loop, 30000, true)`; `fx2.listen(key, cert)`, the server's). To join it: `session(device, hooks, token)`
  with each session, `changed(up)` when it comes up, goes, or another connection takes its place; `way(device or the selected one)` is
  what the features send with (`link.fx`). `MeshServer::Hooks`: `request`, `secure` → `warm()`, `fx2Port` → `port()`, `fx2Wait` →
  `wait()`, `net`. A guest's hello says `fx: 1`, and `fx2: 1` if `hello()`. `Server` has no `secure` yet: `*/peer.js` starts its
  engine then too.
- `places`: `shared/received.js`, `atomicfile.js` and the names' part of `*/filerecv.js` and `mac/drop.js`. A finished file is moved only if
  nothing is there, in one go. Also kept off, which today's lets through: `com¹`, `con .txt`, `conin$`. `place()` may copy a whole
  file (another disk): on a `Disk` thread.
- `partials`: `shared/partials.js`. The same `partials.json`, parts and logs, so either app goes on with the other's half-received files.
- `receive`: `windows/filerecv.js`, `linux/filerecv.js`, `mac/drop.js` and `shared/recv-batches.js` as one class, `Receive`, one for each
  device; `Receivers` for all of them. Where the three differ it asks `Os`, so each can be tested on any computer. What it needs of the app
  is in its `Hooks` (the message to the device, the folder, the window under the pointer, Explorer or Finder, the clipboard, Flick).
  For the clipboard: `expect(batch, {dir, bytes, quiet, on})` before a paste's files are asked for. Bytes are written, hashed and moved to
  their place on `Disk` threads.
- `transfers`: what's going and what's been, of `shared/transfers.js`. Its queue, the Files page's list, is `TransferQueue` in `outbox.h`.
- `outbox`: `shared/outbox.js` and `MeshOutbox`: one list, each entry for its own device. The same `outbox.json` and `.arrived`.
- `drop`: who sends. `FileDrop` is `windows/filedrop.js` and `linux/filedrop.js`, `FileSend` is `mac/filesend.js`; one for each device, with one
  `Outbox` and one `Transfers` for all. `FileSenders` is all of them as one (`shared/filedrop-mesh.js`, `mac/mesh/sendset.js`), and hands each
  entry of the outbox to its device's. Fast files come in as `fast(Files)`, so `FilesMesh::way` fits too. Files are looked at, read, hashed and
  turned into base64 on `Disk` threads; the Mac offers a hundred files at a time, so ten thousand don't hold up the loop.
  For the crossing: `prepareDrag(paths, then)` before, `begin(drag)` right after `kvm.take`, `cancelRelease()` when the pointer goes home; the Mac's
  are `startDrag`, `cancelDrag`, `forgetDrag`. `drag.end` and `drag.policy` go to `message()`. For the clipboard: `plan`, `sendBatch(…, "paste", id, …)`.
- `dragin`: `windows/dragrecv.js` and `linux/dragrecv.js` as one class, `DragIn`, one for each device; the Mac's is still `mac/dragin.js`
  (`Receive`'s `dragHold`, `dragPath`, `dragArrived` are where it goes). Files are written, hashed and put in their place on `Disk` threads.
- `fm`: `linux/fm.js`, `FileManager`: `front`, `at` (under the pointer) and `show`, with today's Python script and `gdbus`, on threads.
- **To join `dragin` and `fm` (main; nothing of it is in the app yet):**
  - `DragIn::clean(disk, data + "/drag")` once at the start, before the first `DragIn`.
  - Messages: `drag.start` to `start`, `drag.cancel` to `cancelled`. `file.offer` to it if `mine(m)`, else to `Receive`. `file.chunk`, `file.end`,
    `file.cancel` and `Files::Hooks::chunk` to it if `has(id)`. `files_->receiver(either(has, dragIn.receiver(), receive.receiver()))`, and
    `pressure` of both. All after `files_->incoming(m)`, as in `FileBox::message`.
  - `KvmInput`'s hooks: `dragDrop` is `release`, `dragBack` is `expectHome` of that device's, `dragGone` is `home`. Those of `Kvm` alike.
  - Windows' helper: events `dragState` and `dragDone` to `helperSaid`, its exit to `helperGone`; `under` asks it `folderAt`.
    `FileClip::Hooks::startPaste` is `startPaste(the offer's id, the offer, dir)`, `pasted` goes to `FileClip::landed`. If it says false, `expect` as now.
  - Linux: `under` is `FileManager::at`; `show` and `Receive::Hooks::show` are `FileManager::show`; `FileClip::Hooks::front` is
    `FileManager::front`, which knows the folder too, so pastes go there. `x11`: the helper's backend is X11.
- Other than today's, on purpose: Linux and the Mac do as Windows does where today's could lose a file: temp files with random names (two
  files of one name at once went into one temp file), and nothing is placed on a name that another file is on its way to.

- `drive`, `drivelink`, `drivehost`: TwinDesk Drive and Shared folders (`shared/drive*.js`, `folders-host.js`). Each folder's engine has a thread of its own. The same
  messages, HTTPS paths and `drive-index*.json`. `test/drive.js`: the engine step by step against today's; three computers, ours and today's in a mix, over real HTTPS.
  - To join: one `DriveHost`. `message()` gets every `drive.*` and `phone.info`; `up`, `down`, `moved` the sessions; `request()` the session server's requests, before
    or after `Files`; `action()` the page's `folder*`; `view()` is `state.drive`, `foldersView()` `state.folders`. `trash` is the window's `trash`, and says when it's done.
    `phones` is `FolderShare::host()` when that is joined. Its `Disk` may be the files' one.
  - Better than today's: another folder chosen takes nothing for deleted; a folder that's offered and taken, and another folder chosen, sync at once, not at the next session
    (with today's app at the other end too); two devices that send the same newer file at once don't lose the rest of that message.
- `smb`: network folders (`{linux,mac,windows}/smb.js`, `smb-mesh.js`, `smbset.js`), all three systems in one class that is tested on any. `test/smb.js`: every command, message
  and view against today's. **Not tested:** the commands themselves on real systems.
  - To join: one `Smb` with a `Disk` of its own (the Keychain may ask the person). `Smb::system(loop, disk, hooks)` first. `seal`, `open`: `Safe`'s. `helper`: the Mac helper's
    `smbMount`, `smbUnmount`. `wifi`: `net.need('smb')`; release it once `holdsWifi()` is false. Actions: `setShareOn`, `chooseFolder`, `unshare`, `open(id)`; `apply()` when
    `settings.files` or `settings.smb` changed.
  - Better than today's: with several devices the Mac's folder is offered to them (today it isn't: `smb.js` looks for `server.current`, which `smbset.js` hasn't) and sharing it is
    saved while Show shared folders from names some; on Linux a device left out there has its folder disconnected.

**Where it stands (31 December 2026).** Done: `files-mesh`, `files-receive`, `plugins` (on the branch: `quickjs/`, `plug*`, `plugnode/`, `plugget.h`). `folders` (Drive, shared and network folders). In progress: `send-to`, the Mac's `dragin`; then
`alerts`. Not ready to merge until the whole app is built with it and GitHub's Windows and Mac have been looked at.

GitHub, run 52910494931 (`21ab6a63`): `engine-windows`, `engine-mac` and `safe` failed, `engine` was cut off after its 15 minutes. Of this job's:
- Windows, `filesmesh.js` "cancels, hub and devices, js,cpp": 16777216 bytes had come where 9437184 were expected. Not looked into.
- Windows, `localapi.js`: `DELETE /v1/clipboard` with a body: ours answered 404, today's was cut off (code 0). Not looked into.
- Windows, `files.js` "stopped fx2, cpp,js: waited for unsent", once, in run 52876074983. Not looked into.
- The Mac: this job's tests passed there; it stopped at a line of the workflow that `native` has fixed since. `plughost`, `plugins` and `plugmodel` passed on Windows.

**Plugins and the Local API** (row `plugins`; no Node is shipped: the store's plugins run unchanged, in our own small script engine, and may move to C++ one by one later)
- `plugmodel`: `shared/plugin-model.js`. `plugstore`: the store's signed list and a package's files, unpacked off the main thread; downloads are left to `fetch.h`.
- `localapi`: `shared/{localapi,layout-api,mesh-control-api}.js`. Not there: the `twindesk-notify` launcher and `runtime`.
- `plughost`: `shared/plugin-host.js`: who may use a plugin, what the person allows first, settings, pages, the same plugin on other computers.
- `plugrun`, `plugctx.h`, `quickjs/`: a script runs in a program of its own, which is TwinDesk's own exe started again. Nothing else is started or
  fetched for it, so nothing new for a virus guard to see. One that hangs, falls over or fills its memory (512 MB) takes nothing with it.
- `plugins`: `shared/plugins-app.js`: `plugins.json`, install, update, uninstall, by hand, themes, and what the Plugins window and the main one ask (`fromWindow`,
  `fromMain`: ipc `plugins`). The same files, so either app goes on with the other's. `plugget.h`: its downloads, through `fetch.h`; `storeGet` itself wasn't tried.
- **Joined** (`appplug`, `test/app-plugins.js`): the Plugins window, loading by hand, their pages of rows in our window, notifications, files, the clipboard, TwinDesk's questions, messages between computers and to web
  devices, themes, and of `plugapp.h`: `settings`, `state`, `action`, `goTab`, `plugins`, `setPlugin`, `tellDevice`, `helper`, `helperSend`, `clipText`, `clipPut`, `screens`, `confirm`, the Deck's. The rest (`phone`, `phonewindow`, `shortcuts`, `screen`, `input`, `crossing`, `flick`) is in `app.cpp` `answers()`.
- **To join it (main):** first in `main()`: if the first argument is `plugin`, `return td::plug::runScript();`. One `Plugins` with
  `Hooks::host.command` = this program and `plugin`, `get` = `storeGet(loop)`, `seal`/`unseal` of `safe.h`; the session's and mesh's `plugin.hi` and `plugin` to `message()`, `up` and `down` with each device.
- A script has: `peer`, `devices`, `notify`, `open`, `files`, `clipboard`, settings, secrets, pages, cards, timers, its own files with `require('./…')`.
- What the plugins ask of Node is there, as our own modules inside the engine: `fs`, `path`, `os`, `crypto`, `http(s)`, `net`, `tls`, `dgram`, `zlib`,
  `child_process`, `worker_threads` (each on a thread of its own), `stream`, `fetch`, `Intl` and the like: `plugfiles`, `plugsys`, `plugwatch` in C++,
  the rest in JavaScript in `plugnode/*.inc`. `Program`, `Fetch` and `Wire` got a few additions for it. A script may read any file, as today.
  **For main:** `ELECTRON_RUN_AS_NODE=1` → `return td::plug::runFile(args)` first in `main()`: runs that file (or `-e code`), as the AI bridge and the command line do.
  Missing, and no store plugin asks for it: TLS to the internet by hand (`fetch` and `https` go through the system's), `pbkdf2`, `scrypt`, `hkdf`, ciphers,
  `fs.opendir`; dates in other languages come out the English way.
- Tested on Linux: `test/plugnode.js`, the same script in Node and in ours, 302 results the same, with the memory checkers too. The plugins' own 45 test files run in
  ours; those that pass in Node pass, but for one time limit of `command-palette` (95% of its searches under 10 ms in Node, about 12 ms in ours) and the last check of
  `twindesk-cli/test/offline.js` (starts the test program itself as TwinDesk). It compiles for Windows; it hasn't run there or on a Mac yet.
- **What the plugins ask of TwinDesk is there too.** Today's `plugin-services.js` and the files with it run as they are inside the plugin's own program (`plugnode/app.h`,
  made by `node test/plugapp.js make`; run it again when one of them changes in `shared/`, `check` says so). `plugnode/host.inc` gives them what Electron and the app gave: each thing they need goes to
  TwinDesk by name. A plugin whose manifest asks for nothing of the kind gets none of it.
- **For main: `plugapp.h` lists every name with what goes in and comes out.** Make one `plug::PluginApp`, `on(name, fn)` for each thing the app has, `Hooks::app` and `Hooks::ended` of `PluginHost` to its
  `ask` and `ended`; the Deck's names go to `Decks` and `DeckSys` by themselves. What isn't given is refused, as in today's app without that part, so it can be joined bit by bit.
  What happens in the app goes to `PluginHost::event(name, args)`. A script waits for names marked `*`; pictures (`picture`, `shots`) must be made on another thread and answered later.
  `test/plugservices.js`, `answer`, is a whole made-up app to go by. The person's yes to the screen and the keyboard is looked at in `PluginApp` too, not only in the script's program.
- Tested on Linux: `test/plugservices.js`, one plugin that uses everything, in today's app and in ours, as Windows (775 steps), Linux (710) and the Mac (720): the same.
  `test/plugpeers.js`: files between a plugin here and today's on another computer, and pages on phones. Not tested: joined to the app; a plugin's windows are held against a made-up window only.
- **The store's plugins run in the app** (`test/app-store.js <twindesk-plugins folder | store>`): all 17 are installed, run and open their pages, on Linux, unchanged as they are published.
  What stopped them: the app called itself `windows` where manifests say `win`, so on Windows none was offered; `net` and `exec` weren't in `gives`. Also new: `require('electron')` for plugins
  (`electron()` in `plugnode/host.inc`, the little they ask of it), `ctx.look()` (`pluglook.h`), `node:sqlite` to read (`plugsql.h`: the system's own SQLite).
- **What plugins had only through Electron is TwinDesk's own** (docs/plugins.md, TwinDesk 4): a window on the desktop under all others, Windows' Mica and Acrylic behind a part of one and its place over the
  taskbar (`shell/windows/behind.cpp`), TwinDesk's own pill coming and going, devices coming and going on Windows. Neko is drawn with it, without a program of its own; Notchie uses the rest.
  Tested on Linux with the real window program (`test/app-cat.js`), `app-plugins.js`, `app-pair.js` (the pill). On Windows and the Mac only compiled: how the material looks and that it stays over the taskbar while Start is open is to be seen on a real Windows 11.
- **A connection no longer ends short on a busy Mac**: no room to send for a moment (`ENOBUFS`) was taken for an error, and what was left never went; a plugin wasn't told either, as an error after its `end()` was kept quiet.
  Now it waits, as Node does (`net::full`), and the error is said. `test/plugins.sh` does it on purpose on Linux (`test/noroom.c`). Not for TLS: OpenSSL's own writes still take it for an error.
- **Next:** the row `folders`.
- **A plugin can draw its window itself, without a page** (docs/plugins.md, Drawn windows): `native/shell/drawing.h` holds what it drew and what the pointer does, the same on every system; each paints it with its own
  (`linux/drawn.cpp` Cairo in `twindesk-shell`, so no WebKit is loaded; `windows/drawn.cpp` Direct2D by the processor; `mac/drawn.mm` AppKit). `svgpath.h` reads SVG paths for it and for File Shelf. Linux' windows
  share `linux/frame.cpp`, with a page or without. Tested: `app-drawn.js` (Linux, a real pointer and a real drag of files), `a drawn window` in `shell/test/main.js` (what is on the screen, on each system).
- Tested: `test/plugins.sh` (in `files.sh`, and on Windows): the same random steps with today's, on three computers at once for `plughost`; scripts
  that hang, fail or fill memory. Not tested: in the app, on real computers.

**Tested**
- `test/files.sh` (in `run.sh`; on macOS the CI job `engine-mac`): C++ and today's JavaScript in all four pairs of host and guest: sizes,
  many at once, missing and changed files, wrong tokens, refused, cancelled, cut, stalled, gone on with, broken requests and
  answers, random storms. The thread checker over both ways: storm, sizes, cut, cancelled, going on.

- `test/filesmesh.js` (in `files.sh` and on Windows): one computer with three devices, C++ and JavaScript as either: the same file id to
  all at once, one that leaves in the middle, cancelled, one device's token on another's files.
- `test/keeping.js` (there too): 12,000 names, by Linux', Windows' and the Mac's rules; half-received files in random scripts, each step's
  folder compared.
- `test/receive.js` (there too): random conversations with today's receivers of the three systems and with `Receive`; after each step what
  was said, shown, listed and left on the disk is compared. Then storms of files with the same names, cancelled and cut anywhere, while
  others' files turn up: none written over, none half there, nothing left lying. The thread checker over it.
- `test/dragin.js` (there too): random drags and pastes with today's two, the helper, the pointer and the file manager played: what was said to
  the device and the helper, and what's on the disk, compared after each step; nothing written over, nothing left behind. `fm` against
  `linux/fm.js` with a `python3` and a `gdbus` that only note what they're asked.
- `test/outbox.js`, `test/sending.js` (there too): random scripts with today's outbox, queue and three senders: files, folders, drags,
  answers of every kind, cuts, pauses, moves in the list, files that change; what's said and shown is compared after each step. Main's outbox test
  is replaced by this one, as the class's functions differ.
- `test/joined.cpp` (there too): two devices in C++ with real connections, both sending at once, the link cut, either app started anew, buttons
  pressed: about 12,000 files, none lost, each the same byte for byte. The thread checker over it and over the senders.
- Other than today's, on purpose: Linux sends as Windows does (today's stops everything when a drag is cancelled); a file cancelled while
  the line is backed up lets the next one go at once; loose files keep together in the queue.
- Other than today's, on purpose (`dragin`): on Linux a file that couldn't be written whole is said to have failed (today's puts what there is in
  place), and one cancelled after it was put in its place counts as dropped.
- As today's: an app closed in the middle of a small file leaves its `.macshare-part` in a subfolder, and forgets which small ones came.

**Not tested:** a drag into a real Explorer or file manager, two real computers, real Wi-Fi, a phone, how fast it is next to today's.

**Off the main thread:** a file's connections are on a thread of their own (`Net` in `http.h`): reading, writing, encryption. `Disk`'s threads
read and hash it, the ranges' engine is a thread too. Measured on one computer, 100 MB as one stream over HTTPS, ordinary build: the main
thread's work went from about 80 to 12 ms where it's sent, from about 65 to 40 where it comes in (what's left hands the bytes to the
receiver, 64 KB at a time). `load` in `test/files.js` fails if it comes back. **Still there:** the TLS handshake of a connection
to the session's port, as that port is `web`'s; once for each connection, not for each file.

**What comes next, in this order**
1. Joining several devices and what's dragged to the app (main).

### memory

What TwinDesk takes, each program's own memory added up; the `TwinDesk 4 memory` job and `tools/memory/{windows.ps1,mac.sh}` measure it. Aim: 10 MB in the tray, 100 with the window open.

- Two helpers on Windows stay two: the mouse's may never wait for the other.
- What gives the pointer back when a helper is killed is a program of its own (`windows-helper/guard`), 0.5 MB; the helper does it itself where that isn't there. `test/CursorGuardTest.cs` kills helpers with both.
- Windows' programs keep the console nobody sees (a conhost of 6 MB each), by the owner's rule that memory is never worth a risk: without it every line the helper wrote to `Console.Error` threw, in the middle of a crossing. So is the helper's list of other helpers .NET's own again (1 MB). The pointer's guard is started with `CreateProcess` and leaves the engine's job, for a fault, not for memory: a killed engine took it along and the pointer stayed hidden (`tools/memory/pointer.ps1`, `native-drive.js`).
- `windows-helper/src/Json.cs` reads and writes plain JSON itself and hands anything unusual to the Framework's, which is big and loaded only then. `test/JsonTest.cs` compares the two.
- The pages are a program of their own on Linux, gone with the window (`docs/native-shell.md`). Not on the Mac, where WebKit's graphics program stays until macOS wants its memory.
- `giveBack()` in `app.cpp`: after the window, the start and the look for updates.
- The engine is built for size but for `native/engine/quick.txt`. Something that has to be quick goes into that list.
- The rest of the Windows tray is .NET itself: two helpers of about 5 and 8 MB, where an empty .NET program with a window loop takes 3.3. Under 10 MB needs the helper in C++ (13,800 lines; the mouse's part, `Inject.cs` and the hooks, alone would save about 4).
- Tried, and out again as their real use can't be tested on CI: the Mac's second helper without AppKit (3.5 MB; it has the Bluetooth, which no CI Mac has), ending WebKit's graphics program with the last window (7 MB; an undocumented name), the question about Wi-Fi Direct without WinRT (1 to 5 MB; no CI PC has Wi-Fi).
- Tried, and not worth it: .NET's own limits, V8 for size, the browser's network or graphics inside its main program (1 to 3 MB, and one failing takes the other along).

### shell-mac

**Ready to merge** (`native-shell-mac`; the code is merged already, this adds the words). `native/shell/mac`: how it's put together, how to
build it and what isn't there yet is in `docs/native-shell.md`.

- **Changed in the shell's shared parts** (`native/shell/node`), all behind the Mac: keys the engine sees first, vibrancy, the menu bar's
  picture by its file, menus' hidden shortcuts, `app.dock` that knows whether it's shown, `safeStorage` with the Keychain's password. For all three:
  a click in a menu that was replaced while it was open still counts.
- **Tested** on GitHub's Mac, also with the address and undefined-behaviour checkers: everything the Linux shell's test has; glass, the three buttons over the page,
  full screen, minimized, the shape kept, keys held and let through, the Bin, stay awake, the menu bar; 20 windows opened and closed with the
  memory as before. Today's whole Mac app starts under it, a stand-in device connects, it quits.
- **Not tested:** a person's hand on it. A notification really shown and answered (GitHub's Mac has nobody to allow it), dragging files in
  and out, the colours of the menu bar's picture, two monitors, Spaces, sleep, the lock screen, another program's full screen under ours, macOS 12 to 14.
- **For main:** `mac/build-app.sh` still packs Electron. A `TwinDesk.app` with this needs the program and `node` in `Contents/MacOS`, today's
  `Contents/Resources/app` with `native/shell/{node,page}` in it, and the usage strings `build-app.sh` gives Electron (`dist/extra.plist`).

### history

**Ready to merge** (`native-history`, on top of `native-shell-mac`). It reads and writes the files of today's app; nothing has to be moved over.

- `history.*`: the sealing, the files and the question to the keychain are on a thread of its own, started only when Keep history is on. Today the whole
  app stands still while the keychain asks.
- `chats.*`: the conversations are written off the main thread (`Hooks::away`, for example through `Disk`).
- **The timeline and the search box aren't in C++ and needn't be:** `timeline.js` and `match()` of `search-index.js` are used by the page alone.
  Only the list of pages, which plugins ask for, is in the engine: `searchindex::forApp`. After a change to `search-index.js`:
  `node native/engine/test/searchindex.js --write`; the test says so when it was forgotten.
- **In the clipboard** (`clip`, `clipone`) three small things came to it: `Hooks::remembered`, `Hooks::cleared` and `recent()`.

**For main:** one `HistoryKeeper(data, HistKeep::wrap(safe), hooks)`, with a `Safe` of its own, as it's asked on another thread. `ClipOne`'s `remembered`
and `cleared` go to it, `Notifs`' `fresh` and `cleared` too; `clips`/`putClips` are `recent()`, `notifs`/`putNotifs` are `Notifs::history`. The page's
`history` is `act`, its answer comes in `done`; `state.history` is `view()`. `Chats(loop, solo, data, hooks)`: `chat.*` to `message`, `state.chats` is `view()`,
`stop()` at quit. Several devices: `welcome` also for those connected already.

**Tested** (in `run.sh`, with the checkers): both against today's classes, thousands of made-up steps, each going on with the files the other wrote:
broken lines, a keychain that says no, quitting right after a copy, older days dropped, 130 conversations at once, pictures sent and answered. Both
clipboards again, with a history on them.
**Not tested:** a real phone's chats; the real keychain's question (its sealing is `keyring`'s test).

### debug

**Ready to merge** (`native-debug`, with `native` of 31 December, `6e94eb55`, in it): all of the row is written. `applog` and `watchdog` are in the app already.
**Next:** `terminals`.

**For everybody:** `near`, `far`, `small` and `interface` can't be names in C++ here: Windows' own headers take them, and only GitHub's Windows job says so. It broke the merged build five times.

### Merged on `native-stitch` since, and what's joined

- `drive`, `drivelink`, `drivehost` (`folders`): **joined** (`app.cpp` `drives()`, `test/app-pair.js`): TwinDesk Drive and Shared folders between computers, one device or several. A phone's browsing of them (`foldershare`) and the file manager's *Share folder* menu aren't.
- `vcam`, `camdriver`, `camshare`, `phonephoto`: **joined** (`appcam.{h,cpp}`, `test/app-pair.js`): the Camera page with one device or several, the virtual camera, photos and scans from a phone. The pictures are unpacked and written to the driver on a thread of their own. Not tried with a real camera or driver, nor on Windows or a Mac.
- `webhost`, `webcap`, `webrecv`, `pcmedia`, `mpris` (`web-host`): **joined** (`appweb.{h,cpp}`): this computer's screen and sound on a web device, its pointer, keys and fingers here, its camera on the Camera page and in the virtual camera, its microphone and screen here, Now playing, and a screen of its own on Linux. `test/app-webreal.js` runs the app with the real page in Chromium: 60 pictures a second, 440 Hz heard as 441, and the main thread answers within 9 ms meanwhile. A camera's frames go from the thread that takes them out of shared memory straight to the virtual camera's.
  Not yet: this computer's apps there (`peer-apps`), Drop's flick, a screen of its own on Windows and the Mac (their virtual displays aren't in the native app yet).
- `airplay*` (`airplay`): **joined** (`appairplay.{h,cpp}`), Windows and Linux; the Mac has its own receiver. The same test sends it an iPhone's mirroring: the window gets its codec, shape and every picture, from the receiver's own thread. Not tried with a real iPhone or iPad.
- `sockets.h`'s `Sock` is `TcpSock` now: `server.h` has a `Sock` too, and one app with both would have mixed them up without a word.
- `wired`, `turn` for a cable, `iosnet`, `iosusb`, `iosmesh`, `phonerelay`, `androidrelay`, `usbadb` (`iphone-cable`): **joined** (`appcable.{h,cpp}`, `test/app-cable.js`): an Android phone on a USB cable is asked onto it and its whole session goes through it, an iPhone's too (usbmuxd); with several devices a phone's screen shows on any of the computers, through the one that has it, and the sidebar lists them. The test makes both phones, `usbmuxd`, `ios-control` and the other computer up; no real cable yet. `cableSerial` and `serialOf` for Internet over USB and Mount are there (`AppCable`). The Mac's `usbWatch` doesn't reach `UsbAdb::answered` and `event` yet. The encoded pictures that go through a computer pass its main thread on their way (never decoded there).
- `smb`, `terminals`, `iossign*`: **joined** (`apptools.{h,cpp}`, `test/app-tools.js`, with one device and with several): a folder shared here and connected there, also through TwinDesk Web's page and a phone's Files app; the terminal over SSH both ways, each pair asked first with several devices, nicknames; TwinDesk iPhone's signing, with the iPhone in the session (the first of several is held until it leaves). Not on the main thread: files, the keyring, the system's tools and the signing helper. The test makes `pkexec`, `gio`, `ssh-keygen` and the terminal up: not tried with real ones, nor the signing with Apple, nor on Windows or a Mac.
- `locksync`, `proximitylock`, `applockprompt`, `alerts`, `phonestate`, `unlockclient`: **joined** in `appguard` (sessions at our server, the shell's `power` events, `setProximityLock`, `unlocker`). `unlockclient` with several devices waits for the mesh managers (`AppGuard::Hooks::unlocks`). Tested on Linux with a made-up session and phone; Windows' lock and Hello by nobody.
- `unlockhost`, `fullkvm*`, `svclink`, `machine`: merged, **not joined**. `machine.cpp` is a program of its own: `build-linux.sh` leaves it out of the app and nothing builds it yet.


**For main:**

- `Watchdog::cameFrom()` first of all, before the lock that keeps one TwinDesk running. Then `AppLog(data / "logs", …)` in place of `file_` in `app.cpp`,
  `started()`, `cameFrom()`'s answer said, and `Watchdog(loop, log, {command})`. A crash of our own: `AppLog::crash`.
- One `DebugLocal`: `away` is `Disk::run`; `updateKind`, `updateFits`, `install` are `SelfUpdate`'s (`quitMs` into its `System`); `part()` for each of
  `device`, `sessions`, `peers`, `quiet`, `kvm`, `graph`, `fullkvm` (`debug-start.js` says what's in them). `shot` gives a display's PNG: Windows, the Mac and
  X11 (Wayland's tools are in it).
- One `DebugDesk`: `dbg.*` and `phone.dbg.res` go to `message`; the page's `debug` is `view()`, its questions `ask()`, its switches `next()`, kept
  through `debugging::normalize`; `LocalApi`'s `debug` hook is `api()` (reply with what it says). A verbose log that was on: `AppLog::verbose` at the start.
- `PeerLogs`: `log.get` and `log.data` to `message`.
- **Overview's controls:** one `DevLocal(loop, DevLocal::here(loop))`, its `System::note` a notification that stays (a click or Stop: `stopRinging()`; null: gone). One
  `DevCtlSet`: `welcome` and `closed` for every device, also those connected already; `dev.do`, `dev.state` and `perf.ask` to `message`; the page's `devctl` is `act()`, its state
  `view()`; `look()` when the window comes to the front and when another device is selected. `adb` is `Adb::shell` while `PhoneBridge` is ready. With one device `DevCtl` does by itself.
  `outdated`: the words for the notification are `linux/mesh/main.js`'s, the features' in `appinfo::features()`. `perf`: `Perf(loop, Perf::here(Disk::run, the helper's
  deckState on a Mac, DevLocal::batteryKnown))`, made with the first ask. `batteryNow()` and `power()` are for the mesh manager.

**Tested on Linux** (with the checkers; the lines are in `run.sh`): each against today's classes in thousands of made-up steps, the files to the byte.
Diagnostics with stand-ins for the system's programs that say anything, fail, are missing or are killed; updates sent in pieces, spoilt, sent twice, started
over and installed. A program that really hangs: said, started again twice, the third time only ended.
**From main (31 December):** merged; `applog` and `watchdog` are in the app (frozen on purpose under the real window on Linux: it started again by itself). The rest waits for several devices.
What `test/debugdesk.js` differed in with 40 rounds, seed 77, was its stand-in for the C++ side, which had the phone always connected: mended.
**Overview's controls, tested** on Linux with the checkers: today's classes and ours in the same world, one device or three, all three systems, the system's programs saying anything, late or
failing; 24 mistakes planted, all seen. Programs really started, a ringing really stopped with its player.
**Not tested:** Windows and the Mac: CI builds and tests these pieces there (`engine-windows`, `debug-mac`), with `history` and `chats`, and Overview's controls (the Mac only), but no run
with today's `native` in it has got to its end yet. A real ring, lock, Bluetooth or volume on any system. Two real computers; a Windows computer's own programs and scripts; a picture of the screen.

### web-host

**Written, all of it** (`native-web-host`, on top of `native-phones`' `http`, `web.h` and `program`: merge that first). `WebHost` is `webwire.js`: it makes the server (`webhub`,
`webhttp`, `webserver`, `webcert`, `webpush`, `mdnshost`), what's sent (`webcap`), what's received (`webrecv`), what plays (`pcmedia`, `mpris`) and does the window's `web*` calls.
Its files are today's, so either app goes on with the other's devices.

- Pictures and sound are in programs of their own: `tdscreen share` sends the screen, `tdscreen view hidden` shows a device's, **`tdscreen camera`** (new) takes its camera, turns and mirrors it, and puts
  it as 1280 × 720 NV12 into shared memory (`camring.h`) for the virtual camera, with small JPEGs for the Camera tab; `tdsound` has the sound alone and the microphone.

**Tested on Linux:** `test/webhub.js`: 265 steps and 120 random ones, today's server and this one the same, with their files. `test/webhost.js`: the window's clicks, screen, sound, camera, microphone, players and the
Mac's Now playing stream, 320 steps the same (WebRTC and the system's programs made up). **`test/webreal.js`: the real page in Chromium with the real programs**: the camera's pictures arrive, the microphone
plays in the virtual cable, this sound is heard there at its loudness, its screen shows here and this one there at about 50 pictures a second. It needs Playwright, so it isn't in `run.sh`.
**Not tested:** `tdscreen`'s new parts on Windows and the Mac beyond what CI builds, a real phone, Safari, Firefox, a USB-C link, ports 80 and 443 (`twindesk.local`), Wayland (the desktop asks which screen).
**Missing:** a browser that can't send H.264 (some Linux Firefox) is told so for its camera and screen; today's takes VP8 as well. That needs libvpx in `tdscreen`.

**For main:** one `WebHost(loop, disk, net, places, hooks)`, `begin()` once all is joined, `shutdown()` at quit. `state.web` is `view()`; the page's `web…` calls go to `act` (its answer comes in `done`; false: not one of them).
`run` is `webPrograms(loop, tdscreen, tdsound)`, `media` is `PcMedia::real(loop, os, dylib)` with `key` (and Windows' `helper`: `deckMedia`) set, `sound` and `soundOff` are `Loopback`'s, `t` is `Words`,
`displays` what `Screens` has, `helper` takes the viewer's mouse and keys (`home`: this computer's pointer is here). `camFrame` and `camPreview` are `VirtualCam::frame` and its preview, `receiver().camera()` its `tell`.
Notifications go to `hub().notif`. The buses `hub().remote`, `deck()`, `setApps()` and `setPlugins()` are the Remote page's, the Deck's, the apps' and the plugins'. `extend`, `share`, `airplay` stay empty until they're there.

### keyring

**Merged.** `keyring.cpp`: `Safe::here("TwinDesk", settings)` is there on Linux too, with the same name as on the
others. KDE 5 and 6: KWallet; elsewhere the Secret Service, both through the system's libraries when they're there, else nothing is sealed, as today.

**For main:** `app.cpp` and `engine.cpp` can drop their `#ifdef` around `Safe`; link `keyring.o` and `-ldl`. It may wait for the person to unlock the
keyring: ask it at the start or off the main thread, and only when something sealed is needed. The window's `secrets` should ask this one
instead: that repairs the preview on KDE.

**Tested:** `test/safe-linux.sh`, also in CI (`safe`): with a real Electron 44, each first in turn, on GNOME's keyring and on KDE 5's and 6's wallet: what one
seals the other opens. A locked keyring, a person who says no, no session bus, the bus gone, a preview's old password on KDE. Six mistakes planted, all seen.
**Open:** in CI `test/safe-linux.sh` failed in 2 of the last 3 runs, always on KDE 5 at "the preview's" (what a preview's window kept in the Secret Service
opens again), and passed in the third. Whether that's the test or `keyring.cpp` isn't known yet.
**Not tested:** a real KDE: its wallet is a stand-in that answers what Electron asks (`test/kwalletd.py`). A person at the unlock question.

### updates

**Ready to merge** (`native-updates`; its tests pass on Linux, Windows and a real Mac, an app really swapped there and one that didn't start taken back). Three pieces, none of which knows the app:

- `fetch.*`: a GET through what the system has for it (WinHTTP, NSURLSession, libcurl when it's there), so its certificates and proxy count.
  Each on a thread of its own, with the hash and the disk. Of use to others too (the phones' full app, languages).
- `updates.*` is `shared/updates.js`: when to ask, which file is ours, skipping, reminding, installing by itself when nobody's there.
- `selfupdate.*` is `shared/selfupdate.js`: checks the download and puts it in. The Mac's swap script is the same letter for letter.

**For `swap`**
- One `Updates` for the engine, with a `SelfUpdate` in it (`updates` in the settings folder; `installed` false when run from the source; on Windows null
  for the portable one, and `store` for the Store's). Hold `start()` until the window's pages can be told.
- `Hooks::ask`: `Fetch` with `ms`; keep it until its answer. `t`: the pages' languages. `idle`: the shell knows it (`idle` in `system.cpp`); without the
  window somebody else has to say it, else nothing is installed by itself.
- The pages' calls: `checkUpdates` → `check(true)`, `openUpdate` → `open()`, `skipUpdate`, `unskipUpdate`; `setUpdates` → save, then `setInstall` when `install` was in it,
  then `start()`. `state.updates` is `view()`.
- `relaunch(exe)` comes before `quit`: start it once we've ended. The Mac's script waits for the engine's process, so the window has to end with it.
- `libcurl` belongs into the .deb's and AUR's dependencies.

**Tested:** `test/updates.js`: 40,000 versions and lists of files, 500 made-up lives of 60 steps, 64 real downloads and installs with stand-ins for the
programs, the same as today's; six mistakes planted, all seen; the memory and thread checkers. `test/updates-real.sh`: a real file from GitHub, an
AppImage replaced; on GitHub's Mac a signed app swapped for the next one and one that doesn't start taken back; on its Windows an
installer started.
**Not tested:** Windows' question to the person and the real installer, a real .deb with its password, proxies of a real network, GNOME's setting.

### rest

**1. Mesh managers** (`meshmgr`, `appmeshmgr`). Make AppMeshMgr after the hub and DevLocal, before attaching the unlock host.
Give it AppPart with peers (direct sessions), to, settings, keep, push and log, and Hooks with self, protocol os, fullKvm,
local, name, peers (including indirect), mesh (direct mesh IDs), wake and Full KVM's unlockChanged. With one device leave
AppPart.peers empty. Give it welcome and closed after updating the session list. Pass mgr.dev, mgr.offer, mgr.cmd,
mgr.res, mesh.dev, mesh.ask and mesh.do to message with the authenticated session ID. Never forward offers or commands.
Call tick before each state push, put view() in state.mgr, give setMgr to call, and call apply after replacing settings.
Only computers passing mayUnlock(id) may use the computer unlock path. Keep the phone path separate. Use canManage()
for the Windows unlock client. Destroy before the hub and DevLocal. The layout API already uses LayoutApi and AppPairs
in appapi.cpp, including both cursor directions. Add meshmgr.cpp and appmeshmgr.cpp to the app build when joining.
The check uses both original modules and all four combinations of two scripted computers. Physical power, wake, biometric
unlock and integration with the running app were not tested on a real device.

Mesh manager tests on Linux with ASan and UBSan, seeds 1, 42, 88, 625635 and 923456, matched across 1,000 random
scenes plus refusals, concurrent requests with the same ID, timer boundaries and mixed implementations. MinGW syntax passed.

**2. System apps** (`sysapps`, `appsysapps`). Make AppSysApps with AppPart and getters for the active PhoneBridge and its
Adb, in either mode. Route sysApps to call. It reads the current ready bridge on each call and needs no state key, session
events or settings. Destroy it before the phone services. Register both sources in the app build. Test against shared/sysapps.js
with scripted adb replies, including protected packages, bad names, no connection and completion after teardown. No real
phone or package changes tested.
The system app tests passed 3,045 scenes with the same five seeds under ASan and UBSan. MinGW syntax passed.

**2. Peer app viewers** (`peerapps`, `apppeerapps`). Give AppPeerApps the active ID, name by ID, protocol OS, language,
pointer coordinates, Words text, HUD popup, AppWindows ownApps and Mac dock hooks. Each connection calls welcome(id, os),
then message(m, id) for papps.result, papp.launched, papp.windows and rtc2 (pass unclaimed ones to the other viewers),
then closed(id). Apply on settings or consent changes. Call acceptReZume on a take, driven on KVM changes and returnWindow
with the shell page ID after resolving the native handle. Route listApps, launchApp, ownApps and pinApp (a Mac peer on
Windows/Linux still needs Monitor 2), or listPcApps, openPcApp and keepPcAppInDock on the Mac. State is apps, or papps on
the Mac. Destroy before Pages. Include both sources in the app build. The shell still needs before-input events on Windows
and Linux, a final resized event on Windows and Mac, and mapping the system window handle to a page ID. Desktop grouping,
Dock stubs, capturing a window and Monitor 2 launchers are separate work. Viewer tests use today's three JS modules with
stand-in windows, network, Dock and clock. Page hosting, real windows and devices have not been tried.

With the release tags fetched, test/server.js passed with both Linux and Windows link.js from 2.0.0, 2.5.3, 3.0.0,
3.4.2 and 3.6.5 on a Linux host. test/meshmgr.js also pairs the native manager with 3.4.2 and 3.6.5 in both directions.
The viewer comparisons passed 40,000 steps in 1,000 scenes on Linux under ASan and UBSan. MinGW syntax passed.

**2. Mac apps on Linux and Windows** (`macapps`, `appmacapps`). **Joined** (`test/app-macapps.js`, one and several devices). One
AppMacApps per Mac. Its apps are cut out of its shared screen by the viewer itself (`tdscreen view`: `cuts`, `dress`), so they come through
whatever Share screen does, TdStream or WebRTC; the viewer is there without its own window while an app is open and ends with the last one.
`--mac-app=` opens now or when the Mac comes within two minutes. Not tried: Windows' windows, taskbar and Start in reality, a real Mac.

**2. Single-window capture.** Keep the existing XComposite and KWin grabs. Give the WebRTC sender a window offer
and the local sourceId window:<number>:0. Windows uses PrintWindow on its capture thread and reopens the encoder on
size changes. ScreenCaptureKit uses a desktop-independent SCWindow filter. A malformed or missing ID cannot choose
the whole monitor. For a portal window send tdscreen portal {op:"pick", n, window:true}. Keep its at and the returned
portal:window: ID together and supply those to the window sender as portal and sourceId. The desktop must return one
window, including on restore. The picker still needs a call from Screens and AppWindows for non-KDE Wayland.
The ID and scaling checks passed locally, as did the picker with a D-Bus stand-in and PipeWire, including a monitor
returned in place of a window. MinGW checked the Windows capture and covered-window test. The hosted Mac and Windows
tests exercise the platform APIs. Not tested on a real device. The two app launcher comparisons passed 1,000 scenes.

**3. ReZume partner.** Make AppRzSolo at mesh start, even before loading ReZume. Supply session(id) with
{name, os} from hub.sessions including offline display names, welcome and closed for ReZume, and receive(m)
returning false while unloaded. Forward welcome and closed after the connected list changes, then rz.partner
and other rz messages through message(m, from). The unloaded policy reply is automatic. Use link.id(), peer()
and send(m) for the selected link, link.choose(id) for rezumeWith and merge view() into state.rezume. The choice
lives in settings.rezume.with. Destroy with the hub. Five seeds matched shared/rezume-solo.js over 48,000 steps
including competing choices and reconnects. Not tested on a real device.

**3. Video and document chooser.** Construct AppMediaPos with os win, linux or mac and PcMedia::real's run.
Use media.position(app, done) for MediaPos::isVideo(url), then atTime(url, seconds) before sending. Link ada,
Mpris and the helper. Pass the cursor display work area and dark theme to AppRzPick. Call chooser.pick(offer,
ways, peer, language, done) for multiple ways. Keep shared/rzpick.html and preload-rzpick.js. Only that page can
ask or answer. Call chooser.finish() on shutdown and guard the posted answer with the receiver's lifetime.
Five seeds matched 5,000 position and URL scenes and 1,000 chooser scenes including stale replies and blur.
Media session, browser permissions, real focus changes and Mac popover vibrancy and all-spaces behaviour remain
unverified. The last two Mac properties need shell support. Not tested on a real device.
