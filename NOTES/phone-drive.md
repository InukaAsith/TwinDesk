# Phone Drive

## Changelog lines

- Android: **TwinDesk Drive** on the Files page. One folder, the same on the phone and your computers. Off until you turn it on.
- Android: **Synced folders.** Add a folder a computer shares, or pick one on the phone (the camera's, Documents) and the computers it goes to. Both ways, phone to computer only, or computer to phone only, with patterns for what to leave out.
- Android: files a computer replaces or deletes stay in the folder's Trash for 30 days.
- Android: syncing waits for Wi-Fi unless you allow mobile data, waits while Battery Saver is on, and can wait for the charger. It never uses Bluetooth.
- Computers: "Share <folder> with…" says which phones keep a synced copy and which only browse.
- Drive: a folder that can't be read, or a disk that went away, is never taken for deleted files.
- Drive: receiving many files no longer makes the computer that sent them look through its whole folder once per file.

## Not tested

- Nothing ran on a phone or an emulator: the page, FileObserver and MediaStore events, All files access, SD cards, Battery Saver, charging and Wi-Fi changes, and battery use.
- Linux and Mac apps with a phone. Their shared code is tested with a fake session.

## What it costs

Measured on a PC (JVM), not on a phone, with 5,000 files:

| What | Figure |
|---|---|
| Look at the whole folder, nothing changed | 65 to 141 ms |
| Look at one changed folder (100 files) | 7 to 17 ms |
| Memory for the index | 2.8 to 3.3 MB |
| Index on disk | 812 KB, written in 45 to 119 ms, at most every 15 s while files change |
| First look (every file read and hashed) | 23 to 83 s, mostly the PC's virus scanner |
| Messages and timers while nothing changes | none (`SyncJsTest.nothingRunsWhileNothingChanges`, 3 s) |

Counted in the code: up to 300 FileObservers per connected folder, no wake lock, no service, no alarm.
A phone that restarts TwinDesk swaps the whole index once with each computer (about 1.2 MB for 5,000 files).

## For whoever merges this

- New text is in `NEWSTRINGS/phone-drive.txt`.
- `shared/test/android-i18n.js` fails until those are in the catalogs. `SearchIndex.kt` is generated: run `node android/tools/gen-search.js` again after merging.
