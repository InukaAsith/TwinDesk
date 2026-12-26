# Unlocking a Mac with a phone

Status: step 1, the part that must be safe. The root service, the lock screen add-on and their tests are here
(`mac-helper/unlock/`). Nothing in TwinDesk uses them yet: no settings page, no installer, no phone. It has run on
no Mac with System Integrity Protection on.

It follows Linux's Biometric unlock ([full-kvm.md](full-kvm.md#biometric-unlock)): the phone signs a one-time code
after its own fingerprint, the computer checks it and lets the person in. No password is stored, sent or typed.

## The pieces

| Piece | What it does |
|---|---|
| `service/` → `twindesk-unlockd` | Root, started by launchd. The allowed keys, the check, one approval at a time, the entry in the lock screen's rule |
| `plugin/` → `TwinDeskUnlock.bundle` | The add-on macOS runs at an unlock attempt. Asks the service over a root-only socket; anything but a clear yes within 2.5 s is a no |
| `test/signer.js` | Stands in for the phone |

The service is in Swift, not Node like Linux's: TwinDesk.app belongs to the person who installed it, so root
running code from it would give root to any of their programs. The check is therefore a second copy of
`shared/fullkvm/unlock.js`, as Windows' is, tested against it. P-256 keys only (phones, Macs), not Windows Hello's RSA.

Keys: `/Library/Application Support/TwinDesk Unlock/keys/<uid>.keys`, root only, Linux's lines.

## The hole, and how it is closed

macOS counts an add-on whose file is missing as a yes. With a plain entry left in the rule for the lock screen
(`system.login.screensaver`), any password then opens the Mac. This was seen on macOS 15.8.3, 26.7.3 and 27.0.1.

Two layouts that look safe are not, by Apple's published source (`Security/OSX/authd/engine.m`):

- A rule that needs a user from the add-on: the typed account name is taken as that user before its password is checked.
- "The add-on and something else, both": the missing add-on's yes leaves that user's credential behind, and the
  password rule after it accepts it without a password.

So the add-on's own answer never opens anything. `org.twindesk.unlock` is any one of:

1. `.ask`: runs the add-on, then `builtin:entitled`, macOS's own check, which refuses `loginwindow`. Always a no, and a
   no leaves no credential. Its only effect is that the service was asked.
2. `.member`: the locked session's owner is in the group `_twindesk_unlock`. The service puts them in while it answers
   the add-on, for one second. No add-on, no service or no approval means nobody is in it, and the password is asked.

And the entry is hardly ever there:

- It goes in after a checked yes and comes out after 8 s, 1 s after the add-on asked, or as soon as the screen is unlocked.
- Before it goes in, a second process (the guard) starts, in its own session. If the service is killed, the guard takes
  the entry out and empties the group.
- The service also clears both when it starts, when it stops and every 30 s.
- It never goes in when the add-on is missing or isn't as it was signed, or when the rule has a shape we don't know.
  Other apps' entries stay as they are, and the rule from before is put back exactly.
- Any program may add a rule whose name is still free, so the service writes its helper rules itself and reads them
  back, each time, before pointing the lock screen's rule at them.

What is left: the service and the guard both killed within the second after the add-on asked, and launchd not starting
the service again. Only root can do that.

## Limits

- One person's app can only ask for that person (the socket's peer uid). Codes last 60 s and work once.
- Five wrong answers in 15 minutes lock it for 15 minutes. That is kept in memory, as on Linux.
- A program on the Mac can ask for the same right during an approval and use it up. Then the phone is asked again.
- An add-on file damaged in the few seconds the entry is in can hold up that attempt, the password too: macOS keeps
  trying to load it. The service looks every second, takes the entry out and puts the file aside, which ends that.
- macOS may go on running a copy of the add-on it loaded before its file was damaged or removed. The service checks the
  file again when the add-on asks, and says no if it isn't as it was signed.
- One person's programs can block that person's own unlocking (too many connections or wrong answers), never the password.
- For the installer (step 4): make the helper rules at install, and take the entry out first at uninstall.

## Tests

- `mac-helper/unlock/build.sh test && node mac-helper/unlock/test/unit.js`: the test build in a temporary folder. It touches
  nothing on the Mac. Its lock screen is a model of Apple's source, so it proves the service, not macOS.
- `test/lockscreen.sh`: the real lock screen, only on GitHub's throwaway Macs (workflow "Test the Mac unlock on a real
  lock screen", by hand). Those have System Integrity Protection off. A case that should open counts only with the
  service's own yes in the log, and one that should stay locked only when macOS really got an attempt.
