## TwinDesk 4: fully native

**[⬇️ Download TwinDesk from twindesk.org](https://twindesk.org/download/)**, or pick a file below.

<p align="center"><img src="https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/.github/assets/v40-native.jpg" alt="Meet TwinDesk 4" width="100%"></p>

**The fastest remote and local screen sharing, with the lowest latency. The fastest KVM. The fastest phone mirroring, with key mapping. The fastest way to send files.** And the phone link with the most features, all in one free, open-source app for Windows, Mac, Linux, Android and iPhone.

| | TwinDesk 4 | |
|---|---|---|
| 🖥 **Screen sharing and remote desktop** | **16 ms** screen to screen | Moonlight with Sunshine: 34 ms at best. **2.1× lower latency** |
| 🖱 **KVM: one mouse and keyboard** | **1.5 ms** to the next screen | Barrier: 11 ms. **7× lower latency**, and 85× lower than TwinDesk 3.4 |
| 📁 **Sending files** | **764 MB/s** | scp: 516 MB/s, rsync: 517 MB/s. **1.5× faster**, and 10,000 small files 2.5× faster than TwinDesk 3 |
| 📱 **Phone mirroring** | on TdStream, up to 120 fps | with your keyboard and mouse mapped to phone games |
| 🪶 **Memory in the tray** | **75 MB** | TwinDesk 3.4: 654 MB. **8.7× less** |

<sub>[How these were measured](#how-these-were-measured)</sub>

- **The best phone link:** calls, messages, notifications, photos, apps in windows, the camera as a webcam, clipboard and files, with Android and iPhone.
- **The best KVM and connectivity tool for your computers:** Windows, Mac and Linux, across the screen's edge, with files, sound, shared folders and a terminal.
- **The best-in-line remote desktop:** see and control a computer beside you or far away. On the same Wi-Fi, by cable, over **Tailscale** from anywhere, or with no network at all over Bluetooth and Wi-Fi Direct.

## What changed

TwinDesk is rewritten. The app on Windows, Mac and Linux is now native C++, with no Electron and no Node.js. Same pages, same settings, same pairings: install it over the TwinDesk you have and go on.

- **A fifth of the download:** the Windows installer is 29 MB, where 3.6.5's is 133.

## TdStream: screens with less delay

<p align="center"><img src="https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/.github/assets/v40-stream.jpg" alt="TdStream: 16 ms screen to screen" width="100%"></p>

**TdStream** is TwinDesk's own way to send a screen: encrypted, with lost packets repaired on the way and no queue of old pictures. It takes **16 ms** from one screen to the other at 1080p and 60 fps, where Moonlight with Sunshine takes 34 to 46. Its slowest 5 % take 21 to 24 ms, theirs 41 to 53. Sound has a lane of its own.

It's used by itself when both sides run TwinDesk 4; with an older one, or in a browser, screens go as before. Android and iPhone show a computer's screen with it too.

## The mouse, files and everything else

- **The mouse and keyboard** have an engine of their own, apart from everything that could hold them up.
- **Files** have a new engine too, tdfast2: 764 MB/s where TwinDesk 3.6 sent 530.
- **Engines in use** (General › Advanced) names what your session runs on.
- **Android:** a computer's screen has a *Statistics* button, and looking for your computer takes less battery.

<p align="center"><img src="https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/.github/assets/v40-home.jpg" alt="Home with a phone connected" width="100%"></p>

## A new look

- **A new, flat logo and a title bar of TwinDesk's own.** Pick any earlier logo in General › Appearance, on Android and iPhone too.
- **Phones find each other from the start:** phones, tablets and TVs are in Nearby beside the computers, with the switches on Home.
- **iPhone:** General in sections, and Clipboard and Notifications that fit the screen.
- **Gamepad has a page of its own.**

## Plugins

<p align="center"><img src="https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/.github/assets/v40-plugins.jpg" alt="The plugin store" width="100%"></p>

Your plugins keep working. New for those who write them:

- **Record on the phone:** a plugin's page on Android can take a short recording after a tap, with a sign on the screen while it does ([how](https://github.com/InukaAsith/TwinDesk/blob/main/docs/plugins.md)).
- **The trackpad's edges** as sliders, and the light under the keys.

## Introducing Flick

<p align="center"><img src="https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/.github/assets/v36-flick.gif" alt="A photo pulled off the phone flies onto the computer, three more go with Send, and one comes back" width="100%"></p>

Throw a photo off your phone and watch it land on your computer. **Flick** moves files between computers, phones and the browser, and you see them leave one screen and come in on the other. [Watch the video](https://github.com/InukaAsith/TwinDesk/releases/download/v3.6.3/TwinDesk-3.6.3-Flick.mp4)

- **From the phone:** pull a photo or file sideways, off any side of the screen.
- **A shelf and Send:** choose several and they wait on a shelf. Drag them off together, or press Send.
- **Phone to phone,** and **from TwinDesk Web** to the computer.
- **From the computer:** drag a file over the edge, and it goes on under the pointer on the next screen.
- **Your choice:** turn off the animation, or flicking to a device.

[How Flick works](https://github.com/InukaAsith/TwinDesk/blob/main/docs/flick.md)

## How these were measured

On a test bench; your devices add their own screen and network. [Every number, and how](https://github.com/InukaAsith/TwinDesk/blob/main/docs/benchmarks.md).

- **Screens:** 1080p at 60 fps, from painted on one screen to seen on the other, TwinDesk and Moonlight with Sunshine on the same computer and the same stable test network, without a graphics card.
- **The pointer:** crossing to the next screen with the edge's resistance off, TwinDesk 4 and Barrier 2.4 on the same computer, without a network. 85× is against TwinDesk 3.4's 150 ms, measured at 1.7.
- **Files:** a 1 GB file from memory to memory on one four-core Linux computer, encrypted, the middle of five runs (scp of three, rsync of two). Between your devices the network sets the limit.
- **Memory:** hidden in the tray on Linux, every program's resident memory added up, compared with TwinDesk 3.4.

## Before you update

- **Update every device you pair.** An older TwinDesk still connects; what's new comes on once both sides have it.
- **Windows on ARM** runs TwinDesk 4 through Windows' own x64 support, so it needs Windows 11.
- **Linux** needs GTK 3 and WebKitGTK 4.1: the packages bring them, for the AppImage install them yourself (`libwebkit2gtk-4.1-0` on Debian and Ubuntu).
- **NixOS:** the flake gives TwinDesk 3.6.5 for now.
- **Something not right?** [Tell us](https://github.com/InukaAsith/TwinDesk/issues). [TwinDesk 3.6.5](https://github.com/InukaAsith/TwinDesk/releases/tag/v3.6.5) is still there.

## ⬇️ Get TwinDesk 4.0.0

Pick your device. Every computer and phone you pair should run 4.0.0; an older one still connects, and a new feature turns on once both sides have it.

#### Standard

| Device | Download | Runs on |
|---|---|---|
| 🪟 **Windows** | [Installer x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-Setup-4.0.0.exe) · [Installer ARM](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-Setup-4.0.0-arm64.exe) | Windows 10 or 11 (ARM: Windows 11 on ARM) |
| 🍎 **Mac** | [Apple silicon](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-4.0.0-arm64.dmg) · [Intel](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-4.0.0-x64_Intel.dmg) | macOS 13 Ventura or newer |
| 🤖 **Android** | [Full](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-4.0.0-full.apk) · [Limited](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-4.0.0.apk) | Android 10 or newer (wireless debugging: 11). Full adds notification access, SMS and Accessibility |
| 📺 **Android TV** | [TwinDesk TV](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-TV-4.0.0.apk) | Android TV 7.0 or newer |
| 📱 **iPhone and iPad** | [TwinDesk.ipa](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk.ipa) | iOS and iPadOS 16 or newer, sideloaded |
| 🐧 **Linux** | [.deb x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-4.0.0-amd64.deb) · [.deb ARM](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-4.0.0-arm64.deb) · [AppImage x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-4.0.0-x86_64.AppImage) · [AppImage ARM](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-4.0.0-arm64.AppImage) · [Arch x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/twindesk-bin-4.0.0-1-x86_64.pkg.tar.zst) | .deb: Debian, Ubuntu and their family. AppImage: most 64-bit distributions |
| 🌐 **Any browser** | Turn on **TwinDesk Web** on a computer, then open `twindesk.local` | Any recent browser |

#### Pro (free)

Everything in Standard, plus a system service, so the mouse and keyboard also reach UAC prompts, the lock screen, Ctrl+Alt+Del and (System-wide) the login screen. Pro adds biometric unlock from your phone and can manage the mesh. It installs over Standard.

| Device | Download | Runs on |
|---|---|---|
| 🪟 **Windows** | [Installer x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-FullKVM-Setup-4.0.0.exe) · [Installer ARM](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-FullKVM-Setup-4.0.0-arm64.exe) | Windows 10 or 11 |
| 🐧 **Linux** | [.deb x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-FullKVM-4.0.0-amd64.deb) · [.deb ARM](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-FullKVM-4.0.0-arm64.deb) · [AppImage x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-FullKVM-4.0.0-x86_64.AppImage) · [AppImage ARM](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-FullKVM-4.0.0-arm64.AppImage) · [Arch x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/twindesk-fullkvm-bin-4.0.0-1-x86_64.pkg.tar.zst) | As Standard |

#### Portable

No install. Without administrator rights it does everything that doesn't need them; run as administrator it also sets up the firewall, folder sharing and Wake on LAN.

| Device | Download | Runs on |
|---|---|---|
| 🪟 **Windows** | [x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-Portable-4.0.0.exe) · [ARM](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-Portable-4.0.0-arm64.exe) | Windows 10 or 11 |
| 🐧 **Linux** | [AppImage x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-4.0.0-x86_64.AppImage) · [AppImage ARM](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/TwinDesk-4.0.0-arm64.AppImage) | Most 64-bit distributions |

**Other ways to install.** Mac: `brew install --cask inukaasith/twindesk/twindesk`. Debian and Ubuntu: the [APT repository](https://inukaasith.github.io/twindesk-apt). iPhone: add the [AltStore / SideStore source](https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/altstore.json) and updates come to you.

**Verify a download.** [SHA256SUMS.txt](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.0/SHA256SUMS.txt) has the SHA-256 of every file here. In the folder you downloaded to: `shasum -a 256 -c SHA256SUMS.txt --ignore-missing` (Mac, Linux) or `Get-FileHash .\TwinDesk-Setup-4.0.0.exe` (Windows PowerShell).

## Introducing Notchie

**[Notchie](https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/notchie)** is a notch for all your devices, a dynamic island that does things. It's a plugin for Windows, Mac and Linux, and stands at the edge you pick. On a MacBook it uses the real notch. Get it in **General › Plugins & Modules › Open › Browse**; it needs 3.4.2 or newer.

<a href="https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/notchie"><img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/notchie/overview.png" alt="Notchie's music page"></a>

<table>
<tr>
<td width="50%" valign="top">
<img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/notchie/windows.png" alt="A dock for windows and desktops"><br>
<b>A dock for windows and desktops</b><br>
Switch apps, drag a window to snap it, or move it to another desktop.
</td>
<td width="50%" valign="top">
<img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/notchie/devices.png" alt="Your phone and computers"><br>
<b>Your phone and computers</b><br>
See the screen, change music and volume, ring it, read and answer notifications.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/notchie/music.png" alt="Music and live lyrics"><br>
<b>Music and live lyrics</b><br>
For this computer and your phone. At rest, the cover and a small wave.
</td>
<td width="50%" valign="top">
<img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/notchie/shelf.png" alt="A shelf for files"><br>
<b>A shelf for files</b><br>
Drop files on it, keep them at hand, or send them to a device.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/notchie/today.png" alt="Your day"><br>
<b>Your day</b><br>
Tasks, a calendar link, a focus timer, and what comes next at a glance.
</td>
<td width="50%" valign="top">
<img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/notchie/notes.png" alt="Notes, copies and Gemini"><br>
<b>Notes, copies and Gemini</b><br>
Notes, the last texts you copied, and Gemini with your own API key. What you ask goes to Google.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/notchie/hide.png" alt="Out of the way in a click"><br>
<b>Out of the way in a click</b><br>
Right-click and it slips off the screen. Rest at the middle of the edge and it comes back.
</td>
<td width="50%" valign="top">
<img src="https://raw.githubusercontent.com/InukaAsith/twindesk-plugins/main/media/notchie/notchie.png" alt="And Notchie"><br>
<b>And Notchie</b><br>
It dances to your music, kisses back and gets cross when poked. Dress it up, or turn it off.
</td>
</tr>
</table>

<details>
<summary><b>Everything new in 4.0.0</b></summary>

- **A title bar of TwinDesk's own** on Windows and Linux (#990 by [@anonysoul](https://github.com/anonysoul)). The logo and name head the sidebar, and glide up into the bar once you scroll. General › Appearance › Logo and name keeps them in the title bar instead.
- **A new, flat logo.** No box around it on the Windows taskbar and in Start. On Macs with Liquid Glass its pointer is of real glass. 3.6.5's Liquid Glass, Flat, 3.6.4's, Classic and Classic Light are there to pick, and now **on Android and iPhone too** (General › Appearance › App icon).
- **Android's icon** follows the launcher's shape, with room around the logo, a dark and a light ground, and themed icons.
- **Scrolling is direct:** a page no longer holds the scroll back between its sections.
- **Phones find each other from the start:** Connect with phones is on, unless you turned it off. Home has its switch, and one for Discoverable over Bluetooth.
- **Connection on phones** shows phones, tablets and TVs beside the computers, in Nearby.
- **iPhone: General in sections,** as on Android, and Clipboard and Notifications with a line each for Share and Receive.
- **The first start** has a page for Flick, as it looks, and the plugin store.
- **Gamepad has a page of its own** on the computer, with a phone connected.
- **Tailscale:** a phone's screen and sound connect to Macs, Linux and one-to-one Windows through a relay on the computer (#980 by [@hardiksethi22](https://github.com/hardiksethi22)).
- **Biometric unlock with Windows** works again from Android and iPhone, and Home no longer shows a card for it twice (#947 by [@anonysoul](https://github.com/anonysoul)). On Android, the key that wraps the unlock message no longer asks for a fingerprint itself; the key that signs still does, each time.
- **Fixes** by [@r1shabhsharma05](https://github.com/r1shabhsharma05): the computers' quiet check (#966), keep history after a failed key (#970), no copy from a left-out app (#964), the Send to shortcut (#965), the Mac's network defaults (#973), saved pair settings (#976), files pasted in the same moment (#978), the laser after its window closes (#979), shortcut names and languages on the web page (#971, #972), and the invited phone when another connects (#977).
- **Fixes** by [@Furqan136](https://github.com/Furqan136): a window whose page crashed is replaced (#983), the input lane stays up as the pointer crosses (#982), the network adapters are looked up less often (#974), the portable launcher leaves a running TwinDesk's files alone (#960), and a test on Windows (#975).
- **Linux on Wayland:** a push at the screen's edge from another device opens the dock and the hot corner (#989 by [@Alamgir-Office](https://github.com/Alamgir-Office)).
- **Sidebar tidied,** right-to-left included (#948 by [@hardiksethi22](https://github.com/hardiksethi22)), and Turkish capitals (#984 by [@mehmedyusufo](https://github.com/mehmedyusufo)).

**From 3.6.4 and 3.6.5**

- **Less work for video and sound:** screens, AirPlay and sound copy less as they come in, and each update of the app's state takes less than half the time.
- **Mac:** TwinDesk's helper no longer uses 34 to 60 % of a processor core, which also stopped the pointer from crossing.
- **Screen sharing:** large pictures leave at the network's speed, not the video's.
- **iPhone and iPad:** Home changes smoothly as a computer connects or goes, and as the app opens.
- **Android TV:** one network client for all its connections and files, and nothing that runs each second without a phone connected.
- **The window opens in every language again:** 3.6.4's computer apps froze on the start screen in any language but English.
- **A new logo in Liquid Glass,** everywhere: without a box in the apps and on the Windows taskbar, on a larger one in the Dock, Start and on phones. General › Appearance › Logo also has Flat, 3.6.4's and Classic, each automatic, dark or light.
- **Opens faster from the tray,** by about a fifth: the window reads its styles and scripts from a few files. The start screen is a still picture, gone as soon as the window is ready, with the version at the bottom.
- **A click in a page's own menu** (Connection, General and the others) is there at once, without gliding, and Connect is inside the address box.
- **Home's Controller card** goes away when the phone's gamepad closes, not only when the phone disconnects.
- **A faster start:** the window opens at once with TwinDesk's logo and a load bar in it, and the app's own files load from one pack.
- **Snappier:** a page opens on the press, and Connect and Disconnect show a loading ring at once.
- **Less memory:** about 8 to 14 MB less with the window open, as the app's own text takes less than half the room in memory. The file engine (19 MB) no longer runs for computers nearby that aren't paired with this one, and hidden windows for sound and pop-ups go when unused.
- **Android TV: its screen on the computer** without wireless debugging. Android asks on the TV first (#921 by [@anonysoul](https://github.com/anonysoul)).
- **Android TV: the computer's camera on the TV** (#918 by [@anonysoul](https://github.com/anonysoul)).
- **Android TV in 19 languages,** with a choice in General (#921 by [@anonysoul](https://github.com/anonysoul)).
- **Android TV stays light:** one network client for all its connections and files, nothing that runs each second without a phone connected, and a smaller download than 3.6.3's, languages included.
- **Unlock the computer from the phone's Home, Remote and screen** with a button, on Android and iPhone (#921 by [@anonysoul](https://github.com/anonysoul)).
- **Camera and Controller are two pages** on the computer, each with its own icon and its own switch in Plugins & Modules (#921 by [@anonysoul](https://github.com/anonysoul)).
- **Korean (한국어)** on every app: the computers and Android by [@flslwl1412](https://github.com/flslwl1412) (#913), and iPhone, iPad, Android TV and TwinDesk Web.
- **Choose TwinDesk's ports** (#922): General › Advanced has a TCP port and a UDP port, and **Everything through one port** for networks that open only one: screens, sound, files, mouse and keyboard all use the TCP port. Off unless you set them; a change needs a restart.
- **Flick on Wayland** (Hyprland, KDE, niri and sway) shows its light and files at the edge, and bends the screen where the desktop allows it (by Felipe Nogueira).
- **Mac: the pointer keeps crossing,** and TwinDesk's helper no longer uses 34 to 60 % of a processor core (#895; fixes by [@hasanmostafa0103](https://github.com/hasanmostafa0103) #896, [@centopw](https://github.com/centopw) #917 and [@nullifyr](https://github.com/nullifyr) #920).
- **Mac: the sidebar scrolls below the window's buttons,** not behind them (#924 by [@hardiksethi22](https://github.com/hardiksethi22)).
- **Mac:** its screen no longer opens without a picture the first time (#898 by [@hasanmostafa0103](https://github.com/hasanmostafa0103)).
- **Extend in full screen on a Windows PC:** the Mac's screen takes that monitor's size (#900 by [@hasanmostafa0103](https://github.com/hasanmostafa0103)).
- **Screen sharing:** large pictures leave at the network's speed, not the video's, and connections no longer lose a way through while they start.
- **A screen's window without a picture** says what it waits for, with Close in the middle.
- **iPhone, connected anew:** on Windows, switching to TwinDesk only lets go of its Bluetooth and nothing else disconnects, and Hybrid shows what plays.
- **iPhone and iPad:** Home changes smoothly as a computer connects or goes, and as the app opens.
- **iPhone's page on the computer:** Show more is whole again, and Messages is as tall as the window.
- **iPhone:** Disconnect lasts until someone connects again (#909 by [@icariantk](https://github.com/icariantk)).
- **Notifications turned on** show the other devices' here too.
- **Icons:** Android, iPhone and Android TV have icons of their own on Home, Plugins is a puzzle piece, and the pages' colours match everywhere.
- **Home is shorter:** its cards are as tall as what's in them, and Pair a phone has its code beside the words, with a way to Connection.
- **Text boxes and the Pro, Mesh and Portable badges** have the new look, and no text lies under a button in a narrow window.
- **Android tablets:** the logo is level with the page's title.
- **Slow Wi-Fi:** a phone's long list of apps no longer ends the connection while it is still arriving (#945 by [@bercedev](https://github.com/bercedev)).
- **Android:** a slow update download is no longer cut off after 20 seconds (#908 by [@bercedev](https://github.com/bercedev)).
- **Multi-device on Windows:** a computer near over Bluetooth can be paired (#946 by [@animatorluffy](https://github.com/animatorluffy)).
- **Multi-device:** a nearby phone's tile connects, also with its screen on a cable (#910 by [@icariantk](https://github.com/icariantk)).
- **Plugins:** installing one no longer holds up the mouse and keyboard (#912 by [@icariantk](https://github.com/icariantk)).
- **Log:** a second start says it hands over to the TwinDesk already running (#911 by [@icariantk](https://github.com/icariantk)).
- **Turkish** is complete (#914 by [@mehmedyusufo](https://github.com/mehmedyusufo)).
- **Send to:** one entry for each computer when names match (#874 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **iPhone:** beta versions are compared in the right order (#877 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Handing over a video** keeps its time on YouTube Music and Vimeo (#879 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Activity:** search finds words with accents (#881 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Linux:** app names and commands with escapes are read as written (#883 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Windows:** TwinDesk's right-click menu tries again when it couldn't be added (#885 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Mac:** apps with a # or ? in their name stay whole in the Dock (#887 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Shared folders:** a folder isn't taken for another whose name starts the same (#889 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Relay:** phones that were waiting are offered again after a reconnect (#891 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **The phone's internet on the computer:** it is asked about once at a time (#893 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Send to, on Windows:** files for two computers that are away both wait for them (#940 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Mac:** files dragged in that couldn't all be sent no longer leave an empty stand-in; the rest arrives (#942 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Mac:** two looks for the same computer at once both get their answer (#941 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **A TV nearby:** shows as a TV on every computer (#937 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Relay:** a phone that waits stays listed when an earlier session of it ends (#939 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Linux:** a finished transfer no longer leaves its progress notification up (#938 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Android:** a phone is never offered the TV's app as its update (#943 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Android:** unlocking when near no longer counts a missing reading (#944 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Deck:** an address with a port, like server:8080/page, opens whole (#935 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **What's new:** numbered lists go on counting after a paragraph (#936 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).

</details>

<details>
<summary><b>More from 3.6.3: iPhone, plugins on your phone, TwinDesk Web, phone unlock</b></summary>

## iPhone, connected anew

<p align="center"><img src="https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/.github/assets/v36-iphone.jpg" alt="An iPhone's Home, Calls and Messages on a Windows PC" width="100%"></p>

Its **notifications, calls, music and battery** come over Bluetooth, even while the TwinDesk app isn't open. On Windows and Linux an iPhone now has its own **Home, Calls and Messages**: answer or decline, see past calls and contacts, and read and answer its texts. It's off until you turn it on, and Connection has a guide that pairs it.

## Plugins on your phone

<p align="center"><img src="https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/.github/assets/v36-plugins.jpg" alt="Shared notepad and Shared canvas on a phone" width="100%"></p>

A plugin on the computer can have a page on Android, iPhone and TwinDesk Web. The first are **Shared notepad** and **Shared canvas**, a whiteboard you draw on from both. General › Plugins on the phone chooses which show.

## A new TwinDesk Web

<p align="center"><img src="https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/.github/assets/v36-web.jpg" alt="TwinDesk Web: the new Home, and Flick" width="100%"></p>

The new look and a new Home, the Deck, the computer's apps in windows of their own, plugins' pages, Flick, Activity, Search and voice typing, in any browser.

## Unlock your phone with your PC

<p align="center"><img src="https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/.github/assets/v36-unlock.jpg" alt="The phone's window on a PC: locked with an Unlock button, then asking for Windows Hello" width="100%"></p>

**Windows Hello** on a PC, or **Touch ID** on a Mac, opens your Android phone's lock screen: press Unlock in the phone's window, or just move the pointer onto it. Your PIN stays on the phone, encrypted, and is never sent. It's off by default: turn it on in Mirroring on the computer, then add the computer in General › Unlock on the phone. It needs the full Android app. [How it works](https://github.com/InukaAsith/TwinDesk/blob/main/docs/phone-unlock.md)

## Also new

- **On-screen gamepad:** play the computer's games on your phone, with your gamepad see-through over the picture.
- **Drag photos, videos and files straight out of TwinDesk** onto the desktop, a folder or an app.
- **Arabic (العربية) and Persian (فارسی),** right to left, on every app.
- **ADB uses far less of the network:** about a tenth for sound over Wi-Fi.
- **The Windows installer** no longer runs a helper from the temporary folder, which some antivirus programs took for a trojan.

> [!NOTE]
> Update every device you pair: Flick's animation, phone to phone and plugins' pages need 3.6.3 or newer on both sides.

## New in 3.6.3

- **Flick looks the same on every screen:** as a file leaves or comes in, the edge glows and the screen bends, on Android and iPhone as on the computers.
- **Nine animations, each through an opening of its own:** a ringed portal for the rocket and the UFO, a whirlpool, a storm with lightning, ice, parting clouds and more. They're in the Flick plugin 1.2.0, and your phone shows the one you pick on the computer.
- **iPhone Duo and Galaxy Z Fold:** open, TwinDesk uses the whole inner screen. A Fold half open keeps the computer's screen on the upper half and the Remote or the Deck on the lower one.
- **Plugins as tabs** (Android and iPhone), in Settings › Modules or Arrange the pages.
- **iPhone: pictures and videos you receive go into Photos,** on by default.
- **iPhone: a smooth Home** as a computer connects, and Flick is easier to drag.
- **Screen sharing to Android over Tailscale** works in Multi-device on Windows, by [@GallagherX15](https://github.com/GallagherX15).
- Thirty fixes by [@r1shabhsharma05](https://github.com/r1shabhsharma05). All in the [changelog](https://github.com/InukaAsith/TwinDesk/blob/main/CHANGELOG.md).

</details>

<details>
<summary><b>Everything that changed in 3.6.3</b></summary>

- **The edge glows and bends on your phone too** (Android and iPhone): as files leave or come in, TwinDesk's own light swells there, bends the screen and runs over it in a ring, as on the computers, under every animation and in its colour. On Android the screen bends while TwinDesk is open; over other apps it's the light alone.
- **Every Flick animation has an opening of its own in the edge** (Flick plugin 1.2.0), half on each screen: a ringed portal with planets for the UFO and the rocket, a whirlpool for the wave, a turning storm with lightning, a swell of water for the bubble, ice for the comet, and clouds that part for the paper plane. The file comes out of it, and it breaks up behind.
- **iPhone and iPad: pictures and videos you receive are saved to Photos,** from the computer or another phone. On by default; the switch is in File Sharing and in Flick's settings. They stay in Received too.
- **iPhone Duo:** open, TwinDesk fills the inner screen, with the sidebar beside the page; closed, it's the phone's tab bar, on the same page.
- **Galaxy Z Fold and other folding phones:** half open like a laptop, the computer's screen stays on the upper half, and the Remote and the Deck on the lower one. Half open like a book, the sidebar and the page have a half each.
- **Screen sharing to an Android phone over Tailscale** no longer stays on Connecting, in Multi-device on Windows (#868 by [@GallagherX15](https://github.com/GallagherX15)).
- **Linux:** a Wi-Fi network with a backslash in its name can be joined (#856 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Linux:** an input method started after TwinDesk is found, without a restart (#857 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Shared folders:** making a folder that is already there says so, instead of an error (#858 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Mesh manager:** picking a computer again keeps its Biometric unlock choice (#859 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Mac:** a drag from Linux with two names that differ only in capitals is refused, instead of one file replacing the other (#860 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **iPhone:** history turned off and on again can still be opened after a restart (#861 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Windows:** two computers with the same name each have their own entry in Send to (#866 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Windows:** the firewall check is right on a company's domain network (#867 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Android:** beta versions are compared in the right order (#869 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Android:** addresses that can't exist are left out (#870 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **The Flick animation you choose on the computer plays on your phones too** (Android and iPhone): the rocket or any other, as soon as the plugin is installed, with nothing to update in the plugin.
- **Animations for dragged files too:** the Flick plugin (1.1.0) has all nine for files you drag across the edge without flicking them, picked apart from the flick's, and its card is now above TwinDesk's own Flick card in File Sharing.
- **Plugins as tabs** (Android and iPhone): each plugin's page as a tab of its own in the bottom bar, More and the sidebar. Off by default; turn it on in Settings › Modules or in Arrange the pages.
- **Modules has its own tab in the phones' settings** (Android and iPhone), out of General.
- **iPhone and iPad: Home no longer jumps when a computer connects.** Its controls and Quick actions fade in while the rest glides, and the app redraws far less while it connects.
- **Customize Home opens only from its link** (or Cmd/Ctrl+E on the computers): a right-click or a long press on Home no longer brings it up.
- **New icons:** Plugins on Android and iPhone, AirPlay & SMB everywhere, and App refresh, Shortcuts and Phone on the iPhone.
- **Dragging in Flick is easy** (Android and iPhone): hold a photo or a file, or pull it sideways, and it comes along with your finger. Holding no longer selects: only the Select button starts choosing.
- **iPhone and iPad:** files dragged in from another app can leave at every side and corner of the screen on every page, not only on Flick's.
- **iPhone:** Flick no longer gets stuck when the computer disconnects while you hold a file.
- **Home with nothing connected has the coloured icons** on the computers and the iPhone and iPad, as on Android.
- **Flick has its own coloured icon** in the Android and iPhone apps.
- **Text backup** keeps every message that shares its time with another (#810 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **One-time codes** written after a hyphen, like OTP-482913, are read (#812 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **AirPlay's remote control** takes only the sender's own answer, and a cut-short one no longer causes an error (#814 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **The phone's internet on the computer:** turned off while it was still starting, the system proxy is put back (#816 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Contacts backup** works for a phone with a long name in Chinese and other wide scripts (#818 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Shared folders** whose names differ only in how an accent is written no longer arrive under one name (#820 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Simplified Chinese** is chosen by itself for Chinese systems set to any region (#822 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **A phone that already reconnected** is no longer reported as disconnected (#824 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Chats:** the same words sent twice, or by two people, stay two messages (#826 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **niri:** settings written on one line are read (#828 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **iPhone call times** follow their own time zone, and a time that isn't real is left out (#830 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **A caller's name** is no longer taken from another number that only ends in the same nine digits (#832 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **An app's icon file on the Mac** that refers to itself again and again no longer takes ever more memory (#834 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **A relay key** pasted with a space in it works (#836 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **A file without an extension** no longer gets its type from its whole name (#838 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **A shared file** can be renamed to the name it has (#841 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **A reply to a notification** that never reached the phone stays, to send again (#843 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Clipboard:** a copy waiting for the check for concealed content is tried again when that check fails (#845 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Linux:** the apps list leaves out apps whose program is gone (#847 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **ReZume** finds the file when the window's title shows its full path (#849 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Play the computer's games on the phone** (#776, Android and iPhone): On-screen gamepad, on the page for the computer's screen, puts your Remote gamepad over the picture, see-through, with the layout, buttons and keys you made. The rest of the screen is a touchpad, and the controls hide while a controller paired to the phone is used. Off by default; its opacity has a slider, there and in Edit, and its bars fold away.
- **iPhone, connected anew over Bluetooth:** its notifications, incoming calls, what it plays and its battery on the computer (Windows, Mac and Linux), also while the TwinDesk app isn't open. Off until you turn it on. Connection has a guide that pairs it, with a QR code or from the Bluetooth settings.
- **An iPhone has its own Home, Calls and Messages on Windows and Linux:** answer or decline a call, see past calls and contacts, and read and answer its texts, which the iPhone sends itself. It's one tile with the TwinDesk app's session, with Connect full for files, photos and its screen. iOS asks on the iPhone for each of these, and has switches for them beside the computer in Settings › Bluetooth.
- **iPhone app:** Phone and Messages pages, how it's connected, less battery for its Bluetooth link, and Send Clipboard in Background for Shortcuts and Back Tap.
- **Tray icon:** the logo in colour or plain (General › Appearance), with a menu for each kind of device connected.
- **Flick's page is like your phone's own Photos and Files** (Android and iPhone): days, albums, search and pinch to zoom, and a Files tab on iPhone too. A tap opens, a quick pull sideways takes it, and Select chooses.
- **A shelf and a Send button in Flick:** what you choose waits on a shelf at the bottom. Drag it off the screen, or press Send and it flies off by itself.
- **Flick from phone to phone,** with the same animation on both, while they're connected.
- **Flick in TwinDesk Web:** choose files, put them on the shelf and send them to the computer, with the animation on both.
- **Flick's settings on the phone:** allow flicking to this device, turn its animations off and, on Android, choose the folder received files go to.
- **Flick and File Shelf are modules:** turn them off in General › Plugins & Modules on the computer.
- **Files without a picture show what kind they are:** a page with its type, instead of a plain colour, in Flick on Android and the web.
- **Send files on the phone's Home** opens Flick, in place of Send photos. A Home you arranged stays as it is, and Send photos is in Customize.
- **Multi-device: two phones' notifications no longer mix.** With the same id on both, a button, Reply or dismiss could reach the wrong phone (#779, #784 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Contacts backup:** phones whose names differ only in capitals, or in how an accent is written, no longer share one file on Windows and Mac (#781, #786 by [@r1shabhsharma05](https://github.com/r1shabhsharma05), #788 by [@qianeric-backup](https://github.com/qianeric-backup)).
- **Android after a restart:** opening TwinDesk asks for its notification access again if Android hasn't started it (#759, #777 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **KDE on Wayland:** long text in scripts such as Hindi or Chinese reaches the clipboard (#778, #783 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Pictures with large colour profiles** are no longer dropped (#780, #785 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Times** go from 59 min to 1 h, never "60 min ago" or "24 h ago" (#782, #787 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Windows installer:** it no longer copies a helper to the temporary folder and runs it there, which some antivirus programs took for a trojan.
- **Flick has its own page** on the phone and the computer. On Android and iPhone it's in the bottom bar beside Connect, where Screen was (Screen is under More; Page order changes it back). Android's lists your recent files as well as your photos. On the computer it's a tab in File Sharing, and its animations show their pictures again in the installed app.
- **Flicking feels like dragging a photo:** no holding first, a Select button and sweeping over several, a grid or a list, the files' own pictures, and the page as tall as the screen. At the edge the photo is half on each screen with light along it, on every device; let go or pull it back.
- **Files dragged across have their own animation**, apart from a flick's: only at the edge, and nothing when dragged back. File Sharing › Flick on the computers, General on the phones.
- **The Flick plugin's animations on your phone too**, in its colours, once it's installed on the computer.
- **See a flick on its way** on both sides, with how far it is, and drop it straight into the folder or app that's open (off by default).
- **File Sharing › Flick shows where your devices are** when flicking without a shared cursor, and where to change it.
- **A flick's animation can no longer stay on the screen:** it always ends by itself.
- **TwinDesk Web has the new look,** with the coloured icons, and the TV app has those icons too.
- **TwinDesk Web has the new Home:** the connected computer with its battery, Screen and Lock, quick actions and its volume, your shortcuts, what plays in its cover's colour, the clipboard, notifications and files. Customize Home moves and hides the cards, and cards come and go by themselves for a low battery, transfers, something new in Drop, the camera or the microphone.
- **TwinDesk Web also has** Activity, Search (Ctrl/⌘ K), voice typing, solid accent colours, the computer in the sidebar and the apps' tab bar.
- **TwinDesk Web has the Deck:** its tiles, sliders and window layouts, editing them there, and full screen.
- **The computer's apps in TwinDesk Web:** open one in a browser, in a window of its own, with mouse, touch and keyboard (Mac, Windows, and Linux with X11). The device's Share screen page on the computer has the switch.
- **Plugins' pages in TwinDesk Web:** a plugin with a page for phones shows it in the browser too ([for plugins](https://github.com/InukaAsith/TwinDesk/blob/main/docs/plugins.md#a-page-on-the-phone)).
- **Android: a Quick Settings tile for Files**, TwinDesk Files.
- **iPhone: fewer waits on the screen.** TwinDesk no longer asks iOS about Face ID each time a page is drawn, nor lets go of sound it wasn't playing at every connect.
- **Choose which plugins show on your phone:** General › Plugins on Android and iPhone. A plugin on the computer shows by itself; off, it goes from that phone with what it kept there, and stays on the computer.
- **Plugins on your phone without the computer:** a plugin that can opens as it was, to read, while the computer isn't connected, and is live again once it is. Changes wait for the computer ([for plugins](https://github.com/InukaAsith/TwinDesk/blob/main/docs/plugins.md#a-page-on-the-phone)).
- **ADB uses far less of the network** (#760): over Wi-Fi the phone's sound comes as Opus instead of raw, about a tenth of the traffic, and a phone that can't be reached is looked for less often. Connection › Wireless debugging has Keep ADB connected, on as before: off, ADB disconnects after a minute without use and connects again when something needs it (Windows, Mac and Linux).
- **Extend on GNOME keeps your monitors as they are** (#758): the scale no longer changes from 100% to 133% while it's on.
- **Notifications after a HyperOS restart** (#759): TwinDesk asks Android for its notification access again, the computer gives it again through wireless debugging when that isn't enough, and General › Permissions on Xiaomi phones opens Autostart.
- **Unlock an Android phone with Touch ID or Windows Hello:** from its screen or app window's Unlock, or as the cursor reaches it. It enters your PIN, password or pattern, for the screen lock and, on phones that have one, the maker's app lock. Off by default: turn it on in Mirroring on the computer, then add the computer in General › Unlock on the phone. Your PIN stays on the phone, encrypted so it opens only with the computer's fingerprint. Needs the full Android app and its Accessibility service. [How it works](https://github.com/InukaAsith/TwinDesk/blob/main/docs/phone-unlock.md).
- **Linux: the Full KVM .deb is its own package, `twindesk-fullkvm`** (#663, #751 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)). Installing either edition takes the other's place, and `apt upgrade` no longer turns Full KVM into the normal one.
- **Linux: an sms: link written with `&body=` keeps its message** (#752 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Plugins on Android and iPhone:** a plugin on your computer can have a page on your phone, under Plugins in TwinDesk there. The plugin runs on the computer, and the page opens over Wi-Fi. The first are Shared canvas, a whiteboard you draw on from both, and Shared notepad.
- **Plugins can ask you on your phone:** a notification with Allow and Deny, also while the plugin's page is closed. Allowing needs the phone unlocked.
- **For plugins:** a page on the phone can use its clipboard, share sheet, voice, motion, vibration and screen, each only when the plugin says so ([how](https://github.com/InukaAsith/TwinDesk/blob/main/docs/plugins.md#a-page-on-the-phone)). The phone's notifications say whether they have a picture, and give it.
- **Connect an Android phone, step by step:** Connection has a guide in a popup, like the iPhone’s. It pairs with a QR code, also gets the app on the phone, sets up wireless debugging with your phone maker’s own steps, and shows what works. Set Up on the phone’s Home opens the debugging part.
- **Tray icon on Windows:** a green dot while a device is connected (#775 by [@vaibhav011286](https://github.com/vaibhav011286)).
- **Multi-device on Windows:** Control TVs through ADB is in the Mouse settings too (#775 by [@vaibhav011286](https://github.com/vaibhav011286)).
- **For plugins:** a plugin can stream a song, a film or a picture to its own pages, piece by piece, also from another computer, and a window with a frame can fill the screen ([how](https://github.com/InukaAsith/TwinDesk/blob/main/docs/plugins.md#streams), #773 by [@icariantk](https://github.com/icariantk)).
- **Bluetooth setup guide** under the Bluetooth switches in General (#768, #770 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **One Bluetooth headset on two devices:** sound is no longer sent a second time to a headset that already plays it. Pick the other device's speakers, or mute this computer while sending, to send it all the same (#764, #769 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Search** takes the device after "to" as where it goes: "audio to phone from pc" (#763, #767 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Shared folders** named like a Windows device (CON, AUX…) work on Windows (#761, #765 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **QR share** shows 1.0 MB, not 1024 KB (#762, #766 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Arabic (العربية)** on every app, right to left (#719, #733 by [@hasanmostafa0103](https://github.com/hasanmostafa0103)).
- **Persian (فارسی)** on every app, right to left (#753 by [@amirwolf512k](https://github.com/amirwolf512k)).
- **Contacts backup:** a birthday that isn't a real date is kept in the contact's note instead of making a line other apps refuse (#754, #756 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Small pictures in an old kind of BMP** are no longer refused as too big (#755, #757 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Drag straight out of the pages** (Windows, Mac and Linux): a photo or video from Photos, a file or folder from Phone Files, a received file from File Sharing › Recent, onto the desktop, a folder or an app. Several selected go together. The file is fetched as the drag starts; let go before it's here and it's kept, so the next drag starts at once. Android and iPhone. Dragging out of Phone Files on an iPhone, and folders on either, need the new phone app.
- **Flick (file drags):** files dragged over the edge of the screen are seen leaving here and coming in there, with their pictures. With the cursor shared, the drag goes on on the next screen, an Android phone's too, and drops anywhere. Without it, turn on Flick without a shared cursor: pull the file away from the edge, throw it at the edge and let go, and it's in Downloads there. In File Sharing › Settings, where the animation can also be off; nine more are in the Flick plugin. Nothing is drawn until a file is at the border, and nothing runs in between. On Linux it needs X11. [How it works](https://github.com/InukaAsith/TwinDesk/blob/main/docs/flick.md).
- **Flick from your phone:** pull a photo sideways on Android's or iPhone's Flick page, or choose several, and flick it off any side of the screen: it comes in on the opposite side of the computer. On iPhone, files held from another app can go over an edge too.
- **Videos play in Photos,** from Android and iPhone: Play over the picture, with how far it is while it comes. Open plays it in this computer's own player.
- **File Sharing on Windows and Linux** lists the last files received, each with Show.
- **iPhone: File Sharing:** Files and Photos show their whole names, TwinDesk Drive is named once, and the tab bar no longer shrinks to a "…" over the list in pages opened from More.
- **The first crossing after a while no longer comes straight home** with "stopped answering", and changing the computer's clock while the mouse is shared no longer does it either (#727, #729 by [@m2kyungmin](https://github.com/m2kyungmin)).
- **Scrolling on a Mac from another Mac:** apps that change the wheel, such as LinearMouse, count there too, and slow scrolling at 1× loses no steps (#742, #744 and #743, #745 by [@nullifyr](https://github.com/nullifyr)).
- **Thunderbolt between Macs** is named as what it is, and direct links are used before slower ones (#747, #748 by [@nullifyr](https://github.com/nullifyr)).
- **Reach the computer through a phone on its USB cable:** a second phone on that phone's Wi-Fi or hotspot connects too, the screen included (#678, #717 by [@Alamgir-Office](https://github.com/Alamgir-Office)).
- **Mac: a call pauses what plays in any app,** browsers too, not only Music and Spotify (#725, #726 by [@bercedev](https://github.com/bercedev)).
- **Mac, Multi-device:** a device that reconnects keeps its own cursor sharing (#731, #732 by [@DavidGao520](https://github.com/DavidGao520)), and addresses remembered from the last time no longer keep Tailscale from being tried.
- **Mac: Caps Lock** held on the other computer turns Caps Lock on where a tap switches the input source (#736).
- **Windows and Linux, Multi-device:** when a device connects, the host's switches go to it, not the other way (#728, #735 by [@nxbeeeel](https://github.com/nxbeeeel)). Receive files from shows what's really on, and Drop says when it's off on the other device.
- **Windows:** typing on the other computer works with a RustDesk window open here (#749 by [@icariantk](https://github.com/icariantk)). Touch and pen on a shared screen land on the right monitor (#647), muting the microphone also mutes the one calls use (#686), and in Multi-device a computer reached over Bluetooth is looked for while a phone is connected (#655).
- **Windows, Full KVM:** the pointer no longer comes back at 128 px (#708 by [@icariantk](https://github.com/icariantk)).
- **Linux on X11:** text typed by TwinDesk no longer comes out with wrong letters, or not at all (#716 by [@icariantk](https://github.com/icariantk)).
- **Linux on Wayland:** Num Lock stays as it was when the pointer returns (#706, #707 by [@wwlWang](https://github.com/wwlWang)). On Hyprland the pointer no longer crosses from the middle of the screen (#730).
- **Linux, Full KVM:** Login & admin shows the installed service's version and updates it after you change AppImages (#709, #710 by [@wwlWang](https://github.com/wwlWang)), and there's an Arch package (#711, #713 by [@wwlWang](https://github.com/wwlWang)).
- **Linux:** the phone's window no longer resizes itself over and over (#750).
- **Android:** the Keyboard button over the computer's screen follows the keyboard that is really showing (#737, #738 by [@nxbeeeel](https://github.com/nxbeeeel)).
- **An sms: link** whose message has an equals sign keeps all of it (#723, #724 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **One-time codes:** with the code first and another number after it, the code is the one copied (#789, #790 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Received files with long names** in emoji, Chinese or Japanese are saved, their name shortened and its extension kept (#794 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Wireless debugging:** a broken answer on the network no longer stops TwinDesk (#791, #792 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **An IP address you copied** no longer gets a Call button (#796 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Long notifications** that differ only near the end are both shown (#798 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Search on Linux** lists Linux's own settings, not Windows' (#800 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **The phone's internet on Windows:** devices on every private 172 address, a phone's hotspot among them, are reached directly (#802 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Shared folders:** an upload onto a folder itself is refused, and leaves no part file beside it (#804 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **The window opens on the page you left it on,** Home, Drop and an iPhone's Calls included (#806 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **iPhone app:** a phone in a language TwinDesk doesn't have no longer starts in another with a similar code (#808 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **For plugins:** ask to use the mouse and keyboard (#714), and send files to the same plugin on another computer (#734, both by [@icariantk](https://github.com/icariantk)).
- **Troubleshooting:** two Macs on Wi-Fi whose pointer stutters once a second (#721, #722 by [@m2kyungmin](https://github.com/m2kyungmin)).
- **Overview:** its buttons no longer lie over the facts in a narrow window (#741).

</details>

<details>
<summary><b>💙 Thank you</b></summary>

For 4.0.0: @Furqan136, @HaseebUllahButt, @Gianlu1107, @anonysoul, @flslwl1412, @hasanmostafa0103, @centopw, @nullifyr, @hardiksethi22, @icariantk, @bercedev, @animatorluffy, @mehmedyusufo, @r1shabhsharma05 and Felipe Nogueira.

For 3.6.3: @r1shabhsharma05, @qianeric-backup, @vaibhav011286, @icariantk, @hasanmostafa0103, @amirwolf512k, @m2kyungmin, @nullifyr, @Alamgir-Office, @bercedev, @DavidGao520, @nxbeeeel, @wwlWang and @GallagherX15, for the code and translations in this release, and everyone who reported a problem or tested.

</details>

