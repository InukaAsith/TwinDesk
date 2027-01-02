# TwinDesk Drive and Shared folders

One folder kept the same on every device that turns it on, like a cloud drive with no cloud. Each
device keeps a full copy, so it works offline. When two devices meet in a session, they swap what
changed since they last met.

It's in **File Sharing › TwinDesk Drive** on the Mac, Windows and Linux, in one-to-one mode and in
Multi-device. The folder is `~/TwinDesk Drive` unless you choose another one. On Android it's on the
**Files** page ([Android](#android)), and so it is on the iPhone and iPad ([iPhone and iPad](#iphone-and-ipad)).

## Shared folders, each with its own devices

A separate feature (File Sharing › Shared folders) on the same engine. Up to 10 folders (`settings.drive.folders`, rules in `shared/drive-folders.js`):
`{id, name, path, devices}`, where `devices` is `'all'` or a list of device ids. `path` empty means
`~/TwinDesk Folders/<name>`. The card and the "Share <folder> with…" sheet are `shared/folders-host.js`
(state `folders`) and `shared/ui/ui-drive.js`; the file manager's Share folder opens the sheet.

- Computers: each folder is its own engine unit in `drive-host.js` `createMesh` (one-to-one runs the
  same through `soloMesh`). A computer only links a folder the other side listed for it in
  `drive.folders`; one it doesn't have yet shows as an offer with Add. Messages carry `f` (the
  folder's id) and the HTTPS requests `&f=`; an older app never gets either.
- Phones that can keep a folder in sync (`phone.info` caps `drive`, kept in `settings.drive.phones`) are
  offered it as a computer is, and add it on their Files page. They browse it as well, as below.
- Phones with an older app browse only: `shared/foldershare.js` serves the folders shared with the phone (`forDevice`) as a top
  level of folders by name, beside this computer's own folder while Phone Files shares it. The top
  level can be listed only, nothing made, renamed or removed there. No phone change.
- The engine runs while Drive is on or any shared folder exists; Drive's own folder only while Drive
  is on. A folder for phones that only browse doesn't load the engine.
- Invitations from other computers can be declined (`settings.drive.declined`); the other side isn't told.

## Off means off

The app loads `shared/drive-host.js` only once the switch is on. That file in turn loads the engine
(`shared/drive.js`) and the session link (`shared/drive-link.js`). With Drive off there's no
watcher, no timer, no index in memory and no messages. The only cost is a falsy check in the
session server's request handler. An app that has Drive off, or an older app without Drive, never
says `drive.hello`, so the other side never starts.

## How it decides

Each file has an entry in the index: `{p, s, m, h, d, v, by}`.

| Field | Meaning |
|---|---|
| `p` | Path in the folder, `/`-separated, in NFC |
| `s` | Size |
| `m` | Modification time (ms) |
| `h` | SHA-256 (`''` when deleted) |
| `d` | Deleted |
| `v` | Version vector, `{deviceId: n}` |
| `by` | The device that last changed it |

`v` is a version vector: each device counts its own changes to the file. To compare two:

- **One is newer** (every count ≥, at least one >): take the newer one.
- **The same:** nothing to do.
- **Neither** (both changed it since they last agreed): a conflict. Every device picks the same
  winner: the later mtime, then the larger device id. The losing side first keeps its own copy as
  `name (conflict from Device YYYY-MM-DD HHMM).ext`, so nothing is lost. A deletion never wins
  against an edit.

Deleted files stay in the index as tombstones, so the deletion reaches devices that were away. They
go to the Trash or Recycle Bin, never straight to deletion, and only when the file on disk is still
the version that was seen. The same applies to the old version of an edited file.

Each device sends on every change it adopts, so a change reaches a device that only ever meets a
device in the middle (A meets B, later B meets C).

## Scanning

- Recursive `fs.watch`, debounced 1.5 s, plus a full scan every 60 s.
- A file written in the last 2 s is still being written, so it's looked at again later.
- A file whose size and mtime match the index isn't hashed again.
- Never synced: `.twindesk/`, `.DS_Store`, `._*`, `Thumbs.db`, `desktop.ini`, `Icon\r`, Office and
  LibreOffice lock files (`~$*`, `.~lock.*#`), unfinished downloads (`.crdownload`, `.part`,
  `.partial`, `.download`), and the system folders of removable drives.
- Only what is known to be gone counts as deleted. A folder that can't be read, the Drive folder itself
  missing, or files over the limit leave the index as it is.
- Up to 100,000 files, 32 folders deep, paths up to 1,024 characters.
- Names Windows can't hold (`a:b.txt`, `con.txt`, a trailing dot or space) are skipped on Windows
  and stay on the devices that can hold them. The card counts them. A skip never comes back as a
  deletion.
- On the Mac and Windows, two names that differ only in case can't both exist, so the second one
  is skipped there the same way.

One queue (`_run`) handles every change, so a scan, a merge and a download never race. A file still
downloading isn't taken for a deletion by a scan meanwhile.

## On the session

Messages (`shared/protocol.js`). An app without Drive ignores them:

| Message | Direction | Body |
|---|---|---|
| `drive.hello` | either | `{v: 1, have?, again?}`: Drive is on here. Each side answers once with its own. `have` `{e, n}`: where this side last had all of the other's index. `again`: send the index once more (since `have`). |
| `drive.index` | either | `{entries, last, upto?}`: once both said hello, in parts of 1,000: what changed since the other's `have`, or everything. `upto` `{e, n}` (last part): where this index is |
| `drive.update` | either | `{entries, r?}`: what changed here since. `r` `{e, from, to}` (last part): those changes' numbers |
| `drive.want` | host → guest | `{id, p, h}`: PUT this version of this file to me |
| `drive.gone` | guest → host | `{id}`: I don't have that version any more |

The bytes go over HTTPS on the session's port, the way fast files do (`shared/fastfile.js`).
Only the host serves:

- The guest `GET`s `/twindesk/drive/f?p=…&h=…` for what it downloads.
- The guest `PUT`s `/twindesk/drive/u?id=…` for what the host asked for in `drive.want`.
- The guest pins the host's certificate (the paired fingerprint) before it sends anything,
  including the token.
- Every request carries the session's fast-files token in `x-twindesk-drive`. The host checks the
  token, that the request comes from the session's address, and that the other side said hello.
- The server only serves a path that's in the index, at the hash asked for, and only if that's what
  is on disk now.

### When a session comes back

Every change the other devices should hear of gets a number (`shared/drive.js` `cursor()`), within
an epoch that starts again each time Drive starts. Each side keeps, per computer, the last place in
that computer's index where it had everything: every part merged, every download done, and nothing
the engine left for later (a file changed here meanwhile, or here but not scanned yet). Its hello
says that place (`have`), and the other side sends only what changed after it, usually nothing. An
update that follows straight on from that place moves it along. Anything that didn't come (a failed
download, a session that ended halfway) leaves the place where it was, so the next hello asks for
it again. Another epoch (that app restarted), or no `have` (an older TwinDesk): the whole index, as
before. Without this a link that kept dropping sent every device's whole index every time it came
back: 10,000 files are about 2.5 MB, to each computer.

What came from the other side isn't sent back to it. Each message there means a look at the whole
folder, so 5,000 files used to cost 5,000 of those. Their numbers go in one `drive.update` with no
entries once everything is here.

The parts of an index go 100 ms apart, not all at once, and stop when the session ends. A computer
that came back 3 times within a minute waits until its link stayed up 15 s before Drive says hello
again (`[drive] … came back 3 times within a minute` in the log).

### Downloads

Up to 4 files move at once. A download goes to `.twindesk/` inside the Drive folder, is checked
against its hash, and is renamed into place only if the file there didn't change meanwhile. A
failed download is tried again with the next index (a `drive.hello` with `again` after 30 s, which
gets what changed since the last place this side had everything, the failed file included).

Never over Bluetooth. A session on Bluetooth waits, and when it moves to Wi-Fi or a cable, the link
kicks (`again`) and everything that waited goes.

## Multi-device

One engine and one index, and a link (`shared/drive-link.js`) to each connected computer, made when
it comes up and dropped when it goes (`createMesh` in `shared/drive-host.js`, on the hub's bus).
A phone gets one only when it can keep a folder in sync (`settings.drive.phones`, or it said
`drive.hello` or `drive.folders {v: 1}` itself). Each link is the session's: guest or host, its own fast-files token. Our
server's requests under `/twindesk/drive/` go to the link of the host session whose token they
carry; any other token is refused.

A change adopted from one computer is sent on to the others, so two computers that each meet only
this one still end up the same. If two computers send the same new file at once, the second copy
is thrown away when it lands and asked for again later, which finds nothing to do.

## Android

The phone has its own engine, with the same index, rules, limits, conflicts and messages. Android 11 or
later, with All files access. It's always the guest: the computer hosts the session, also when it was the
one that dialled. So the phone only `GET`s and `PUT`s, and two phones don't sync with each other.

| File (`android/app/src/main/java/com/twindesk/android/`) | What |
|---|---|
| `SyncIndex.kt` | Entries, version vectors, the winner, names, ignore patterns |
| `SyncEngine.kt` | The folder: index, scan, merge, adopt, trash. No Android in it, so it's tested on a computer |
| `SyncLink.kt`, `SyncHttp.kt` | The session: messages, GET and PUT |
| `SyncWatch.kt` | FileObserver and MediaStore |
| `PhoneDrive.kt`, `DrivePage.kt` | Settings (`drive.sync`), when it runs, the cards on Files |

### What differs from a computer

- **Trash.** What a computer replaces or deletes moves to `.twindesk/trash/` in the folder first and stays
  30 days (Files › Trash, Restore). If that move fails, nothing is replaced.
- **The folder is marked** (`.twindesk/here`). If the mark isn't the one the index knows (the folder was
  deleted, the SD card is out, access was taken away) nothing runs and nothing counts as deleted. **Start
  again** treats it as a new folder.
- **A crash between two moves** is noted in `.twindesk/journal`, and the old file goes back at the next start.
- **Versions carry the clock:** a change counts as `max(count + 1, seconds since 1970)`, so a phone that
  lost its index never gives two contents the same version.
- **Case:** `a.txt` and `A.txt` can't both exist, so the second is left out, as on Windows.
- Also not synced: Android's `.pending-*`, `.trashed-*` and `.thumbnails`.

### Direction and patterns

Each shared folder on the phone has a direction. The phone alone enforces it; a computer notices nothing.

| Direction | What happens |
|---|---|
| Both ways | As between computers |
| Phone to computer only | The phone takes nothing. If both changed a file, the phone's wins and the computer keeps its own as a conflict copy |
| Computer to phone only | The phone sends an empty index. A file edited on the phone is kept as a conflict copy when the computer's next version comes |

One-way folders keep deleted files on the other side unless **Also remove deleted files** is on. Leave out
takes `.gitignore` patterns, one per line (`*`, `?`, `[a-z]`, `**`, a leading `/`, a trailing `/`, `!`), whatever
the case. Changing the direction or the patterns never deletes a file anywhere.

### What it costs

- **Off:** no engine, thread, watcher, receiver or message. `phone.info` says `drive`, and a computer with Drive
  on says one `drive.hello` and one `drive.folders` per session.
- **On, nothing changing:** no timer, no polling, no wake lock, no Wi-Fi lock, no service. The session goes
  quiet as it does without Drive. Threads end after 10 s without work.
- **A change:** 2.5 s after the last event, only the folders with changed files are listed. Only files whose
  size or time differ are read. At most 300 folders have a FileObserver (the top ones), and MediaStore's
  change event covers the rest with one query. A folder that only receives has no watcher.
- **The whole folder** is looked at when a computer connects, on Sync now, and when over 500 files change at once.
- **A failed file** is asked for again after 30 s, 1, 2, 4, 8 and 16 minutes, then not until something changes.
- **Waiting:** never over Bluetooth, nor while Battery Saver is on. Only on Wi-Fi (on), Only while charging (off).
  Files come while the screen is on or the phone charges. Files going to the computer stop if the phone sleeps.

### Tests

`shared/test/drive-vectors.js` writes `drive-vectors.json`: what `shared/drive.js` decides in every way two
versions of a file can meet. It fails when the engine decides otherwise. `SyncVectorsTest` checks the Kotlin
engine against the same file. `SyncJsTest` runs the Kotlin engine and link over HTTPS on 127.0.0.1 against
the real `drive.js` and `drive-link.js` in Node (`android/app/src/test/js/drive-peer.js`). `SyncEngineTest`
covers what must never lose a file. Change a rule in `drive.js`, and these say what to change in Kotlin.

## iPhone and iPad

The same feature on the **Files** page, with the same engine, rules, directions, patterns and trash as
[Android](#android), in Swift (`ios/TwinDesk/Core/Sync*.swift`). It is all inside the app: no app extension. What differs:

- **When.** iOS suspends an app that isn't open. Files sync while TwinDesk is open, and what is on its way is
  finished in the time iOS gives after that (a background task). A file cut off comes again from its start.
- **Where.** `On My iPhone › TwinDesk › TwinDesk Drive` and `… › TwinDesk Folders/<name>`, or a folder picked in Files,
  kept as a security-scoped bookmark. Not a folder in iCloud Drive or another cloud, nor on a server. The photo
  library isn't a folder, so it isn't synced.
- **iCloud placeholders** (`.name.icloud`) and files whose data isn't on the device never count as deleted.
- **An app that has the file open** is told before it's replaced (`NSFileCoordinator`). If it saves then, its version
  is kept and looked at again; if it doesn't answer in 10 s, the file waits.
- **App updates move the app's folder.** The index knows its folder by its place in the app, not its full path.
- **Changes** come from `NSFilePresenter` and from system events on the first 48 folders, only while TwinDesk is on
  screen. A scan when it's back on screen finds the rest.
- **Waiting:** never over Bluetooth, nor in Low Power Mode. Only on Wi-Fi (on), Only while charging (off).
- **Case:** the device's storage tells `a.txt` from `A.txt`, so both are kept there.
- The trash is left out of the device's backup.

`sh ios/tests/drive/run.sh` runs the engine and the link on a Mac or Linux: on their own, against
`drive-vectors.json`, and over HTTPS against the real `drive.js` and `drive-link.js`.

## Files

| File | What |
|---|---|
| `shared/drive.js` | The engine: index, scan, merge, adopt, serve |
| `shared/drive-link.js` | One session: messages, GET and PUT, the host's request handler |
| `shared/drive-host.js` | The app's side: the switch, the folder, the adapter to the app's session (`create`), or to every computer in Multi-device (`createMesh`, `hubAdapter`) |
| `shared/ui/ui-drive.js` | The card on File Sharing |
| `ios/TwinDesk/Core/PhoneDrive.swift` | iPhone and iPad: the switches, the folders, when it may run |
| `ios/TwinDesk/Core/Sync*.swift` | … the engine, the link, the transfers and the watcher |
| `ios/TwinDesk/UI/DriveCards.swift` | … the cards on Files |
| `shared/test/drive.js` | 2 and 3 devices: edits, deletes, conflicts, relay, tampering, Windows names |
| `shared/test/drive-link.js` | Over real HTTPS: GET, PUT, a 3 MB file, a bad token, a wrong certificate |
| `shared/test/drive-mesh.js` | Multi-device: two computers and a phone, a change passed on, requests by token |
| `shared/test/drive-phone.js` | Phones with and without `drive`, and folders that can't be read |

The index lives in the app's data folder (`drive-index.json`). Choosing a new folder starts a new
index there. The old folder's files stay where they are.

## Not yet

- **Choices per device on computers:** send only and receive only are on the phones only.
- **Two phones** don't sync with each other.
