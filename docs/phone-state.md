# The phone's state: Do Not Disturb, near or away, and Contacts backup

Three things an Android phone says about itself, or hands over, that a computer follows. All are off
until switched on, and off means as before: nothing is scanned, announced, sent, timed or loaded.

| Part | Phone (Kotlin) | Computer |
|---|---|---|
| Do Not Disturb | `Dnd.kt`, `PhoneInfo.kt`, `Calls.kt`, `Notifs.kt` | `shared/notifrules.js`, `shared/phonehub.js` (`quietCall`), `shared/callwin.js` |
| Near or away | `Near.kt`, `NearRules.kt` (the logic, no Android in it), `NearCards.kt` | `shared/phonestate.js`, `shared/near.js` (loaded only while announcing), `shared/ui/ui-near.js` |
| The announcement | | `windows-helper/src/Near.cs`, `linux-helper/src/ble.c`, `mac-helper/.../NearBeacon.swift` |
| Lock when it moves away | | `shared/proximity-lock.js` and its prompt |
| Contacts backup | `ContactsDump.kt`, `Hub.kt` | `shared/contacts-backup.js`, `shared/vcard.js` |

## Do Not Disturb

Notifications > Follow the phone's Do Not Disturb (`settings.notifs.followDnd`). While it's
on the computer sends `dnd.follow {on: true}` (and `on: false` when it goes off; the end of the session ends it
too). Only then does the phone listen for Android's word that the interruption filter changed (nothing polls) and
send `phone.info` again, mark notifications with `dnd` and a call it keeps silent with `call.state quiet`; those go
in Recent only. A `phone.info` that goes out anyway always has `dnd`. A phone whose caps lack `dnd` is from before this, and the row says it needs an update.

## Near or away

Set on the phone for each computer (General > Connections > When this phone isn't near), because it
protects the phone: **Hold notifications while I'm away** and **Screen and control only while I'm near**.
The phone decides and enforces (`Core.send` and the message handler ask `Near`); the computer only shows it.
While away with the second one on, wireless debugging goes off too when TwinDesk may switch it, since the
screen, app windows and camera go through it; it comes back on near. Browsing the phone's photos and files, and its
sound, aren't covered, and the switch says so.

While every switch is off there is no `Near` object on the phone (`NearSlot` holds none) and each place that
asks takes the path it always took. Switching the last one off drops it again, and what was held goes.

**How near** appears once one is on:

- *On the same network* (chosen at first): the computer's address is on one of the phone's own networks, not mobile
  data, a VPN or a relay. No Bluetooth. Worked out when the session starts and when Android says the network changed.
- *In the same room*, *At the desk* (with Measure where I sit): by Bluetooth.

A USB cable counts as near, and "I'm at this computer" for an hour. What can't be known counts as away, with the reason.

### The announcement

Bluetooth links are let go while the session runs on Wi-Fi, so there is usually none to measure, and none is
made for this. The computer announces 16 bytes instead: the first 16 of `HMAC-SHA256(key, "twindesk-near" +
counter)`, the counter 8 bytes big-endian, one step every 5 minutes. The key is random, new for each run and when a
phone is forgotten, and is only given through the paired session, so a stranger can neither make the next one nor
tell that two belong together. Windows sends manufacturer data (company 0xFFFF), Linux and the Mac a service
UUID. It is not connectable and is separate from what `BleHost` advertises. A radio relaying the current
one from beside the computer, within its 5 minutes, can't be told apart from it.

A session that itself runs on the phone's own Bluetooth link needs no announcement or scan: that link's signal is read.

### Looks, and what they cost

The phone listens in short looks, filtered to the current token, ended by the third reading (3 s at most):

| State | Next look | Looks an hour | Radio on, 3 s each (the most) | About 1 s each |
|---|---|---|---|---|
| Near, the phone lies still | as picked: 4 min at first, or 1, 2, 5 or 10 | 60 to 6 | 5 to 0.5 % | 1.7 to 0.2 % |
| Near, weak signal, still | as picked, 2 min at most | 60 or 30 | 5 or 2.5 % | 1.7 or 0.8 % |
| Near, it moves (or has no motion sensor) | 60 s | 60 | 5 % | 1.7 % |
| Near, weak signal, it moves | 30 s | 120 | 10 % | 3.3 % |
| Something changing, a few looks at a time | 15 s | | 20 % | 6.7 % |
| Away for a while | 120 s | 30 | 2.5 % | (always 3 s: nothing ends it) |
| Away for a while, still | as picked, 2 min at least | 30 to 6 | 2.5 to 0.5 % | (always 3 s) |

At an assumed 10 to 15 mA for the receiver, near and moving comes to 0.2 to 0.8 mA on average, about 0.1 to 0.4 %
of a 4500 mAh battery in 24 connected hours, and still, with 5 minutes picked, to a fifth of it. **Calculated, not measured on a phone.**

Still: once nothing changes, the phone arms Android's significant motion sensor (its sensor chip has it, no permission;
it fires once, when the phone is carried off, and wakes it). Until it fires only the computer could have moved. When it does,
the look that would have been due without the sensor is made (at once, after a while at rest), then one more at the usual
pace, and only then is the phone still again. So a phone that's carried about all day looks as often as one without the
sensor, never more. Samsung warned of the scans, not of what they used (#1027).

There is no alarm, and the timers stand still while the phone sleeps. A wakelock is held while it looks by a scan (4 s at most), or a
phone that fell asleep in the middle would leave the radio on. What it knew goes stale 40 s after a look was due (100 s from the last
one while it moves; while still the minutes picked and 40 s): unknown, so away, until the look that starts at once. Notifications held for less than 20 s by
that go as usual.

Judging: near at -78 dBm (median of the look), away after two looks in a row under -86 or with nothing heard, so
leaving is noticed in up to about 75 s from when the phone moves. If the computer is carried off and the phone stays, in up to the minutes picked and 15 s. At the desk uses the measured level minus 6 and minus 14.

The computer: one helper command and one timer every 5 minutes, and one small message to the phone, while a phone asks.

### Messages

| Message | From | Fields |
|---|---|---|
| `near.want` | phone | `on`; `beacon`: it measures by Bluetooth |
| `near.key` | computer | `state`: `none` (not asked for), `starting`, `on`, `off`, `btoff`, `cant`; `key` (base64), `n`, `left`, `step` (ms) |
| `near.state` | phone, at each change | `near`, `why`, `hold`, `screen`, `lock: {near, why}` |
| `near.lock` | computer | `on`: it locks when the phone moves away, so the phone measures for that too |

`why`: near by `here`, `cable`, `network`, `signal`; away by `far`, `lost`, `searching`, `othernet`, `btoff`, `permission`,
`pcbtoff`, `cant`, `update`. An older computer never answers `near.want`: by Bluetooth the phone then
counts as away and says that TwinDesk there needs an update. An older phone app ignores `near.lock`.

### For other code

`require('shared/phonestate.js').events` emits `device.near` and `device.away` with `{id, name, why}`, only while a
phone measures. Listening doesn't start anything.

### Lock when the phone moves away

General > Security, off (`settings.app.proximityLockAway`), apart from the lock on disconnect and with the same 15 second prompt.
Only a phone that was near and then measured as `far` or `lost` counts; Bluetooth switched off, or a phone that slept, doesn't.
Any other phone still near keeps the computer unlocked.

## Contacts backup

Calls > settings > Back up contacts writes `Documents/TwinDesk/<phone> contacts.vcf`, vCard 3.0. The phone has its own
switch for each computer (off) and needs Android's Contacts permission. The computer asks
`contacts.dump {ref, after, stamp?}`; the phone answers `{ref, items, next, done}` in pages under 256 KB, the first
with `total` and `stamp`, or `{ref, error}` (`off`, `permission`, `bluetooth`, `away`, `read`).

- Written beside the backup and moved into place only when complete. No contacts at all never replaces one; under
  80 % of the last count, the older copy is kept with its date in the name.
- Once a day (off): at most one try a day, only while connected. It sends the last `stamp` (the newest
  contact change and the count); if it's the same, the phone answers `{same: true}` and nothing is read, sent or written.
