# TwinDesk protocols: tdv1 and tdv2, fx and fx2

TwinDesk 2.5 has a new input protocol (**tdv2**) and a new file protocol (**fx2**). Both are
negotiated per session and fall back to the old ones by themselves. An older app, a Bluetooth link,
or a network that blocks UDP keeps working exactly as before.

| | Old | New in 2.5 |
|---|---|---|
| Mouse moves | **tdv1**: deltas (`k.mm`) on the TLS session (WSS over TCP) | **tdv2**: running totals on an encrypted UDP lane |
| Clicks, keys, wheel, gestures | On the session | On the lane **and** the session, numbered, applied once in order |
| Where it runs | Node, in the Electron app | `tdfast` (Rust) inside the native helper; Node's lane as a fallback |
| Files | **fx**: one HTTPS stream on the session's port, or `file.chunk` on the session | **fx2**: its own process and HTTPS server, parallel ranges, hashed while streaming |
| Chosen by | Always available | hello and welcome (`il`, `fx2`); General › Advanced › Input protocol |

## The session (unchanged)

Every link between two devices is one TLS session (WSS) on TCP **47800**, pinned to the paired
device's certificate, whether it runs on the network, through a phone's USB cable (adb) or through
Bluetooth LE. Discovery uses UDP **47801**. Control messages are JSON (`shared/protocol.js`). The
guest sends **hello**, and the host answers with **welcome**. New capabilities are added as fields in
those two messages, so an app that doesn't know a field ignores it.

### Ports of your own (#922)

General › Advanced › **TCP port**, **UDP port** and **Everything through one port**. All off by default: with nothing
set, TwinDesk uses the ports above and nothing here runs. They are read at the start, so a change needs a restart
(`shared/ports.js`).

- **TCP port:** where other devices connect to this computer. Its discovery beacon says which, so devices nearby
  find it; by address, type `address:port`. A few numbers aren't allowed, such as 5060 and 6000, as Chromium
  connects to none of them.
- **UDP port:** for finding devices, *beside* the standard one, which stays open for older apps and phones.
- **Everything through one port:** turned on on the computer the others connect to, for a network that lets one TCP
  port in. The input lane and fx2 aren't offered, so input and files use the session's port, and WebRTC (screens,
  sound, camera) goes through a relay on that same port (`shared/oneport.js`, `shared/turn.js`): a connection's
  first byte tells TLS from the relay. **welcome** carries the relay's name and password (`one`), to paired devices
  only, and the relay reaches this computer and nothing else. The picture stays encrypted end to end. It's a
  little slower than UDP. A guest needs a TwinDesk that knows `one`; a phone gets the relay with each screen or
  sound offer, as on the USB cable. An iPhone's own camera and Android TV's camera view don't use it yet.

### Quiet links (#143)

Each side pings every **PING_MS** (1 s) and closes the socket after **TIMEOUT_MS** (8 s) of silence.
A session that nothing uses goes quiet, so a phone's radio and CPU (and a laptop's) can
sleep (`shared/quiet.js`, `Link.kt`, `Link.swift`):

- Each side sends **`idle {on}`** whenever its own side changes. A socket is quiet only while both
  sides have said `on: true`. An older app never says it (and ignores it), so it keeps the 1 s pings.
- A side is busy while input is shared either way (the KVM silence watch runs on pings), file bytes
  move, a screen or the Remote is in use, the phone app is on screen, within 15 s of a session
  starting or of waking (sleep, unlock, screen on), or with **General › Connections › Prioritize
  performance over battery life** on. In multi-device mode only the input partner's link counts as
  busy. Clipboard, notifications and status messages don't make a side busy.
- Quiet: one ping every **5 min** (a computer that restarted can't leave a dead session up), closed
  after **11 min** of silence. A message sent while quiet is followed by one ping (a **probe**). With
  no answer within 8 s the socket closes, and the session comes back as after any drop.
- Leaving quiet, the 8 s limit counts from then. Bluetooth sockets never go quiet.
- The input lane (tdv2) between computers keeps its own 1 s idle ping.

## Input

### tdv1: everything on the session

The driving side sums pointer deltas and sends `k.mm {dx, dy}` on the session. It holds moves
back (still summed) while 64 KB wait on the socket. Clicks and keys (`k.md`, `k.mu`, `k.wh`, `k.kd`,
`k.ku`, `k.ge`) go on the same stream.

Mac one-to-one input can optionally require a held modifier at an edge. A compatible driver says
`crossingModifierV1: true` and the physical modifier bits in `crossingFlags` on `kvm.take`; a
compatible receiver echoes the capability on `kvm.accept`. After that the driver sends `k.mod`
with `flags` whenever the physical modifiers change. Bits 0–3 represent Command, Control, Option
and Shift. These messages are ordered and fenced with pointer movement on tdv2, and do not inject
key events. If the driver does not advertise the capability, the receiver leaves the return edge
ungated so older peers cannot trap the pointer.

That's simple and reliable, but TCP delivers bytes strictly in order. On Wi-Fi:

- **Head-of-line blocking.** One lost packet holds back every move behind it until it's resent,
  so the pointer stalls for 20–300 ms when the air gets busy.
- **Shared stream.** A move waits behind a file chunk or a clipboard picture on the same socket.
- **Garbage collection.** Each move becomes JSON in the helper, gets parsed by Node and is then
  garbage-collected. A GC pause or a busy event loop shows up in the pointer.

tdv1 is still used with an older app, over Bluetooth, when UDP can't get through, and when you pick
**TCP (tdv1)** in General › Advanced › Input protocol.

### tdv2: the input lane

Moves go on a separate encrypted UDP socket next to the session, called the **lane**, with no
retransmission layer. Each move carries the **running total** since the pointer crossed over, so a
lost packet costs nothing: the next one carries everything. Clicks and keys keep TCP's guarantee by
going both ways at once.

#### Negotiation (capability `il`)

1. **Guest:** on an IP transport, it binds a UDP socket and adds `il: {v: 1, port}` to hello.
2. **Host:** if `il.v === 1`, it binds its own socket, makes a 32-byte random key and answers with
   `il: {v: 1, port, key}` in welcome (the key is 64 hex characters). It reaches the guest at the
   session's remote address on the guest's port.
3. **Both sides** start pinging. The lane is **up** when the first PONG comes back.
4. **No `il` in welcome** means the guest closes its lane. Input stays on the session.

**The crossing on the lane** (`"cross": 1` in both `il`s; the native engine only): every `kvm.*` message of the session has a number, `cs`, from 1
for each side and session. One without `drag` goes on the lane too, in an events packet with es 0. The receiver takes one from the lane only if
it's the very next number, and from the session any it hasn't had, so each counts once and in order. Without `cross` on both sides there's no
`cs`, and they go on the session alone.

The lane ends with the session, and a resumed session negotiates a new one. Wi-Fi Direct and hotspot
links are allowed. If the lane can't get through there, it never comes up.

#### Wire format (little-endian)

```
0..2  'T' 'L'
2     version = 1
3     type
4..12 seq, u64, per sender, from 1
12..  AES-256-GCM(body)
end   16-byte tag

AAD   = bytes 0..12
nonce = 00000000 ‖ seq (8 bytes)
keys  = HKDF-SHA256(key, empty salt, "twindesk-il-v1 host" | "twindesk-il-v1 guest", 32 bytes)
        Each side seals with its own role's key and opens with the peer's.

1 PING    u64 t_us
2 PONG    u64 t_us (echoed)
3 MOVE    u32 route, u32 mn, u32 es, f64 cx, f64 cy      56 bytes on the wire
4 EVENTS  u8 n, then n × {u32 es, u16 len, JSON}         the last ≤ 4 events, for redundancy
5 PAD     u32 n, then a controller state's 12 bytes      shared controller (shared/pad-share.js), newest n wins
                                                      … or 28, with a DualShock's gyro and touchpad (a phone's only)
```

- `route` names the crossing, and it's reset each time the pointer moves to the other side.
- `mn` is the move number, and the receiver applies a MOVE only if its `mn` is newer.
- `cx` and `cy` are the running totals. The receiver injects the difference from what it last applied.
- `es` is the number of the last event sent before this move.

Packets are at most 1200 bytes. `shared/inputlane.js` is the reference implementation. Its golden
vectors are in `shared/test/inputlane-vectors.json`, and `core/tdfast` is tested against them.

#### The guarantees

- **Exact under loss.** Totals instead of deltas: the pointer always ends where it should, with
  nothing to resend.
- **Moves aren't sent more often than one per 2 ms**, and the first one goes at once. After the last
  move, the latest MOVE is sent again at +8 ms and +24 ms. While you drive, each ping also carries
  it for 3 s.
- **Events exactly once, in order.** Every click, key, wheel and gesture gets an event number `es`
  and a **fence** (the `route`, `mn` and totals of the moves before it). It goes on the lane and on
  the session. The receiver applies whichever copy comes first, drops the duplicate, and holds back
  any gap until it's filled. The session copy always comes.
- **Lanes of their own (`ka`), from the C++ engine.** A key or a scroll may carry `ka`, the number of the last key or click before it on
  this crossing: it waits for that one only, so a lost scroll holds up neither keys nor the scrolls after it. Clicks, gestures, and
  Shift, Ctrl, Alt, Meta, Fn and Caps Lock carry none and wait for everything before them. A MOVE then names the last click instead of the
  last event, so keys and scrolls never hold the pointer up. An app that doesn't know `ka` ignores it and keeps the strict order.
- **A click never overtakes a move, and a move never overtakes a click.** A MOVE whose `es` is newer
  than the last event applied waits for that event. An event first applies its fence, so the click
  lands exactly where the pointer was.
- **Security.** Any packet that fails authentication is dropped. A 64-packet sliding window rejects
  replays. The keys come from the session, which is already pinned to the paired device.
- **Roaming.** The peer's address is the source of the last authenticated packet, so the lane
  follows a switch between Wi-Fi and a cable.
- **Liveness.** Pings go every 100 ms until the lane is up, then every 250 ms while driving or driven
  and every 1 s otherwise. After 3 intervals without a PONG the lane is **down**. Moves then go on
  the session as `k.mm` with `mn`, `mc: [cx, cy]` and `route`, so the totals still apply. Pinging
  continues, and the lane comes back up by itself.
- **Priority.** The socket is marked voice-class DSCP (`IP_TOS 0xB8`; a qWAVE voice flow on Windows,
  which ignores `IP_TOS`), so Wi-Fi's WMM voice queue sends input ahead of video and files. While
  you drive, Windows also turns on its Wi-Fi low-latency mode (`Wlan.cs`).

#### A phone's gamepad

While its gamepad page is open as a real controller, an Android phone asks for a lane for just that: `remote.lane {v: 1, port}` on the
session, answered with `remote.lane {v: 1, port, key}` by the C++ engine (`core/engine/appremote.cpp`). It's the same lane with only PING,
PONG and PAD used (`PadLane.kt`), apart from `il`, which the crossing would drive the phone on. Today's computers don't answer, and the
states go on the session alone. Never through a cable or Bluetooth: they carry no UDP.

- Each state is whole, goes at once, and again after 8 and 24 ms unless a newer one went. A button or a trigger never waits; the sticks go at
  most every 4 ms.
- Each goes on the session too, as `remote.pad` with the same number in `n` (sticks at most every 16 ms while the lane is up, the last
  always). The first copy counts and an older one never undoes a newer. A number 10000 or more below the newest is a phone that started again.
- A controller plugged into the phone or paired to it is read by the app as its events come, not by the page once a frame (`PadInput.kt`).
- It ends with the page (`remote.release`) or the session.

#### tdv3: as quick as the network, and even

Between two apps that both say `"v3": 1` in their `il` (the native engine; anything else gets tdv2 as above, and ignores the field). The
packets, keys, totals, fences and events stay tdv2's. Three types are added (`core/tdfast/src/{wire,play}.rs`):

```
6 MOVE3   a MOVE, then u64 made_us (the sender's clock), u8 copy     in place of MOVE
7 REPORT  f32 half, f32 most                                         from the driven side, every 100 ms while moves come
8 KEEP    nothing                                                    either side, in use, when nothing was sent for 40 ms
```

- **As often as the network carries.** `half` and `most` say how much later than the quickest one half, and nine in ten, of the last 96 moves
  came. Steady (`most` under 1.5 ms): up to one move per 0.45 ms, so a 1000 Hz mouse goes through as it is. Unsteady: one per 2 ms. Half of
  them over 8 ms late means they queue up on the way: fewer, down to one per 16 ms, until the queue is gone. Nothing is lost by it, as each
  move has the totals.
- **Even.** On a steady network a move is shown the moment it's there. On one that bunches them up, they're shown as far apart as they were
  made (`made_us`; only differences count, so the clocks needn't agree), later by what 98 of 100 moves need, and **never by more than 12 ms**.
  After a gap the pointer glides to where it should be in a few milliseconds. It never guesses ahead, so it never overshoots.
- **Exact.** A click, a scroll or a key first puts the pointer where it was made, whatever is still to be shown, and the pointer ends where the
  mouse did.
- **Lost packets.** The last move, and every click, key and scroll, are sent again after 2, 6, 16 and 40 ms (tdv2: 8 and 24).
- **Awake.** A Wi-Fi radio dozes off when it hears nothing, and then holds the next move back for up to 100 ms. KEEP prevents that while the
  pointer is over, until 30 s after the last move.

`cargo test --test smooth -- --nocapture` in `core/tdfast` plays tdv2 and tdv3 on made-up networks and prints both.
`core/engine/test/kvmlatency.sh` measures the whole way between two X displays on one computer, and the same for Barrier.

What it's measured against is a KVM switch: a good one that passes USB through adds under 1 ms to a move, and takes from 0.2 to 2 s to switch
(makers' and testers' figures, not ours). Here a move takes about 0.35 ms more than X alone, a click, scroll or key about 0.5, and a crossing
1 to 2 ms. The network comes on top of that. With every processor taken (`BUSY=8`) it stays so, if the system lets input go first
(`prio.rs`, the helpers' `urgent`): Windows and macOS do, Linux only for root or a user with `rtprio`.

#### Native: tdfast

`core/tdfast` is the lane in Rust, with a C ABI (`tdfast.h`):

- `td_bind`, `td_start`, `td_active`, `td_drive_reset`, `td_move`, `td_fence`, `td_send_event`,
  `td_driven`, `td_hold`, `td_fence_apply` and `td_close`.
- One thread with no async runtime. A 1 ms receive timeout drives the throttle, the tail resends
  and the pings.
- `td_move` runs on the input hook's thread and never blocks.
- **Nothing is allocated per move.**

| OS | Helper | How tdfast is used |
|---|---|---|
| macOS | Swift (`Lane.swift`) | Linked statically, arm64 and x86_64, built by `mac-helper/build.sh` |
| Linux | C (`lane.c`) | Linked statically, for X11 and the uinput backend |
| Windows | C# (`Lane.cs`) | `bin\<arch>\tdfast.dll`, x64 and arm64, built by `tdfast.cmd`. The helper runs with `GCLatencyMode.SustainedLowLatency` |

On the driving side, the event tap calls `td_move` and nothing goes to stdout or Node. On the driven
side, tdfast hands the helper the delta to inject, already deduplicated and in order with the events.
Node only starts the lane and handles the events.

Node probes the helper with `lane {op: bind}`. If that fails (an older helper, a build without cargo,
`TWINDESK_NO_TDFAST`), Node runs the same wire itself in `shared/inputlane.js`, which also allocates
nothing per move. The two implementations work with each other, so a native lane on one side and a
Node lane on the other is fine. Mesh uses the Node lane, one per device session.

#### Switches

- **General › Advanced › Input protocol:** **UDP (tdv2)**, the default, or **TCP (tdv1)**. It's read
  at startup, so a change applies after a restart.
- **`TWINDESK_NO_IL=1`** keeps input on the session, and **`TWINDESK_NO_TDFAST=1`** keeps the lane in Node.
- **`TWINDESK_LANE_LOSS=0.05`** drops that share of sent packets, for testing.

#### Tests

- `shared/test/inputlane.js`: seal and open, replay, MoveApply under loss and reordering, EventOrder, two live lanes and the golden vectors.
- `shared/test/inputlane-kvm.js`
- `shared/test/tdfast-interop.js`: JS ↔ Rust on real UDP with 30% loss, IPv4 and IPv6.
- `{windows,linux}/mesh/test/kvm-lane.test.js`
- `cargo test` in `core/tdfast`.

## Files

### Before 2.5: file.chunk and fx

`file.offer`, `accept`, `end`, `done` and `cancel` are control messages on the session.

- **file.chunk:** the bytes as base64 in 64 KB `file.chunk` messages on the session itself. This is
  always available, and it's what Bluetooth and links made by `shared/netlink.js` use.
- **fx:** with hello `{fx: 1}` and welcome `{fx: token}`, on the network or a cable, the bytes go as
  one plain HTTPS stream on the session's port. The guest PUTs what it sends and GETs what the host
  sends (after `file.pull`), pinning the host's certificate. The host checks the token.

Both ran in the app's main process, so a large copy competed with the window, the clipboard and
input for the same event loop. A file was one stream, and verifying it meant reading it again.

### fx2: the file engine

- **Its own process.** `shared/fx2.js` starts `shared/fx2-engine.js` in an Electron utility process
  ("TwinDesk Files"), or in the same process under plain node or with `TWINDESK_FX2_INPROC`. It has
  its own HTTPS server on a free port with the session's identity, and the guest pins it as it pins
  the session.
- **Negotiation:** hello `fx2: 1`, welcome `fx2: {port}`, and `file.pull {fx2: 1, size}`.
- **Requests:** `PUT|GET /twindesk/fx2/<id>?i=&off=&len=&total=`, with the fx token in `x-twindesk-fx`.
- **Ranges.** A file up to 8 MB goes as one range, and a bigger one as 4 parallel ranges. The receiver
  sizes the file up front and writes each range at its offset.
- **Verified while streaming.** Both sides hash each range with SHA-256 as it streams. `file.end`
  carries the sender's hashes (`{fx2: [hex]}`), and the engine compares them, so the file is never
  read twice.
- **Receivers** use one hook (target, adopt, fail) and never see fx2's bytes.
- **Small files.** Up to 16 at once, asynchronous writes with backpressure on every receiver.
- **How many at once** (the C++ engine and Android): 16 files under 1 MB or 4 of up to 8 MB, but never more than the link carried in
  the last second (4 MB at least), and one bigger one, which has its 4 ranges. More at once goes no faster on a slow link; it only fills
  the router's buffer, and the session, the pointer and the screen wait behind it.
- **Hardening.** A file stops at its offered size, a full disk fails cleanly, and a sender can't name
  a temporary file.
- **Fallback.** Anything wrong before the first byte went sends that file, and the rest of the
  session's, the fx way, then as `file.chunk`. `TWINDESK_NO_FX2=1` turns fx2 off.

Measured: 10,000 files of 10 KB went from a Windows PC to a Mac in 47.6 s.

Tests: `shared/test/fx2.js` (30 MB in 4 ranges), `shared/test/fastfile.js` and `shared/test/drop-async.js`.

### The phone and fx

From 2.5.2 the Android app says `fx: 1` in hello too, and moves file bytes the fx way: it PUTs what
it sends and GETs what the computer sends after `file.pull` (`Files.kt`, `Link.fx()`), pinning the
computer's certificate as the session does. Before, its bytes went as base64 `file.chunk`, a third
more on the wire. As with computers: on the network, a cable or a Wi-Fi Direct group / hotspot, never
Bluetooth; anything wrong before a byte went sends that file and the rest as `file.chunk`
(`file.pull {failed}` one way, a refused PUT the other). An older computer gives no token, so it still
gets `file.chunk`; an older phone never asks.

Then the phone says `fx2: 1` too (not on the cable: adb reverse carries only the session's port) and
does fx2 both ways (`Fx2.kt`): its ranges in parallel, each read or written at its offset, the range
hashes in `file.end`. A file it can't read at offsets (a stream, not a file) goes the fx way alone;
anything else wrong before a byte went: that file and the rest of the session go the fx way.

### The iPhone and iPad and fx2

The iPhone and iPad app says `fx: 1, fx2: 1` in hello and does fx2 both ways (`Fx2.swift`), with the
same fallbacks as the phone: anything wrong before a byte sends that file and the rest of the session
the fx way, then as `file.chunk`. That holds on the network, a Wi-Fi Direct group or a hotspot (its own
`172.20.10.x` or the computer's), and on the cable, where `Usb.swift` mirrors the files engine's port
from welcome too. Bluetooth keeps `file.chunk`. It used to keep `file.chunk` on groups and hotspots.

Files to an iPhone or iPad whose session is on Bluetooth wait for Wi-Fi (netlink.js `holdOut`): the
computer sends `net.need {why}`, and the app moves the session onto the network both are on with
`hello {resume}` (`Link.move`), at once when it's on screen, else once its notification is tapped and
TwinDesk opens. The held offer then goes on the moved session. Nothing in 5 minutes: it goes through
Bluetooth as `file.chunk`. Off screen or out of focus the app moves the session back onto its Bluetooth
pipe the same way (`hello {resume}` over the pipe), so neither move ends the session.

### Fast files on a link made for them

Wi-Fi Direct groups and hotspots made by netlink.js carry fx and fx2 as the network does (they used
to keep `file.chunk`). The link stays up while bytes move: each side touches netlink's `files` need on
its bytes (`FastFiles.active`, `Netlink.touch`), as `file.chunk` does.

### A direct link for big files

General › Direct Wi-Fi for big files, off by default (`net.filesDirect`, the C++ engine's only; a Windows PC and an Android phone). On the same
Wi-Fi every byte goes through the air twice, to the router and from it. With the switch on, big files go straight across
(`core/engine/fastlink.h`, `FastWifi.kt`), with one message, `net.fast`:

- computer `{on: true}`: at the session's start. The phone cuts files that can go on where they stopped into ranges of about 16 MB, so the
  rest of one on its way can move. Nothing else changes.
- computer `{ask: true}`: 200 MB or more were offered, either way, and bytes have moved for 3 s. The phone: `{can: true}`, or `{can: false,
  later: true}` (not now: 80 MB/s already, no Wi-Fi, a link made for something else), or `{can: false, error}`. No answer in 5 s: an older
  app.
- computer `{ssid, pass}`: it hosts Wi-Fi Direct's network beside its own Wi-Fi. The phone joins it beside its own, connects to the files
  engine's port at the group owner's address, and says `{ok: true}`. Ranges it begins from then on go there, with the same token and the
  same pinned certificate. The session stays where it is, so nothing waits for the link.
- `{off: true, error?}`: the computer's 20 s after the last byte, when the session moves (Bluetooth has netlink's own link) or the switch
  goes off; the phone's when it couldn't join, when a range failed there, or when 5 s of it, 10 s after the change, were under 90% of the speed
  before. That file goes on the usual way from its last whole segment. After a failure it isn't tried again in that session, nor by
  the phone with that computer until its app starts anew. Neither side swaps who hosts.

Linux and Mac computers don't host it: a phone can't join their access point beside its own Wi-Fi.

Tests: `core/engine/test/fastlink.cpp`, `FastWifiTest.kt`.

### The files engine on demand

The computers' files engine (`shared/fx2.js`) runs only when something may need it: a session, another
TwinDesk computer on the network, a socket coming in, a hello going out, or a job. It stops 30 s after
nothing does, never during a session. Its port goes in welcome, so a host whose engine isn't up yet
holds the welcome until it listens (a few tens of ms; up to 1.5 s, then without `fx2`).

### fxPlain: unencrypted file transfers

Files › Encrypt file transfers, on by default. Turned off, file bytes can go over plain HTTP:

- **Negotiation:** the guest's hello `fxPlain: 1` (a computer when its switch is off; the phone
  always, so its computer decides), the host's welcome `fxPlain: {port, fx2Port?, token}` only when
  the guest asked and the host's switch is off too. Either side without it: TLS as before.
- **Where:** `port` is the app's plain server for fx (`shared/fastfile.js`), `fx2Port` the files
  engine's (`shared/fx2-engine.js`). Same paths and requests as fx and fx2.
- **Token:** its own, random per session, sent in the encrypted welcome. The session's token never
  goes in the clear, and the plain servers take only the plain one.
- **What stays encrypted:** the session, and so `file.end`'s SHA-256s (fx2's per range). The
  receiver checks them, so a file can be read on the network but not changed unnoticed.
- **Never over the cable** on the phone: adb reverse carries only the session's port. The phone's
  plain requests use their own HTTP/1.1 client (`FxHttp.kt`), since the app's network policy refuses
  cleartext everywhere else.

### TwinDesk Drive

A synced folder with its own `drive.*` messages on the session. Its bytes go over HTTPS on the
host's session port, as fx's do: the guest GETs and PUTs on `/twindesk/drive/`, pinning the host's
certificate and showing the session's fx token. Never over Bluetooth. See [drive.md](drive.md).

### Waiting to send, Pause and the rest of a batch

Send files keeps what can't go now in an outbox (`shared/outbox.js` on the computers, `Files.Waiting`
on Android): files sent while no device is connected, a batch's rest after Pause, and the files a
dropped connection cut off. Only the paths are kept, never copies. Nothing polls: the outbox is
looked at when a device connects.

- **`file.cancel {id, pause: true}`:** the sender paused its batch. The receiver drops that file as
  for a cancel, ends the batch without `files.done` and remembers its folders.
- **`file.offer {…, cont}`:** a batch that carries on an earlier one. `cont` is the first batch's id.
  A receiver that remembers it puts the files into the same folders (no "Photos 2"), and a receiver
  that doesn't simply ignores it. Only files that didn't arrive (no `file.done ok`) are offered again.
  A file is sent from its start.

Both fields are optional: an older app ignores them, so no capability is needed.

### Resuming inside a file

A Send files file over 8 MB that stops half way (the connection drops, Pause, either app is closed)
goes on where it was. It works over fx2 only, between computers and with Android, both ways. Smaller
files are a single request and start over, as does everything sent by `fx`, by `file.chunk` (Bluetooth,
an older app) or with an iPhone, and every drag and paste: there, whole files are what's kept.

- **Negotiation, per file:** `file.offer {…, rs: {id, m}, q: 1}`. `id` is 32 hex digits, the same whenever
  the rest of that Send goes (SHA-256 of the first batch's id, a zero byte and `rel`); `m` is when the
  source was changed (ms). The answer is `file.accept {id, rs: {have: [[first, last]…]}}`: the segments
  that are there. `rs: {done: 1}`: it came whole already, nothing goes. An accept without `rs` (an older
  app) means the file goes as before; an older receiver ignores `rs`. A small file's offer has it too, only
  for that `done` (between computers, remembered while the app runs). No change to hello or welcome.
- **Segments:** 4 MB each, more for a file over 8 GB (at most 2048 of them, a whole number of MB). The
  requests carry `&seg=<size>`; `off` is a segment's start, `i` its number, `len` whole segments. A new
  file still goes as 4 long ranges, so it's as fast as before. Each segment has its own SHA-256, and
  `file.end {fx2}` carries them all. `file.pull` says `rs: 1`.
- **What's kept:** the part, under a name of its own (`….macshare-part`; on Android a pending entry only
  TwinDesk sees), and a record with the sender, the transfer, size, change time, final place and the hash
  of each segment in the file. A segment is noted once its bytes are written. The file gets its name only
  when every hash matched. After a restart both sides read and hash what was there again. A segment that
  doesn't match is the only one that comes again. Another size or change time: it starts over.
- **Cost:** the record is one short line per segment, added in the background without a disk sync, at most
  twice a second (once a second on Android). `partials.json` is written when a part is made or left, never as bytes go.
- **Cleaning:** 7 days, or sooner (the oldest first) when the disk is short for a file coming in. A file
  there's no room for is refused, `no_space`. Links and files that aren't ours are never opened or removed.
- **`file.cancel`** has more to say. `hold: true`: this file stops and is offered again in the same batch.
  `{pause: true, stop?, batch, root}`: the batch waits. `{skip: true, batch}`: that file isn't coming.
  `{end: true, batch, root}`: cancelled, so what's there of it is deleted. `root` is the first batch's id.
- **`file.done {ok: false, again: true}`:** the receiver kept what it has and asks for the rest. After four
  tries without getting further the sender gives up and the batch waits for Retry.

Code: `shared/fx2-engine.js` (segments), `shared/partials.js` (what a computer keeps),
`shared/recv-batches.js`, Android `Fx2.kt` and `FileParts.kt`. Tests: `shared/test/files-resume.js`.

### The queue

File Sharing › Transfers lists what is sent and received: on its way, waiting, paused, stopped, failed and
finished (`shared/transfers.js`; Android `Files.queue`). What is sent goes in the list's order
(`shared/outbox.js`), kept over a restart. A file moved in front of a big one on its way goes first; the big
one is held and goes on after.

- **`files.ctl {root, op}`**, receiver to sender: `pause`, `stop`, `resume` or `cancel` for a Send coming in.
  Only when its offers said `q: 1`; with an older sender the receiver has only Cancel.
- **Progress:** the list is redrawn at most twice a second, and only while files move and the window is on a
  screen. On Android it and the notification change at most once a second. Nothing runs when nothing moves.

### File size

`FILE_MAX_BYTES` is 16 TiB (it was 4 GiB, #143). Offers above an older app's 4 GiB are refused there
with `too_big`, as before.

## The sound lane

One device's sound on another, between computers and between a computer and an Android phone, both ways: `core/screen/soundlane.h`.
It's TdStream's sound alone: encrypted UDP, 5 ms of Opus in a packet (48 kHz, stereo, no look-ahead), and each packet also carries the two
before it, so that a lost one costs no wait. The bitrate follows the line (256, 160 or 96 kbit/s), and so does how long the one that plays
waits. Both keep to the best way between them, as the screen does.

1. The one that sends opens a UDP socket and makes a key of its own for it. It says `lane {port, key, ms}` in its `audio.offer`, next to the
   usual `sdp`; a phone, which offers no WebRTC of its sound, in `phone.sound.lane {port, key, ms}`.
2. The one that plays joins it at the session's address, and says where it is: `audio.ice {lane: {port}}`, or `phone.sound.lane {port}`.
3. Once it hears the other (also while nothing plays) it says `audio.answer {lane: true}`, and there is no WebRTC. After 1.2 s without it
   takes the `sdp` as before. A phone sends over the session (`phone.sound`, 40 ms in a message) until it's heard, and again when it isn't for 3 s.
4. Quiet for 3 s (it slept, or is on another network now): the computer that sends makes a new offer.

A phone's screen or sound through adb by its own TwinDesk (`PhoneServer.kt`) has the lane beside adb's connection: it prints `SOUND <port> <ms>`,
and the key is the SHA-256 of `twindesk phone sound ` and the session's key in hex. The connection goes on carrying the sound: the phone window
is silent while the lane is heard, plays it when it isn't, and records from it. Simulated 5 GHz Wi-Fi beside a 20 Mb/s picture: 22 ms from the
phone's capture to the speaker's queue instead of 49; on a line that loses 1.5 % and more in a row 27 instead of 135.

Not over Bluetooth, the USB cable or one port, which carry no UDP. An older device knows no `lane`, and it's WebRTC or the session with it.

## The phone's state

`near.want`, `near.key`, `near.state`, `near.lock` and `contacts.dump`: [phone-state.md](phone-state.md).

## A phone's terminal

The computer's own shell on a phone's Terminal page (`core/engine/phoneterm.h`, `Term.kt`, `Term.swift`, `term.html`),
over the session: no SSH server, key or password. The person at the computer allows each phone once.

Computer to phone:

- `term.can {on, allowed, name, ssh: {user, port}?}` after the welcome and when it changes. `on`: the Terminal module;
  `ssh`: an SSH server runs there, for another terminal app. A computer that never sends it has no terminal for phones,
  and the page isn't shown.
- `term.wait {id}`: the person there is being asked.
- `term.opened {id, back}`: it runs. `back`: one this phone had before; what was drawn last (128 KB) follows.
- `term.out {id, d}`: what it draws, base64, at most 24 KB each.
- `term.end {id, why, text?}`: `not_allowed`, `many` (6 at most), `failed` (`text` says why), `off`, `done` or empty.

Phone to computer:

- `term.open {id, cols, rows}`: a new one, or, with an `id` it had, that one again.
- `term.in {id, d}`: typed, base64. `term.size {id, cols, rows}`. `term.close {id}`.
- `term.allow {on}`: the phone's own switch. On: the person there is asked once; off: it may no longer. `term.can` answers.
- `term.ack {id, n}`: so many bytes of `term.out` were taken. With 256 KB on the way the program waits.

A phone that goes away keeps its shells for 10 minutes.

## Compatibility

| This app ↔ other side | Input | Files |
|---|---|---|
| 2.5 ↔ 2.5, network or cable | tdv2 (native where the helper has tdfast) | fx2 |
| 2.5 ↔ 2.5, Wi-Fi Direct or hotspot | tdv2 if UDP gets through, else tdv1 | fx2 |
| 2.5 ↔ 2.5, Bluetooth | tdv1 | file.chunk (moves to Wi-Fi Direct when it's big) |
| 2.5 ↔ 2.4 or older | tdv1 | fx or file.chunk |
| Computer ↔ Android, network, Wi-Fi Direct or hotspot (both up to date) | tdv1 (no lane on Android yet) | fx2 (fxPlain when the computer allows it) |
| Computer ↔ Android, cable | tdv1 | fx |
| Computer ↔ Android 2.5.2+ (older) | tdv1 | fx on the network or a cable, else file.chunk |
| Computer ↔ Android, Bluetooth, or an older side | tdv1 | file.chunk |
| Computer ↔ iPhone or iPad, network, cable, Wi-Fi Direct or hotspot | tdv1 | fx2, else fx, else file.chunk |
| Computer ↔ iPhone or iPad, Bluetooth | tdv1 | file.chunk |
