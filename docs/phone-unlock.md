# Unlock an Android phone from a computer

A Mac's Touch ID or a PC's Windows Hello opens an Android phone's lock screen: with **Unlock** in the phone's screen or app window, or as
the cursor reaches the phone. It also opens the app lock some makers add. It is off until you turn it on at both ends.

The code is `shared/phonekey.js` on the computer, and `PhoneKey.kt` (keys and messages), `LockPad.kt` (the lock screen) and
`PhoneKeyCard.kt` (the page) on the phone.

## Set it up

1. On the computer: Mirroring › Unlock › **Unlock with a fingerprint**.
2. On the phone: General › Unlock › **Unlock with a computer's fingerprint**. Turn TwinDesk on in Accessibility if it asks.
3. **Add** next to the computer: type the PIN or password, or draw the pattern, then the app lock if you have one. Confirm on the computer.
4. Both sides show the same code. If they differ, remove the computer.

Needs the full Android app (the one the computer's Phone page installs, or F-Droid's; the standard one has no Accessibility service), a Mac with Touch ID or a PC with Windows Hello, and the
same network, the USB cable or Bluetooth. Passwords need Android 11. Linux has no fingerprint signer here: Unlock asks for the PIN there.

After the phone restarts, unlock it by hand once: TwinDesk can't run before that.

## What is kept, and where

| Where | What |
| --- | --- |
| Phone | The PIN, password or pattern, encrypted with K, and that again with a key in the Android Keystore (StrongBox where there is one). K itself, wrapped so that only the computer opens it. The computer's public key. The phone's own signing key, in the Keystore |
| Computer | A signing key behind Touch ID or Windows Hello, its id, and the phone's public key |

So neither device has enough alone. The PIN is never sent, in any form, and what is stored has the same size whatever its length.
Turning the switch off on the phone deletes everything it kept.

## The exchange

Everything runs inside the paired TLS session, and is signed again on its own. P-256 ECDSA on the phone; P-256 (Mac) or RSA-2048 (PC) on the computer.
Each signature covers a transcript: `twindesk-phone-unlock-v1`, what the message is, the phone, the computer, the key, a one-time code and
the one-time ECDH keys, one per line. K travels in AES-256-GCM under a key from that exchange's ECDH (HKDF-SHA256), bound to the same transcript.

| Message | Direction | |
| --- | --- | --- |
| `punlock.hi {on, can, kind, key}` | computer → phone | at every welcome and change |
| `punlock.state {on, set, ready, key}` | phone → computer | the switch, whether this computer is added, Accessibility |
| `punlock.enroll {rid, nonce, pub, eph, sig}` | phone → computer | add this computer |
| `punlock.key {rid, key, pub, eph, sig, kind, wrapped, box}` | computer → phone | after the fingerprint: its key, and K |
| `punlock.saved {rid, key, ok}` | phone → computer | |
| `punlock.want {key}` | computer → phone | Unlock was pressed, or the cursor arrived |
| `punlock.ask {nonce, eph, wrapped, sig}` | phone → computer | |
| `punlock.sign {nonce, eph, sig, box}` | computer → phone | after the fingerprint |
| `punlock.done {ok, why}` | phone → computer | whether it is open, by the phone's own word |
| `punlock.no`, `punlock.forget` | | cancelled or refused; removed |

- A one-time code works once, for a minute, from the computer it was made for.
- The computer shows its fingerprint prompt for an unlock only after its own `want`, and only for an `ask` signed by the phone it added.
- Five signatures that don't check within 15 minutes, and the phone stops answering until they're 15 minutes old.
- Two entries in a row that don't open the phone, and that computer's copy is deleted: the lock was changed, and Android itself counts wrong tries.
- New fingerprints on the computer can make its key unusable. It is removed at both ends; add the computer again.

## The lock screen

Android lets an app reach the lock screen only through Accessibility. `LockPad.kt` waits for Android's own PIN pad, password field or pattern
to stop moving, and enters it there. It types only into Android's lock screen or a known app lock, and only into a password field. An app lock that isn't known is
found once with **Find**. It reads windows only while it unlocks or while Find waits.

## What it doesn't protect against

- Someone who can use your fingerprint on the computer can open the phone.
- A phone with malware that has root or an Accessibility service of its own can see what is entered, as it could when you type it.
- The code is there to compare. Someone in the middle at the first pairing would show two different ones.

## Tests

`shared/test/phonekey.js` (the exchange with both kinds of key, replays, forgeries, another phone), `PhoneKeyTest.kt` (the phone's half against
the computer's output), `shared/test/phonewake.js`, `shared/test/devadb-unlock.js` and `shared/test/phone-unlock-window.js`.
