<p align="center">
  <img src=".github/assets/icon.png" width="112" alt="TwinDesk icon">
</p>

<h1 align="center"><a href="https://www.twindesk.org/changelog/">TwinDesk 4</a></h1>

<p align="center"><b>Now native on C++, with <a href="[#tdstream](https://github.com/InukaAsith/tdstream)">TdStream</a></b></p>

<p align="center">
  <b>The fastest screen sharing, remote desktop, KVM and file sending. The most complete phone link. One app.</b><br>
  Your Mac, PC, Linux pc, Android phone, iPhone, tablet and TV, working as one desk.<br>
  No Electron, no account, no cloud. Free and open source.
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/v4-speed-dark.svg">
    <img src=".github/assets/v4-speed-light.svg" alt="Benchmarks, lower is better. Screen sharing: TwinDesk 4 16 ms, Moonlight with Sunshine 34 ms. Mouse crossing: TwinDesk 4 1.5 ms, Barrier 11 ms. Sending 1 GB: TwinDesk 4 1.3 s, scp 1.9 s." width="100%">
  </picture>
  <br><sub><a href="docs/benchmarks.md">How every number was measured</a>, and how to run it yourself</sub>
</p>

<p align="center">
  <a href="https://www.twindesk.org/download/#android"><img src=".github/assets/buttons/get-android.png" width="210" alt="Get it for Android"></a>
  <a href="https://www.twindesk.org/download/#tv"><img src=".github/assets/buttons/get-androidtv.png" width="210" alt="Get it for Android TV"></a>
  <a href="https://www.twindesk.org/download/#ios"><img src=".github/assets/buttons/get-iphone.png" width="210" alt="Download for iPhone and iPad"></a>
  <a href="https://www.twindesk.org/download/#windows"><img src=".github/assets/buttons/get-windows.png" width="210" alt="Download for Windows"></a>
  <br>
  <a href="https://www.twindesk.org/download/#mac"><img src=".github/assets/buttons/get-dmg.png" width="210" alt="Download for macOS (Apple silicon)"></a>
  <a href="https://www.twindesk.org/download/#mac"><img src=".github/assets/buttons/get-brew.png" width="210" alt="Install with Homebrew"></a>
  <a href="https://www.twindesk.org/download/#linux"><img src=".github/assets/buttons/get-linux.png" width="210" alt="Download for Linux (AppImage)"></a>
  <br>
  <a href="https://www.twindesk.org/download/#pro-windows"><img src=".github/assets/buttons/get-windows-pro.png" width="210" alt="Download TwinDesk Pro for Windows"></a>
  <a href="https://www.twindesk.org/download/#pro-linux"><img src=".github/assets/buttons/get-linux-pro.png" width="210" alt="Download TwinDesk Pro for Linux (AppImage)"></a>
  <br>
  <a href="https://www.twindesk.org/guides/"><img src=".github/assets/buttons/get-guides.png" width="640" alt="Install and setup guides, every step with pictures"></a>
  <br>
  <a href="#altstore"><img src=".github/assets/buttons/get-altstore.png" width="210" alt="Add to AltStore"></a>
</p>

<p align="center">
  <sub><b>TwinDesk Pro is free too.</b> It also works on the lock screen, the login screen and admin prompts: <a href="#download-pro"><b>all Pro downloads</b></a></sub><br>
  <sub>Intel Macs, Windows on ARM, .deb, Arch, NixOS and everything else: <a href="#download"><b>all downloads</b></a> · iPhone without an app: <a href="#twindesk-web"><b>TwinDesk Web</b></a></sub>
</p>

<p align="center">
  <img src=".github/assets/v35-hero-desks.jpg" alt="TwinDesk on a computer, an iPad, an Android phone and an iPhone, all connected" width="100%">
</p>

<p align="center">
  <a href="#why"><b>Why TwinDesk 4</b></a> ·
  <a href="#pairs"><b>Every pair</b></a> ·
  <a href="#speed"><b>The engines</b></a> ·
  <a href="#flick"><b>Flick</b></a> ·
  <a href="#notchie"><b>Notchie</b></a> ·
  <a href="#plugins"><b>Plugins</b></a> ·
  <a href="#iphone"><b>iPhone and iPad</b></a> ·
  <a href="#computers"><b>Computers</b></a> ·
  <a href="#android"><b>Android</b></a> ·
  <a href="#tv"><b>TV</b></a> ·
  <a href="#airplay"><b>AirPlay</b></a> ·
  <a href="#apps"><b>Every app</b></a> ·
  <a href="#compare"><b>How it compares</b></a> ·
  <a href="#get-started"><b>Get started</b></a> ·
  <a href="docs/guide/README.md"><b>User guide</b></a> ·
  <a href="CHANGELOG.md"><b>Changelog</b></a> ·
  <a href="https://twindesk.org"><b>Website</b></a>
</p>

<p align="center">
  <img alt="Version" src="https://img.shields.io/github/v/release/InukaAsith/TwinDesk?label=version&color=4b8bff">
  <a href="#electron"><img alt="Native C++" src="https://img.shields.io/badge/native-C%2B%2B-00599C?logo=cplusplus&logoColor=white"></a>
  <img alt="macOS 13+" src="https://img.shields.io/badge/macOS-13%2B-black">
  <img alt="Windows 10/11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078d4">
  <img alt="Linux X11 and Wayland" src="https://img.shields.io/badge/Linux-X11%20%7C%20Wayland-f0a30a">
  <img alt="Android 10+" src="https://img.shields.io/badge/Android-10%2B-3ddc84">
  <img alt="iOS and iPadOS 16+" src="https://img.shields.io/badge/iPhone%20%26%20iPad-iOS%2016%2B-1c8bd6">
  <img alt="Any browser" src="https://img.shields.io/badge/Web-any%20browser-5e5ce6">
  <img alt="License: GPL-3.0" src="https://img.shields.io/badge/license-GPL--3.0-blue">
  <a href="https://github.com/inukaasith/twindesk/releases"><img src="https://img.shields.io/github/downloads/inukaasith/twindesk/total" alt="Downloads"></a>
</p>

<a name="why"></a>

# ⚡ Why TwinDesk 4

<table>
<tr>
<td width="50%" valign="top">

### 🖥 The fastest screen sharing and remote desktop
**16 ms** from one screen to the other at 1080p60, **2.1× quicker than Moonlight with Sunshine** at its best on the same test bench. That's **[TdStream](#tdstream)**, our own encrypted streaming engine. At home on Wi-Fi, away over Tailscale.

</td>
<td width="50%" valign="top">

### 🖱 The fastest KVM
Your pointer is on the next computer in **1.5 ms**, where Barrier takes 11. Moves, clicks and keys arrive sooner too. One mouse and keyboard for Mac, Windows, Linux and your phone, on **[TdV3](#tdv3)**.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🎮 Phone mirroring built for speed, with key mapping
Your Android phone in a window over TdStream, at **up to 120 fps**. Play its games with your keyboard, mouse or controller through the **[Key mapping](#plugins)** plugin, and open single apps in windows of their own.

</td>
<td width="50%" valign="top">

### 📁 The fastest file sending
**764 MB/s**, **1.5× faster than scp and rsync** on the same computer, encrypted and every file checked on the way. 10,000 small files in 1.2 seconds. On Wi-Fi it fills the line. No cloud and no size limit, on **[tdfast2](#tdfast2)**.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 📱 The most complete phone link
Calls, texts, WhatsApp, notifications, photos, files, apps, camera and unlock. On Mac, Windows **and** Linux, with Android **and** iPhone. [Compare it](#compare) with Phone Link and KDE Connect.

</td>
<td width="50%" valign="top">

### 🪶 Native, and light
C++ and Rust where Electron and Node.js used to be: **20 MB of memory** in the tray, 33× less than TwinDesk 3.4, and the pointer crosses **85× sooner**. [What changed](#speed).

</td>
</tr>
</table>

<table>
<tr>
<td width="50%" valign="top">
<a href="#flick"><img src=".github/assets/v36-flick.gif" alt="A photo flicked from a phone onto a computer"></a><br>
<b><a href="#flick">🪄 Flick</a></b><br>
Throw a photo off your phone and watch it land on your computer. Then throw one back.
</td>
<td width="50%" valign="top">
<a href="#notchie"><img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/notchie/overview.png" alt="Notchie's music, windows, devices and calendar pages"></a><br>
<b><a href="#notchie">🐱 Notchie</a></b><br>
A dynamic island for every computer: music, windows, your phone, files and your day at the top of the screen.
</td>
</tr>
</table>

---

<a name="what-is-twindesk"></a>

# 👋 What is TwinDesk?

You probably own more than one computer. A work laptop and a gaming PC. A MacBook and the Windows
machine you can't give up. A Linux box under the desk. And a phone that's never more than a metre
away. Each one is great on its own. Together they're a mess: two keyboards, files emailed to
yourself, a phone you keep picking up, the same tab opened three times.

**TwinDesk turns all of them into one desk.**

Push the mouse off the edge of your Mac's screen and it carries on onto the PC, keyboard and all.
Copy on one, paste on the other. Drag a file across the edge and drop it there. Open the PC's apps
in windows on your Mac. Turn a tablet into a second screen. Answer your phone's calls from the
computer, use its camera in your video calls, and drive the computer from the couch with it. Walk to
another device and **ReZume** brings the tab, the video or the document you were on with you.

It replaces a KVM switch, a remote desktop, a phone link, a screen mirror and a file sender with one free app.
Nothing runs until you turn it on.

<a name="pairs"></a>

## 🔗 Every pair of devices

<table>
<tr>
<td width="50%" valign="top">

**💻 ↔ 💻 Computer to computer**<br>
One mouse and keyboard, one clipboard, files dragged over the edge. See and control the other screen, extend onto it, or open just one of its apps in a window. Mac, Windows and Linux in any mix. [More](#computers)

</td>
<td width="50%" valign="top">

**🤖 ↔ 💻 Android and computer**<br>
Calls, SMS, WhatsApp, notifications and photos on the computer. The phone's screen and apps in windows. Its camera as your webcam, and the phone as touchpad, Deck and gamepad. [More](#android)

</td>
</tr>
<tr>
<td width="50%" valign="top">

**📱 ↔ 💻 iPhone or iPad and computer**<br>
Notifications and calls over Bluetooth with nothing to install. With the app: files, photos, clipboard, camera and screens, and an iPad as a second display with Apple Pencil. AirPlay to Windows and Linux. [More](#iphone)

</td>
<td width="50%" valign="top">

**📱 ↔ 📱 Phone to phone**<br>
Android to Android, iPhone to iPhone, and Android to iPhone: clipboard, notifications, files, photos, messages and screens. Flick works here too. [More](#phone-to-phone)

</td>
</tr>
<tr>
<td width="50%" valign="top">

**📺 ↔ 💻 TV and computer**<br>
Mirror or extend onto an Android TV or Google TV without a cable, play the computer's sound there, and use your mouse and keyboard on it. [More](#tv)

</td>
<td width="50%" valign="top">

**📺 ↔ 📱 TV and phone**<br>
Your phone is the TV's trackpad. No hunting for letters with the remote. [More](#tv)

</td>
</tr>
<tr>
<td width="50%" valign="top">

**🌐 ↔ 💻 Any browser and computer**<br>
Type `twindesk.local` on a borrowed iPad, a Chromebook or a friend's laptop: the computer's screen, files, clipboard and remote, with nothing installed. [More](#twindesk-web)

</td>
<td width="50%" valign="top">

**🕸 All of them at once**<br>
In Multi-device mode every computer talks to every other, with one map of all your monitors and one clipboard. [More](#mesh)

</td>
</tr>
</table>

## 📡 Near or far

**Same Wi-Fi, USB cable, Bluetooth, Wi-Fi Direct or a phone's hotspot** when you're near. Away from home, devices on the same
**[Tailscale](https://tailscale.com)** network find each other by themselves, and a phone can also come through
**[a relay you run yourself](docs/relay.md)**. Strict network? [Everything can go through one port](docs/protocol.md#ports-of-your-own-922). [All the ways to connect](#connections)

**🔒 Yours alone.** No account, no cloud and no telemetry. Devices talk only to the ones you paired, end-to-end encrypted.

---

<a name="speed"></a>

# ⚡ The engines: TdStream, TdV3 and tdfast2

TwinDesk 4 is a rewrite. The pages look the same; everything under them is new. The engine is C++, and what reads the network is Rust.
Electron and Node.js are gone.

| | What it carries | Measured | Against |
|---|---|---|---|
| **TdStream** | Screens, apps, a phone's picture | **16 ms** painted to seen, 1080p60 | Moonlight with Sunshine: 34 ms at best |
| **TdV3** | Mouse, keyboard, trackpad | **1.5 ms** to the next computer | Barrier: 11 ms |
| **tdfast2** | Files | **764 MB/s**, and 10,000 small files in 1.2 s | scp: 516 MB/s, rsync: 517 MB/s |
| **The app** | All of it, in the tray | **20 MB**, 33× less memory | TwinDesk 3.4 |

<sub>On a test bench: both ends on one computer, with the network between them made to behave like the one named. Real devices add their own screen and radio. [Everything about the measurements](docs/benchmarks.md).</sub>

<a name="tdstream"></a>

## 🖥 [TdStream: Worlds fastest screen broadcasting stack](https://github.com/InukaAsith/tdstream)

<p align="center"><img src=".github/assets/v40-stream.jpg" alt="TdStream: 16 ms screen to screen" width="100%"></p>

Most streams wait when the network stumbles. TdStream doesn't: pictures never queue, and the newest one always goes first.

- **Lost packets are rebuilt** from repair data sent along, so a picture rarely waits for a second round trip.
- **The rate follows the line.** A queue building up in your router slows the picture's rate at once, before you'd feel it.
- **Touch has a lane of its own.** A finger on a shared screen arrives in 3 ms beside a 20 Mb/s picture on a lossy line, and the slowest 1% in 7, where those took over 160 before.
- **Encrypted:** AES-256-GCM, with keys of their own for picture, sound and input.
- **Always a way through.** If a network blocks it, or the other side is older or a browser, WebRTC takes over by itself.

[The protocol](docs/tdstream.md)

<a name="tdv3"></a>

## 🖱 TdV3: as quick as the network, and even

- **No wait at the edge.** TwinDesk 3.4 held the pointer for 150 ms. Now it's across in 1.5.
- **Full speed mice.** On a steady network a 1000 Hz mouse goes through as it is.
- **Smooth on bad Wi-Fi.** Moves that arrive in bunches are shown evenly again, never more than 12 ms later.
- **Exact.** Each move carries where the pointer should be, so a lost packet costs nothing, and a click always lands where you made it.

<details>
<summary><b>TdV3 in detail: the wire, the crypto and the guarantees</b></summary>

Each move is one small authenticated UDP packet, beside the session and never behind a file:

```
'T''L' | ver | type | seq u64 | AES-256-GCM(body) | 16-byte tag
```

- **Running totals, not deltas.** The next packet always puts the pointer exactly where it belongs. The last move is sent again after 2, 6, 16 and 40 ms.
- **Clicks never overtake moves.** Clicks and keys are numbered, fenced to the moves before them and applied in order, exactly once.
- **Secure.** Per-session keys from HKDF-SHA256, AES-256-GCM and a 64-packet replay window. Anything that doesn't authenticate is dropped.
- **Awake.** A small packet keeps the Wi-Fi radio from dozing off while the pointer is over there.
- **Follows you** when a device switches between Wi-Fi and cable.
- **Native.** `core/tdfast` (Rust) is linked into the helper of each system. Nothing is allocated per move.
- **Falls back** to tdv2 with an older TwinDesk, and to the session over Bluetooth or where UDP is blocked.

[All the protocols side by side](docs/protocol.md)

</details>

<a name="tdfast2"></a>

## 📁 tdfast2: files as fast as your network

- **Big files in parallel ranges:** 764 MB/s, where scp reaches 516 and rsync 517. On an 800 Mb/s line it uses 95% of it, so the network sets the limit.
- **Small files 16 at a time:** 10,000 in 1.2 seconds on the bench, where TwinDesk 3 took 3.0.
- **Checked while they stream** with SHA-256, so a file is never read twice.
- **Cut off? It goes on** from what had arrived.
- **Direct Wi-Fi for big files** (optional, a Windows PC and an Android phone): files over 200 MB skip the router.

<details>
<summary><b>tdfast2 in detail: the file engine</b> <sub>called fx2 in the code</sub></summary>

- **Off the main thread.** Reading, hashing and writing never hold up the window, the clipboard or input.
- **Never more in flight than the link carries,** so the pointer and the screen don't wait behind a copy.
- **Hardened.** A file stops at the size it was offered with, a full disk fails cleanly, and a sender can't choose the name of a temporary file.
- **Negotiated.** An early failure falls back to one HTTPS stream, then to pieces on the session, so Bluetooth and older apps keep working.

</details>

<a name="electron"></a>

## 🪶 Native, without Electron

- **In the background only the engine runs.** On Linux the window is a program of its own that ends when you close it.
- **A fifth of the download.** The Windows installer is 29 MB, where 3.6.5's was 133: the system's own web view draws the pages, so no browser is shipped along.
- **Nothing loads until you turn it on,** and idle links stay quiet so laptops and phones can sleep.
- **Works with what you have.** TwinDesk 4 pairs and talks with older versions, and installs over them with your pairings and settings.

**General › Advanced › Engines in use** shows what this session runs on.

---

<a name="features"></a>

# What you can do

<table>
<tr>
<td width="50%" valign="top">
<a href="#computers"><img src=".github/assets/v35-computers.jpg" alt="TwinDesk’s pages on a Windows PC"></a><br>
<b><a href="#computers">💻 Computer to computer</a></b><br>
One mouse and keyboard, one clipboard, each other’s files, screens and apps.
</td>
<td width="50%" valign="top">
<a href="#iphone"><img src=".github/assets/v36-iphone.jpg" alt="An iPhone’s Home, Calls and Messages on a PC"></a><br>
<b><a href="#iphone">📱 iPhone and iPad</a></b><br>
Calls, messages and notifications on your computer, and its screen on the iPhone.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<a href="#android"><img src=".github/assets/v35-android-connected.jpg" alt="A connected Pixel and the Android app"></a><br>
<b><a href="#android">🤖 Android</a></b><br>
A full peer: calls, texts, photos, apps in windows, camera and remote.
</td>
<td width="50%" valign="top">
<a href="#twindesk-web"><img src=".github/assets/v36-web.jpg" alt="TwinDesk Web in a browser"></a><br>
<b><a href="#twindesk-web">🌐 TwinDesk Web</a></b><br>
Any device with a browser joins, with nothing to install.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<a href="#phone-unlock"><img src=".github/assets/v36-unlock.jpg" alt="Unlocking a phone with Windows Hello"></a><br>
<b><a href="#phone-unlock">🔓 Unlock your phone</a></b><br>
Open your Android phone with Touch ID or Windows Hello.
</td>
<td width="50%" valign="top">
<a href="#plugins"><img src=".github/assets/v36-plugins.jpg" alt="Shared notepad and Shared canvas on a phone"></a><br>
<b><a href="#plugins">🧩 Plugins</a></b><br>
Notchie, AI agents, automations and themes, on the computer and the phone.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<a href="#airplay"><img src=".github/assets/v35-airplay.jpg" alt="The AirPlay page"></a><br>
<b><a href="#airplay">📺 AirPlay receiver</a></b><br>
Mirror an iPhone, iPad or Mac to a Windows PC or Linux box.
</td>
<td width="50%" valign="top">
<a href="#rezume"><img src=".github/assets/v35-rezume.jpg" alt="The ReZume page"></a><br>
<b><a href="#rezume">🔁 ReZume</a></b><br>
The tab, video or document you were on, waiting on the next device.
</td>
</tr>
</table>

**Also:** [every device at once](#mesh) · [Android TV](#tv) · [make it yours](#yours) · [how it compares](#compare)

---

<a name="download"></a>

# ⬇️ Download

<table>
<tr>
<td width="20%" align="center" valign="top">

**🍎 macOS**<br><sub>13 Ventura or later</sub>

<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1-arm64.dmg"><img src="https://img.shields.io/badge/Apple_Silicon-.dmg-000000?style=for-the-badge" alt="macOS, Apple Silicon"></a><br>
<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1-x64_Intel.dmg"><img src="https://img.shields.io/badge/Intel-.dmg-555555?style=for-the-badge" alt="macOS, Intel"></a><br>
<a href="#homebrew"><img src="https://img.shields.io/badge/Homebrew-cask-fbb040?style=for-the-badge" alt="macOS, Homebrew"></a>

</td>
<td width="20%" align="center" valign="top">

**🪟 Windows**<br><sub>10 and 11</sub>

<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-Setup-4.0.1.exe"><img src="https://img.shields.io/badge/x64-Installer-0078d4?style=for-the-badge" alt="Windows, x64"></a><br>
<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-Setup-4.0.1-arm64.exe"><img src="https://img.shields.io/badge/ARM64-Installer-005a9e?style=for-the-badge" alt="Windows on ARM"></a><br>
<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-Portable-4.0.1.exe"><img src="https://img.shields.io/badge/Portable-.exe-3a6ea5?style=for-the-badge" alt="Windows, Portable"></a><br>
<sub>Portable runs without installing (<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-Portable-4.0.1-arm64.exe">ARM64</a>).<br><a href="#download-pro"><b>TwinDesk Pro (free)</b></a> is below</sub>

</td>
<td width="20%" align="center" valign="top">

**🐧 Linux**<br><sub>X11 and Wayland, x86_64 and ARM</sub>

<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1-amd64.deb"><img src="https://img.shields.io/badge/Debian_·_Ubuntu-.deb-d70a53?style=for-the-badge" alt="Linux, .deb"></a><br>
<a href="#apt"><img src="https://img.shields.io/badge/Debian_·_Ubuntu-APT-a80030?style=for-the-badge" alt="Linux, APT repository"></a><br>
<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1-x86_64.AppImage"><img src="https://img.shields.io/badge/Any_distro-AppImage-f0a30a?style=for-the-badge" alt="Linux, AppImage"></a><br>
<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/twindesk-bin-4.0.1-1-x86_64.pkg.tar.zst"><img src="https://img.shields.io/badge/Arch-pkg.tar.zst-1793d1?style=for-the-badge" alt="Linux, Arch package"></a><br>
<sub>ARM: <a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1-arm64.deb">.deb</a>, <a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1-arm64.AppImage">AppImage</a><br>NixOS: <code>nix run github:InukaAsith/TwinDesk</code> (<a href="#nixos--nix-flakes">more</a>)<br><a href="#download-pro"><b>TwinDesk Pro (free)</b></a> is below</sub>

</td>
<td width="20%" align="center" valign="top">

**🤖 Android**<br><sub>10 or later, phones, tablets and TVs</sub>

<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1.apk"><img src="https://img.shields.io/badge/Phone_app-.apk-3ddc84?style=for-the-badge" alt="Android app"></a><br>
<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1-full.apk"><img src="https://img.shields.io/badge/Full_app-.apk-1b8a4c?style=for-the-badge" alt="Android full app"></a><br>
<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-TV-4.0.1.apk"><img src="https://img.shields.io/badge/Android_TV-.apk-0f5132?style=for-the-badge" alt="Android TV app"></a><br>
<sub>The full app adds notifications, texts and Accessibility; the computer can install it for you</sub>

</td>
<td width="20%" align="center" valign="top">

**📱 iPhone and iPad**<br><sub>iOS 16 or later</sub>

<a href="#twindesk-web"><img src="https://img.shields.io/badge/No_app-twindesk.local-5e5ce6?style=for-the-badge" alt="TwinDesk Web, no app"></a><br>
<a href="#altstore"><img src="https://img.shields.io/badge/AltStore-source-1c8bd6?style=for-the-badge" alt="AltStore source"></a><br>
<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk.ipa"><img src="https://img.shields.io/badge/Sideload-.ipa-555555?style=for-the-badge" alt="iPhone IPA"></a>

</td>
</tr>
</table>

<a name="download-pro"></a>

## 🔐 TwinDesk Pro (free)

Everything in TwinDesk, plus a system service, so your mouse and keyboard keep working at the **lock
screen**, the **login screen**, **admin (UAC) prompts** and **Ctrl+Alt+Del**. It also unlocks the computer
with your **phone's fingerprint or Face ID**. Free and open source like the rest, for Windows and Linux.

<table>
<tr>
<td width="50%" align="center" valign="top">

**🪟 Pro for Windows**<br><sub>10 and 11</sub>

<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-FullKVM-Setup-4.0.1.exe"><img src="https://img.shields.io/badge/Pro_x64-Installer-0078d4?style=for-the-badge" alt="TwinDesk Pro, Windows x64"></a><br>
<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-FullKVM-Setup-4.0.1-arm64.exe"><img src="https://img.shields.io/badge/Pro_ARM64-Installer-005a9e?style=for-the-badge" alt="TwinDesk Pro, Windows on ARM"></a>

</td>
<td width="50%" align="center" valign="top">

**🐧 Pro for Linux**<br><sub>X11 and Wayland</sub>

<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-FullKVM-4.0.1-amd64.deb"><img src="https://img.shields.io/badge/Pro_x64-.deb-d70a53?style=for-the-badge" alt="TwinDesk Pro, Linux .deb x64"></a> <a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-FullKVM-4.0.1-x86_64.AppImage"><img src="https://img.shields.io/badge/Pro_x64-AppImage-f0a30a?style=for-the-badge" alt="TwinDesk Pro, Linux AppImage x64"></a><br>
<a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-FullKVM-4.0.1-arm64.deb"><img src="https://img.shields.io/badge/Pro_ARM64-.deb-a80030?style=for-the-badge" alt="TwinDesk Pro, Linux .deb ARM64"></a> <a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-FullKVM-4.0.1-arm64.AppImage"><img src="https://img.shields.io/badge/Pro_ARM64-AppImage-b87708?style=for-the-badge" alt="TwinDesk Pro, Linux AppImage ARM64"></a>

</td>
</tr>
</table>

<p align="center"><sub>Already have TwinDesk? Install Pro over it: your pairings and settings stay. Then turn it on under <b>Login &amp; UAC</b> (<b>Login &amp; admin</b> on Linux).<br>
The files are named <code>FullKVM</code>; the app calls it TwinDesk Professional. <a href="#full-kvm">Compare the editions</a>.</sub></p>

<a name="homebrew"></a>

<p align="center">🍺 <b>Homebrew</b> on macOS:<br><code>brew install --cask inukaasith/twindesk/twindesk</code><br>
<sub>Update with <code>brew upgrade --cask twindesk</code>: TwinDesk opens again by itself if it was running, so a Mac you drive only through it gets its mouse back. The <a href="https://github.com/InukaAsith/homebrew-twindesk">tap</a> follows every release.</sub></p>

<a name="apt"></a>

<p align="center">🐧 <b>APT</b> on Debian, Ubuntu, Mint and Pop!_OS, kept up to date by <code>apt upgrade</code>:</p>

```sh
sudo install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://inukaasith.github.io/twindesk-apt/twindesk.gpg | sudo tee /etc/apt/keyrings/twindesk.gpg > /dev/null
echo "deb [signed-by=/etc/apt/keyrings/twindesk.gpg] https://inukaasith.github.io/twindesk-apt stable main" | sudo tee /etc/apt/sources.list.d/twindesk.list
sudo apt update && sudo apt install twindesk
```

<p align="center"><sub>The <a href="https://github.com/InukaAsith/twindesk-apt">repository</a> follows every release within a few hours.</sub></p>

<p align="center"><sub>Already installed? <b>Install now</b> in the app updates it in place, with your edition's file (Portable stays Portable, Professional stays Professional). Update every device you pair: a newer TwinDesk still talks to an older one, and a new feature switches on when both sides have it.<br>
Every file and older version is on the <a href="https://github.com/InukaAsith/TwinDesk/releases">releases page</a>.</sub></p>

<a name="first-launch"></a>

<details>
<summary><b>⚠️ First launch: the apps aren't code-signed</b> <sub>how to allow them on macOS, Windows, Android and iPhone</sub></summary>

TwinDesk is free and has no paid Apple Developer ID or Windows code-signing certificate, so
macOS and Windows don't know who made it and ask once before opening it. The source is all here.

**🍎 macOS**

The easiest way is **Homebrew**, which installs it ready to open:
`brew install --cask inukaasith/twindesk/twindesk`

From the .dmg instead:

1. Drag TwinDesk into Applications and open it. macOS says it can't verify TwinDesk: click **Done**
   (not Move to Bin).
2. Open **System Settings › Privacy & Security**, scroll down to Security and click **Open Anyway**
   next to "TwinDesk was blocked". Enter your password, then click **Open Anyway** again.

You do this once; updates open normally. If macOS says TwinDesk **is damaged and can't be
opened**, it isn't: run this in Terminal, then open it again:

```sh
xattr -dr com.apple.quarantine /Applications/TwinDesk.app
```

**🪟 Windows**

1. If the browser warns that the file isn't commonly downloaded, choose **Keep** (in Edge: **⋯ ›
   Keep › Show more › Keep anyway**).
2. When the installer shows **Windows protected your PC** (SmartScreen), click **More info**, then
   **Run anyway**.

On Windows 11 with **Smart App Control** on, unsigned apps are blocked with no Run anyway button.
The only way past it is turning it off (Windows Security › App & browser control › Smart App Control
settings), and on many Windows 11 versions it can't be turned back on without reinstalling Windows.

**🤖 Android**

1. Open the downloaded .apk. Android asks to allow your browser or Files app to **install unknown
   apps**: tap **Settings**, turn on **Allow from this source**, go back and tap **Install**.
2. If Play Protect warns about an unrecognised developer, tap **More details › Install anyway**.

The **full app** (notifications, texts and Accessibility) is easiest installed by the computer over
[wireless debugging](#wireless-debugging) (Phone page › Notifications from the phone): Android then
lets you turn those on. Installed by hand, Play Protect may block it, and Android 13 and later grey
out notification access and Accessibility as a **restricted setting**: open **Settings › Apps ›
TwinDesk**, tap **⋮ › Allow restricted settings**, then turn them on.

**📱 iPhone and iPad**

The IPA is unsigned: AltStore, SideStore or another signing tool signs it with your own Apple ID
([how](#altstore)). The first time, iOS may ask you to trust your Apple ID as a developer in
**Settings › General › VPN & Device Management**. TwinDesk Web needs none of this.

</details>

---

<a name="whats-new"></a>
<a name="flick"></a>

# 🪄 Flick: throw a file to the next screen

<p align="center">
  <img src=".github/assets/v36-flick.gif" alt="A photo pulled off the phone's edge flies onto the computer's screen, three more go with Send, and one comes back from the computer" width="100%">
</p>

Pull a photo or a file off the edge of one screen, and watch it come in on the other. It works between
computers, phones and [TwinDesk Web](#twindesk-web), and from phone to phone.

- **On the phone,** the Flick page is like your own Photos and Files. Pull a file sideways or hold it to take it, tap to open it, and press Select to choose several.
- **A shelf and a Send button:** what you choose waits at the bottom. Drag it all off together, or press Send and it flies off by itself.
- **On the computer,** drag a file over the screen's edge, and it goes on under the pointer on the next screen.
- **Your choice:** turn off the animation, or flicking to a device. More animations are in the [plugin store](#plugins).

[How Flick works](docs/flick.md)

---

<a name="yours"></a>

# 🎨 Yours to arrange

<p align="center">
  <img src=".github/assets/v35-look.jpg" alt="Aether, TwinDesk's look, in dark and light" width="100%">
</p>

- **Home** on computers, Android and iPhone: cards you add, move and resize, each showing the settings you pick.
- **The sidebar and pages, your way:** reorder and group them, and make pages of your own. Each kind of device can have its own arrangement.
- **Themes:** Aether, Simple, or one from the store, in light and dark, with your accent colour. Making your own needs no code.
- **Only what you use:** one window has a switch for every feature. What's off doesn't run.
- **[Eighteen languages](TRANSLATIONS.md),** Arabic, Persian and Hebrew right to left.

What changed in each version is in the [changelog](CHANGELOG.md).

---

<a name="notchie"></a>

# 🐱 Notchie: a dynamic island that does things

<p align="center">
  <a href="https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/notchie"><img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/notchie/overview.png" alt="Notchie's music, windows, devices and calendar pages" width="100%"></a>
</p>

A notch for all your devices, on Mac, Windows and Linux. Keep it at the edge you pick, or as a widget in the taskbar or by the Dock. On a MacBook it uses the real notch.

- **Music** with lyrics, and a little cat that dances to it, or stays off.
- **Your windows and desktops** in a dock, and a shelf that holds files on their way somewhere.
- **Your phone:** control it, and see its notifications and every device's battery.
- **Your day:** calendar, notes and Gemini.

It's a free plugin: **General › Plugins & Modules › Open › Browse**. [More about Notchie](https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/notchie)

---

<a name="plugins"></a>

# 🧩 Plugins

Plugins add whole features to TwinDesk: pages, tools, windows, animations and themes. [Notchie](#notchie) is one of them.

<table>
<tr>
<td width="50%" valign="top">
<a href="https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/ai-agents"><img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/ai-agents/agents.png" alt="The AI agents page with Claude Code and Cursor added"></a><br>
<b>🤖 <a href="https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/ai-agents">AI agents</a></b><br>
Claude, Cursor, Codex and other agents can look up a message, find a contact, save a photo or send a file for you. Every permission is Off, Ask or Allow, a window shows the exact text or file before it goes, and Stop is always there. What an agent reads goes to its provider.
</td>
<td width="50%" valign="top">
<a href="https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/command-palette"><img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/command-palette/home.png" alt="The command palette, listing contacts, notifications and devices"></a><br>
<b>⌘ <a href="https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/command-palette">Command palette</a></b><br>
One shortcut finds and runs anything: actions, devices, contacts, phone apps, notifications, settings and pages. It forgives typos, learns what you use, and lets you message someone or change a setting without opening TwinDesk.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<a href="https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/crossing-animations"><img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/crossing-animations/styles.png" alt="Eight styles: Tide, Aurora, Petals, Constellation, Confetti, Sound bars, Frost and Fireflies"></a><br>
<b>✨ <a href="https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/crossing-animations">Crossing animations</a></b><br>
Eight new ways for your pointer to cross to another computer: Tide, Aurora, Petals, Constellation, Confetti, Sound bars, Frost and Fireflies. Multicolour or any two colours, in your size and speed.
</td>
<td width="50%" valign="top">
<a href="https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/key-mapping"><img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/key-mapping/editor.png" alt="Keys placed on a phone game's picture"></a><br>
<b>🎮 <a href="https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/key-mapping">Key mapping</a></b><br>
Phone games with your keyboard, mouse or controller. Drag a control onto the picture and press its key: movement stick, mouse aim, swipes, skill pads. Each game keeps its own layout. Some online games forbid it, so check their rules.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<a href="https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/automations"><img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/automations/automations.png" alt="A list of rules such as Lock when I walk away"></a><br>
<b>⚡ <a href="https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/automations">Automations</a></b><br>
When this happens, do that. Lock when you walk away, mute for a call, copy sign-in codes: twelve come ready-made, and your own can start from calls, messages, files, battery, Wi-Fi, a time or a shortcut.
</td>
<td width="50%" valign="top">
<a href="https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/localsend"><img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/localsend/send.png" alt="Sending a text to a computer nearby"></a><br>
<b>📡 <a href="https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/localsend">LocalSend</a></b><br>
Files, folders and text to and from any device with the free LocalSend app, right in TwinDesk, all on your own network. You are asked before anything is saved.
</td>
</tr>
</table>

<p align="center">
  <img src=".github/assets/v36-plugins.jpg" alt="Shared notepad and Shared canvas on a phone" width="100%">
</p>

**On your phone too:** a plugin on the computer can have a page in the Android and iPhone apps and in TwinDesk Web. **Shared
notepad** and **Shared canvas** do: write or draw on the phone, and it's on your computers. General › Plugins on the phone chooses which show.

**And more in the store:** the **[Pastels](https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/pastels)** theme in mint, peach and lavender, with accent colours of its own; **[TwinDesk CLI](https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/twindesk-cli)**, twenty-four commands for your terminal and scripts; **[Ping](https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/ping)**, how fast your computers answer; **[Media Library](https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/mesh-library)**, the music and videos of all your computers in one place; **[Flick animations](https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/flick)**, with a UFO, a rocket and a black hole; and **[Neko](https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/neko)**, a cat that chases your pointer from screen to screen.

Add what you want in **General › Plugins & Modules › Open › Browse** (Mac, Windows and Linux). Each one shows
what it may use before you install it. Every plugin is open source and read before it's listed.

<p align="center">
  <a href="https://github.com/InukaAsith/twindesk-plugins"><img src=".github/assets/buttons/get-plugins.png" width="520" alt="Open the plugin store: twindesk-plugins"></a><br>
  <a href="plugins/README.md"><b>See them with pictures</b></a> · <a href="plugins/README.md#build-your-own"><b>Build your own</b></a>
</p>

---

<a name="iphone-headline"></a>
<a name="iphone"></a>

# 📱 iPhone and iPad

<p align="center">
  <img src=".github/assets/v35-banner.jpg" alt="TwinDesk on a computer, an iPad and two iPhones" width="100%">
</p>

Three ways to connect one, together or on their own:

| | What you get | Install |
|---|---|---|
| **[Over Bluetooth](#iphone-bluetooth)** | Its calls, messages, notifications, music and battery on the computer | Nothing: pair it once |
| **[The app](#iphone-app)** | Everything: screen, files, photos, clipboard, camera, sound and remote | [AltStore or SideStore](#altstore) |
| **[TwinDesk Web](#twindesk-web)** | The computer's screen, files, clipboard and remote, in Safari | Nothing: open `twindesk.local` |

<a name="iphone-bluetooth"></a>

## 📞 Calls, messages and notifications

<p align="center">
  <img src=".github/assets/v36-iphone.jpg" alt="An iPhone's Home, Calls and Messages pages on a Windows PC" width="100%">
</p>

Your iPhone rings, and you answer on the computer. A text comes, and you reply from the keyboard. It works over Bluetooth, even
while the TwinDesk app isn't open.

<details>
<summary><b>What works, and how to turn it on</b> <sub>calls, texts, music, battery</sub></summary>

- **Notifications, incoming calls, what plays and the battery** on Mac, Windows and Linux.
- **Calls and Messages pages** on Windows and Linux: answer or decline, see past calls and contacts, and read and answer its texts, which the iPhone sends itself.
- **To turn it on:** Connection has a guide that pairs the iPhone, with a QR code or from the Bluetooth settings. It's off until you do.
- **What it may share** is asked on the iPhone, with switches beside the computer in Settings › Bluetooth.
- **With the app too,** both are one tile on the computer. Connect full adds files, photos and its screen.

</details>

<a name="iphone-app"></a>

## 📱 The app

<p align="center">
  <img src=".github/assets/v35-iphone.jpg" alt="The iPhone app: Home, Media, Remote, Clipboard and Share screen" width="100%">
</p>

A native app for iPhone and iPad. Use the computer's screen from the sofa, or as a second display on an iPad with the Apple Pencil. Your
photos, files and clipboard are on both.

<details>
<summary><b>Everything in the app</b> <sub>screens, files, camera, remote, Shortcuts</sub></summary>

**Screens**

- **The computer's screen on the iPhone or iPad,** mirrored or as a second display, with touch, a touchpad mode and the Apple Pencil as a pen, with pressure, tilt and eraser.
- **Share Screen:** the whole iPhone screen in a window on the computer.

**Files and photos**

- **Files both ways,** *Send to Computer* in the share sheet, and the computer's folder in Files.
- **[Flick](#flick)** photos and files onto the computer.
- **Photos on the computer:** the iPhone's photos and videos, newest first.

**Sound, camera and remote**

- The computer's sound on the iPhone, and the iPhone's camera and microphone on the computer.
- **Remote:** touchpad, keyboard, gamepad and voice typing. **Media:** the computer's Now Playing on the Lock Screen.

**The rest**

- **Clipboard** both ways, and the computer's notifications.
- **Shortcuts and Back Tap:** send the clipboard or files, show the computer's screen, lock it, play or pause.
- **Wi-Fi, USB cable or Bluetooth.** Off screen the session moves onto Bluetooth, and back to Wi-Fi when you open TwinDesk.
- **A tab bar on iPhone** (Liquid Glass on iOS 26), **a sidebar on iPad** with two columns, drag and drop and keyboard shortcuts.

<p align="center">
  <img src=".github/assets/v35-ipad.jpg" alt="The iPad app: Home in dark and light, and Receive screen" width="100%">
  <br><br><img src=".github/assets/v35-iphone-light-dark.jpg" alt="The iPhone app’s Remote and Notifications in light and dark" width="100%">
</p>

</details>

<a name="altstore"></a>

### Install the app

TwinDesk isn't on the App Store yet (that's what [sponsoring](SPONSOR.md) pays for), so you install
the IPA with your own Apple ID:

<p>
  <a href="https://intradeus.github.io/http-protocol-redirector?r=altstore://source?url=https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/altstore.json"><img src=".github/assets/buttons/get-altstore.png" width="240" alt="Add to AltStore"></a><br>
  <a href="https://intradeus.github.io/http-protocol-redirector?r=sidestore://source?url=https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/altstore.json"><img src="https://img.shields.io/badge/Add_to-SideStore-8e5cf6?style=for-the-badge&logo=apple&logoColor=white" alt="Add to SideStore"></a>
  <a href="https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk.ipa"><img src="https://img.shields.io/badge/Download-.ipa-555555?style=for-the-badge" alt="Download the IPA"></a>
</p>

<details>
<summary><b>Step by step</b> <sub>AltStore, SideStore, or let the computer install it</sub></summary>

1. Install [AltStore](https://altstore.io) or [SideStore](https://sidestore.io) on the iPhone.
2. Tap **Add to AltStore** (or SideStore) above on the iPhone, or add this source by hand:<br>
   `https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/altstore.json`
3. Install TwinDesk from the source. It updates from there when a new version is out.

With a free Apple ID, apps installed this way have to be refreshed every 7 days; AltStore and
SideStore do it for you in the background. Needs iOS or iPadOS 16 or later.

**Or let the computer do it** (opt in): the **TwinDesk iPhone** page on Mac, Windows or
Linux signs the app with your own free Apple ID, installs it over the cable or Wi-Fi and refreshes it
before it expires. Updates install the same way.

</details>

<a name="twindesk-web"></a>

## 🌐 TwinDesk Web: no app needed

<p align="center">
  <img src=".github/assets/v36-web.jpg" alt="TwinDesk Web in a browser: Home with the computer, its volume, music, clipboard and notifications, and Flick" width="100%">
</p>

Turn on **TwinDesk Web** on the computer, type **`twindesk.local`** in any browser on the same Wi-Fi, and enter the code once. It works on
an iPhone, an iPad, a Chromebook or a friend's laptop.

<details>
<summary><b>Connect it, step by step</b> <sub>four steps, once</sub></summary>

1. **On the computer,** open TwinDesk › **TwinDesk Web** and switch it on. A pairing code and a QR
   code appear. (Mac, Windows and Linux, in one-to-one and Multi-device mode.)
2. **On the iPhone,** on the same Wi-Fi, open Safari and type **`twindesk.local`**. Or just point the
   Camera at the QR code.
3. **Enter the code once.** That's the pairing. The computer shows the browser in its sidebar as one
   more device.
4. **Optional, recommended:** Share › **Add to Home Screen**. TwinDesk then opens like an app,
   connects by itself, and the computer's notifications arrive as real alerts through Web Push, sent
   by your own computer with no server in between.

</details>

<details>
<summary><b>Everything in the browser</b> <sub>Home, screens, files, remote, camera</sub></summary>

- **Home:** the computer with its battery, quick actions and volume, your shortcuts, what plays, the clipboard and
  notifications, on cards you arrange.
- **Flick, the Deck, the computer's apps** in windows of their own, **plugins' pages**, Activity, Search and voice typing.
- **Receive screen:** the computer's screen, mirrored or as an extra display, with touch, a
  touchpad mode, keyboard, sound and the **Apple Pencil as a pen** on an iPad.
- **Files** both ways, and **Drop**: a chat-like place for notes, links and photos.
- **Clipboard** both ways, the computer's **notifications**, **Ring, Lock and Sleep**.
- **Remote:** trackpad and keyboard, a gamepad (or a real one on the computer), the phone's
  **camera** and **microphone** on the computer.
- **Send screen** through the computer's AirPlay receiver, and **Shortcuts** actions.
- Several computers on the network? The pairing page lists them all to pick from.

</details>

<details>
<summary><b>TwinDesk Web or the app?</b> <sub>side by side</sub></summary>

| | 🌐 **TwinDesk Web** | 📱 **The app** |
|---|---|---|
| **Install** | Nothing. Safari, then *Add to Home Screen* if you like | AltStore, SideStore or any signing tool, with your Apple ID |
| **Best for** | Trying TwinDesk in ten seconds, a borrowed iPad, any laptop or tablet | Everyday use: background link, USB, Bluetooth, Share Screen |
| **Connects over** | Same Wi-Fi | Wi-Fi, USB cable (to a Mac), Bluetooth |
| **The computer's screen** | ✅ mirror or extend, touch, Apple Pencil | ✅ mirror or extend, touch, Apple Pencil |
| **Files, clipboard, notifications, remote, camera, microphone** | ✅ | ✅ |
| **Deck, the computer's apps, plugins' pages** | ✅ | ✅ |
| **The iPhone's own screen on the computer** | through AirPlay | ✅ Share Screen, or AirPlay |
| **Photos on the computer, Shortcuts, Back Tap, Lock Screen media** | Shortcuts | ✅ |

</details>

---

<a name="computers"></a>
<a name="what-it-does"></a>

# 💻 Computer to computer

<p align="center">
  <img src=".github/assets/v35-computers.jpg" alt="The Clipboard, File Sharing, Receive screen and Share screen pages on a Windows PC, connected to a MacBook Air" width="100%">
</p>

A Mac and a Windows PC. Two Macs. A gaming PC and a Linux laptop. Pair any two computers and they
behave like one: one mouse and keyboard, one clipboard, files that go where you drag them, and each
other's screens, apps, cameras and speakers whenever you want them. Every feature has its own page
and its own switch, and nothing runs until you turn it on.

<a name="mouse"></a>

## 🖱 One mouse and keyboard

Push the pointer off the edge of your screen and **keep working on the other computer**, as if they
were one. Your keyboard follows the pointer, and so do Caps Lock, Num Lock, media keys, volume and brightness.
Trackpad gestures (Spaces swipes, pinch to zoom, show desktop) carry over. Each computer's own
trackpad takes its pointer back, shake the mouse to find the pointer, and a double-tap of the hotkey
brings everything home.

<details>
<summary><b>More about the mouse and keyboard</b> <sub>the layout, Cursor lock, crossing with a key, touchpads</sub></summary>

- **Where the other computer is:** drag the screens on the Mouse page to match your desk.
- **Cursor lock** keeps the pointer on the computer it's on: **Scroll Lock** (F14 on a Mac), the
  Mouse page, or the tray and menu bar.
- **Hold a key to cross**: pick Command, Control, Alt or Shift and the pointer leaves
  the screen only while it's held, so it never slips over by accident.
- **Emergency return**: <kbd>Control+Alt+Command+Esc</kbd> (or your own shortcut)
  stops sharing at once and brings the mouse and keyboard home.
- **Linux touchpads** drive the other device with taps, two-finger scrolling and pinch.
- **Over Bluetooth on busy Wi-Fi** (off by default): the pointer and keys ride Bluetooth
  while screens, files and the clipboard stay on Wi-Fi.

</details>

<a name="move-windows"></a>

## 🪟 Move windows

Hold **Right Ctrl** (**Right Command** on a Mac), grab a window and drag it past the edge of the
screen. It moves to the other computer and keeps working there. Let go of it on the way back and it
returns to where you grabbed it.

## 🧩 The other computer's apps, in windows of their own

Open a **Windows app on your Mac** (or a Mac app on your PC) and it gets **a window of its own**,
with its own Dock icon or Start-menu pin. No full remote desktop, just the app you need, next to
your own.

<p align="center">
  <img src=".github/assets/mac-apps.jpg" alt="Chess, Clock and Calculator from one Mac running in their own windows on the other Mac" width="100%">
</p>

## 🖥 Extended display and remote screen

Extend your Mac onto a PC or another Mac with a **real virtual display**, or mirror it. Or bring the
other computer's screen into a window and control it from there.

<details>
<summary><b>Quality, pens and sizes</b> <sub>4K, frame rates, Apple Pencil, Linux</sub></summary>

- **[TdStream](#tdstream)** with H.264 or H.265, hardware encoding with a fallback, up to **4K**. WebRTC where you prefer it.
- **Fastest, Smooth or Steady** playback, a frame-rate cap, and optional frame generation.
- **Pens**: a stylus, a drawing tablet or an Apple Pencil over Sidecar draws on the other
  computer with pressure, tilt and eraser. Real multitouch on Windows.
- **Any size on Windows**: Extend with a custom width and height, 320 to 7680.
- **Linux:** Extend on GNOME and X11, and a guide for KDE Plasma on Wayland.

</details>

<p align="center">
  <img src=".github/assets/v35-screen-window.jpg" alt="The Receive screen page in dark and light, with playback and toolbar choices as pictures" width="100%">
</p>

<a name="files"></a>

## 📁 Files, shared folders and terminal

**Drag files across the screen edge** and drop them anywhere, or copy with <kbd>⌃⌥C</kbd> and
paste with <kbd>⌃⌥V</kbd> (<kbd>Ctrl+Alt+C/V</kbd> on Windows and Linux), into a folder or straight
into the app in front. Send from the macOS Share menu or Explorer's *Send to*, or **share a folder**
that shows up as a network drive on the other side. Big and small, files move on [tdfast2](#tdfast2).
Need a shell? `ssh twindesk` opens one on the other computer, no passwords needed.

<details>
<summary><b>More ways to move files</b> <sub>File Shelf, transfers, QR code</sub></summary>

- **File Shelf:** shake a file while dragging it, and a shelf opens under the pointer to keep files on their way somewhere.
- **Transfers go on:** a large file that was cut off continues from what had arrived. One list pauses, retries and reorders them.
- **Share by QR code:** files, a folder or a text to any phone or computer on your network, without TwinDesk on it.

</details>

<a name="drive"></a>

**TwinDesk Drive** (in File Sharing) keeps **one folder the same on all your
computers**, with no cloud. Each keeps its own copy and works offline; they swap what changed when
they connect. A file changed on two at once keeps both, and deleted files go to the Trash or
Recycle Bin. **Android, iPhone and iPad** keep it and shared folders in sync too, on their
Files page; an iPhone does while TwinDesk is open. [How it works](docs/drive.md).

## 📋 Shared clipboard

Copy on one computer and paste on the other, instantly or when you switch over. **Pictures** go too,
up to 10 MB: take a screenshot with <kbd>Win+Shift+S</kbd> on the PC and paste it on the Mac.
Entries from password managers are skipped, and a Recent list keeps the last few things you copied.
History can also be kept across restarts, encrypted, for a day up to a year.

<p align="center">
  <img src=".github/assets/v35-features.jpg" alt="TwinDesk’s pages: Audio, Photos, Receive screen, Notifications, ReZume and File Sharing" width="100%">
</p>

## 📷 Camera sharing

Show the other computer's camera in a window, or send it to **a webcam every app can pick**:
**TwinDesk Camera** in Zoom, Teams, Meet or the browser. A computer shares its camera only when you
allow it, and a popup there says who is watching. The same works with a [phone's camera](#phone-camera).

<a name="sound-and-microphone"></a>

## 🔊 Sound, microphone, notifications and Wake-on-LAN

Hear one computer's sound on the other, and **use one computer's microphone on the other**, each
way on its own switch. See one computer's notifications on the other as native notifications. Wake
a sleeping computer with Wake-on-LAN. This computer's **game controllers** work on the others too, as an Xbox 360 or
DualShock 4 controller.

## 🧭 Every page on a computer

<details>
<summary><b>See every page</b> <sub>what each one is for</sub></summary>

| Page | What it's for |
|---|---|
| **Home** | Cards you arrange, for what is connected, away or not there yet |
| **Overview** | The other computer at a glance: Ring, Lock, Sleep, Bluetooth, Do not disturb, volume, its clipboard and a drop zone |
| **Connection** | Nearby devices, pairing by code or QR, Bluetooth and Wi-Fi Direct |
| **Share screen / Receive screen** | Extend or mirror onto the other computer, or see and control its screen |
| **Apps** | The other computer's apps in windows of their own |
| **Mouse / Keyboard** | The screen layout, cursor lock, the hotkey, shortcuts that follow the pointer |
| **Clipboard / Notifications / File Sharing** | Each way on its own switch, with Recent, per-app rules and shared folders |
| **Audio / Camera** | Sound and microphone both ways, the camera in a window or as TwinDesk Camera |
| **ReZume** | Continue the other computer's tab, video or document here |
| **TwinDesk Web / AirPlay & SMB** | Phones and browsers with no app, AirPlay mirroring and a folder for the Files app |
| **Multi-device** | [TwinDesk Mesh](#mesh): every device at once |
| **Deck** | The phone's grid of buttons and window space for this computer |
| **TwinDesk iPhone** | Sign, install and refresh the iPhone app with your own Apple ID |
| **Login & UAC** | Windows and Linux: the login screen, UAC and admin windows (TwinDesk Professional, free) |
| **Plugins** | The [plugin store](#plugins), what's installed, and updates |
| **General** | Appearance (Aether, Simple or a theme, light or dark, accent), language, Plugins & Modules, Arrange, Tailscale, permissions, the tour |

Every page but General, About, Connection, Overview and Plugins can be switched off in **General › Plugins & Modules**,
and **search** (<kbd>⌘K</kbd>, <kbd>Ctrl+K</kbd>) finds any setting by what it does, and runs TwinDesk's commands.

</details>

<a name="mesh"></a>

## 🕸 TwinDesk Mesh: every device at once

<p align="center">
  <img src=".github/assets/v22-mesh-desk.jpg" alt="The pointer travelling from a Windows PC across a MacBook and a Linux laptop onto a phone, with the desk map below" width="100%">
</p>

Your laptop, your desktop, the Linux box in the corner and your phone, **all connected at once**,
each talking straight to the others with no hub in between.

- **One mouse, every screen.** Line your devices up on the map once, and the pointer goes from the PC to the Mac to the Linux laptop to the phone.
- **One clipboard.** Copy on any of them, paste on any other. The newest copy wins.
- **One notification pool.** Your phone buzzes, and every computer shows it.

<details>
<summary><b>More in Mesh</b> <sub>one map, every screen, managers, shortcuts</sub></summary>

- **One map for every monitor**: drag every device's monitors into place, and the
  pointer crosses only where they touch, even through an offline device to the next one.
- **Pair once, join all.** A new device paired with one computer meets the rest by itself.
- **Every screen, anywhere**: drag any of this computer's screens onto any device's
  monitor, one screen to several devices or two to one monitor, with up to ten virtual displays.
- **Jump with a shortcut**: 2 to 4 keys put the pointer straight on any device.
- **Every feature, per device**: sound, microphone, camera, clipboard, notifications and
  files with each device at once, by each pair's own choices, and **Who shares what** across the mesh.
- **Mesh managers**: one computer, or your phone, locks, sleeps, restarts or shuts
  down the others, each only once it has accepted on its own screen.
- **Pages follow the device**: pick a TV or a browser, and the pages it can't use stay
  one click away under the computer that can.

</details>

<details>
<summary><b>What's in Mesh, and how it differs</b></summary>

Turn it on in the **Multi-device** page, and off again any time with everything as you left it.
Connecting just two devices? Keep it off: the one-to-one mode does the same with less. The one-to-one
app's pages are here too: files (the fast way, over HTTPS), the Camera, the Remote, the Deck,
TwinDesk iPhone, Modules, TwinDesk Drive and pictures on the clipboard. ReZume works with one device at a time,
picked on its page (picking a computer picks this one there too). The mouse and keyboard over
Bluetooth work between Macs and Windows PCs. Not yet: files dragged to more than one device at a time. The phone connects to
one computer at a time, and Linux joins over the same Wi-Fi only. 
See [docs/mesh.md](docs/mesh.md).

</details>

<a name="full-kvm"></a>

## 🔐 Editions: Standard, Professional and Portable (Windows, Linux)

Every edition is free and open source (GPL-3.0): no account and nothing to pay. Install one over
another any time and your pairings and settings stay. About › Editions in the app shows which one
you have.

- **TwinDesk** (Standard) is the normal download: everything between your computers and phones.
- **TwinDesk Professional (free)** adds a system service that lets TwinDesk's mouse and keyboard
  reach what an app can't: UAC prompts, the lock screen, Ctrl+Alt+Del, windows run as administrator,
  polkit, and the login screen after a restart or sign-out (the **Login & UAC** page, **Login &
  admin** on Linux). It also has **Biometric unlock** (a phone's fingerprint or Face ID, Touch ID or
  Windows Hello unlocks and signs in; on Windows as the default sign-in option or picked from
  Sign-in options) and mesh managers. The Standard edition shows these pages but has none of it
  inside. Its files are the `FullKVM` ones: **[download it](#download-pro)**. [Details](docs/full-kvm.md).
- **TwinDesk Portable** (Windows) is one .exe that runs without installing. As administrator it also
  does the firewall, folder sharing and Wake on LAN; drivers, Login & UAC and the calls' sound need
  the installed app.

All are on every [release](https://github.com/InukaAsith/TwinDesk/releases), and the updater keeps
each on its own edition.

---

<a name="tv"></a>

# 📺 Android TV and Google TV

The biggest screen in the house joins in. **TwinDesk TV** is a tiny app for Android TV 7.0 and later.

- **The computer's screen on the TV,** mirrored or as an extra display, and its sound.
- **Your mouse and keyboard on the TV.** Put it beside your monitor on the map and push the pointer across.
- **Your phone as its trackpad,** and its Connect page finds the TV like another phone.
- **The TV's screen on the computer,** without wireless debugging, and the computer's camera on the TV.
- **Files and the clipboard:** send a video to the TV, paste a link or a search.

[Set it up](docs/guide/getting-started.md#a-tv-android-tv-or-google-tv)

---

<a name="airplay"></a>

# 📺 AirPlay receiver: mirror an iPhone to any computer

<p align="center">
  <img src=".github/assets/v35-airplay.jpg" alt="The AirPlay & SMB page with the Screen Mirroring guide, and the iPhone app’s Share screen page" width="100%">
</p>

AirPlay used to stop at Apple TVs and Macs. **With TwinDesk, a Windows PC and a Linux box are
AirPlay receivers too.** Open Control Center on an iPhone or iPad, tap **Screen Mirroring**, and your
PC is in the list, right next to the Apple TV. Pick it, and the whole iPhone screen appears on the
computer, **with its sound**. A Mac mirrors to it the same way.

<details>
<summary><b>More about AirPlay</b> <sub>what it mirrors, and a folder for the Files app</sub></summary>

- **No app on the iPhone.** It's the AirPlay already built into iOS, iPadOS and macOS.
- **Screen and sound,** for presenting, demos, a game on the big screen, or a video from any app.
- **Video or music only:** tap AirPlay in Photos, Safari, Music or YouTube and pick the computer.
- **On a Mac,** macOS has its own AirPlay Receiver; the page shows where to switch it on and the three taps on the iPhone.
- **Pairs with everything else:** with the iPhone app or [TwinDesk Web](#twindesk-web), mirroring is
  how the iPhone shares its screen; the TwinDesk app can also do it with **Share Screen**.

**Plus SMB for the Files app.** The same page shares a folder on the computer that an iPhone or iPad
adds in **Files › ⋯ › Connect to Server**, so the computer's files sit right next to iCloud Drive.

</details>

---

<a name="android"></a>

# 🤖 Android: a full peer

<p align="center">
  <img src=".github/assets/v35-android-connected.jpg" alt="The computer’s Home for a connected Pixel 9 with shortcuts and quick actions, next to the Android app’s Home and Remote" width="100%">
</p>

Most phone links stop at notifications and a file drop. In TwinDesk your Android phone or tablet is a
**full peer**: it pairs like a computer and gets the same features, plus its calls, texts, photos,
files, apps and camera. On the computer, the phone's **Overview** is one tap from everything:
customizable **Shortcuts** (show its screen, send files, notifications, apps), **Quick actions**
(Wi-Fi, Bluetooth, Do not disturb, torch, ring mode and volume), its battery, signal, network and
storage, the latest clipboard and its most-used apps.

<p align="center">
  <img src=".github/assets/v35-phone-pages.jpg" alt="The Phone apps, Photos, Mouse and Phone Files pages for a connected Pixel 9" width="100%">
</p>

## 📞 Calls and messages

Answer, decline and make your phone's calls from the computer. When it rings, a small window shows
who's calling with **Answer** and **Decline**. With Bluetooth, the computer becomes **the phone's
headset**, so you talk and listen right there. Read and reply to your texts, WhatsApp, Instagram and
Telegram on **Messages**, pictures included, with the people's pictures, search, Delete and a
choice of which chat apps show. A call can **pause what plays on the computer** and play it again
when it ends (Calls › Sound). Calls, and voice chats in apps and games, can also be **heard on the computer without
Bluetooth**. Archive, mark as read or delete a conversation on the phone, or write to several people at once.

<p align="center">
  <img src=".github/assets/v35-phone.jpg" alt="The Calls, Messages, Mirroring and Phone apps pages for the connected phone" width="100%">
</p>

<a name="phone-unlock"></a>

## 🔓 Unlock your phone from the computer

<p align="center">
  <img src=".github/assets/v36-unlock.jpg" alt="The phone's window on the computer: locked with an Unlock button, then asking for Windows Hello" width="100%">
</p>

Leave the phone where it is. A PC's **Windows Hello** or a Mac's **Touch ID** opens its lock screen, from its window or as the pointer reaches it.

<details>
<summary><b>Set it up, and how it stays safe</b> <sub>off by default</sub></summary>

1. **On the computer:** Mirroring › Unlock › **Unlock with a fingerprint**.
2. **On the phone:** General › Unlock › **Unlock with a computer's fingerprint**, then **Add** next to the computer.
3. Type the PIN or password, or draw the pattern, and confirm on the computer. Both show the same code.

- Your PIN stays on the phone, encrypted so that it opens only with the computer's fingerprint. It's never sent.
- It also opens the app lock some makers add.
- It needs the full Android app and its Accessibility service. After the phone restarts, unlock it by hand once.
- On Linux, Unlock asks for the PIN.

[How it works](docs/phone-unlock.md)

</details>

## 📲 Phone apps in windows

Open **single Android apps in windows of their own**, side by side with your desktop apps. Pin them
to the Dock or the Start menu and use them like any other app, with your mouse and real keyboard.
**Mirroring** shows the whole phone in a window instead, over [TdStream](#tdstream) at 30, 60 or 120 fps, with touch, mouse, keyboard and its sound.
Install .apk files on the phone straight from the computer.

<p align="center">
  <img src=".github/assets/phone-on-mac.jpg" alt="The tablet's home screen in a Mac window, and Calculator, Calendar and Clock open as separate Mac windows" width="100%">
</p>

## 🖼 Photos, phone files and Mount

Browse the phone's **photos and videos** by **album**, open any of them big (or in another app with
**Open with…**), save or remove one or many. **Photo backup** copies the albums you choose into a folder on the computer, new photos following.
**Phone Files** browses the phone's whole storage: save, upload, rename, delete, or just drop files
on the page. **Shared folders work both ways.** On a Mac, **Mount** puts the phone in Finder like
any drive.

<a name="phone-camera"></a>

## 📷 Phone camera and microphone

The phone's **back or front camera** in a window on the computer or as the **TwinDesk Camera**
webcam in any video call, mirrored if you like, from 720p to 4K, with its light, zoom and a
snapshot, and the phone **as a microphone** for the computer.

## 🖱 Your mouse and keyboard on the phone

Push the pointer past the screen edge and it **carries on onto the phone**. Type in any Android app
with your real keyboard. **The phone keyboard can be a real USB keyboard**, so every symbol
and accent in the phone's own layout comes out right.

<a name="remote"></a>

## 🎮 Remote, Deck and gamepad

Your phone is a touchpad, a keyboard, a presenter and a game controller for the computer.

<p align="center">
  <img src=".github/assets/v23-remote.jpg" alt="The phone's Remote: a touchpad with a row of keys, and the gamepad laid out like an Xbox controller" width="100%">
</p>

<details>
<summary><b>Everything on the Remote</b> <sub>touchpad, air mouse, gamepads</sub></summary>

- **Touchpad and keyboard** for the couch, with the keys a phone keyboard lacks. A three-finger tap
  is a middle click.
- **Air mouse and Presentation**: point the phone to move the pointer, or run slides
  with a laser pointer. Android, iPhone and Web.
- **On-screen gamepad:** play the computer's games on the phone, with your gamepad see-through over its screen. Android and iPhone.
- **Gamepad,** laid out like an Xbox controller. Its buttons press the keys you choose, or turn on
  **Real gamepad** and the computer sees an actual controller (Windows and Linux).
- **A Bluetooth gamepad for any computer**, the Mac included, with no TwinDesk and no driver there.

</details>

<a name="deck"></a>

**🎛 Deck** (on Android, iPhone and Web): a grid of buttons for the computer, in spaces
and pages. Shortcuts, live sliders for sound and brightness, Bluetooth devices, the sound output,
files and saved scripts opened like a double-click, a dashboard with coding agents and build status, and a full-screen mode with widgets. Its
**window space** shows the computer's windows: tap apps, pick a layout and they're arranged, or save
a set and arrange it again with one tap.

## 🖥 Tablet as a second screen

Turn a tablet or phone into an **extra monitor**. **Extend** for more desktop space, or **Mirror**
to show what's on your screen. Use touch as the mouse, or switch on touchpad mode.

<p align="center">
  <img src=".github/assets/v35-second-screen.jpg" alt="The Share screen page in dark and light: Mirror, Extend and quality" width="100%">
</p>

## 📤 Files, clipboard, notifications, media and sound

Copy on one and paste on the other, send a file from any share menu, and answer notifications from the computer.

<details>
<summary><b>See what goes each way</b> <sub>files, clipboard, notifications, media, sound, internet</sub></summary>

- **Files.** *Send to computer* or *Copy to computer* from any Android app's share menu; from the
  computer, the Share menu, *Send to*, a drag across the screen edge or <kbd>⌃⌥C</kbd> / <kbd>Ctrl+Alt+C</kbd>.
- **Clipboard.** Text and pictures both ways, the phone's screenshots included.
- **Notifications.** The phone's on the computer as native notifications, or in TwinDesk's own
  pop-ups with Reply, buttons, pictures and live progress; per app Show, No pop-ups or Hide, paused
  on a schedule, one-time codes copied by themselves; and the other way around.
- **Media.** What's playing on the phone, with play, pause, skip and seek on the computer, and the
  computer's Now Playing on the phone.
- **Sound.** The phone's sound on the computer, or the computer's on the phone.
- **Internet.** The phone's connection for this computer.
- **Which Mac display**: pick the monitor an Android phone mirrors, from the Screen page
  or the viewer's toolbar.

</details>

## 🧭 Every page for a phone

<details>
<summary><b>See every page</b> <sub>on the computer and on the phone</sub></summary>

| On the computer | On the phone |
|---|---|
| **Overview** with Shortcuts and Quick actions, **Connection** | **Overview** with the computer's Ring, Lock, Sleep and volume, **Connect** |
| **Messages, Calls, Photos, Apps** | **Screen:** be the computer's second screen, or see its screen |
| **Mirroring, Share screen** | **Files:** send, copy and receive |
| **Mouse, Keyboard, Remote** | **Remote:** touchpad, keyboard, gamepad |
| **Clipboard, Notifications, File Sharing, Phone Files, Mount** | **ReZume, Clipboard, Notifications, Sound, Media, Camera** |
| **Audio, Camera, ReZume** | **General:** name, theme and accent, language, background, permissions |

<p align="center">
  <img src=".github/assets/v35-android.jpg" alt="The Android app: Home, Screen, Files and Activity" width="100%">
</p>

</details>

<a name="phone-to-phone"></a>

## 🤝 Phone to phone

**Android to Android, iPhone to iPhone, Android to iPhone.** Pair two phones like a computer, then
share the clipboard, notifications, files both ways, photos, messages and screens. Either phone can
host, and a phone-to-phone session takes the computer's place while it lasts.

---

<a name="rezume"></a>

# 🔁 ReZume: pick up right where you left off

<p align="center">
  <img src=".github/assets/v35-rezume.jpg" alt="The ReZume page in dark and light: web pages, videos, documents and app windows" width="100%">
</p>

You were reading something on the PC. You sit down at the Mac. A button is already waiting in the
Dock: **Continue**. Click it and the same page is open, the video is at the same second, the
document is ready to edit.

- **Web pages,** read straight from the browser's address bar, opened in your default browser.
- **Videos at the same moment:** YouTube, Vimeo, Twitch, Dailymotion or a video file.
- **Documents three ways:** a **Preview** copy, **Edit** the original live (save on the Mac, it's
  saved on the PC), or the app's own **Window** streamed across.
- **Phone ↔ computer:** the phone's tab or app on the computer, and *Open on computer* in the share sheet.
- **Off until you turn it on,** and a document's path never leaves the device.

<details>
<summary><b>How ReZume reads what you're doing, and what it never sends</b></summary>

| From | What | How it's read |
|---|---|---|
| Windows | Browser tab | The address bar through UI Automation, else the browser's own files |
| Windows | Document | Windows' Recent list matched to the window title; else the app's command line, PotPlayer's and VLC's lists, or Store apps (Photos, Media Player) by the app in their frame |
| Mac | Browser tab | Safari and Chromium browsers through Apple Events (asked once per browser); Firefox from its session |
| Mac | Document | The front window's document; for VLC, IINA and others, Spotlight's most recently used file of the name in the title |
| Linux | Browser tab | The address bar through AT-SPI (X11 and Wayland), else Firefox's session or Chromium's history |
| Linux | Document | `recently-used.xbel` and KDE's recent documents matched to the window title, or VLC's list |
| Phone | Tab or app | TwinDesk's Accessibility (full app), or wireless debugging when that's off |

- **Off until you turn it on,** one switch for the pair. Until then nothing is read and nothing is asked.
- **A document's path never leaves the device.** Only its name and size do, and the file goes only
  to the side that asked for it.
- **Edit** shares only that one file (and the lock and temporary files the app makes beside it),
  over WebDAV inside TLS with the session's own certificate and a secret path. It's unmounted when
  the session ends.
- **Preview** copies live in a cache folder that's emptied when TwinDesk quits.
- **Only `http` and `https` addresses are ever opened.**
- **Allowlists:** every app ReZume has met is listed with a switch, how often it was sent and when.
  New apps can start allowed or blocked.

The full design is in [docs/rezume.md](docs/rezume.md).

</details>

<a name="connections"></a>

# 📡 Connections

<p align="center">
  <img src=".github/assets/v21-connections.jpg" alt="Same Wi-Fi, Bluetooth LE, Wi-Fi Direct, phone hotspot and USB cable" width="100%">
</p>

You never have to choose. TwinDesk uses the same network when there is one, moves a phone onto the
**USB cable** when you plug it in, and falls back to **Bluetooth** when the Wi-Fi goes: on a train,
or in a café whose guest Wi-Fi blocks devices. When a screen or a big file needs more than Bluetooth,
TwinDesk **brings up a direct Wi-Fi link** for as long as it's needed. Away from home, devices on
the same **Tailscale** network find each other too.

<details>
<summary><b>What works over which link</b></summary>

| | Same Wi-Fi | USB cable | Bluetooth | + Wi-Fi Direct or hotspot |
|---|:-:|:-:|:-:|:-:|
| Session, clipboard text, notifications | ✅ | ✅ | ✅ | ✅ |
| Mouse and keyboard, remote | ✅ | ✅ | ✅ | ✅ |
| Calls and texts | ✅ | ✅ | ✅ | ✅ |
| Screens, apps, cameras, files, photos, clipboard pictures | ✅ | ✅ | moves to Wi-Fi Direct | ✅ |
| Terminal between computers (`ssh twindesk`) | ✅ | — | on Wi-Fi Direct | ✅ |

Who can turn up over Bluetooth is up to you: **Bluetooth with phones** (on) and **Bluetooth with
computers** (off until you want it), on the Connection page.

</details>

---

<a name="apps"></a>

# 🧭 Every TwinDesk app

The same TwinDesk runs on Mac, Windows and Linux. The phone apps and TwinDesk Web connect to any of
them.

✅ yes · ◐ partly · ✗ no · — doesn't apply

<details>
<summary><b>What each app can do</b></summary>

| | Mac | Windows | Linux | Android | iPhone and iPad | TwinDesk Web |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| **Get it** | .dmg, Homebrew | installer, Portable | .deb, AppImage, Arch, Nix | .apk | .ipa, sideloaded | nothing to install: a browser, or add it to the Home Screen |
| **Connecting** | | | | | | |
| Same Wi-Fi | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| USB cable | ✅ phones | ✅ Android | ✅ Android | ✅ | ◐ to a Mac | ✗ |
| Bluetooth | ✅ | ✅ | ✅ | ✅ | ✅ | ✗ |
| Wi-Fi Direct or hotspot | ✅ | ✅ | ✅ | ✅ | ✗ | ✗ |
| Several devices at once ([Mesh](#mesh)) | ✅ | ✅ | ◐ same Wi-Fi only | ◐ one computer at a time | ◐ one computer at a time | ◐ one computer at a time |
| Phone to phone | — | — | — | ✅ | ✅ | — |
| **Mouse and keyboard** | | | | | | |
| Shares its mouse and keyboard | ✅ | ✅ | ✅ | — | — | — |
| The pointer carries onto it | ✅ | ✅ | ✅ | ✅ | ✗ | ✗ |
| Drag windows to another computer | ✅ | ✅ | ◐ Xorg | — | — | — |
| Remote: touchpad, keyboard and gamepad | — | — | — | ✅ | ✅ | ✅ |
| Real gamepad on the computer | — | — | — | ✅ | ✅ | ✅ |
| Bluetooth gamepad, no TwinDesk on the computer | — | — | — | ✅ | ✗ | ✗ |
| **Screens and apps** | | | | | | |
| Shows its screen on another device | ✅ | ✅ | ✅ | ✅ | ✅ | ◐ not in Safari on iPhone |
| Extends onto another device | ✅ | ✅ | ◐ GNOME, Sway, X11 | — | — | — |
| Sees and controls a computer's screen | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Apple Pencil as a pen on the computer | — | — | — | — | ✅ iPad | ✅ iPad |
| Its apps in windows on another computer | ✅ | ✅ | ◐ Xorg | ✅ | ✗ | — |
| **Files and clipboard** | | | | | | |
| Clipboard, text and pictures | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Send files both ways | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Drag files across the screen edge | ✅ | ✅ | ◐ out of Linux on Xorg | ✅ | ✗ | ✗ |
| TwinDesk Drive and synced folders | ✅ | ✅ | ✅ | ✅ Android 11+ | ✅ while open | ✗ |
| Shared folder | ✅ | ✅ | ✅ | ✅ both ways | ◐ the computer's, in Files | ◐ the computer's |
| Its photos and files on the computer | — | — | — | ✅ | ◐ photos, the app's files | ✗ |
| Drop: messages and files, like a chat | — | — | — | ✗ | ✗ | ✅ |
| Terminal (`ssh twindesk`) | ✅ | ✅ | ✅ | — | — | — |
| **Camera and sound** | | | | | | |
| Its camera as a webcam on a computer | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Its microphone on a computer | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Plays a computer's sound | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Its sound on the computer | ✅ | ✅ | ✅ | ✅ | ◐ through AirPlay | ✗ |
| **Phone and more** | | | | | | |
| Calls answered on the computer | — | — | — | ✅ | ✅ [over Bluetooth](#iphone-bluetooth) | ✗ |
| Texts, WhatsApp, Instagram, Telegram | — | — | — | ✅ | ◐ texts, on Windows and Linux | ✗ |
| Its notifications on the computer | ✅ | ✅ | ✅ | ✅ | ✅ over Bluetooth | ✗ |
| The computer's notifications here | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ when added to the Home Screen |
| Media controls | ✅ | ✅ | ✅ | ✅ both ways | ◐ the computer's, on the Lock Screen | ✗ |
| [ReZume](#rezume) | ✅ | ✅ | ✅ | ✅ | ✗ | ✗ |

Most of the ✗ on iPhone and iPad come from iOS itself: an app there can't be driven by another device's
mouse, for example. Calls, texts and notifications come over Bluetooth instead.

</details>

---

<a name="compare"></a>

# ⚖️ How it compares

Most tools do one part of this: a shared mouse and keyboard, a phone link, a second screen or file
sending. TwinDesk does all of them in one app, on every platform. These tables were made in
November 2026. If something here is out of date or wrong, please
[open an issue](https://github.com/InukaAsith/TwinDesk/issues) and it will be fixed.

✅ yes · ◐ partly · ✗ no · — not confirmed

<details>
<summary><b>Computer to computer</b></summary>

| | **TwinDesk** | Synergy 3 | Deskflow | ShareMouse | Mouse without Borders | Universal Control |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| Platforms | Mac, Windows, Linux | Mac, Windows, Linux | Mac, Windows, Linux | Mac, Windows | Windows | Mac, iPad |
| Linux on Wayland | ✅ | ◐ | ✅ | ✗ | ✗ | ✗ |
| Mouse and keyboard across the edge | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Trackpad gestures and media keys carry over | ✅ | ✗ | ✗ | ✗ | ✗ | ✅ |
| Shared clipboard, text | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Shared clipboard, pictures | ✅ | ◐ | ◐ | — | ✅ | ✅ |
| Drag files across the edge | ✅ | — | ✗ | ✅ | ✅ (small files) | ✅ |
| Drag windows to the other computer | ✅ | ✗ | ✗ | ✗ | ✗ | ✗ |
| The other computer's apps in windows of their own | ✅ | ✗ | ✗ | ✗ | ✗ | ✗ |
| Extended display and remote screen | ✅ | ✗ | ✗ | ✗ | ✗ | ✗ |
| Camera as a webcam on the other computer | ✅ | ✗ | ✗ | ✗ | ✗ | ✗ |
| Sound and microphone between computers | ✅ | ✗ | ✗ | ✗ | ✗ | ✗ |
| Notifications from the other computer | ✅ | ✗ | ✗ | ✗ | ✗ | ✗ |
| Shared folders and a terminal | ✅ | ✗ | ✗ | ✗ | ✗ | ✗ |
| Wake-on-LAN | ✅ | ✗ | ✗ | — | ✗ | ✗ |
| Three or more computers | ✅ ([Mesh](#mesh)) | ✅ | ✅ | ✅ | ✅ (up to 4) | ✅ (up to 3) |
| Works without a shared network | ✅ Bluetooth, Wi-Fi Direct | ✗ | ✗ | ✗ | ✗ | ✅ |
| At the login and lock screen | ◐ [TwinDesk Professional](#full-kvm), Windows and Linux | ✅ | ✅ | ✅ | ◐ | ✗ |
| Works with Barrier and Input Leap | ✗ | ✗ | ✅ | ✗ | ✗ | ✗ |
| Input travels over | UDP ([TdV3](#tdv3)), TCP fallback | TCP | TCP | TCP | TCP | Apple's own |
| Account or licence | none | licence | none | licence | none | Apple ID |
| Price | free | paid | free | free and paid | free | free |

</details>

<details>
<summary><b>Phone to computer</b></summary>

| | **TwinDesk** | Phone Link | KDE Connect | Apple Continuity | scrcpy | LocalSend |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| Computers | Mac, Windows, Linux | Windows | Linux, Windows, Mac | Mac | Mac, Windows, Linux | all |
| Phones | Android, iPhone and iPad | Android, iPhone (fewer features) | Android, iPhone (fewer features) | iPhone, iPad | Android | all |
| Notifications | ✅ both ways | ✅ | ✅ both ways | ✅ | ✗ | ✗ |
| Answer calls, talk through the computer | ✅ | ✅ | ◐ alerts, mute | ✅ | ✗ | ✗ |
| Texts | ✅ SMS, WhatsApp, Instagram, Telegram | ✅ SMS | ✅ SMS | ✅ iMessage, SMS | ✗ | ✗ |
| Phone screen mirroring and control | ✅ | ✅ some phones | ✗ | ✅ not in the EU | ✅ | ✗ |
| Phone apps in windows of their own | ✅ | ✅ some phones | ✗ | ✗ | ◐ | ✗ |
| Photos | ✅ | ✅ | ◐ | ✅ iCloud | ✗ | ✗ |
| The phone's whole storage | ✅ | ◐ | ✅ | ✗ | ✗ | ✗ |
| Send files both ways | ✅ | ✅ | ✅ | ✅ AirDrop | ◐ | ✅ |
| Clipboard | ✅ text and pictures | ✅ | ✅ text | ✅ | ✅ | ✗ |
| Phone as a webcam | ✅ | ✅ | ✗ | ✅ | ✅ | ✗ |
| Phone as a microphone | ✅ | ✗ | ✗ | ✅ | ◐ | ✗ |
| Tablet as a second screen | ✅ | ✗ | ✗ | ✅ Sidecar, iPad | ✗ | ✗ |
| Phone as touchpad, keyboard or remote | ✅ | ◐ | ✅ | ✗ | ✗ | ✗ |
| Phone as a gamepad, or a real controller | ✅ | ✗ | ✗ | ✗ | ✗ | ✗ |
| The computer's mouse carries onto the phone | ✅ | ✗ | ✗ | ✅ iPad | ◐ in its window | ✗ |
| Media controls | ✅ | ✅ | ✅ | ◐ | ✗ | ✗ |
| USB, Bluetooth, Wi-Fi Direct | ✅ all three | ◐ | ◐ | ✅ | USB, Wi-Fi | ✗ same network |
| Setup | an app; wireless debugging for screen, apps and camera | built into Windows | an app | built in | USB debugging | an app |
| Account | none | Microsoft account | none | Apple ID | none | none |

</details>

---

<a name="get-started"></a>

# 🚀 Get started

1. **Download** TwinDesk for each computer and your phone ([above](#download)). On an iPhone you can
   skip this: use [TwinDesk Web](#twindesk-web).
2. **Open it on both.** They find each other on the same network, over Bluetooth, or over a USB cable for a phone.
3. **Pair once** by comparing a code or scanning a QR code (on a USB cable, just click Allow). From then on they connect by themselves.
4. **Turn on what you want.** Every feature starts off and isn't even loaded until you switch it on.

The [user guide](docs/guide/README.md) has the steps for each OS, [troubleshooting](docs/guide/troubleshooting.md)
and the [known limitations](docs/guide/known-limitations.md).

For an Android phone's screen, apps and camera in windows, TwinDesk walks you through turning on
wireless debugging once ([details](#wireless-debugging)). Files, clipboard, calls and photos work
without it.

| Pair | What you get |
|---|---|
| Mac ↔ Windows PC, Mac ↔ Mac, PC ↔ PC | Every computer feature |
| Linux ↔ Mac, PC or Linux | Every computer feature ([a few differences](#linux)) |
| Android ↔ Mac, Windows or Linux | Every phone and tablet feature (Real gamepad on Windows and Linux) |
| iPhone or iPad ↔ Mac, Windows or Linux | The [app's features](#iphone-app), or [TwinDesk Web](#twindesk-web) with no app |
| Any browser ↔ Mac, Windows or Linux | [TwinDesk Web](#twindesk-web): screen, files, clipboard, notifications, remote |
| Phone ↔ phone | Clipboard, notifications, files, photos, messages and screens ([more](#phone-to-phone)) |
| All of them at once | [TwinDesk Mesh](#mesh) |

<a name="privacy"></a>

## Privacy

TwinDesk only talks to devices you've paired with, directly over your own network, Bluetooth, a
direct Wi-Fi link, a cable, or your own Tailscale network or relay. There are no accounts, no telemetry and no cloud. Your calls,
texts, photos and camera go straight from the phone to your computer and nowhere else. Pairing
locks out an address that keeps guessing wrong. The only internet request is an update check
against GitHub's public releases, which you can turn off.

<a name="code-signing"></a>

## Code signing policy

Free code signing on Windows provided by [SignPath.io](https://about.signpath.io), certificate by
[SignPath Foundation](https://signpath.org).

Only the Windows installers built from this repository by the **Build Windows** GitHub Actions
workflow, on GitHub-hosted runners, are signed. Every signing request is approved by hand.

- Committers and reviewers: [@InukaAsith](https://github.com/InukaAsith) (outside [contributors](https://github.com/InukaAsith/TwinDesk/graphs/contributors) send pull requests, which he reviews before merging)
- Approvers: [@InukaAsith](https://github.com/InukaAsith)

This program will not transfer any information to other networked systems unless specifically
requested by the user or the person installing or operating it (see [Privacy](#privacy) above:
the only automatic request is the update check against GitHub's releases, which can be turned off).

<br>

---

Everything below is for the curious and for people building TwinDesk themselves.

<a name="linux"></a>
<details>
<summary><h2>🐧 Linux</h2> <sub>X11 and Wayland, shared folders, Extend, virtual camera and gamepad</sub></summary>

On Linux, TwinDesk runs on both X11 and Wayland. On Wayland, the mouse and keyboard go through
evdev and uinput (the Setup screen grants access once), screens are captured through the desktop
portal, and the clipboard goes through wl-clipboard. A few things work a little differently:

- **Input access on Wayland.** Reading `/dev/input` means reading every key typed, so it goes to
  TwinDesk's helper alone: Setup's Fix installs a setgid `input` copy of the helper (the NixOS module a
  wrapper) and never adds your account to the `input` group. General › Input access › Remove undoes it.
  Details and the manual undo are in [docs/nixos.md](docs/nixos.md#1-wayland-mouse--keyboard-kvm).

- **Shared folder.** Sharing uses Samba. The first time, one password prompt installs it if it's
  missing and adds a network-only account. The other computer's folder is connected with GVFS
  and shows in the file manager's sidebar.
- **Copy and paste files.** <kbd>Ctrl+Alt+C</kbd> copies what's selected in the file manager in
  front (or files you already copied), and <kbd>Ctrl+Alt+V</kbd> pastes into the file manager
  window in front (else Downloads). Right-click › *Send to* works in Nautilus, Nemo, Caja,
  Dolphin and Thunar.
- **Dragging files across the edge.** Files dragged in from the other computer are dropped into
  the folder under the pointer, or the desktop. On Wayland, they go to the file manager window in
  front. Dragging files out of Linux needs an Xorg session.
- **Extend.** On GNOME (Wayland) it uses Mutter's own virtual monitor; pick "Virtual remote
  monitor" when the desktop asks which screen to share. On X11 it switches on a spare output of
  the graphics driver (not available on NVIDIA's driver). That needs a small helper, which the
  .deb installs; with the AppImage, Share screen › *TwinDesk virtual display* › Install puts it in
  once, with your password. On Sway it adds a screen sized to the phone.
- **Apps and ReZume windows.** Opening this computer's apps on the other side needs an Xorg session.
- **Virtual camera and gamepad.** TwinDesk Camera is a v4l2loopback device, and Real gamepad a
  uinput controller ("TwinDesk Gamepad"); each asks for your password once, the first time it's
  turned on.
- **Bluetooth and Wi-Fi Direct.** Bluetooth LE goes through BlueZ, and direct Wi-Fi links through
  NetworkManager, hosted beside the computer's own Wi-Fi where the adapter allows (2.4 GHz groups
  for a phone).
- **The input lane.** If firewalld blocks inbound UDP, the UDP lane never comes up and input stays
  on the session.
- **Android phone.** Everything in [Android](#android-in-detail) works on Linux too. The package
  carries adb; the Setup screen's firewall fix opens mDNS (5353/udp) so the phone's wireless
  debugging is found.

</details>

<a name="android-in-detail"></a>
<details>
<summary><h2>🤖 Android in detail</h2> <sub>the phone app page by page, and wireless debugging</sub></summary>

Install TwinDesk on the phone, open it next to TwinDesk on the computer and pair from Connect ›
Nearby, or scan the computer's QR code. The phone needs Android 10, and Android 11 for everything
that goes through wireless debugging.

### The phone app

Tabs at the bottom on a phone (Overview, Connect, Screen, Files, More), a sidebar on a tablet. Every
page names the computer it's connected to:

| Page | What it does |
|---|---|
| **Overview** | The computer you're connected to, its TwinDesk version, Ring, Lock, Sleep and its volume |
| **Connect** | Connect, Disconnect and Switch, nearby computers to pair with, QR pairing, Bluetooth, and the wireless debugging card until that's set up |
| **Screen** | Use the phone as a screen for the computer: Mirror, or Extend the desktop onto it, with touch or touchpad mode |
| **Files** | Send files, copy them to paste on the computer, and see where the computer's files land |
| **ReZume** | Continue the computer's page or document here, and send this phone's to the computer |
| **Mouse** | The computer's mouse on the phone across the screen edge, Full (ADB) or Limited control |
| **Keyboard** | The computer's keyboard types on the phone, every key as a key, so any layout works |
| **Remote** | The phone as the computer's touchpad and keyboard, or as a gamepad |
| **Calls, Messages, Photos** | What the computer may use: calls, texts and the gallery |
| **Clipboard, Notifications, Sound, Camera** | Each way on its own switch |
| **General** | The phone's name, the theme and accent, background running, and the permissions TwinDesk uses |

And outside the app:

- **Share sheet:** *Send to computer*, *Copy to computer* and *Open on computer* in every app's Share menu.
- **Quick Settings tiles:** *Send clipboard* and *Wireless debugging*.
- **The ongoing notification** shows what's connected, with Exit.
- **The computer can install the full app** over wireless debugging (Phone page › Notifications
  from the phone): Play Protect blocks downloaded apps that read notifications or texts, or use
  Accessibility, so the download leaves those out and the computer adds them. Settings and pairing stay.

<a name="wireless-debugging"></a>

### Wireless debugging

Files, the clipboard and notifications work right away. The phone's screen, its apps in windows,
touch, your mouse and keyboard on the phone and its sound go through **wireless debugging**, which
TwinDesk pairs with once:

- Until it's paired, a card on Connect (on the computer and on the phone) walks you through it.
  Open *Developer options › Wireless debugging › Pair device with pairing code* on the phone and
  type the 6-digit code on the computer, or on the phone in TwinDesk's notification.
- After that TwinDesk switches wireless debugging on by itself when it needs it, follows it to its
  new port every time it restarts, and keeps the pairing from expiring. Phones that switch it off
  on every Wi-Fi change or screen lock (MIUI, HyperOS) get it switched back on as soon as they're
  unlocked. Wireless debugging only runs while **USB debugging** is on too, so TwinDesk turns both on.
- **Xiaomi, Redmi and POCO** also need *Developer options › USB debugging (Security settings)* for
  touch, mouse and keyboard. Without it the screen shows but input is refused.
- **Limited** control works without wireless debugging, through TwinDesk's Accessibility in the full app.
- **On a Mac, the phone in Finder.** Turn it on in the Mount page and click Mount: the phone shows
  under Locations like any server.

</details>

<a name="how-it-works"></a>
<details>
<summary><h2>⚙️ How it works</h2> <sub>the engine, the window, the native helpers, the Rust lane and the links between devices</sub></summary>

<p align="center">
  <img src=".github/assets/how-it-works.svg" alt="Architecture: TwinDesk’s engine and a native helper on each computer, linked by a TLS control channel, WebRTC media and system services" width="100%">
</p>

Each computer runs TwinDesk's **engine** (C++, `core/engine`): pairing, the link, and the state machines. Its **window** is a second
small program (`core/shell`) that draws the pages with the system's own web view, and is gone when you close it. Next to it runs a small **native helper** for everything the OS keeps to itself:
capturing and injecting input, virtual displays, gestures, window capture and native drag and drop.
Inside each helper, **tdfast** (Rust) runs the input lane, [TdV3](#tdv3).

| Folder | What's in it |
|---|---|
| `core/engine/` | The engine of every computer's TwinDesk (C++17) |
| `core/shell/` | Its window, tray and menus on each system |
| `core/screen/` `core/tdstream/` | Capturing, encoding and showing screens, and TdStream, which carries them ([how](docs/tdstream.md)) |
| `mac/` | The Mac's pages and packaging |
| `mac-helper/` | macOS helper (Swift): virtual display, event tap, input injection, audio, apps, SMB |
| `windows/` | The pages on Windows, and the installer |
| `windows-helper/` | Windows helper (C#): hooks, SendInput, Raw Input touchpad, window capture, native drag |
| `linux/` | The pages on Linux, and its packages |
| `linux-helper/` | Linux helper (C): XInput2 / XTest on X11, evdev / uinput on Wayland, XRandR, window list, XDND edge strip |
| `core/tdfast/` | The input lane, TdV3 and tdv2 (Rust, C ABI), linked into every helper |
| `android/` | Android app (Kotlin, Jetpack Compose); the computers drive the phone through adb and [scrcpy](https://github.com/Genymobile/scrcpy)'s server |
| `ios/` | iPhone and iPad app (SwiftUI, iOS 16+): the app, the Share Screen broadcast extension and the share extension, built in CI into an unsigned IPA |
| `web/` | TwinDesk Web, the browser client each computer serves at `twindesk.local` (a PWA with Web Push) |
| `shared/` | The pages every computer's app shares, their texts in 19 languages and icons |

The link between two devices is one TLS session wherever it runs: on the local network, through
a phone's USB cable (adb), or through **Bluetooth LE** (a GATT pipe of TwinDesk's own). When a session on Bluetooth needs bandwidth, TwinDesk brings up a
**Wi-Fi Direct** group or joins a phone's hotspot, moves the session onto it, and takes it down
again once nothing needs it.

Beside the session run **TdV3** for input, **tdfast2** for files and **TdStream** for screens and sound, or WebRTC where TdStream
finds no way. Each is negotiated when two devices connect, and falls back by itself.

Ports: TCP **47800** (the session and files), UDP **47801** (discovery), and the input lane, screens and files
on ports the two sides agree on per session. General › Advanced can change the TCP and UDP port, or send
everything through the one TCP port ([how](docs/protocol.md#ports-of-your-own-922)). Both are off unless you set them.

</details>

<a name="build-and-run"></a>
<details>
<summary><h2>🛠 Build and run</h2> <sub>macOS, Windows, Linux, NixOS, Android and GitHub Actions</sub></summary>

You need [Rust](https://rustup.rs) and a C++17 compiler on every platform, and [Node.js](https://nodejs.org) 20+ to put the packages
together. `core/engine` also has its tests (`core/engine/test`).

### macOS (13 Ventura or later)

```sh
core/build-app-mac.sh           # core/shell/out/TwinDesk.app, for this Mac's architecture
```

It fetches and builds its own OpenSSL, libpng and Opus, and signs the app with a certificate of its own, made the first time in
`~/.twindesk-signing` (keep a backup). macOS keeps permissions per signature, so with the same certificate they carry over an update.
On first launch TwinDesk asks for **Screen Recording**, **Accessibility** and **Input Monitoring** once.

### Windows 10 / 11

In a Visual Studio x64 prompt, with Rust's `x86_64` and `aarch64-pc-windows-msvc` targets and OpenSSL:

```bat
core\shell\build-windows.cmd
core\screen\build-windows.cmd
core\engine\test\build-windows.cmd engine
windows-helper\build.cmd
cd windows
npm install
node installer/build.js release x64 arm64            :: the installers, in windows\dist
node installer/build.js release portable x64 arm64   :: TwinDesk Portable
```

It wants Microsoft's WebView2 installer as `windows\dist\MicrosoftEdgeWebview2Setup.exe`; `packages.yml` shows each step.

### Linux (X11 or Wayland)

```sh
docker build -t twindesk-release linux/installer
docker run --rm -v "$PWD:/src" twindesk-release sh linux/installer/build-programs.sh
cd linux && npm install && node installer/build.js release   # AppImage and .deb in linux/dist/
```

The Setup screen walks you through the rest. On Wayland that means input access (one admin prompt, then log out and back in once).

<a name="nixos--nix-flakes"></a>

#### NixOS & Nix Flakes

The `flake.nix` gives TwinDesk 3.6.5 for now, with its package, dev shell and NixOS module:

```sh
nix run github:InukaAsith/TwinDesk   # run directly
nix develop                           # development environment
```

```nix
{
  programs.twindesk = {
    enable = true;
    user = "yourusername"; # adds to input/uinput groups for Wayland KVM
  };
}
```

See [docs/nixos.md](docs/nixos.md) for full options (firewall, Wi-Fi Direct capability wrappers,
virtual displays, and more).

### Android

```sh
cd android
./gradlew assembleRelease        # JDK 17+; app/build/outputs/apk/{standard,full}/release/
```

`standard` is the build people download. `full` adds notification access, the SMS permissions
(Messages) and the Accessibility service, which Play Protect blocks in downloaded apps; the computers
install it over wireless debugging.

<a name="github-actions"></a>

### GitHub Actions

**TwinDesk 4 installers** and **TwinDesk 4 for Linux** (Actions tab › Run workflow) make every file of a release, put each over the last
release's and see that it starts: the Windows installers, Pro and Portable (x64 and ARM), the Mac's disk images, the APKs, and Linux's
.deb, AppImage and Arch packages. With a release's tag they put the files on it. **Build iOS** makes the unsigned IPA.
Set the `ANDROID_KEYSTORE` secret to the key the Android app is signed with (`base64 -i ~/.android/debug.keystore`), and
`MAC_SIGNING_P12` to the Mac's certificate: only then they go over the ones people have. `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` sign
the Windows files, if set.

</details>

## Thanks

TwinDesk wouldn't be what it is without these people, who carried the biggest parts:

- **Sithara Punchihewa** ([@sitharapunchihewa](https://github.com/sitharapunchihewa)): the idea of TwinDesk on every platform in the first place, and much of the testing and code since.
- **Erdoğan Yeşil** ([@erdodo](https://github.com/erdodo)): the mesh that Multi-device is built on ([#29](https://github.com/InukaAsith/TwinDesk/pull/29)), and [#8](https://github.com/InukaAsith/TwinDesk/pull/8) and [#9](https://github.com/InukaAsith/TwinDesk/pull/9).
- **Ricardo Ortega Magaña** ([@icariantk](https://github.com/icariantk)): Multi-device rebuilt per device, every feature with every device at once, Monitor 2 per device, Who shares what, Lock together, Debug for the whole mesh and fixes across all platforms ([#344](https://github.com/InukaAsith/TwinDesk/pull/344), [#246](https://github.com/InukaAsith/TwinDesk/pull/246)).
- [@alexfoxtm](https://github.com/alexfoxtm): the phone's Displays & desktops, sharper pinch to zoom, touchpad feedback, the Connection troubleshooter, the socket plumbing behind them, a Mac with no display, sleep and wake, and many fixes ([#264](https://github.com/InukaAsith/TwinDesk/pull/264), [#286](https://github.com/InukaAsith/TwinDesk/pull/286), [#288](https://github.com/InukaAsith/TwinDesk/pull/288), [#289](https://github.com/InukaAsith/TwinDesk/pull/289), [#303](https://github.com/InukaAsith/TwinDesk/pull/303), [#219](https://github.com/InukaAsith/TwinDesk/pull/219), [#280](https://github.com/InukaAsith/TwinDesk/pull/280), [#284](https://github.com/InukaAsith/TwinDesk/pull/284), [#294](https://github.com/InukaAsith/TwinDesk/pull/294), [#301](https://github.com/InukaAsith/TwinDesk/pull/301), [#269](https://github.com/InukaAsith/TwinDesk/pull/269), [#270](https://github.com/InukaAsith/TwinDesk/pull/270), [#271](https://github.com/InukaAsith/TwinDesk/pull/271), [#299](https://github.com/InukaAsith/TwinDesk/pull/299), [#300](https://github.com/InukaAsith/TwinDesk/pull/300), [#304](https://github.com/InukaAsith/TwinDesk/pull/304), [#307](https://github.com/InukaAsith/TwinDesk/pull/307)).
- [@benzntech](https://github.com/benzntech): the phone's camera ([#48](https://github.com/InukaAsith/TwinDesk/pull/48)), Developer ID signing and notarization ([#40](https://github.com/InukaAsith/TwinDesk/pull/40)) and the Mac's downloads ([#39](https://github.com/InukaAsith/TwinDesk/pull/39)).
- [@DevPsycho-07](https://github.com/DevPsycho-07): the phone as a remote ([#44](https://github.com/InukaAsith/TwinDesk/pull/44)), screenshots across the clipboard ([#45](https://github.com/InukaAsith/TwinDesk/pull/45)), phone window controls ([#46](https://github.com/InukaAsith/TwinDesk/pull/46)) and phone fixes ([#43](https://github.com/InukaAsith/TwinDesk/pull/43)).

And everyone else who sent a pull request:

- [@VISHVAJITH-REDDY](https://github.com/VISHVAJITH-REDDY): Full KVM, Multi-device, Messenger and logging fixes, and notarizing the DMG ([#338](https://github.com/InukaAsith/TwinDesk/pull/338), [#340](https://github.com/InukaAsith/TwinDesk/pull/340), [#341](https://github.com/InukaAsith/TwinDesk/pull/341), [#342](https://github.com/InukaAsith/TwinDesk/pull/342), [#343](https://github.com/InukaAsith/TwinDesk/pull/343))
- [@hughesyadaddy](https://github.com/hughesyadaddy): the fast input lane in Multi-device, one link per pair of computers, Ctrl+Space on the Mac ([#274](https://github.com/InukaAsith/TwinDesk/pull/274), [#275](https://github.com/InukaAsith/TwinDesk/pull/275), [#243](https://github.com/InukaAsith/TwinDesk/pull/243), [#129](https://github.com/InukaAsith/TwinDesk/pull/129))
- [@ari7hkm](https://github.com/ari7hkm): pairing lockout ([#138](https://github.com/InukaAsith/TwinDesk/pull/138)) and the DPAPI-sealed passphrase ([#139](https://github.com/InukaAsith/TwinDesk/pull/139))
- [@Southertly](https://github.com/Southertly): Simplified Chinese ([#110](https://github.com/InukaAsith/TwinDesk/pull/110)) and Windows fixes ([#106](https://github.com/InukaAsith/TwinDesk/pull/106)–[#109](https://github.com/InukaAsith/TwinDesk/pull/109))
- [@youyouhdhd](https://github.com/youyouhdhd): Windows screen capture with the real pointer and several networks ([#235](https://github.com/InukaAsith/TwinDesk/pull/235), [#236](https://github.com/InukaAsith/TwinDesk/pull/236))
- [@pengusto](https://github.com/pengusto): cursor portals ([#177](https://github.com/InukaAsith/TwinDesk/pull/177))
- [@jairo-ab](https://github.com/jairo-ab): languages for the phone and the web ([#156](https://github.com/InukaAsith/TwinDesk/pull/156))
- [@ShivanshuKantPrasad](https://github.com/ShivanshuKantPrasad): the Nix flake brought up to date with Full KVM on NixOS ([#281](https://github.com/InukaAsith/TwinDesk/pull/281)); [@m-uvex](https://github.com/m-uvex): the first Nix flake and NixOS module ([#37](https://github.com/InukaAsith/TwinDesk/pull/37))
- [@cashflowbeatz](https://github.com/cashflowbeatz): session, input and transfer fixes ([#117](https://github.com/InukaAsith/TwinDesk/pull/117))
- [@Ahmedcodedk](https://github.com/Ahmedcodedk): Wayland fixes ([#113](https://github.com/InukaAsith/TwinDesk/pull/113), [#120](https://github.com/InukaAsith/TwinDesk/pull/120))
- [@VighneshKunjir](https://github.com/VighneshKunjir): safer received files ([#78](https://github.com/InukaAsith/TwinDesk/pull/78)–[#80](https://github.com/InukaAsith/TwinDesk/pull/80))
- [@atse25029-collab](https://github.com/atse25029-collab): WhatsApp and Instagram in phone windows ([#42](https://github.com/InukaAsith/TwinDesk/pull/42)) and the arrow-keys swipe ([#82](https://github.com/InukaAsith/TwinDesk/pull/82))
- [@philopaterwaheed](https://github.com/philopaterwaheed): Cursor lock ([#49](https://github.com/InukaAsith/TwinDesk/pull/49))
- [@ghustanov](https://github.com/ghustanov): wireless debugging's auto-off ([#31](https://github.com/InukaAsith/TwinDesk/pull/31)) and the Mac helpers' Info.plist ([#30](https://github.com/InukaAsith/TwinDesk/pull/30))
- [@Jay-Prajapati01](https://github.com/Jay-Prajapati01): signed Windows installers ([#13](https://github.com/InukaAsith/TwinDesk/pull/13))
- [@OAK06](https://github.com/OAK06) ([#318](https://github.com/InukaAsith/TwinDesk/pull/318)), [@vullnetlimani](https://github.com/vullnetlimani) ([#334](https://github.com/InukaAsith/TwinDesk/pull/334)), [@DistroAgnostic](https://github.com/DistroAgnostic) ([#268](https://github.com/InukaAsith/TwinDesk/pull/268)), [@GlazeCookie](https://github.com/GlazeCookie) ([#95](https://github.com/InukaAsith/TwinDesk/pull/95)), [@iiiiiuri](https://github.com/iiiiiuri) ([#85](https://github.com/InukaAsith/TwinDesk/pull/85)), [@AmriteshKhare](https://github.com/AmriteshKhare) ([#76](https://github.com/InukaAsith/TwinDesk/pull/76)), [@jayden99236](https://github.com/jayden99236) ([#71](https://github.com/InukaAsith/TwinDesk/pull/71))
- Languages: [@hasanmostafa0103](https://github.com/hasanmostafa0103) (Arabic) and [@amirwolf512k](https://github.com/amirwolf512k) (Persian); the rest are in [TRANSLATIONS.md](TRANSLATIONS.md)
- Also: [@vv7r](https://github.com/vv7r), [@tirtadhi](https://github.com/tirtadhi), [@wwlWang](https://github.com/wwlWang), [@icariantk](https://github.com/icariantk), [@DavidGao520](https://github.com/DavidGao520), [@r1shabhsharma05](https://github.com/r1shabhsharma05), [@Alamgir-Office](https://github.com/Alamgir-Office), [@nullifyr](https://github.com/nullifyr), [@m2kyungmin](https://github.com/m2kyungmin), [@nxbeeeel](https://github.com/nxbeeeel), [@bercedev](https://github.com/bercedev), [@vaibhav011286](https://github.com/vaibhav011286) and [@qianeric-backup](https://github.com/qianeric-backup) ([what each did](CHANGELOG.md))
- And: [@sandikodev](https://github.com/sandikodev), [@rudycelekli](https://github.com/rudycelekli), [@kaileyventures](https://github.com/kaileyventures), [@polang233](https://github.com/polang233), [@lbonini94](https://github.com/lbonini94), [@brzuchal](https://github.com/brzuchal), [@albanobattistella](https://github.com/albanobattistella), [@atharva9167j](https://github.com/atharva9167j), [@tirtadhi](https://github.com/tirtadhi) and [@Velesey](https://github.com/Velesey) ([what each did](CHANGELOG.md#340))

And thanks to everyone who reports problems and shares ideas in the [issues](https://github.com/InukaAsith/TwinDesk/issues).

## License

TwinDesk is free software, licensed under the [GNU General Public License v3.0](LICENSE).
Copyright © 2026 inukaasith.

Parts are adapted from [DeskPad](https://github.com/Stengo/DeskPad) (MIT). See [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES)
for details.

---

The AirPlay receiver (Windows and Linux) is adapted from [UxPlay](https://github.com/FDH2/UxPlay) and the projects it builds on; see [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
AirPlay, Apple TV, iPhone, iPad and Mac are trademarks of Apple Inc. TwinDesk is not affiliated with or endorsed by Apple.
