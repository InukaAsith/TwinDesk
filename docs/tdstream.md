# TdStream

TwinDesk's own protocol for screens, beside WebRTC. Status: the core (`core/tdstream`, Rust) and its
tests on a simulated network, and the C++ engine sharing a screen with it (`core/engine/screens.cpp`). The app people
have doesn't use it yet.

## Rules

- **Must be the fastest** on the same two devices, from capture to the shown picture. Until that is measured,
  nothing says it is. The intro's page (`shared/ui-welcome.js`) calls it the fastest all the same, the maintainer's choice, with
  the 16 ms below and how many times less that is than the best of the other one there, which it doesn't name.
  So does the README, which names it and links to [benchmarks.md](benchmarks.md): what was measured, and that it was on a test bench.
- **Its sign**, a play button over "Powered by", stands only where TdStream carries the picture: `UI.tdMark` in the app's pages, `sign` in
  `native/screen/overlay.cpp`, `#by` in `phoneview.html` and the phones' `viewer.html`.
- **A choice:** Share screen gets *TdStream* or *WebRTC*. Browsers always use WebRTC.
- **Older versions keep working:** TdStream is offered in the session (as the input lane is, `il`), and used only
  if both sides have it. It falls back to WebRTC if its packets don't get through.
- **Our own code.** Nothing copied from other projects.

## How

One UDP socket, each lane with its own AES-256-GCM keys and packet numbers:

| Lane | Direction | A lost packet |
|---|---|---|
| Picture | sharer to viewer | rebuilt from repair packets (Reed-Solomon), else asked for once, else the next frame is drawn on top of the last one shown |
| Report | viewer to sharer | the next one repeats it |
| Input: pointer, scrolling, clicks, keys, cursor shape | both | totals heal by themselves; clicks and keys go three times, count once, in order |
| Sound | sharer to viewer | each packet carries the two before it |

- Pictures never queue. The encoder is asked for a frame when the line is free, at the size it carries now.
- A queue building up in the network lowers the rate at once. Lost packets alone don't: they get more repairs.
- When a packet came is what the system says, not when the app got round to reading it (`came.rs`; Windows doesn't say). A viewer held up for
  60 ms four times a second, nothing lost: 30 Mb/s stay 30, and were 1 before. What isn't read yet isn't missing, and after a silence what was
  asked for gets a moment to come before the picture starts over.
- Repairs are counted for a spell of losses one packet longer than usual, and a picture's missing end is asked for after the longest
  quiet such a line has between packets (1.5 to 5 ms): a picture that waits for a round trip is the one that's seen to stutter.
- Without a graphics card, Linux's viewer turns the picture into colours right in the window's shared memory (`screen/linux/shmwindow.h`).
  1080p60 on a simulated 5 GHz line, two processes on one four-core computer without a graphics card, painted to seen: 16 ms, and 21 to 24 ms
  for the slowest 5 % (32 and 42 to 52 before; Moonlight with Sunshine there 34 to 46, and 41 to 53).
- What a computer tells a phone whose screen it shows (fingers, keys) goes two ways at once: on the connection as ever, and as messages
  on the picture's TdStream, both numbered; the phone does each once and in order, whichever way brings it first (`PhoneLine` in
  `engine/phoneinput.h`, `InOrder.kt`). So the line may end at any moment without a finger held down, and an older side takes only the
  connection's. A finger at 120 Hz beside a 20 Mb/s picture, simulated Wi-Fi that loses 1.5 % and more in a row: 3 ms, the slowest 1 % 7 ms
  (162 to 176 on the connection alone).
- A phone's screen and apps at 30, 60 or 120 a second (Mirroring › Frame rate, `phone.fps`). `EncodePace.kt` decides which pictures go into
  the phone's encoder: the rate asked for, and never more than two or three inside at once, so an encoder that can't keep up gets the
  newest picture and not a queue. An app's own display says it has that many Hz (Android 14), or its apps draw 60.
- Sound without a picture, and a phone's: the sound lane in [protocol.md](protocol.md).
- No clock and no sockets in the core, so the tests run a minute of sharing in a moment.

`cargo run --release --example bench` in `core/tdstream` prints the measurements. They leave out capture,
encoding, decoding and drawing.

## In a session

`hello` and `welcome` say `tds: 1` where a side has it. When sharing starts (`screen.policy`, `screen.ctl`, as always):

| Message | Direction | |
|---|---|---|
| `tds.offer {session, port, key, width, height, audio?}` | sharer to viewer | its UDP port; `key`: 32 random bytes as hex, new each time |
| `tds.answer {session, port}` | viewer to sharer | the viewer's port. Both send to the other, so it's enough if one side's firewall lets the other in |
| `tds.stop {session}` | sharer to viewer | |
| `tds.leave {session, why?}` | viewer to sharer | the line didn't come up in 6 s, was silent for 5 s, or the window closed |

A viewer that wants WebRTC (Receive screen › Stream) says `webrtc: true` in its `screen.policy`, and answers a `tds.offer` that comes all
the same with `tds.leave {why: 'webrtc'}`. On the sharer it's `pcScreen.webrtc` (Share screen › Stream). `screen.field {n}` from a viewer after
a tap asks whether a text field of the sharer has the keys; `screen.field {n, text}` is the answer, and there may be none.

The address is the session's own, never one from a message.

## Next

1. The Mac's sender: ScreenCaptureKit and VideoToolbox into TdStream, and a native viewer window.
2. The same measurement against WebRTC and other remote desktops on the same Macs.
3. Windows, Linux, then the Android and iPhone viewers.
4. The cursor between computers (`tdfast`) onto the input lane.
