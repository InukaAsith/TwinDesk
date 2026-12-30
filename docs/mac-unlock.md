# Unlocking a Mac with a phone

Status: step 4. The root service, the lock screen add-on (`mac-helper/unlock/`), and the Mac app's side (`mac/unlock.js`)
are here, with install, uninstall and undo, and a settings page (`mac/ui-macunlock.js`, Phone unlock). Only a build made
with `TWINDESK_MAC_UNLOCK=1` carries the service and shows the page, and there everything is off until turned on. One-to-one only, not Multi-device. The app's side and the installer have
only run against stand-ins, and nothing here has run on a Mac with System Integrity Protection on.

It follows Linux's Biometric unlock ([full-kvm.md](full-kvm.md#biometric-unlock)): the phone signs a one-time code
after its own fingerprint, the computer checks it and lets the person in. No password is stored, sent or typed.

## The pieces

| Piece | What it does |
|---|---|
| `service/` → `twindesk-unlockd` | Root, started by launchd. The allowed keys, the check, one approval at a time, the entry in the lock screen's rule |
| `plugin/` → `TwinDeskUnlock.bundle` | The add-on macOS runs at an unlock attempt. Asks the service over a root-only socket; anything but a clear yes within 2.5 s is a no |
| `setup.sh` | Install, undo and status, one plain script. A copy of root's own stays on the Mac as `undo.sh` |
| `mac/unlock.js` | The app: `shared/fullkvm/unlock-host.js` for the phones, `unlock-svc.js` for the service's socket, `unlock-setup.js` for the administrator prompts |
| `UnlockStart.swift` (the app's helper) | Wakes the lock screen and starts an unlock attempt |
| `test/signer.js` | Stands in for the phone |

The service is in Swift, not Node like Linux's: TwinDesk.app belongs to the person who installed it, so root
running code from it would give root to any of their programs. The check is therefore a second copy of
`shared/fullkvm/unlock.js`, as Windows' is, tested against it. P-256 keys only (phones, Macs), not Windows Hello's RSA.

Keys: `/Library/Application Support/TwinDesk Unlock/keys/<uid>.keys`, root only, Linux's lines after a first one that
names the account by its GeneratedUID (`account <id>`). macOS may give a deleted account's number to a new one; a file with
another account's id is not used, and the next phone added replaces it.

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

## Starting the attempt

macOS runs the add-on only when somebody tries to unlock, so the phone's yes alone opens nothing. The app's helper wakes
the screen and presses 1 and Return, as TwinDesk's keyboard sharing presses keys (`CGEventPost`), which needs Accessibility (System Settings › Privacy &
Security; macOS 27.3 calls the list System & App Protection Override).
Never the password: TwinDesk doesn't know it. It presses only while the service still has a yes waiting, twice at most, and
looks whether the screen is locked right before each key. That makes it very unlikely, not impossible, that a key lands in
an app: the Mac can be unlocked in the moment between the look and the key. It would be a 1 or a Return. If macOS asked and the add-on's yes
didn't come, that was one wrong password.

Without Accessibility, or if macOS ignores the keys, the person has the same 8 seconds to press any letter and Return. The
phone is told "unlocked" when the Mac is, and otherwise why not.

Software key presses reached the lock screen on GitHub's Macs (15.8.3, 26.7.3, 27.0.1; protection off). Whether they do on
a Mac with it on, and on 27.3, only a real one can tell.

## Phones

Add and remove need an administrator, but the prompt runs no script and passes no name: the app tells the service what it
wants (`unlockEnroll`, `unlockForget`) and gets a one-time code; the prompt runs the installed
`twindesk-unlockd --approve <code>`, and the service writes `<uid>.keys` itself. The uid is the kernel's, of whoever asked.

## Install and undo

`setup.sh` runs as root, its text given to the administrator prompt itself: root runs no file from a folder the person can write.
It runs without the environment of whoever started it, where an exported shell function could replace a command: the app gives
the prompt a small one of its own, and the script starts itself again under `env -i`. Its work folder is in `/private/var/root`,
and the kernel's lock on that folder keeps two runs apart. When a run
is killed, the command it was at goes on to its end and keeps the lock until then, so nothing overlaps: install waits up to 10 s
for it, undo 60 s, and then undo goes on without the lock.

- **Install** copies the six files into a folder only root can open, then checks the copies: their SHA-256 and their
  signature. It refuses folders others can write. It keeps a copy of the lock screen's rule to compare with, makes the
  group anew, starts the service, and never writes the lock screen's rule except to take out an old entry of ours.
  If anything fails, it takes everything out again and keeps the phones' keys.
- **Undo** (uninstall is the same) takes our entry out and reads the rule back. Only then the service, the add-on, the helper
  rules, the group and the files go, `undo.sh` last and only when all the rest worked. If the entry can't be taken out, nothing is
  removed. It works also when others can write `/Library/Application Support` (install refuses then) and when there is no lock
  screen rule at all. The app runs root's own `undo.sh`, and its own copy only when that one is missing or others could have changed it. Other apps' entries stay, also ones that
  came later; the saved copy is never written back. Both can be stopped anywhere and run again.
- With the app or the screen broken, from another account or over SSH:
  `sudo sh "/Library/Application Support/TwinDesk Unlock/undo.sh"` (`… undo.sh" status` only looks).

**One thing stays after undo**: the rule `org.twindesk.unlock`, now a plain no (`deny`). Any program may make a rule whose name is
free. If another app later put back an old copy of the lock screen's rule, with our entry in it, a program's own rule of that name
would open the Mac. In a list where any one is enough (`k-of-n` 1, which our entry always comes with) macOS goes on from a no to the
next entry, the password. In a rule that names it without `k-of-n`, all must say yes, and the lock screen would refuse the
password too; TwinDesk never writes such a rule. This is by Apple's published source; the workflow's part `install` tries it.
An install puts the real rule in its place. To remove it by hand: `sudo security authorizationdb remove org.twindesk.unlock`.

The checksums come from TwinDesk.app. A program that can change TwinDesk.app can change them, and the prompt, too: they
protect against a swap after TwinDesk looked, not against a changed TwinDesk.

## Limits

- One person's app can only ask for that person (the socket's peer uid). Codes last 60 s and work once.
- Five wrong answers in 15 minutes lock it for 15 minutes. That is kept in memory, as on Linux.
- A program on the Mac can ask for the same right during an approval and use it up. Then the phone is asked again.
- An add-on file damaged in the few seconds the entry is in can hold up that attempt, the password too: macOS keeps
  trying to load it. The service looks every second, takes the entry out and puts the file aside, which ends that.
- macOS may go on running a copy of the add-on it loaded before its file was damaged or removed. The service checks the
  file again when the add-on asks, and says no if it isn't as it was signed.
- One person's programs can block that person's own unlocking (too many connections or wrong answers), never the password.

## Tests

- `mac-helper/unlock/build.sh test && node mac-helper/unlock/test/unit.js`: the test build in a temporary folder. It touches
  nothing on the Mac. Its lock screen is a model of Apple's source, so it proves the service, not macOS.
- `node mac-helper/unlock/test/app.js`: the app's side with the real `unlock-host.js` and a stand-in phone.
- `node mac-helper/unlock/test/setup.js`: install and undo in a temporary folder, its commands stand-ins, four at a time (over a minute).
- `test/lockscreen.sh`: the real lock screen, only on GitHub's throwaway Macs (workflow "Test the Mac unlock on a real
  lock screen", by hand). Those have System Integrity Protection off. A case that should open counts only with the
  service's own yes in the log, and one that should stay locked only when macOS really got an attempt. Its part `install` runs the
  real `setup.sh`: install, a good yes, undo and a comparison of the rule, with another app's entry in it.
