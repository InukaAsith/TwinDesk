# Changelog lines

- **Home screen widgets on Android.** Five, each resizable, in the app's colours, light and dark, Solid or Glass, with a settings screen as you place it:
  - **PC performance**: tap it for the processor, memory, disk and, where the computer knows them, temperature, network and battery, with the time they were read. It works with the Deck off. Update TwinDesk on the computer too.
  - **Now playing**: the computer's player: cover, title, artist and the buttons.
  - **Send to computer**: files, the clipboard or a photo.
  - **Quick actions**: choose from Lock, Sleep, Wake, Ring, Mute, volume, Play, Touchpad, Its screen, Deck, Send clipboard, Send files, Take photo, Do not disturb and your Deck's tiles.
  - **Unlock**: whether it was locked, and when. A tap checks with the computer and asks for your fingerprint, always (TwinDesk Professional).
- The widgets use no battery by themselves: they change only when TwinDesk had something to do anyway, or when tapped.
- What a widget knew while connected stands with its date and time, so an old picture never passes for now.
- Android: Wake a paired computer over the network, from the Quick actions widget.

Design and the messages: docs/widgets.md.

# Left out, for the no-cost limit

Graphs and by-itself refresh of PC performance; the graphics card; network speed on Windows and the Mac; Now playing's
progress and this phone's own player; generated previews in the picker (they are drawings that follow light, dark and
the phone's colours, not the accent chosen in the app).

# Not tested

- Not seen on a screen: no phone, no emulator. Sizes, cut-off text, contrast and the previews need a look.
- The fingerprint tap, Wake, the camera and the picker from a widget; a restart, an app update and a killed process (also Unlock's tap from there).
- Battery on a phone wasn't measured. The Mac's and Linux's perf reading ran only with stand-ins.
- iPhone has none of this.

APK: +173,540 bytes (standard release, unsigned: 30,391,116 to 30,564,656).
