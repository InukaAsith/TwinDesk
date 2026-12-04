# Client-Initiated Connection Mode

## Architecture assessment

TwinDesk currently uses a TLS WebSocket control session for computer peers.

- [`mac/server.js`](../mac/server.js) owns the macOS
  HTTPS/WebSocket listener. It binds `0.0.0.0` on `P.PORT` (`47800`) and accepts
  authenticated sessions.
- [`mac/link.js`](../mac/link.js) is the existing
  outbound WebSocket client. It already implements certificate pinning, numeric
  pairing, token-based hello authentication, liveness, reconnect, and
  bidirectional message delivery for a macOS guest connecting to another
  computer.
- [`mac/peer.js`](../mac/peer.js) presents the
  server and outbound link as one session to feature code. This is the reusable
  seam for preserving mouse, keyboard, and session behavior without duplicating
  handlers.
- [`mac/pairing.js`](../mac/pairing.js) authenticates
  inbound computer and Android sessions on the macOS server. Its pairing state
  and storage are server-oriented.
- [`shared/protocol.js`](../shared/protocol.js)
  defines protocol version 1, the control message types, and the KVM messages.
  Mouse and keyboard messages can share the WSS session; the input lane is an
  optional additional UDP channel and must not be required by the new mode.
- [`android/app/src/main/java/com/twindesk/android/PeerServer.kt`](../android/app/src/main/java/com/twindesk/android/PeerServer.kt)
  provides an Android TLS/WebSocket server on `47806` (or an ephemeral port)
  for phone-to-phone sessions.
- [`android/app/src/main/java/com/twindesk/android/Peer.kt`](../android/app/src/main/java/com/twindesk/android/Peer.kt)
  uses that endpoint for the Android peer protocol (`peer.*`, clipboard,
  screen, files, and related phone features). Its host-side dispatch currently
  does not implement the computer KVM message family.
- [`android/app/src/main/java/com/twindesk/android/Link.kt`](../android/app/src/main/java/com/twindesk/android/Link.kt)
  is the Android outbound client for the current computer-hosted protocol.
- [`mac/connect-plan.js`](../mac/connect-plan.js)
  deliberately routes discovered Android devices to the existing phone bridge
  rather than to the computer-peer link.
- [`mac/discovery.js`](../mac/discovery.js) now
  preserves Android's explicitly advertised `phost` endpoint as `peerPort`
  while leaving the legacy `port` unchanged. This is discovery plumbing only;
  it does not select or open the new connection mode.

## Current connection flows

1. **Computer peer:** discovery advertises a computer's WSS port; the guest
   dials with `mac/link.js` (or the platform equivalent), pairs, then sends
   `hello`. The host accepts the socket in `mac/server.js`.
2. **Current Android integration:** Android `Link.kt` dials the macOS listener.
   The Mac remains the TLS/WebSocket host and authenticates Android in
   `mac/pairing.js`.
3. **Android peer mode:** Android `Peer.kt` can host or dial another Android
   device using `PeerServer.kt` and its own pairing/token records. This endpoint
   is not currently a Mac KVM endpoint.
4. **Control events:** KVM messages are dispatched through `Peer` and consumed by
   [`mac/kvm.js`](../mac/kvm.js). The optional
   `shared/inputlane.js` path is an optimization, not a safe dependency for a
   Mac-without-inbound-listener mode.

## Compatibility risks

- Reusing the Android peer endpoint without an explicit role/capability
  negotiation would mix the phone-to-phone protocol with the computer KVM
  protocol.
- Reusing the Mac `Link` unchanged would assume a computer peer's pairing
  response and welcome fields, while Android `Peer.kt` stores peer tokens and
  sends `peer.key`/`peer.info` messages.
- KVM input must remain on the persistent WebSocket in the first version.
  Starting `shared/inputlane.js` for this mode would create an additional
  network dependency and could reintroduce a listener-direction requirement.
- Fast files, clipboard, screen, and other phone-peer features should not be
  enabled implicitly. The initial mode should advertise and enforce only the
  reviewed control capabilities.

## Smallest viable implementation

The first implementation slice is endpoint capability advertisement:

1. Preserve Android's existing `ap`/`phost` beacon fields and expose the
   validated endpoint to macOS as `peerPort`.
2. Keep the legacy Android `port` and phone-bridge behavior unchanged.
3. Cover the distinction with
   [`mac/test/discovery-peer.test.js`](../mac/test/discovery-peer.test.js).

The remaining feature should be implemented in stages:

1. Add an explicit connection role/capability for a computer-initiated Android
   session, without changing the default legacy path.
2. Extend the Android peer host protocol with a narrowly scoped computer peer
   role. Reuse its TLS certificate pinning, numeric pairing, and stored token
   authentication, but validate the peer OS and capability set before accepting
   control messages.
3. Add a macOS outbound Android peer link that uses the existing WebSocket
   lifecycle and exposes the same session events consumed by `mac/peer.js`.
4. Route only KVM/session lifecycle messages through that link initially.
   Keep clipboard, files, screen, input-lane UDP, and automatic alternate
   transports disabled until separately reviewed.
5. Add manual endpoint configuration first. Discovery can later advertise the
   Android endpoint and supported capability, but discovery must remain
   optional.

This keeps the existing macOS listener and Android `Link.kt` behavior intact.
It also makes the security boundary explicit: the new path is an authorized
outbound connection to a paired Android endpoint, not a firewall workaround.

## Transport-only proof of concept (SPEC2 section 4)

Finding: Android's `PeerServer` (port 47806, enabled by "Connect with Android")
already speaks the same `pair.*` / `hello` / `welcome` / `ping` protocol that
`mac/link.js` uses as a guest. The only thing that stops a Mac dialing it is the
Mac-only check in `Link._onNonce`. So the PoC needs no Android change and no new
transport.

[`mac/tools/outbound-poc.js`](../mac/tools/outbound-poc.js)
opens no listener, sends no input, clipboard, or file messages, and:

1. dials `wss://<host>:<port>` (default 47806) from the Mac;
2. pairs with the numeric code check (you confirm), or reuses `--id/--token/--fp`;
3. exchanges pings/pongs in both directions for `--seconds` (default 60);
4. closes with `bye` and reports sent/received counts and RTT, or the exact
   error (`ECONNREFUSED`, `bad_token`, `version_mismatch`, `identity_changed`,
   `hello_timeout`, `timeout`).

Run on the restricted Mac, with Android "Connect with Android" on (its screen
shows the address):

```sh
node mac/tools/outbound-poc.js <android-ip> 47806 --seconds 60
```

Automated coverage against a fake hosting endpoint:
[`mac/test/outbound-poc.test.js`](../mac/test/outbound-poc.test.js)
(pairing, bidirectional pings, clean close, stored-token reconnect, bad token,
pinned-fingerprint mismatch, declined code, version mismatch, refused).

Root cause of the earlier `ECONNREFUSED` on 47806: the Android peer host only
listened for a phone-to-phone session (`Peer.hosting()`), and nothing in the UI
could enable `peer.host`. The Connect page now has "Let computers connect" under
"Connect with Android", which shows the real `ip:port` of the bound socket, and
`PeerServer` logs the listener lifecycle under the `ReversePoC` tag.

### Result on the managed Mac (2026-12-04)

Mac to Galaxy Tab S11 at 192.168.1.107:47806, pairing then session:

```text
connected to 192.168.1.107:47806
paired (numeric code confirmed on both screens)
welcome received; exchanging pings for 60s
PoC OK: 60.1s, sent 120, received 122, pongs 59, avg rtt 68ms
```

- The managed Mac initiated the TCP/TLS/WebSocket connection; no listener on the Mac.
- Pairing, token auth and certificate pinning (stored token, fingerprint) worked.
- Both directions carried traffic on one socket for 60 s (59 round trips, ~1 per second).
- A second run reconnected with the stored token and no pairing prompt.
- Not recorded: a separate `nc -vz` result and the Android `ReversePoC` log.

Outbound Mac to Android is therefore permitted in that environment, and the
client-initiated architecture is viable. Production work (mode setting, Mac-only
check in `Link._onNonce`, Android handling of mouse/keyboard) comes next.
