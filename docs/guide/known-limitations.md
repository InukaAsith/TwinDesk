# Known limitations

What TwinDesk can't do yet, or can't do because of the operating system. Each line links to its
issue when there is one.

## Every platform

- **Not code-signed.** macOS and Windows ask once before opening TwinDesk (see
  [Getting started](getting-started.md#2-first-launch)), and some antivirus engines flag the
  unsigned installer (#12).
- **Away from home needs Tailscale.** Off the local network, devices reach each other over a
  Tailscale tailnet, Bluetooth, Wi-Fi Direct or a cable. There's no TwinDesk relay server.
- **Pairing tokens are files** protected by your account's file permissions, not the keychain
  ([SECURITY.md](../../SECURITY.md#known-limitations)).

## Windows

- **UAC prompts and the lock screen** are on Windows' secure desktop, which normal apps can't reach.
  The mouse from another computer stops there until you use the PC's own (#210).
- **Windows on ARM: no Extend.** Windows' code integrity rejects the virtual display driver (#14).
- **Smart App Control** blocks unsigned apps with no Run anyway.
- **Call sound with a Bluetooth headset.** While a Bluetooth headset is connected to the PC, calls
  stay on the phone: Windows plays a phone's calls only through wired or built-in speakers and microphone.

## Mac

- **Notarization.** The DMG isn't notarized, so Gatekeeper asks once (#75).

## Linux

- **Wayland:** dragging files out of Linux and opening its apps in windows on the other computer
  need an Xorg session.
- **Tiling window managers (sway, Hyprland, i3):** the phone screen window opens tiled across the
  workspace and letterboxes with black bars; TwinDesk cannot force it floating. Float it by rule
  instead (Troubleshooting › Screens).
- **Extend on X11** needs a spare output from the graphics driver, which NVIDIA's driver doesn't have.
- **KDE Plasma on Wayland:** identify labels can overlap (#182), and the phone's touchpad can't reach
  a second monitor (#183).
- **x86_64 only.**

## Android

- **Wireless debugging** (Android 11 or later) is needed for the screen, apps in windows, touch, the
  camera and the phone's sound. Files, clipboard, notifications, calls, texts and photos don't need it.
- **Samsung DeX:** the shared pointer can't move from the tablet to an external DeX display (#127).
- **The phone connects to one computer at a time** in one-to-one mode. Multi-device lifts that.

## iPhone and iPad

- **No App Store version.** The IPA is installed with AltStore, SideStore or the computer's TwinDesk
  iPhone page, and a free Apple ID's signature lasts 7 days, so it's refreshed by itself.
- **No calls, texts or the phone's storage.** iOS gives no app access to them.
- **The computer's mouse doesn't cross onto an iPhone.** iOS doesn't allow input from other apps.
- **In the background**, the session moves to Bluetooth, and screens and big files wait until
  TwinDesk is open again.

## Multi-device (Mesh)

- Up to **10 devices** at once.
- **ReZume** works with one device at a time: pick it under ReZume with. Documents travel through Files,
  so the device you pick becomes the selected one while a document goes. App windows and documents edited
  in place are one-to-one only.
- **Mouse and keyboard over Bluetooth** works between Macs and Windows PCs. A session the Mac dialled
  has no Bluetooth path, and Linux joins other computers over the network only.
- **TwinDesk iPhone** signs one iPhone at a time.
- **Drop** reaches only devices with Drop on, and a computer with it off doesn't pass messages on. A
  phone joins through the computer it's connected to; files in Drop are 5 MB at most (File Sharing has no limit).
- **Jump to a device** shortcuts work at home as global shortcuts, so not on Linux under Wayland; while
  driving another computer they work everywhere.
- **Controller sharing** sends only while a TwinDesk window is on screen (not minimized or hidden), to
  the computers picked under Share my controller with other computers (several in Multi-device). A computer plays one shared controller at a time. A Mac
  can send its controller but not receive one (macOS has no virtual controller driver).
- **More than one screen to the same device** needs TwinDesk 3.3.0 on that device and comes as up to four
  streams; an older device gets the second screen in place of the first.
- **Mesh managers** are computers only (TwinDesk Professional or a Mac). A phone sees the mesh's computers but
  unlocks only the one it's connected to, and only a TwinDesk Professional computer.
- With only two devices, keep Multi-device off: one-to-one has everything, with less to set up.
