# files: for the changelog

- **Files go on where they stopped.** A big file (over 8 MB) that is cut off, paused or interrupted by closing
  TwinDesk continues from what had arrived, instead of starting again. Both ways, between Windows, Mac and
  Linux computers and with Android. Every part is checked before the file gets its name.
- **Pause and Stop in the middle of a file**, from either side. **Delete** removes what was partly received, on
  both devices.
- **Transfers**, on the File Sharing page and on Android's Files page: everything sent and received, with
  percent, how much of how much, speed and time left. Waiting, paused, stopped, failed (with the reason and
  Retry) and finished files are in the same list.
- **Change the order**: up, down or to the top, also in front of a big file that is already going. Pause all,
  Resume all, Cancel all, Clear finished. The list is kept over a restart.
- A file there is no room for says so, instead of failing half way.
- Android: the notification of a transfer shows speed and time left.
- Fixed: on a Mac connected to one computer, Pause, Resume and Remove for files being sent did nothing.

# What starts over from zero, as before

Files of 8 MB or less, drags, copy and paste, anything over Bluetooth, with an iPhone, or with an older TwinDesk.
Half-received files are kept 7 days, or less when the disk is short.

# Good to know

- `NEWSTRINGS/files.txt` lists the new texts; the catalogs are not changed.
- If TwinDesk is killed (not closed) while many small files go, the ones that arrived in the last second can be
  sent again, as "name 2".

# Not tested

- Android on a phone or emulator. See the final report for what was compiled and unit tested.
- The Transfers card inside the running apps. It was drawn on its own with the Windows and Mac styles.
- Real networks and a disk that is really full: tests ran on loopback, with a simulated full disk.
