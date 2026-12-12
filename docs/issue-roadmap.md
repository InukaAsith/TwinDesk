# Open upstream issues: roadmap (2026-11-26)

This covers the 64 open issues on InukaAsith/TwinDesk, checked against the local `main` at `dd978099`. That is fork/main: upstream's `1114cdfe` plus the fork's 44 commits. I read every issue and its comments, posted no comments, and checked each against the commits and the code.

**None of the fixes below has shipped in a release.** They're all under CHANGELOG "Next (unreleased)", so reports made on 3.2.1 don't have them. "Fork-only" means the fix is in fork/main but not yet in upstream.

Status words used below:
- **Fixed:** every symptom is covered.
- **Fixed, unverified:** covered in code but not run on a device ("untested on a device" or "uncompiled here").
- **Partial:** some of the symptoms are covered; the issue lists what's left.

## 0. Already fixed: only verification and closing left

| # | What | Fix | Note |
|---|---|---|---|
| 306 | In-app update on Linux and Android | 86802cf3 | AUR, Nix and folder installs aren't covered |
| 273 | Multi-device native input lane | 17ca72b5 | Helpers uncompiled at the time |
| 272 | Two Macs keep two links | 29bcc011 | Covered by tests only |
| 266 | Report: reconnect, pop-ups, Photos folder, bottom bar, DS4 pad | 6f70dbc8, dd39a0b3, 60ac2c0a, 738a2db1, f17793c2 | Nintendo pads declined |
| 259 | Linux Multi-device Mount does nothing | c2f5de61 | |
| 241 | Mac Ctrl+Space swallowed | e6d9a25a | |
| 242 | Media page without playerctl | 08b073d6 (MPRIS over gdbus) | Still polls |
| 263 | Second Android phone shows the first one's screen | 77e61283, e5344b9c, 1e5c19bb | |
| 257 | Android→Mac clipboard only works with its page open | 1728cea5, 4b9760d0, 3fa90e20 | Polling starts after one missed copy |
| 258 | Rotated app shown in portrait | c8681104 | Unverified |
| 261 | Pointer missing on the lock screen and notification shade | 415ccfe5, 2cce93eb | Explains the need for Accessibility. BankGuard switching Accessibility off may be a regression |
| 277 | USB reverse tethering | 1114cdfe | Untested on a device; IPv4 only |
| 279 | Banking app | BankGuard, bace00a4 | Ask which bank (POCO) |
| 238 | Windows pointer invisible after returning from the Mac | 35aefca9, f99a5822 | Helper uncompiled |
| 312 | Minimize or drag of TwinDesk's own window freezes the session | 91bc0eaf, bd124aae, 0faf9101, 91ff64f3 | Fork-only. Seen once on AMXLPDL. One comment (Full KVM, keyboard dead too) needs logs |
| 314 | Minimize on Windows (with a Mac): the mouse can't switch | Duplicate of #312 | |
| 311 | Full KVM on Linux: the pointer never comes back | 9e54a891 | Fork-only; verified on nitro |
| 262 | Control the Windows login screen | Full KVM System-wide (24e21ff6) | Not in the normal build, by design |

**Next step:** a test build on the mesh (nitro, Ryzen9, AMXLPDL, MacBook, plus a phone) to confirm the ones marked unverified. I can use the Debug tab and MCP for this. Then the fork owner can point reporters at the fix.

## 1. Quick wins (S, low risk): do first

**Done 2026-11-26 on branch `fix/quick-wins` (not committed yet).** #247: point 3 only. #278/#321/#282: done as a check of the window under a click, not SendInput's return value (UIPI's refusal is silent, so the return value says nothing). #331: needs a check on a device.

1. **#331 Messenger: Enter makes a new line instead of sending.**
   - Add `com.facebook.orca` and `com.facebook.mlite` to `CHATS` in `shared/phonechat.js:13`.
   - In `android/.../Input.kt:31`, check whether Messenger's Send button matches the "Send" content-description path on a device.
2. **#330 Option to turn off hover.**
   - Add a `phone.hover` setting. When it's off, skip HOVER_MOVE in `_hover()` (`windows/phone-bridge.js:761`, the same in mac and linux) and in `phoneview-renderer.js:306`.
   - Add the switch next to `enterSends` in `shared/ui-mirror.js:75`.
3. **#317 Clicking a phone that isn't connected doesn't select it.**
   - `pick()` at `windows/mesh/app.js:212` (and linux, and `mac/mesh/ui-start.js:208`) only connects.
   - Fix: set `goAfter={id}`, then `setActivePeer` and `go()` once the phone is connected.
4. **#315 Scroll speed setting.**
   - Add `kvm.scrollSpeed` (0.25–4) on the `K_WHEEL` path in `mac/kvm.js:763` and `mac/mesh/kvm.js:834`, with a slider in `ui-cursor.js`. Optionally on Windows and Linux too.
5. **#319 Shift-click range selection** in `shared/ui-pfiles.js:147` and `shared/ui-media.js:116`.
   - Keep the last clicked index; add Ctrl/Cmd+A and a "Select all" button.
   - `UI.row` must pass the event through (`*/ui-kit.js:171`).
6. **#327 The Mac logs a bare "disconnected".**
   - Pass the close code and reason through `_onSocketClose` (`mac/server.js:82`, `mac/mesh/server.js:141`).
   - Also log the socket's errno, transport and address. Do the same in the Linux and Windows servers.
   - This is diagnostics first; the root cause comes after.
7. **#244 COSMIC under Full KVM.**
   - The service's helper has no `XDG_CURRENT_DESKTOP` (`linux/fullkvm/service.js:167`), so the per-output mode from a27ad79a never turns on.
   - Fix: send the pointer mode in `kvmConfig` from `linux/kvm.js:277`, plus the mesh path, and read it in `wl.c` around `:544`.
8. **#210 / #283 After a UAC prompt the session needs the local mouse to recover.**
   - When `secure` goes false in `Capture.cs:431`: call `ReleaseAll()` and send an event so main can re-arm the link (check `windows/mesh/kvm.js:600`).
9. **#278 / #321 / #282 Clicks and keys lost without a trace.**
   - `Inject.cs:50 Send` ignores `SendInput`'s return value. Log the return value and `GetLastError`, and on left presses log the process and integrity level under the pointer.
   - On access denied (5), send a "blocked" event once.
   - This is the cheapest diagnosis for notification pop-ups (#321) and elevated windows (#278, and maybe #282).
10. **#316 The laptop's touchscreen in the phone window.**
    - Add `touch-action: none` to the canvas.
    - Use `pointerType==='touch'` with an id per finger (multi-touch) in `phoneview-renderer.js`, on all three platforms.
11. **#247 App windows while the phone sleeps.**
    - Add `stayAwake` to `sessionOpts('app')` (`windows/phone-bridge.js:900`, `mac:1018`, `linux:874`).
    - Optionally, turn the phone screen off by itself after the first frame.
12. **#310 / #293 Pause media during calls is unreachable on the Mac.**
    - Move `pauseRow` out of `soundCard` (`shared/ui-calls.js:193,310`), and wire CallPause in `mac/mesh/main.js:1235`.
13. **#75 Staple the app before building the DMG.**
    - In `mac/build-dmg.sh:59`, run `xcrun stapler staple "$APP"`. This only matters with a Developer ID certificate.

## 2. Multi-device: the per-device work (#313 umbrella, #256)

**Done 2026-11-26 (on `main`, not committed yet).** Each item was checked against the code first.
- **#256 sharer:** the tray's and the page's Extend, Mirror and Mode go to the device being shared to, else the one watching, else the selected one. `pcscreenset.js` `active`, with a test.
- **SSH:** each device's installed key is kept by its id (`terminal.installedKeys`), so a selection change no longer rewrites `authorized_keys`. Test: `sshd-perdevice`.
- **Mac phones:**
  - Calls, Messages and Media hear every phone, through `PhoneDir`, and send to the active phone.
  - A drop on a phone window goes to that phone.
  - Phone › Files › send goes to that phone.
- **SMB:**
  - A device that isn't selected mounts its folder when it moves off Bluetooth (Windows, Linux, Mac).
  - The Files page lists every other device's connected folder, with an Open button for each.
- **`net.caps`:** added to `REMEMBER`, and replayed to the net hook on selection (the Mac through its `Route` tap). Tested in both hubs.

**Done next (also on `main`, not committed yet):**
- **Chats per phone:** `shared/chats.js` in mesh mode keeps every phone's `chat.conv` under its id, tells each phone `chat.want`, and answers the phone the Messages page shows (Windows, Linux, Mac).
- **Move windows:** `hub.sticky()` (Windows and Linux) and a Mac route keep Apps and Move windows with the device the windows went to until they're back.
- **Monitor 2:** the viewer sits on a sticky link that stays with the device it shows while its window is open, and switches the policy off on the device it leaves.

**Graph step 3 (2026-11-27, merged as fork PR #8):** screen was already per device. The microphone follows the input peer before the selection (`hub.setInputPeer` from MeshShadow, `_pickAudioRoute`, all three hubs). The camera has its own link (`shared/cam-mesh.js`: sticky on Windows and Linux, a route on the Mac): it stays with its device while running, a computer that isn't selected can open this one's camera, and every computer hears `cam.policy`. Tests: `hub-audio-route` (input peer), `cam-mesh`. Next: step 4 (phones), Mac parity, then 5–6.

**Graph step 4 (2026-11-27, merged as fork PR #9):** the phone already decides (one link on the phone) and each phone already had its own stack. What was left was PhoneHub (Calls, Messages, Photos, Files): it now has its own link (`shared/phonehub-link.js`, Windows, Linux, Mac) with one phone at a time, the active one, held during a call; another phone leaving no longer stops it, and the phone it leaves is told the hub is off. Test: `phonehub-link`. Next: Mac parity, then 5–6.

**Mac Multi-device parity (2026-11-27, merged as fork PR #10):**
- **`drag.policy`:** the Mac's helper picked up a drag at the edge only if the *selected* device took drags. Now it picks one up if any connected device does, and each crossing checks the policy of the device it goes to, as Windows and Linux do (`SendSet.peerDragOf`, `anyPeerDrag`; `mac/mesh/kvm.js` `_take`). Each device's policy change is logged.
- **`screen.state` viewer (Monitor 2):** `PcView` now has its own route (`mac/mesh/services.js`). While its window is open it stays with the device it shows, it follows a device that starts sharing (#256), and once closed it follows the selection again. This is the Mac's version of the Windows and Linux sticky `screenLink`.
- **`wol.info`:** the Mac saved `multi.json` on every replay, so on every crossing. It now saves only on a change, as Windows does.
- **Already at parity, nothing to do:** `chat.want` (done earlier), `dev.state` (DevCtl on the Mac has what it uses), `papp.windows` (the Mac's windows on `appsRoute`, another device's on the facade, as on Windows).
- **Cursor portals (#171): not done.** The Multi-device helper (`-D MULTI`) has no portal support, and it needs the monitor map (#225) and a UI. It's its own L item.
- Tests: `sendset` (each device's drag policy); the Mac KVM fakes updated. All 310 pass.

**Graph steps 5 and 6 (started 2026-11-27):** together, a PR per phase (plan in `docs/mesh-graph.md`): consent per pair, the facade features per device (Wake, Sshd, Apps, SendTo, DevCtl; PeerApps/PcApps, Terminal alias, Mac Input; Linux PcScreenSet, Mac Apps), the removal, the matrix (whole mesh, gossip).
- **Phase 1, consent per pair (merged as fork PR #11):** `shared/consent.js`; the clipboard and notification pools and files read each device's own pair (they read the selected device's for all). Tests: `consent`, the clip and notifs pool tests (per pair, relayed). `setConsent` IPC waits for the matrix, its only user.
- **Phase 2, small features per device (merged as fork PR #12; Send to checked by hand):** Wake to/from every device; Sshd and the Mac's Terminal server per device and per pair (no more every-key removal on a crossing); Apps on Monitor 2's link; Send to per paired computer; a DevCtl per device (`shared/devctl-mesh.js`). Tests: `wake-mesh`, `sshd-mesh`, `sendto-mesh`, `devctl-mesh`.
- **Phase 3, medium sets per device (merged as fork PR #13):** another computer's apps per device (`shared/papps-mesh.js`, `shared/scoped-link.js`); a Terminal client per computer with `ssh twindesk-<name>` (`shared/sshconfig.js` `aliasFor`); the Mac takes input from every device watching its stream. Tests: `papps-mesh`, `sshconfig-mesh`.
- **Phase 4 (merged as fork PR #14):** Linux Share screen per device (`shared/pcscreen-set.js`, moved from `windows/mesh/`, `linux/mesh/sender.js`, the Displays card in `linux/ui-share.js`); the Mac's apps on their own route (stays while in use, any computer can ask). The Terminal page shows `ssh twindesk` again. Note: `windows/mesh/pcscreen.js` lags its one-to-one file (lock retry, Extend fixes): worth merging back.
- **Phase 5 (full removal, the user's choice; three PRs):** 5a the pairs on the bus (`shared/pairsync-mesh.js`, all three platforms) and `pairFor` gone (`hub.consent`), merged as fork PR #15. 5b (merged as fork PR #16): the facade has no events (`on()` throws), the net hook on its own bound link with `netTarget`/`netHold` on every link (one radio, so one device at a time, not one hook per device), the Mac's screen.state/ctl and keep-awake on the bus. 5c (merged as fork PR #17): `peerstate.js` gone; each moving link keeps the states it names and its own goodbyes (`shared/link-memory.js`).
- **Phase 6, the matrix (merged as fork PR #18):** Multi-device › Who shares what (`shared/ui-matrix.js`, `shared/mesh-edges.js` gossip, `setConsent`), strings in all 5 catalogs. Apps is per device too now, and in the matrix (merged as fork PR #19). Then (on `main`, not committed yet): the Mac froze on every session start after an update until someone answered the keychain's prompt (its SMB password decrypted synchronously, mac/smb.js: now asynchronous, once, kept); and an update whose app didn't quit was put back (shared/selfupdate.js: exits 15 s after asking). Then (on `main`, not committed yet): Monitor 2 per device (#256: `shared/screen-viewers.js`, the issue's test, the sharer's not-sending reasons logged) and Move windows to several devices at once (`pcAppsSet`, an AppSend per device on the Mac). Cursor portals (#171) left for later by choice (2026-11-27): the monitor map covers side-by-side desks; portals only help stacked screens or a far device. Section 2 is done otherwise. Seen while testing: `shared/test/i18n-window.js` fails on the one-to-one Linux pages (#page-connection) on `main` too, unrelated.

**Still open after checking (before the items above were done):**
- **Move windows:** needs a PcApps per device, like PcScreenSet. Bringing windows back only on a disconnect isn't enough: the window streams and the other device's copies also follow the selection, and a copy left there could no longer bring its window home. (L)
- **#256 viewer:** a Monitor 2 per device. The stopgap, following a device that starts sharing (`d7c048b9`), is in. (L)
- **Chats** from a phone that isn't selected, on all three systems. `shared/chats.js` is on the facade. (M)
- **Graph steps 3–6**, and Mac Multi-device parity (`drag.policy`, the `screen.state` viewer, `chat.want`, `wol.info`, `dev.state`, `papp.windows`, cursor portals). (L each)

The original list follows.

The pattern that works is `hub.scoped(id)`, a set per device (SoundSet, FileRecv/FileSend, SmbSet), with `peerstate.js` replaying state. What's still tied to the selection:

- **#256 Extend and Mode act on the selected device.**
  - `windows/mesh/pcscreenset.js:58,96`: the tray, menu and Mode controls should target the device that's viewing, or ask.
  - Give Linux and Windows a Monitor 2 viewer per device (`linux/mesh/main.js`, `linux/screen.js`).
  - Add the issue's two tests.
- **Move windows:** `windows/pcapps.js:64` brings the windows back on every facade 'closed'. Bring them back only on a real disconnect.
- **SSH:** keep `installedKey` per peer (`linux/sshd.js:107`, `windows/sshd.js:72`).
- **Mac phones:**
  - one PhoneHub per phone (`mac/mesh/main.js:1235`), so chats and media from a phone that isn't selected aren't dropped;
  - a drop on a phone window goes to that phone.
- **SMB:**
  - the UI shows every device's folder, not just the selected one's;
  - it remounts when a device that isn't selected moves from Bluetooth to Wi-Fi.
- **State replay:** add `net.caps` to `peerstate.js` REMEMBER.
- **Graph steps 3–6:** mic, camera and screen per device; phone services; removing the selection routing; a matrix UI.
- **Mac Multi-device parity:**
  - `drag.policy`, the `screen.state` viewer, `chat.want`, `wol.info`, `dev.state`, `papp.windows`;
  - cursor portals (#171, which exist only in Mac one-to-one).

Size: L, split into M commits. It can be checked on our own 4-computer mesh. Upstream #311 and #313 stay open until the fork's work goes upstream (a PR to upstream).

## 3. Medium features and fixes

**Done 2026-11-26 (on `main`, not committed yet):**
- **#287:** the welcome carries `lan` and `lanPort` (`shared/lanaddrs.js`). The phone (`Lan.kt`, `Core.bleTick`) dials them when discovery doesn't see the computer. Kotlin not compiled here.
- **#322:** General › Lock together (`shared/locksync.js`). It uses powerMonitor and logind's `LockedHint`, and locks through deck-sys. All six apps; tested.
- **#329:** the helper logs when Windows shows no pointer while driven (whether a mouse is present) and reloads the cursor scheme (`CursorShow.cs`). Mouse Keys isn't switched on automatically.
- **#204:** the Mac swap keeps the old app until the new one writes `.update-started`. Without it within 90 s, it puts the old app back and leaves a note; tested.
- **#182:** on Wayland, Identify's numbers are the helper's XWayland dock windows (`wlstrip.c`). Untested on several monitors.
- **#324:** a controller plugged into the phone works on the Remote page through the WebView's Gamepad API (`remote.js`). Untested on a device.

**Left:** #127 (DeX), and #183/#237/#244 (waiting for logs).


| # | What | Where | Size |
|---|---|---|---|
| 287 | BLE → Wi-Fi handover when discovery is blocked | Add `lan:[ips], port` to the welcome (`windows/hostpair.js:262`, `linux/hostpair.js:263`, `mac/pairing.js:267`, plus mesh); `Link.kt:581`; fall back to `link.resume` in `bleTick` (`Core.kt:214`) | M |
| 322 + 310/296 | Lock all devices together, and lock the Mac when the phone leaves | New `shared/locksync.js`. Lock event: 'lock-screen' on Mac and Windows, logind `LockedHint` on Linux. Lock action: the existing `deck-sys` | M |
| 324 | Real gamepad Android → PC | `Remote` activity: `dispatchKeyEvent`/`GenericMotionEvent` from GAMEPAD/JOYSTICK sources into `remote.pad` | M |
| 204 | Roll back a Mac update that doesn't start | `selfupdate.js _mac` keeps `$old` until the new app writes a startup marker | M, risk medium |
| 329 | Mac pointer invisible on Windows | `GetCursorInfo` when driven; if the cursor is hidden (no mouse attached), toggle MouseKeys and restore it at home | M, risk medium |
| 182 | Identify labels overlap on KDE Wayland | Draw the labels from the helper as XWayland docks, like `wlstrip.c` | M |
| 183 / 237 / 244 | Wayland pointer: second monitor, no crossing on Hyprland or niri | A relative pointer mode, or per-output mapping from the compositor (kscreen, cosmic-randr, hyprctl, niri msg) in `wl.c`/`screens.c`. Wait for the `[kvm] Wayland monitors` and `edge_why` logs first | M–L |
| 127 | Pointer onto a DeX external display | UHID relative mouse in phone-bridge. Hard part: detecting the way back to the PC | M–L |

## 4. Needs information or logs (reproduce on our mesh where possible)

- **#328 / #233 "Waiting for the picture".** Two causes are fixed (88a84ecd, c8681104). MagicOS needs the reporter's log.
- **#239 Pixel.**
  - Still open: latency that grows (item 3), the camera freezing (item 6), and Hands-free retrying in under a second.
  - The "[ble] linked" line is only a standby link; reword it.
- **#326** Remote touchpad lag: one line, no detail.
- **#276** Ubuntu 24 (X11) freezes and needs a logout. The logs show GPU launch-failed and many 1006 drops, with no KVM lines. A grab left on is suspected; ask whether KVM was in use.
- **#282** Keyboard works one way between two Windows PCs: no logs. Point 1.9 would show it.
- **#260** Keyboard issues: fixed for a phone (3f265a12). Not yet known whether the reporter means computer to computer.
- **#208 / #203** Drag and paste between Windows PCs: re-test on a current build.
  - Pre-login (#203) works only with Full KVM.
- **#185** v3.0 report, split by item:
  - Wi-Fi Direct; hotspot drops;
  - the Windows HW encoder switch (`windows/encoder.js:29`, it applies only after a restart);
  - Qualcomm frame rate; ARM transfer delay;
  - latency from Windows to Android; clipboard on the first copy;
  - no input lane on Android (by design, L).
- **#184** v3.0 feedback thread.
  - The headless Mac is fixed but unverified (8bc714a7).
  - The keyboard list in it is the same as #260.

## 5. Outside the code or not ours to decide

- **#325** Website demo (upstream's site).
- **#323** Support question: Pair and QR are on the Phone page.
- **#285** Rewrite the UI in egui or gpui.
- **#159** Mac camera inside Android apps: Android doesn't allow this without system privileges.
- **#14** ARM64 VDD signing: waits on VirtualDrivers/Virtual-Display-Driver#465.
- **#12** Defender false positive: signing the release (release-windows.yml is still unsigned).
- **#55** Pre-login control: done for Windows and Linux with Full KVM; the Mac is L.
- **#310** The other features (#291 File Shelf, #292 terminal alerts, #295 battery, #297 Activity, #298 scan to PDF) are optional and up to the maintainer.
- **#333** Ours: Debug, already in fork/main.

## Order

1. Section 1, all of it. About 13 small commits, each with a test where the area has them.
2. The test build on the mesh to verify section 0 and the fork-only fixes.
3. Section 2: Multi-device per device, then a PR to upstream for #311 and #313.
4. Section 3, by value: #287, #322, #329, #204, then Wayland.
5. Section 4 as logs come in.
