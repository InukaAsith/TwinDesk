# Proposal: TwinDesk plugins

Status (2026-12-07): the plugin host is built: manifests, capabilities per system, a page and settings
per plugin, messages between devices, the Local API, install and remove from a folder, on all six
apps. How to write one: [plugins.md](plugins.md). Today's features stay as they are; new features can
be plugins from now on. Still to do from here: the sandbox (6), Deck and helper extension points
(4.5, 4.6), the marketplace (5), and moving existing modules over (7, steps 1–3).

Status (2026-12-09): [2.1](#21-what-can-move-now-a-review-2026-12-09) reviews which of today's
features the host can carry as it is, what stops the rest, and the order to move them in. Wave 1 is
done: Keep the display awake, Lock together and Wake-on-LAN are the bundled **Power** plugin. On the way
the host gained capabilities the next waves reuse: `power`, `messages` (a prefix of TwinDesk's own
messages, G1 for computers), `devices` (connected devices, buttons on them in Overview: part of G7),
`network`, `shell` (programs, and the administrator's password: part of G4 and G6), `migrate()` (G3), and
switches and `{vars}` on plugin pages. Wave 2 is done too: OBS Studio, Spotify and Coding agents and
builds left the Deck for plugins of their own, on `deck` (the Deck's extension point: G5), `helper` (the
native helper's ops a manifest names: G4), secret settings sealed at rest (`safeStorage`: G6), and
`schemes` for `ctx.open`. Wave 3 started with the AirPlay receiver, out of TwinDesk Web and into a plugin
(Windows and Linux), on window scripts for bundled plugins (`ui`: G2), `ctx.state`, `ctx.t`, `electron`
and `hooks` (named places in the app's code a plugin answers). Then TwinDesk iPhone (the signer) left
General › Modules for a plugin, on `app` (what only a main has, served by name and waited for: the
iPhones' session, Bluetooth and cable) and `migrate()`'s `$enabled: false` (a module that was off stays
off). Terminal/SSH waits for a capability first: in Multi-device it is made of the pairs' permissions
(Terminal in/out per pair, nicknames, one terminal per computer, Forget revoking its key), so those have to
be a service plugins can use before it can move. TwinDesk Web is closer to a kind of device (the browser
as a phone, with its own Deck, Remote and notifications) than to a feature: better as Core, with AirPlay
already out of it. Taking optional plugins out of the default download is Step 5.

Wave 4 started with Drop (a module, with phones in its room): its drop.* messages stay as they are, so
phones and TwinDesks without plugins share the room, on `devices.known()` (every device the mesh knows),
`onUp`/`onDown` with the device, and `system.id()`. Then ReZume, the first move that shrinks every main:
its engine, shelf, chooser, live documents and page went into a plugin, and each main serves only what is
its own (`rezume`: its link, activity watcher, phone, files, app windows; `hud`), on `appSettings` (its
settings stay the app's, which pairs sync), `tray` (TwinDesk's tray), the app's events (a pair changed a
setting), the `fileReceived` hook and `system.language()`. Then Phone media: what plays on the phone
(its controls on the Phone page) and this computer as the phone's Bluetooth speaker, on the same
`appSettings` (Audio's switches) and the `phones` service (the phone's session, Multi-device's phone set,
the platform's speaker backend), with a `phoneUnit` event for each new phone of the set. The Audio tab's
phone card stays the app's (`shared/ui-phone-audio.js`): the plugin fills its rows, so the phone's own
sound route is there with the plugin off. Audio › Media icon in the tray (Windows and Linux) is the plugin's too
(`shared/plugins/phone-media/mediatray.js`, on `electron`): gone, with Electron's `nativeTheme` let go, when it stops. Then Controller sharing (Camera & Controller › Controller): its
pad.* messages stay as they are (`messages`, on `devices`), its settings went into its own file, and the
main serves only `gamepad` (the platform's virtual controller driver; Multi-device, the UDP input lane).
Then Camera sharing (a computer's camera on another, and an iPhone's: CamShare, CamMulti and their two
hidden windows). Camera's switch, Receive's pick, the virtual camera and a phone's camera stay the app's:
the plugin follows the switch (`appSettings`, the `settings` event), takes Receive's pick while it runs (the
`cameraFrom` hook), and the main serves only `camera` (its link and the other device's name, or the mesh).
The Camera page sends sharing's actions to the plugin and reads its state under the app's switch.

Then Terminal, Windows and Linux first, then the Mac (its client and its Remote Login keys, out of its services): both sides
(`terminal.js`, `sshd.js`) and its page, on a new first-party capability, `pairs` (Multi-device's per-pair
switches, read and heard), and `shared/plugin-gate.js` (the app's link and mesh, gated, for engines that never let
go of a listener). Its switches, the nicknames and the requests stay the app's, which pairs sync and the Mac
shares. Turned off, the keys it let in are taken out.

Then the Phone hub, a piece at a time. First Phone internet: Internet over USB (`tether.js`, `tetherrelay.js`) and
the phone's internet here (`phonenet.js`), out of `phonehub.js`, which made them. They run on a stand-in for the
hub (its session, its phone, `settings.hub`, save), on the `phoneLink` service: the phone link one-to-one, and in
Multi-device the one phone the Phone pages show (`phonehub-link.js`), now made once and shared by the hub and the
plugin so both follow the same phone. Then Photo backup (`photo-backup.js` and its cards in Photos › settings): the
same `phoneLink` serves it the file receiver, what the phone said it can and `hub.policy`, and the hub asks it
(the `hubBackup` hook) whether the phone should watch its library. `photo-backup.json` stays where it was. Then Phone
folders (`foldershare.js` and Phone Files' Shared folders card): `phoneLink` serves its options (`folders()`), the
folders shared with the phone reach it as the app's `settings` event for `drive`, and the hub is no longer loaded for
them. Every plugin now says where it shows (`places`, in its window script or its manifest), so turning it on or off
lights that up, the same way for every plugin (CLAUDE.md): on, its tabs slide in and glow; off, red with a line
through, a tab that goes folding away; a tab not in the sidebar (a phone's while a computer is picked, the Deck
without tiles) as a copy where it would be, with a note naming it; Plugins glows only when none is in the window. Then Call sound (this computer as the phone's hands-free over Bluetooth, out of the hub; later merged into Calls as
its sound, shared/plugins/calls/sound.js, so the two have one plugin and one tab): the
plugin runs it, its pairing watch and Forget, moves a call's sound here as it starts (the app's `phoneCall` event),
and answers hub.policy's `bt` and Mute through hooks. Each system's `callaudio.js` stays where it is (its native
helper is found from where the app is installed); the main serves only its maker, as it does the controller driver.
Then Messages (the phone's texts, and its page with them): the plugin asks the phone for its conversations and
passes its answers to the page through a new `ctx.toWindow` (a bundled plugin's messages to its window scripts,
`TdPlugin(id).on`); the hub asks it (`phoneMessages`) whether the phone sends texts. Messages' switch and the phone's
permissions stay the hub's; General › Modules' Messages became the plugin's on and off. Back up texts and calls is
the plugin's (`shared/plugins/messages/textbackup.js`, on `electron` for the save dialog): the calls go in only
while Calls runs. Every plugin is now out of
memory while it's off (`shared/test/plugins-off.js`).
Then Calls: the call going on, its actions, the history and contacts, the small call window and Pause what plays
here, out of the hub and the six mains. Each main serves only `calls()` (open a tab, the call window's corner, the
language, what plays here); the plugin emits `phoneCall` as a call starts, changes and ends (its own sound, and
Multi-device, which keeps the phone that has a call through `phoneCallNow`), and the Activity timeline reads the call
from its state. Calls' switches and permissions stay the hub's; General › Modules' Calls became the plugin's on and off.
Then Photos (the phone's photos and videos by album, the viewer's Copy, Share and Open): the plugin asks the phone,
passes its answers to the page, and makes the viewer's picture a file for Share and Open. Each main serves `asked(phone)`
(a Save's files come back as a Send, #239, through the hub as before) and `photos()` (the system's Share sheet; none on
Linux). Photo backup's cards stay in its page. Photos' switch and permissions stay the hub's; General › Modules' Media
became the plugin's on and off.
Then Phone Files (the phone's storage, folder by folder, Save and Upload), the hub's last piece: each main serves
`files()` (Upload's sender, and picking files here). What's left of `shared/phonehub.js` is the four switches, the
phone's permissions, Allow and `hub.policy`, which asks each plugin's hook (`phoneCalls`, `phoneMessages`,
`phonePhotos`, `phoneFiles`), so the phone offers a feature only while its plugin runs. Nothing goes to the window
through the hub any more: each page talks to its own plugin.
Then Mount (an Android phone's storage as a drive, through ADB): the plugin holds the drive and its page (Windows' and
Linux's, and the Mac's), and each main serves only its maker (`phoneLink.mount()`), as the drive and its mounter
(`shared/phonedrive.js` and each system's) stay the app's: Phone folders and ReZume mount with them too. Its switch
stays the app's setting (`settings.mount.on`, through `ctx.appSettings`); General › Modules' Mount became the plugin's.
Then Activity, a plugin of window scripts only (`timeline.js`, then its page): it reads what the window's state
already has, so its main holds nothing; turned off, none of it loads in the window either.
Then the Deck: its page and its editor's actions are the plugin's, and the plugin gives each phone's session (and
TwinDesk Web's bus) a Deck of its own. The engine (`shared/deck.js`, its model and `deck-sys.js`) stays the app's, as
TwinDesk Web, the sound and the Power plugin use its parts, made through each main's `deck` service only when the
plugin asks; turned off, every Deck takes its listeners off, so TwinDesk Web says its Deck is off. The Deck plugins
(OBS Studio, Spotify, Coding agents and builds) still add to it through `ctx.deck`, the host's. The phones' Deck
catalogs are still generated from `shared/deck-catalog.js` and `deck-icons.js`, which the windows load as the app's.
Then Phone apps (an Android phone's Apps page and Install Apps, .apk files over ADB): the plugin holds the page and the
installer (`shared/plugins/phone-apps/install.js`, was `shared/apkinstall.js`) and what it shows; each main serves only
the phone's bridge now (`phoneLink.apps()`). The phone's windows, its app list with icons and the right-click menu stay
the app's, as the Phone page opens apps with them too. General › Modules' Phone apps became the plugin's on and off.
Then Phone battery alerts (a desktop alert when a phone's battery falls to 15% or is full while charging; later merged
into Notifications): the plugin held the watch (`shared/plugins/battery-alerts/watch.js`, was `shared/battery-alerts.js`) and its switch on the
Notifications page, which stays the app's setting (`settings.notifs.batteryAlerts`, synced by pairs). The mains still
hear the phones, each their own way, and tell it through the `phoneBattery` hook; `hud.window()` shows the window
when an alert is clicked.
Then TwinDesk Web (Wave 3's last): the plugin starts it when it's turned on and shuts it down when it's turned off;
the engine stays the app's (`shared/web/`), as each system gives it its own screen, sound, input and Extend
(`linux/web.js`, `windows/web.js`, the Mac mains' `setupWeb`), so each main serves only its maker (`web` {make, stop}).
Its window part stays `shared/ui-web.js`, which the shells call to place web devices' tiles and pages; it reads the
plugin's state (webwire's view) and calls the plugin's actions (webwire's `web*`), no longer the app's ipc. Its shutdown
now lets go of everything it made (its capture and receive windows, their ipc listeners, the notifications' listener),
so it can start afresh. AirPlay & SMB's shared folder is TwinDesk Web's (its actions), so it shows while the plugin runs.
Then Notifications (Wave 4's first), with Phone battery alerts merged in, as both live on the one page: the plugin
switches notification sync on and off (each main makes its `notifs.js` off and serves `notifs` {on(v)}; off, the engine
reads, sends and shows nothing and tells every device it takes none, while `settings.notifs` stays as it was) and holds
the battery alerts (`shared/plugins/notifications/battery.js`, was the Phone battery alerts plugin's `watch.js`) and the
disconnect alerts (`disconnect.js`, the same `phoneBattery` hook; both switches in the page's settings, the gear). The
engine, its history, Reply and Multi-device's pool stay the app's, as do the Notifications page (`ui-notifs.js`), whose
tab is there only while the plugin runs, and Overview's Notifications rows. General › Modules' Notifications became the
plugin's on and off.
Then Clipboard, the same way: the engines stay the app's (each system's `clip.js` / `clipboard.js`: the system's
clipboard, pictures, the history, the queue, Multi-device's pool) and the plugin switches them (`clipboard` {on(v)},
`shared/feature-off.js`, which Notifications uses too: off, `cfg.enabled` reads false, so every path already gated on
it stops). Off, the Clipboard page, Overview's Clipboard rows and the tray's Share Clipboard item are gone.
Then Audio: the plugin switches every engine of the Audio page (the sound both ways, Multi-device's sets of them, the
microphone, this device's extra speakers), each with `shared/feature-off.js`'s switch (the method it applies with
named), served as `audio` {on(v)}. Off, nothing is sent, played or captured, the other devices hear this one takes no
sound or microphone, and the page, Overview's Sound rows and the tray's Send Sound are gone.
Then Camera, with Camera sharing merged in (one feature, one page; `shared/plugins/camera`, was `cam-share`): turned
on, it tells the app Camera runs (`camera` {running(v)}); while it's off each main treats Camera as if its switch were
off (`cameraOn()`: no virtual camera loaded for it, the phones' cameras closed and the phones told, the phone views'
`cameraOff()`), with `settings.camera` kept. The Camera page (`shared/ui-camera.js`) stays the app's; its tab is there
while the plugin runs.
Then Remote: the engine (`shared/phone-remote.js`) stays the app's, since Keyboard's voice typing uses it too. Turned
on, the plugin tells the app Remote runs (`remote` {running(v)}); while it's off Remote and Real gamepad read off
(the engine's `remoteOff()`), the phone hears so and what it held is let go, the settings kept; voice typing goes on.
The Remote page (`shared/ui-remote.js`) is there while the plugin runs.
Then Debug: only its page, as General › Modules' Debug was. `shared/meshdebug.js`, the permission asks and whether
other devices may debug this one stay the app's; the plugin holds nothing, and the page and General's Debug card are
there while it runs.
Then Apps: its engines stay the app's (they share the screen's streams and input, and ReZume sends windows through
them). They read their switches through a view of the settings (`shared/feature-off.js` gatedSettings): while the
plugin is off, letting another open this computer's apps, Move windows and Open its apps here read off (each device's
own pair too), the settings kept; ReZume's windows still go. Served as `apps` {running(v)}; the Apps page and Overview's
Apps rows are there while it runs.
Then Files (the File Sharing page): its engines stay the app's, because ReZume, Phone Files, Photos, Photo backup and
Camera's phone photos send and take files through them too. They read one switch, `shared/files-gate.js`: while the
plugin is off, Send files (the outbox) keeps and sends nothing, Monitor 2 drops and drags across the edge are refused,
a device's unasked Send is refused (a Save the phone was asked for, ReZume's, a paste asked for and Photo backup's still
come), the copy/paste-files shortcuts and the File Shelf are off, the shared folder isn't offered or connected (the
other device is told to let go; the share and its account stay, since removing them needs an administrator to redo)
and TwinDesk Drive with its shared folders pauses. Served as `files` {running(v)}; the File Sharing page, Overview's
Shared folder rows, the device pages' Send files and the tray's Files items are there while it runs.
Then AirPlay & SMB stopped being a module: the page shows TwinDesk Web's actions on Files' shared folder and the AirPlay
receiver plugin's card, so it's there while TwinDesk Web (with Files) or the AirPlay receiver runs, and each card while
its own does. Both plugins name it in their places (`airplay`); its old module switch no longer exists.
Then Phone screen: the engine (each system's PhoneViews, scrcpy, NativeScreen, the iPhone's cable, the mesh relays)
stays the app's, because Phone apps, ReZume, notification clicks, Camera's phone camera and the phone's sound and
microphone open their windows through it. Only its screen windows read the switch (`shared/phone-screen-gate.js`):
while the plugin is off none opens, whatever asks, the open ones close, and this computer serves no phone's screen to
the others (`phone-relay.js` ScreenHost refuses and ends them). Served as `phoneScreen` {running(v)}; the Mirroring
pages, the Show screen buttons and tiles, the Multi-device cable tiles and the Mac's tray item are there while it
runs.
Then Phone unlock (Windows and Linux): the unlock host stays the app's, because it serves the computers that unlock
this one too (Login & admin's Remote unlock). Only its phones read the switch: the mains mirror whether the plugin runs
into `settings.fullkvm.phonePlugin`, which the host here and the login screen's (headless.js, a copy of the settings)
both read, so while it's off no phone unlocks this computer and the phones hear so. Served as `phoneUnlock`
{running(v)}; the Phone unlock page is there while it runs.
Then Share screen and Receive screen: their engines stay the app's, because Apps' and ReZume's windows go through the
same sender (and a Mac's apps here through Monitor 2's hidden window), Monitor 2 takes file drops, and TwinDesk Web's
Extend uses the same virtual monitor. They read `shared/screen-gate.js`: Share screen off, no share starts, whatever
asks (the page, the tray, the Overview, another device's or a phone's screen.ctl; Windows and Linux: pcscreen.js
setMode/extend; the Mac: setSharing, except by 'apps') and what was shared stops; Receive screen off, no screen window
opens (Monitor 2 open and its auto-open, the Mac's PcView show), nothing asks the other to share, and the open ones
close (each class keeps a set of its windows). The virtual monitor's driver is never removed. The tray's Screen items
each say whose they are (`of`), so one plugin off takes only its own. Served as `shareScreen` / `receiveScreen`
{running(v)}; their pages, Overview's rows (PLUGIN_OF: pc-mac and mac-pc are theirs) and the TV page's Share screen are
there while they run.
Then Proximity lock (the table's "Power & presence"), as a plugin of its own rather than part of Power: Power is
sandboxed and computer to computer, while the lock watches the phone's session, the pairing and the lock screen the
mains hold, so it stays the app's and reads `shared/proximity-gate.js` (off: as if its switch in General › Security
were off; a countdown going on ends). Served as `proximityLock` {running(v)}; General's Security card is there while it
runs.
Then Unlock other computers (the Mac and Windows: Touch ID or Windows Hello unlocking another computer, as a phone
does): the unlocker stays the app's (`shared/unlock-client.js` with the helper's signer) and reads the plugin through
its `plugin()` option, as if its switch were off while it's off; the computers hear so at once (`changed()`), and the
mains report no unlocker to the window, so Overview's card, the mesh manager's Unlock buttons and a computer page's
Unlock go the way they do on Linux. Served as `unlocker` {running(v)}.
Then Login & admin (Login & UAC on Windows; TwinDesk Professional), the table's "Optional" Full KVM, switched live where
the module was fixed at start: `shared/edition.js` now says only whether the build has Full KVM, and whether the app
uses the service is `shared/fullkvm-gate.js`. The helper (`fullkvm/route.js`) connects to the service only while it's
on and lets it go when it turns off (`useService`: ours takes the mouse and keyboard back, as when the service goes);
the unlock host answers no one while it's off. The service stays installed and the login screen's machine node runs as
before. The manager (the page's bridge, the unlock host) is attached in every Full KVM build, so the page and Phone
unlock's work as soon as it's on, without reloading the window. Served as `fullKvm` {running(v)}; the Login & admin page
and Phone unlock's are there while it runs. Only Cursor, Keyboard and Multi-device remain modules.

TwinDesk does a lot: mouse and keyboard, clipboard, files, screens, sound, cameras, the phone's calls
and texts, AirPlay, a Deck, a terminal, an iPhone signer, Full KVM. Everyone gets all of it, whether
they use one feature or thirty. This proposal reviews how those features are put together today and
proposes a way to turn them into **plugins**: people pick the ones they install, write their own,
and find more in a marketplace, without giving up what TwinDesk promises today (no account, no
cloud, everything works on the local network, GPL).

- [1. What's there today](#1-whats-there-today)
- [2. Every capability, and what it would become](#2-every-capability-and-what-it-would-become)
  - [2.1 What can move now: a review (2026-12-09)](#21-what-can-move-now-a-review-2026-12-09)
- [3. Goals and non-goals](#3-goals-and-non-goals)
- [4. The design](#4-the-design)
- [5. The marketplace](#5-the-marketplace)
- [6. Security](#6-security)
- [7. Getting there, in steps](#7-getting-there-in-steps)
- [8. Open questions](#8-open-questions)

---

## 1. What's there today

TwinDesk already has more of a plugin system than it looks. Four pieces point the way:

| Piece | Where | What it does | What it lacks |
|---|---|---|---|
| **Modules** | `shared/modules.js`, `shared/modload.js`, `shared/ui-modules.js`; Android `Modules.kt` | 31 modules can be switched off in General › Modules. Off: the page isn't registered, its page scripts aren't fetched, its tray items go, after a restart. | Only the window side is generic. The main process checks `modulesAtStart.includes(…)` by hand in 11 places per app (drop, iossign, deck, files, fullkvm …); every other module's main side still loads and starts. Nothing can be *uninstalled*: the code ships in every build. |
| **Editions** | `shared/edition.js`, `shared/fullkvm/`, `{linux,windows}/fullkvm/` | Full KVM is a build-time add-on: when its folder is in the build, `fullKvm()` is true and its hooks run; the normal build leaves the folder out. | One-off. The hook points are hand-written `if (fullKvm())` calls; there's no way to add the folder after install. |
| **Capabilities** | `docs/capabilities.md`, `hello`/`welcome` fields, `app.f` in `dev.state` (`shared/appinfo.js`) | Each side says what it can do; a feature is offered only when both sides can; the app names the side that can't. | A fixed list (`lane`, `fastFiles`, `h265`, `chats`) plus ad-hoc hello fields. No version per feature. |
| **Deck catalog** | `shared/deck-catalog.js`, `shared/deck-model.js`, `shared/deck.js`; `DeckCatalog.kt`/`.swift` | Actions and widgets as data: group, name, description, action, `needs` (a capability), `only` (platforms). OBS, Spotify, the coding agents and GitHub builds are already "integrations" in all but name. | Compiled in. Adding an integration means a change in three languages. |

And two ways out of the app that a plugin system should reuse rather than replace:

- **Local API** (`shared/localapi.js`, `docs/local-api.md`): 127.0.0.1, a key per start, JSON only, refuses browsers. Scripts already use it to send files, set the clipboard and raise task alerts.
- **The MCP server** (`tools/twindesk-mcp`): drives Debug on every device of the mesh through the Local API.

### What makes it hard today

1. **Three copies of the wiring.** `linux/main.js` (1842 lines), `windows/main.js` (1849), `mac/main.js` (1826), plus `linux/mesh/main.js` (2091) for Multi-device. Each one `require`s 60–100 feature parts and wires them by hand: `link.on(…)` 60–108 times, settings, `pushState`, tray. A feature touches all four files.
2. **One big settings file and one big state.** `settings.js` `normalize()` knows every feature's section; `buildState()` builds one object with every feature's view, pushed to the window on every change.
3. **One IPC surface.** `ipc.js` has ~130 handlers on Windows and Linux (Mac its own way), named per feature but not owned by one.
4. **The message types are global.** The protocol already groups by prefix (`phone.*` 26 types, `rtc2.*` 13, `deck.*` 13, `remote.*`, `kvm.*`, `media.*`, `sign.*` …), but nothing says which part owns a prefix, so nothing stops two parts from both listening.
5. **Native helpers are monoliths.** `mac-helper` (Swift), `windows-helper` (C#), `linux-helper` carry the OS-level half of many features (capture, injection, BLE, Spaces, SMB, Deck system actions, sound capture, A2DP …). They can't be split per plugin cheaply, and they don't need to be (see 4.6).
6. **Phones aren't Electron.** Android (Kotlin) and iOS (Swift) implement their side of each feature natively. Android is already close to the shape proposed here: `Core.kt` holds its features as a list of `Feature` objects (34 of them), and a module that's off hears nothing from the computer. iOS can't load downloaded code at all (App Store rule 2.5.2); Android could, but shouldn't.

---

## 2. Every capability, and what it would become

Three tiers (defined in 4.1): **Core** (not a plugin: TwinDesk doesn't work without it), **Bundled**
(a first-party plugin shipped in the app, switch on/off — today's Modules), **Optional** (a first-party
plugin *not* in the default download, installed from the marketplace).

| Capability | Module id today | Code today | Messages | Native part | Tier |
|---|---|---|---|---|---|
| Discovery, pairing, the session, reconnect, BLE/Wi-Fi Direct/Tailscale/relay links | — | `discovery.js`, `link.js`, `peer.js`, `server.js`, `hostpair.js`, `shared/blepipe.js`, `netlink.js`, `relay.js`, `tailnet.js` | `hello`, `pair.*`, `net.*`, `ble.*` | helpers (BLE, Wi-Fi) | Core |
| Overview, Connection, General, About, updates, i18n, log, watchdog | (fixed) | `ui-start.js`, `ui-general.js`, `updates.js`, `applog.js`, `watchdog.js` | `app.*` | — | Core |
| Mouse and keyboard (KVM), edges, layout, input lane, cursor portals | `cursor`, `keyboard` | `kvm.js`, `shared/kvm-*.js`, `inputlane.js`, `crossing.js`, `cursor-portals.js` | `kvm.*`, `k.*`, `in.*` | capture + inject | Core (pages Bundled) |
| Clipboard sync, clipboard history, clipboard queue | `clipboard` | `clip.js`, `shared/clip*.js`, `histkeep*.js` | `clip.*` | pasteboard watch | Bundled |
| Files: send, drop, drag, shelf, fast files (fx/fx2) | `files` | `filedrop.js`, `filerecv.js`, `dragrecv.js`, `shared/fx2*.js`, `file-shelf*` | `file.*`, `drag.*`, `fs.*` | drag source/target | Bundled |
| Mount / shared folders / TwinDesk Drive / SMB | `mount` | `smb.js`, `shared/drive*.js`, `folders-host.js`, `foldershare.js` | `drive.*`, `smb.*`, `fclip.*` | SMB (Mac) | Bundled |
| Share screen / receive screen / virtual display | `share`, `receive` | `screen.js`, `pcscreen.js`, `vdd.js`, `screencodec.js`, `hevc-h264.js` | `screen.*`, `stream.*`, `rtc*` | capture, VirtualDisplay | Bundled |
| PC apps in windows (app streaming) | `apps` | `apps.js`, `pcapps.js`, `peerapps.js` | `app.*`, `apps.*` | app windows | Bundled |
| Audio: send sound, mic, own sound, sound routes, BT audio | `audio` | `sound.js`, `shared/sound-*.js`, `own-sound.js`, `mic.js`, `btaudio.js` | `audio.*`, `mic.*` | sound capture, A2DP | Bundled |
| Camera share / virtual camera | `camera` | `shared/camshare.js`, `vcam.js`, `cam-multi.js` | `cam.*` | vcam driver | Bundled |
| Notifications mirroring, rules | `notifications` | `notifs.js`, `shared/notif*.js` | `notif.*` | toasts | Bundled |
| Activity timeline, ReZume | `activity`, `rezume` | `activity.js`, `shared/rezume*.js`, `rzlive.js`, `browsertabs.js` | `rz.*` | front-window watch | Bundled |
| Remote (phone as touchpad/gamepad) | `remote` | `shared/phone-remote.js`, `gamepad.js`, `pad-share.js` | `remote.*` | inject | Bundled |
| Phone hub: calls, messages, chats, media, phone files, phone apps, phone screen | `calls`, `messages`, `media`, `pfiles`, `papps`, `mirror` | `shared/phonehub.js`, `chats.js`, `phone*.js`, `scrcpy.js`, `adb*.js`, `iosusb.js` | `phone.*`, `sms.*`, `call.*`, `papp.*`, `media.*`, `adb.*`, `mirror.*` | — (Android/iOS side native) | Bundled (one plugin "Phone", six pages) |
| Deck (stream-deck tiles on a phone) | `deck` | `shared/deck*.js`, `obs.js`, `deck-agents.js` | `deck.*` | DeckSys/DeckMix | Bundled, **and an extension point** (4.5) |
| Drop (chat-like conversation with devices) | `drop` | `shared/drop*.js` | — | — | Bundled |
| Terminal / SSH | `terminal` | `terminal.js`, `sshd.js`, `shared/term-*.js`, `sshconfig.js` | `ssh.*` | — | Optional |
| TwinDesk Web (twindesk.local for any browser) | `web` | `web.js`, `shared/web/`, `ui-web.js` | — (HTTP) | mDNS | Optional |
| AirPlay receiver | `airplay` | `shared/airplay/` (incl. `playfair.wasm`) | — | — | Optional |
| TwinDesk iPhone signer | `iossign` | `shared/iossign*.js`, `ios-signer/`, `ios-ddi.js` | `sign.*`, `ios.*` | — | Optional |
| Multi-device (mesh) | `multi` | `*/mesh/`, `shared/mesh*.js`, `screen-mesh.js`, `files-mesh.js` … | pool messages | — | Bundled today; see 8 |
| Login & UAC / Login & admin (Full KVM), Phone unlock | `fullkvm`, `phoneunlock` | `shared/fullkvm/`, `*/fullkvm/` (service, PAM, credential provider) | (service link) | service, PAM, CP | Optional (replaces the separate build) |
| Debug, peer logs, MCP | `debug` | `ui-debug.js`, `meshdebug.js`, `peerlogs.js`, `tools/twindesk-mcp` | (Local API, mesh) | — | Bundled |
| Local API, task alerts, `twindesk-notify` | (General) | `localapi.js`, `task-alerts.js`, `twindesk-notify.js` | `task.*` | — | Core (it's the door for out-of-process plugins) |
| Proximity lock, lock sync, keep awake, Wake-on-LAN, tether, phone internet | (General) | `proximity-lock*.js`, `locksync.js`, `keepawake.js`, `wake.js`, `tether*.js`, `phonenet.js` | `wol`, `tether.*`, `phonenet.*` | — | Bundled (small, grouped as "Power & presence") |

Thirty-one module ids collapse to about **20 first-party plugins**; four or five of them leave the
default download (Terminal, Web, AirPlay, iPhone signer, Full KVM), which together are most of what
the default install carries but few people use.

### 2.1 What can move now: a review (2026-12-09)

The table above says where each feature should end up. This says what can actually move, given the
host as it is after Computer use and the Agent (`shared/plugin-host.js`, `plugin-model.js`): a plugin
gets settings, a page drawn from data (cards, chat), handlers, timers, the Local API and agent tools,
messages to the same plugin elsewhere in the `plugin` envelope (with bytes, asks and per-device grants),
and the first-party services `screen`, `input`, `windows`, `accessibility`, `clipboard`, `notify`,
`open`, `files`. That was built for new features talking computer to computer. Almost every existing
feature needs something it doesn't have yet:

| | Gap | Who needs it |
|---|---|---|
| **G1** | **The phones speak today's messages only.** Plugin messages go in the `plugin` envelope, which Android and iOS don't know; a plugin can't own `deck.*`, `task.*`, `phone.*`. Moving a feature into the envelope would also break it with older and upstream builds. Answer: a first-party plugin claims its prefixes (`messages` in 4.2) and keeps its wire format. | Deck, Drop, task alerts, Remote, Notifications, Phone hub, iPhone signer, ReZume |
| **G2** | **A page is data only.** Today's pages are scripts (`ui-*.js`: the Deck editor, xterm, the shelf). First-party plugins need `pages[].script` (4.2). | Almost every feature with a page |
| **G3** | **Settings live in `settings.json`**, cleaned by each app's `normalize()`; a plugin's live in `plugins.json`. Each move needs a one-time migration. | All |
| **G4** | **No helper.** No `ctx.helper` (4.6): lock, sound, BLE, the Deck's system actions. | Lock together, Audio, the Deck's system tiles |
| **G5** | **No `ctx.deck`** (4.5, 1): Deck actions and widgets. | OBS, Spotify, the coding agents, GitHub builds |
| **G6** | **Electron services missing:** `powerSaveBlocker`, `powerMonitor` lock events, `safeStorage`, extra windows. | Keep awake, Lock together, OBS's password, the AirPlay viewer, the iPhone signer's vault |
| **G7** | **No app events:** a device connected (of any version), a file received, a call started; the paired devices that aren't connected. | Wake-on-LAN, automations (4.5, 2) |

Bundled plugins also need their text translated (today a plugin's labels are shown as written), or a
moved page would lose the languages General had.

**The order, by what each wave needs:**

| Wave | Features | Why these | Needs |
|---|---|---|---|
| **1. Small, computer to computer** | Keep the display awake (`shared/keepawake.js`, 33 lines), Lock together (`shared/locksync.js`, 96), then Wake-on-LAN (`*/wake.js`, three copies of ~140) | No phone side, a setting or two, few wiring points; they prove the move itself (settings migrated, wiring deleted from all four mains). Together: the "Power & presence" plugin of the table above. | G3, G4 and G6 as one scoped `power` service, G1 for `lock.*`; G7 for Wake-on-LAN, which also sits in Overview › Paired |
| **2. Deck integrations** | OBS (`shared/obs.js`), the coding agents widget (`deck-agents.js`), Spotify, GitHub builds | The best proof of the API for other people (Step 6). The phone draws tiles from the catalog the computer sends, so merging the catalog on the computer needs no phone change. | G5; `ctx.secrets` (G6) for OBS |
| **3. Optional, out of the download** | AirPlay receiver (`shared/airplay/`), TwinDesk Web, Terminal/SSH, iPhone signer | Self-contained (the signer is already one gated `create()` per main). AirPlay first: no peer protocol, and it carries `playfair.wasm`; it starts inside `web.js` today, so that's untangled first. | G2, G6; G1 for Terminal (`sshd` with phones) and the signer |
| **4. The big Bundled features** | Clipboard, Files, Mount/Drive (45–56 wiring points per main), Screens, Audio, Camera, Notifications, Remote, Phone hub, Drop, ReZume | This is Steps 2–3: the four copies of the wiring become one. | Everything, G1 first |

**Stays Core:** the session, pairing and links, the mouse and keyboard engine, the Local API, Debug and
its MCP tools (it's how a broken plugin gets fixed, so it mustn't depend on plugins), Multi-device.

**Services, not plugins.** Some features do more good as a `ctx` service other plugins use than as a
plugin of their own: `ctx.files.send(device, paths)` over today's file transfer (so the Agent can send
a file), `ctx.notifyPhone` over task alerts. That's how `clipboard`, `notify` and `screen` were done,
and it's cheap.

This changes Step 2's order below: Deck, Drop and Terminal are not the easy first moves (G1, G2).

---

## 3. Goals and non-goals

**Goals**

1. A feature's code is in one place: its own folder, one manifest, one entry point for the desktop
   apps, wired the same on Mac, Windows, Linux and in Multi-device.
2. People choose what's installed, not just what's switched on. Turning a plugin off stops its main
   side too, not just its page.
3. Anyone can write a plugin for the things that don't need the OS's insides: Deck actions and
   widgets, integrations (OBS, Home Assistant, Spotify, CI), automations ("when the phone connects,
   …"), notification rules, Local API routes, a settings page.
4. A marketplace that is just files: a list anyone can host, signed packages, no account, no
   tracking, works offline with what's installed.
5. Two devices still agree before a feature is offered (the capabilities rule), now per plugin and
   per plugin version.

**Non-goals (for now)**

- Third-party code on the phones. iOS can't; on Android it's a security hole for little gain. A
  third-party plugin can still *show up* on the phone through data the phone already renders (Deck
  tiles, notifications, a web page in the hub's web view; see 4.4).
- Third-party native code (drivers, services, helpers). Full KVM stays first-party.
- Splitting the native helpers per plugin.
- Hot install without any restart for every plugin. Plugins that can stop cleanly will; ones that
  touch the window's scripts keep today's restart rule.

---

## 4. The design

### 4.1 Three kinds of plugin

| Kind | Who writes it | Runs where | Can use | Phones |
|---|---|---|---|---|
| **Core** | TwinDesk | main process | everything | native |
| **First-party** (Bundled or Optional) | TwinDesk | main process, with the host API (4.3) | the host API and the helper | native, shipped in the phone apps, switched on when the computer side is |
| **Community** | anyone | its own `utilityProcess`, no Electron, no `require('electron')` | only the permissions it declared and the person granted (6) | through data only (4.4) |

First-party plugins are signed by the TwinDesk release key and trusted like the app. Community plugins
are sandboxed and permissioned. The two use the same manifest and the same API shape, so a community
plugin can be promoted to first-party by moving it, not rewriting it.

### 4.2 The manifest

Each plugin is a folder (installed: `<userData>/plugins/<id>/<version>/`; first-party bundled ones
under `shared/plugins/<id>/` in the app) with `twindesk-plugin.json`:

```json
{
  "id": "obs",
  "name": "OBS Studio",
  "version": "1.2.0",
  "description": "Scenes, recording and streaming from the Deck.",
  "author": "Jane Doe <jane@example.org>",
  "license": "GPL-3.0-or-later",
  "homepage": "https://github.com/jane/twindesk-obs",
  "engines": { "twindesk": ">=3.4.0 <4", "api": 1 },
  "platforms": ["mac", "win", "linux"],
  "kind": "community",
  "main": "main.js",
  "permissions": ["net:127.0.0.1:4455", "secrets", "deck"],
  "peer": { "needs": [], "advertise": true },
  "contributes": {
    "settings": { "schema": "settings.schema.json" },
    "pages":    [{ "id": "obs", "label": "OBS", "script": "ui.js", "icon": "icon.svg" }],
    "deck":     { "group": { "id": "obs", "name": "OBS Studio" }, "actions": "deck-actions.json", "widgets": [] },
    "messages": ["obs"],
    "localApi": ["/v1/plugins/obs/scene"],
    "tray":     [],
    "i18n":     "lang/"
  }
}
```

- `messages`: the protocol prefixes this plugin owns. The host refuses two installed plugins that
  claim the same prefix, and delivers `obs.*` only to `obs`. First-party plugins claim today's
  prefixes (`phone`, `deck`, `clip` …); community ones get `x.<id>.*` and nothing else.
- `peer.needs`: plugins the other device must have for this one to be offered (e.g. a Phone-hub
  plugin needs `phone` on the phone). `advertise` puts it in the capability list (4.4).
- `settings.schema`: JSON Schema. The host validates and defaults this plugin's section of
  `settings.json` (`settings.plugins.<id>`), replacing the hand-written section in `settings.js`
  `normalize()`.
- `pages`: what General › Modules does today, read from the manifest instead of `modules.js` `LIST`
  and `SCRIPTS`. A community page runs in a sandboxed `<webview>`/iframe with its own preload, not
  in the main window's context.

### 4.3 The host API

A plugin's `main.js` exports `activate(ctx)` and, optionally, `deactivate()`. `ctx` is the same on
every platform and in Multi-device: the per-platform `main.js` builds it once, and the feature code
that today sits inline in four copies of `main.js` moves behind it.

```js
// shared/plugins/obs/main.js
exports.activate = (ctx) => {
  const cfg = ctx.settings();                  // this plugin's validated section
  ctx.peer.on('obs.scene', (msg, from) => …);  // only its own prefixes
  ctx.peer.send('obs.state', { … });
  ctx.deck.provide('obs.scene', async (args) => …);   // the tile's action
  ctx.deck.widget('obs.rec', async () => ({ on: true, text: '00:12' }));
  ctx.state(() => ({ connected: !!sock }));    // this plugin's slice of the window's state
  ctx.handle('setPort', (port) => ctx.save({ port }));  // the page's IPC: `plugin:obs:setPort`
  ctx.localApi.post('/scene', (body) => …);    // /v1/plugins/obs/scene
  ctx.secrets.seal(pass);                      // safeStorage, scoped to the plugin
  ctx.log('…');                                // the app log, tagged
  return { dispose() { sock && sock.close(); } };
};
```

What `ctx` offers, and to whom:

| Area | First-party | Community (with permission) |
|---|---|---|
| `peer.on/send` (session and mesh) | its prefixes | `x.<id>.*` only |
| `settings`, `save`, `state`, `handle`, `i18n`, `log` | yes | yes |
| `deck.*`, `notify`, `tray` | yes | `deck`, `notify`, `tray` |
| `localApi.*` routes | yes | `localapi` |
| `files` (send, received folder) | yes | `files:send`, `files:received` |
| `clipboard` read/write | yes | `clipboard:read`, `clipboard:write` |
| `net` (fetch, sockets) | yes | `net:<host>[:port]`, each one listed |
| `exec` (run a program) | yes | `exec` (shown as dangerous) |
| `helper` (the native helper's ops) | yes | no |
| `link`, `discovery`, raw `electron` | core only | no |

Under the hood this is mostly a re-plumbing of what's there: `link.on` filtered by prefix,
`settings.js` per section, `buildState()` assembled from `ctx.state` slices, `ipc.js` handlers
registered per plugin, `localapi.js` routes added by the plugin, the Deck's `caps` and catalog
merged from plugins.

### 4.4 Two devices, one plugin

The capabilities rule stays: offer only what both sides can do, and name the side that can't.

- `hello`/`welcome` and `dev.state` gain `pl: { "<id>": "<version>" }`, the plugins switched on.
  `app.f` (`lane`, `fastFiles`, `h265`, `chats`) stays for old peers and is derived from it.
- A plugin's page asks `ctx.peer.has('<id>', '>=1.1')`. When the other side lacks it, the page
  says so with what to do: "Install OBS Studio on Ana's PC" (computers), "Update TwinDesk on the
  phone" (phones).
- Phones carry the native side of every first-party plugin and switch it on when the computer's is
  on (today's `Core.features` / `Modules.kt`). Phones don't install anything.
- A community plugin reaches the phone through things the phone already draws: **Deck** tiles and
  widgets (the action catalog is data; the phone renders tiles from the computer's catalog —
  `DeckCatalog.kt`/`.swift` would read the merged catalog the computer sends instead of only their
  built-in one), **notifications** and task alerts, and **web pages** served by the computer
  (`shared/web/`, the same way TwinDesk Web works) and opened in the phone app's web view.

### 4.5 Extension points worth having first

The first community plugins will almost all be one of these. Each one is already data-driven in the
code, so opening it is small:

1. **Deck actions and widgets** (`deck-catalog.js` entries + `deck.js` handlers). OBS, Spotify,
   the coding agents and GitHub builds move out as the first examples.
2. **Automations**: triggers the host already knows (device connected/disconnected, call
   started/ended, phone locked, task alert finished, clipboard copied, file received) → actions
   (any Deck action, a Local API call, a notification). This needs no new native code: every trigger
   is an event the main process already sees.
3. **Notification rules** (`notifrules.js`): filters and transforms as plugins.
4. **Local API routes**: a plugin can add `/v1/plugins/<id>/…`, so scripts and the MCP server reach
   it with the same key and the same rules.
5. **Settings pages**: a page in the sidebar, sandboxed.

Later, if people want them: file handlers ("send to …" targets), screen-share sources, ReZume
"carriers" (new kinds of things that move between devices).

### 4.6 The native helpers

They stay whole. Each helper already speaks JSON lines to `helper.js` (`request(cmd, args)`, `send`, `event`); the host exposes it to
first-party plugins as `ctx.helper.call(op, args)` and `ctx.helper.on(event)`. A plugin's manifest
lists the helper ops it uses (`"helper": ["deck.sys", "sound.capture"]`), so General › Plugins can say
what's left unused when a plugin is off, and a future helper can be built without ops no installed
plugin uses. Optional first-party plugins that need their own native parts (Full KVM's service,
AirPlay's codec) carry them in their package, signed, exactly as the Full KVM folder works today.

---

## 5. The marketplace

TwinDesk has no server and no account, and it should stay that way. So the marketplace is files.

**A source** is a URL to an index file, the same idea as `altstore.json` and a Homebrew tap:

```json
{
  "name": "TwinDesk plugins",
  "key": "ed25519:9f2c…",
  "plugins": [
    {
      "id": "obs", "name": "OBS Studio", "author": "Jane Doe", "kind": "community",
      "description": "Scenes, recording and streaming from the Deck.",
      "icon": "https://…/obs.png", "screenshots": ["https://…"],
      "versions": [
        { "version": "1.2.0", "engines": { "twindesk": ">=3.4.0 <4", "api": 1 }, "platforms": ["mac", "win", "linux"],
          "url": "https://github.com/jane/twindesk-obs/releases/download/v1.2.0/obs-1.2.0.tdplugin",
          "sha256": "…", "sig": "…", "permissions": ["net:127.0.0.1:4455", "secrets", "deck"] }
      ]
    }
  ]
}
```

- **The official source** is a file in a `twindesk-plugins` GitHub repository: one PR per plugin or
  version, reviewed, CI checks the manifest, the permissions and the signature, and the index is
  signed with the project's key. Optional first-party plugins (Terminal, Web, AirPlay, iPhone signer,
  Full KVM) are listed there too, signed with the release key.
- **More sources**: anyone can host an index (a GitHub Pages site, a file on a NAS). General ›
  Plugins › Sources adds one by URL; it's shown with its own name and "not reviewed by TwinDesk".
- **A package** (`.tdplugin`) is a zip of the plugin folder. Its manifest's permissions must equal
  the index's, its SHA-256 must match, and its signature must verify against the author's key in the
  index. A plugin's key can't change between versions without the person confirming.
- **From a file or a folder**: drop a `.tdplugin` on the app, or (Developer mode) point it at a
  folder and it reloads on change. No index needed.
- **Updates**: checked with the app's own update check (`shared/updates.js`), the same cadence, no
  extra pings, and off when updates are off. A new version that asks for more permissions waits for
  the person.
- **Across the mesh**: "Install on every computer" offers the same plugin on the other paired
  computers (each one still asks its person, and each one downloads and verifies it itself; a
  package never travels from one device to another as trusted).
- **No tracking.** No install counts are sent anywhere. Popularity, if wanted, comes from GitHub
  stars on the plugin's repository.

### The page: General › Modules becomes Plugins

- **Installed**: each plugin with its switch (as today), its version, its permissions, its source,
  Remove (except Core), and "needed by the other side" when a paired device uses it.
- **Browse**: the sources' plugins, filter by kind and platform, "works with your devices" (every
  paired computer can install it and every phone has its side).
- **Sources**: the official one (can't be removed, can be turned off) and the added ones.
- First start: today's defaults, plus a short "What do you use TwinDesk for?" step in setup
  (`ui-setup.js`) that picks the Bundled plugins switched on and offers the Optional ones.

---

## 6. Security

TwinDesk holds keyboard input, screens, the clipboard and phones' messages. A plugin system mustn't
become the easy way in.

1. **Community plugins never run in the main process.** Each one runs in its own Electron
   `utilityProcess` with Node but no Electron module, talks to the host only through `ctx` over a
   message port, and is killed when switched off. Its page, if any, runs in a sandboxed frame with
   `contextIsolation`, no Node, and its own CSP.
2. **Permissions are declared, shown and granted.** Install shows them in plain words ("Talks to
   127.0.0.1:4455", "Reads what you copy", "Runs programs on this computer"). `exec`,
   `clipboard:read` and wide `net` are marked as dangerous. The host enforces them in `ctx`; a call
   without permission throws.
3. **No keystrokes, ever.** No permission gives a community plugin the input stream, the helper,
   the session's keys, screens, or the phone's messages and calls. Those stay first-party.
4. **The network permission is enforced, not trusted.** `ctx.net` is the only network a community
   plugin gets; Node's `net`/`http`/`dns` are blocked in its process (a loader that refuses them),
   and the process runs with `--disallow-code-generation-from-strings`.
5. **Signed, and pinned per author.** See 5. Developer mode (folders, unsigned files) is a
   switch with a warning, off by default, and shown in the window's title bar while on.
6. **Messages from the other device are data.** `x.<id>.*` messages are size-capped and delivered
   only to the plugin that owns the prefix, and only if the other side advertised that plugin.
7. **Audit trail.** Every permission use that leaves the computer (net, exec, files:send) goes in the
   app log with the plugin's id, so Debug and peer logs show it.

---

## 7. Getting there, in steps

Each step ships on its own and leaves the app working.

**Step 1 — One manifest per module, no behaviour change.**
Make `shared/plugins/<id>/twindesk-plugin.json` for each of today's 31 modules (pages, scripts,
messages). `modules.js` `LIST`/`SCRIPTS` and `settings.js` `TABS` are generated from them. Tests:
the generated lists equal today's.

**Step 2 — The host API, and the first features moved behind it.**
Add `shared/plugin-host.js` (`ctx` for first-party plugins: `peer`, `settings`, `state`, `handle`,
`deck`, `localApi`, `helper`, `tray`, `log`). Move them in the waves of 2.1: Power (Keep awake, Lock
together, Wake-on-LAN), the Deck integrations, then AirPlay, TwinDesk Web, Terminal/SSH and the iPhone
signer, then the rest once first-party plugins can keep their message prefixes. Each move deletes its
wiring from `linux/main.js`, `windows/main.js`, `mac/main.js` and `linux/mesh/main.js` and puts it in
the plugin's `main.js` once. Off now means its main side doesn't start either (the 11 hand-written
`modulesAtStart.includes` checks go away).

**Step 3 — Per-plugin settings, state and IPC.**
`settings.plugins.<id>` with JSON Schema validation (migrating each section on first start),
`buildState()` from slices, `plugin:<id>:<op>` IPC. The rest of the Bundled features move.

**Step 4 — Plugins in the capabilities.**
`pl: {id: version}` in hello/welcome and `dev.state`; `peer.has()` in pages; `app.f` derived from it.
`docs/capabilities.md` and `docs/protocol.md` updated in the same change, as their rule says.

**Step 5 — Optional plugins out of the download.**
Install/remove of first-party packages from a local file and from the official index. Full KVM goes
first (it's already a folder that may or may not be there); then AirPlay, Web, Terminal, iPhone
signer. The separate Full KVM builds stop.

**Step 6 — Community plugins.**
The `utilityProcess` sandbox, permissions, the four extension points of 4.5, Developer mode, a
`create-twindesk-plugin` template and an SDK typings package, and OBS + Spotify + the agents widget
rebuilt as community-style plugins to prove the API.

**Step 7 — The marketplace.**
The `twindesk-plugins` repository with CI, signing, General › Plugins › Browse and Sources, updates.

Steps 1–3 are worth doing even if 5–7 never happen: they remove three copies of the feature wiring.

---

## 8. Open questions

1. **Licence.** TwinDesk is GPL-3.0. A plugin that only talks to the host over a message port is
   arguably a separate work, but that's a legal question, not a technical one. Options: require
   GPL-compatible licences in the official source (simplest), or add a plugin exception to the
   licence (the GPL linking-exception pattern) so other licences are clearly fine. The upstream
   owner decides.
2. **Multi-device.** It's a module today, but it's really a second way of running the app
   (`*/mesh/main.js` is its own 2000-line main). Better as Core with its own mode than as a plugin;
   the plugin host must work in both modes from Step 2.
3. **Phone hub granularity.** One "Phone" plugin with six pages, or six plugins? One is simpler for
   people and matches how the phone side works; six matches today's switches.
4. **Upstream.** This is a large change to upstream's structure. Steps 1–3 are refactors that can go
   upstream as a series of small PRs; Steps 5–7 need the upstream owner's agreement first, as they
   change how TwinDesk is downloaded.
5. **Store rules.** The Microsoft Store build (`windows/installer/appx`) may limit downloading
   code; community plugins (scripts in a sandbox) are likely fine, first-party Optional plugins with
   native parts (Full KVM) may need to stay outside the Store build, as Full KVM is today. Mac
   notarisation covers the app, so plugins with native parts would need their own signing.
