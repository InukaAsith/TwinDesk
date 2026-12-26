# Phone hop

Reach the computer from a phone that is on **another phone's Wi-Fi**, through the phone on the computer's USB cable:

```
computer ──USB cable (USB tethering)── phone A ──Wi-Fi── phone B (TwinDesk)
```

A USB Wi-Fi adapter reaches about 10 m. Phone to phone Wi-Fi reaches further, and phone A can stay by the computer on its cable.

## Why it doesn't connect without it

Phone B finds the computer by its UDP beacons, and then connects to it. Phone A puts the computer on a network of its own, behind its tethering, and beacons stay on one network. So phone B never sees the computer, and it couldn't connect to it anyway: phone A takes no connections for the computer.

## What the hop does

`hop/twindesk-hop.js` runs on the computer. It starts a small helper on phone A over adb, run as adb's shell user with `app_process` the way scrcpy is. Nothing is installed on phone A, and it doesn't need root. On phone A's Wi-Fi, the helper:

- sends the computer's beacon, so phone B sees the computer at phone A's address;
- answers phone B's probes with it, when TwinDesk isn't running on phone A too (beacons alone are enough);
- listens on the computer's TCP ports, with the same numbers, and forwards each connection to the computer.

Phone B then connects as on any network: the same pairing, TLS with the computer's pinned certificate, and every feature. Phone A only copies bytes it can't read. Only connections that arrive on phone A's Wi-Fi are forwarded, never ones from mobile data.

The computer's address on the cable comes from USB tethering. Without tethering (USB debugging only), the hop goes through `adb reverse` instead.

Screen sharing uses WebRTC. Through the hop, the two ends can't reach each other directly: phone B only sees phone A, and Android's WebView hides its own addresses behind mDNS names. So while the hop runs, the launcher writes `phone-hop.json` into TwinDesk's settings folder, naming the phone A address the session comes from. When TwinDesk sees a session from that address, it sends the session's WebRTC through its own TURN relay over TCP, the same relay it uses for phones on the cable. The launcher forwards that relay's port (47802) through phone A too. The file expires 15 seconds after the launcher stops updating it, so nothing changes when the hop isn't running.

## Run it

You need USB debugging on phone A (allowed for this computer), adb, Node 16 or later, and TwinDesk running on the computer.

1. Build the helper once. This needs a JDK and the Android SDK:

   ```
   ANDROID_HOME=~/Android/Sdk hop/build.sh
   ```

2. Connect phone A with the cable. Turn on USB tethering, and put phone A on phone B's hotspot (or the other way round).
3. Start the hop:

   ```
   node hop/twindesk-hop.js
   ```

   It waits for one phone on a USB cable. If more than one phone is connected, pass `--serial <adb serial>`. Use `--via adb` to go through adb even when tethering is on.
4. On phone B, the computer appears as usual. Pair or connect.

Stop the hop and the helper stops with it. Its `adb reverse` ports go too.

## Cost

Phone A sends one beacon every 2 seconds on its Wi-Fi, and carries the session's bytes. The computer checks TwinDesk's ports and beacon every 3 seconds while a phone is connected, and runs `adb devices` every 3 seconds while it waits for one.
