# Mac viewer and package

Branch `native-mac-screen`, starting at `c8bd0532`. Last engine merge includes `e33a9290`.
[Mac workflow](https://github.com/InukaAsith/TwinDesk/actions/runs/53073076497). A queued, cancelled or failed run is not proof of a pass.

| Piece | Today's source | Check |
| --- | --- | --- |
| over | mac/pcview-renderer.js setOverlay, showRemote, pokeBar and barSide, mac/pcview.html, shared/viewer-wait.js | test/view-mac.mm shot, test/today-mac.js, 1× and 2× in Aqua and Dark Aqua |
| onPress | mac/pcview-renderer.js button handlers, mac/pcview.js pcview:ctl and PcView._open, mac/viewer-keys.js attachKeys | test/view-mac.mm click, pin twice and mirror |
| onDrop | mac/pcview-renderer.js drawnRect and norm. No Finder drop handler found on this page. File delivery follows screen.h and tdscreen.cpp | test/view-mac.mm two URLs without a picture, test/geometry-mac.js letterboxing |
| onAt | mac/pcview.js PcView._open and _fit. The page has no separate normal-bounds notification, which follows screen.h | test/view-mac.mm first bounds, resize, decoded square |
| cell | mac/pcview.js PcView._place and shared/screen-place.js grid and layout | test/geometry-mac.js and test/view-mac.mm |
| how | mac/pcview-renderer.js stats | test/view-mac.mm black H.264 key frame and clear |
| generate | mac/pcview-renderer.js setFrameGen, shared/framegen.js FrameGen.start, _upload, _present and shaders | test/times-mac.js and Metal part of test/view-mac.mm |
| Bundle | mac/build-app.sh staging, extension plists and signing, mac/store.js profilePath | native/test/app-package-mac.sh and .swift, relocated launch, image samples, signatures, process and log checks |

## Evidence

On Linux, test/geometry-mac.js matched all 1,000 cases and test/times-mac.js matched all 1,500 refreshes against today's JavaScript. Both C++ programs used address and undefined behavior sanitizers. These tests compare positions and scheduling only.

The AppKit, CoreText, VideoToolbox, Metal, ScreenCaptureKit, signing and installed-app checks require GitHub's Macs. An [early build](https://github.com/InukaAsith/TwinDesk/actions/runs/53071579139) found that the viewer panel's Boolean menu property conflicted with AppKit's NSMenu. The flag is now menuPanel.

[Run 53073076497](https://github.com/InukaAsith/TwinDesk/actions/runs/53073076497) ran soundreal, window-test, three tdloop modes and test/run.sh successfully on Apple silicon. Intel passed soundreal but buffered frames without delivering enough for the other tests. The follow-up drains a full software encoder on the capture queue. Both viewer tests reached the Unicode file drop assertion and failed. The follow-up uses precomposed paths. The downloaded reference images were both light and 800×450, so the comparison needs a fresh run. The package stopped compiling in the engine before signing or launch.

[Run 53076856184](https://github.com/InukaAsith/TwinDesk/actions/runs/53076856184) passed the Intel viewer test including the drop. The four downloaded native images were 800×450 and 1600×900. Compared with the earlier reference the waiting text was larger. The Intel reference capture failed. The next test also renders a live primary stream advertising Extend and Mirror, using ScreenLook::over, and presses both buttons.

## Differences and real Mac checks

- Control–Command–F stays local. F9 and F11 go to the peer as in attachKeys, even though the shared interface describes Windows shortcuts. Finder drops are an explicit native requirement beyond pcview-renderer.js.
- The toolbar and the waiting texts are the Mac's (`mac: true` in the look): radii, colors, easing, hover and the two lines of mac/pcview.html, the words of mac/pcview.js and mac/pcview-renderer.js (native/engine/test/screenlookmac.js). Still different: no CSS backdrop blur under the toolbar, and it doesn't come while a button is held over the picture. The page's does, and then keeps the release for itself. Close lacks the page's press animation and keyboard focus ring. Screenshot fixtures render the overlay over black, not a live stream.
- VideoToolbox reports its own hardware flag and smoothed callback time. WebRTC reports interval averages. Metal uses the display's nominal refresh rate with a dispatch timer and arrival timestamps, while the page uses animation frames and expected display times.
- The bundle builds for its host CPU. It uses the native shell's base plist plus today's extra fields, unjoined page scripts and the app's current version. There are no Electron frameworks, Node runtime or npm modules. Existing local signing credentials are used if available. Ad hoc signatures cannot preserve permissions across updates.
- On a real Mac open Receive with an old peer and a current peer. Check all four bar edges, disabled buttons, Close, pin, full screen, movement between Retina and standard displays, and two viewers sharing a display. Drop two files inside and beside a letterboxed picture. Try a 30 fps source on a 120 Hz display, toggle generation and disconnect mid-stream. Check motion, latency and pressed keys on blur.
- Test a Developer ID build with the existing profiles on a Mac with a backed-up MacShare profile. Verify permission retention after update, the Share menu, macshare URLs, Bluetooth, virtual camera installation, cable input and camera capture. None of these physical-device or signed-upgrade checks was performed here.

## Needs from the engine side

- Resolved upstream in `e33a9290` and merged here. The dangling reference in app.cpp and the unused diagnostics in apphud.cpp stopped the earlier package build.
- Done: the Mac's waiting strings, its two permanent separators, styling and timing.
- Done: a pen over the picture (view.mm `pen`), with the signs Electron's Chromium gives a page: a tilt up is negative. Checked with made-up events only (test/view-mac.mm), not with a tablet or Sidecar.
- native/shell/mac/main.mm:146–163 and :188 default to Node and the resource root. The package supplies --engine and --app in a linked entry point. Native bundle detection here would allow using the unmodified shell binary directly.

## Unclaimed Mac work after the engine handoff

- **File shortcuts, partial.** The Mac now asks Swift for `fileSource.front` instead of asking for Windows' `frontFolder`. It uses the Finder folder script from mac/fclip.js, with a Desktop fallback, and writes file URLs to NSPasteboard for the existing Command–V path. The Linux sanitizer run of test/fclip.js matched all 12,192 steps in 150 conversations (seed 0). This exercises simulated hooks. test/files-mac.mm checks the actual pasteboard on CI. Neither a real shortcut nor Finder Automation was verified here. Copy still uses copied URLs and lacks Finder selection lookup. Flick still needs mac/drop.js destination handling and a second foreground check before pasting.
- **Dragging into the Mac, open.** A Finder drop into the viewer is separate from dragging across the edge from another machine. Port mac/dragin.js and check folder, desktop and cancellation on two machines.
- **File transport, open.** Check the FileBox sender and receiver selection against mac/filesend.js and mac/drop.js. Wire the Mac paths and test send, receive, resume and cancellation with an older peer and mesh.
- **Other helper requests, open for audit.** ReZume already uses Mac foreground and icon queries in front.cpp. The clipboard frontActivity call is Windows-only. Check the separate app-window icon, foreground, pen and touch paths against Swift on a Mac before claiming parity.

On a Mac, copy two files including a Unicode name, try the file paste shortcut with a Finder folder open, then with no Finder window, then in a mail draft. Check the destination, both attachment names and the result with Automation denied.

[Run 53079092454](https://github.com/InukaAsith/TwinDesk/actions/runs/53079092454) passed the Intel viewer tests, soundreal, window-test and all three tdloop modes. Reviewed all 16 Intel images at 1× and 2× in light and dark. Both viewers show Extend and Mirror for the primary stream and hide them while waiting. The native toolbar is darker with squarer corners and the waiting toolbar lacks the end separators. The Mac package built, passed strict signature and entitlement checks, the pasteboard test and all 150 file shortcut comparisons. The screenshot reader failed to compile before launch. The follow-up reads the PNG as Data.

[Run 53081613433](https://github.com/InukaAsith/TwinDesk/actions/runs/53081613433) passed the complete Intel job and Apple silicon viewer and reference capture. Reviewed the 16 Apple silicon images too, with the same toolbar differences. The package test compiled, then the relocated app exited because the engine could not find page-state.json. The build now copies it and the test compares its contents before launch.

[Run 53086762959](https://github.com/InukaAsith/TwinDesk/actions/runs/53086762959) passed the Apple silicon viewer job. The relocated app opened with a new profile, drew the welcome window (reviewed window.png), started its engine and helpers and quit without leftovers. The strict log check failed on `[discovery] send to 255.255.255.255 failed: EHOSTUNREACH`. Check Local Network permission and discovery on a real LAN. The test now reports the runner route and an independent UDP probe on this failure and still fails. The engine owner should review native/engine/discovery.cpp if only the packaged app fails.

## Latest verified build

After merging native-mac through `4ed7467c`, [run 53088617612](https://github.com/InukaAsith/TwinDesk/actions/runs/53088617612) on `65d6a59c` passed the complete [Apple silicon](https://github.com/InukaAsith/TwinDesk/actions/runs/53088617612/job/164394862016) and [Intel](https://github.com/InukaAsith/TwinDesk/actions/runs/53088617612/job/164394862251) viewer jobs for all seven items above. The [package job](https://github.com/InukaAsith/TwinDesk/actions/runs/53088617612/job/164394861857) passed build, signing verification, relocation, startup, drawing, shutdown, pasteboard URL round trip and 150 shortcut comparisons. It remains red on the strict log check. Both TwinDesk and an independent UDP socket failed to broadcast to 255.255.255.255 on this runner (errno 65, no route to host). The cause of the network restriction is unconfirmed. Recheck on a Mac with Local Network access and a peer on the same subnet. No discovery code or log filter was changed.
- Put right: on a Mac without a hardware encoder the only picture of a still screen could stay in the encoder, so after a start nothing was seen until something moved (`share.mm` `encode`). Found by *Shared start to finish* on GitHub's Intel Mac, run 53138266534.
