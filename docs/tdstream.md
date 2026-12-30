# TdStream

TwinDesk's own protocol for screens, beside WebRTC. Status: the core (`native/tdstream`, Rust) and its
tests on a simulated network. No app uses it yet.

## Rules

- **Must be faster than TailRemote** on the same two devices, from capture to the shown picture. Until that
  is measured, nothing says it is.
- **A choice:** Share screen gets *TdStream* or *WebRTC*. Browsers always use WebRTC.
- **Older versions keep working:** TdStream is offered in the session (as the input lane is, `il`), and used only
  if both sides have it. It falls back to WebRTC if its packets don't get through.
- **Our own code.** TailRemote is AGPL: ideas and published measurements only, none of its code.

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
- No clock and no sockets in the core, so the tests run a minute of sharing in a moment.

`cargo run --release --example bench` in `native/tdstream` prints the measurements. They leave out capture,
encoding, decoding and drawing.

## Next

1. The Mac's sender: ScreenCaptureKit and VideoToolbox into TdStream, and a native viewer window.
2. The same measurement against WebRTC and TailRemote on the same Macs.
3. Windows, Linux, then the Android and iPhone viewers.
4. The cursor between computers (`tdfast`) onto the input lane.
