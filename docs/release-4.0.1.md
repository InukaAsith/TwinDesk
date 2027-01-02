## TwinDesk 4: Fully native on C++

# [ Meet Twindesk 4 🚀](https://www.twindesk.org/changelog/)

---

<p align="center"><img src="https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/.github/assets/v40-native.jpg" alt="Meet TwinDesk 4" width="100%"></p>

**The fastest remote and local screen sharing, with the lowest latency. The fastest KVM. The fastest phone mirroring, with key mapping. The fastest way to send files.** And the phone link with the most features, all in one free, open-source app for Windows, Mac, Linux, Android and iPhone.

| | TwinDesk 4 | |
|---|---|---|
| 🖥 **Screen sharing and remote desktop** | **16 ms** screen to screen | Moonlight with Sunshine: 34 ms at best. **2.1× lower latency** |
| 🖱 **KVM: one mouse and keyboard** | **1.7 ms** to the next screen | TwinDesk 3.4: 150 ms. **85× lower latency** |
| 📁 **Sending files** | **764 MB/s** | scp: 516 MB/s, rsync: 517 MB/s. **1.5× faster** |
| 📱 **Phone mirroring** | on TdStream, up to 120 fps | with your keyboard and mouse mapped to phone games |
| 🪶 **Memory in the tray** | **20 MB** | TwinDesk 3.4: 654 MB. **32× less** |

- **The best phone link:** calls, messages, notifications, photos, apps in windows, the camera as a webcam, clipboard and files, with Android and iPhone.
- **The best KVM and connectivity tool for your computers:** Windows, Mac and Linux, across the screen's edge, with files, sound, shared folders and a terminal.
- **The best-in-line remote desktop:** see and control a computer beside you or far away. On the same Wi-Fi, by cable, over **Tailscale** from anywhere, or with no network at all over Bluetooth and Wi-Fi Direct.

## What changed

TwinDesk is rewritten. The app on Windows, Mac and Linux is now native C++, with no Electron and no Node.js. Same pages, same settings, same pairings: install it over the TwinDesk you have and go on.

- **A fifth of the download:** the Windows installer is 29 MB, where 3.6.5's is 154mb.

## TdStream: screens with less delay

<p align="center"><img src="https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/.github/assets/v40-stream.jpg" alt="TdStream: 16 ms screen to screen" width="100%"></p>

**TdStream** is TwinDesk's own way to send a screen: encrypted, with lost packets repaired on the way and no queue of old pictures. It takes **16 ms** from one screen to the other at 1080p and 60 fps, where Moonlight with Sunshine takes 34 to 46. Its slowest 5 % take 21 to 24 ms, theirs 41 to 53. Sound has a lane of its own.

It's used by itself when both sides run TwinDesk 4; with an older one, or in a browser, screens go as before. Android and iPhone show a computer's screen with it too.

## The mouse, files and everything else

- **The mouse and keyboard** have an engine of their own, apart from everything that could hold them up.
- **Files** have a new engine too, tdfast2: 764 MB/s where TwinDesk 3.6 sent 530.
- **Engines in use** (General › Advanced) names what your session runs on.
- **Android:** a computer's screen has a *Statistics* button, and looking for your computer takes less battery.

## Before you update

- **Update every device you pair.** An older TwinDesk still connects; what's new comes on once both sides have it.
- **Windows on ARM** runs TwinDesk 4 through Windows' own x64 support, so it needs Windows 11.
- **Linux** needs GTK 3 and WebKitGTK 4.1: the packages bring them, for the AppImage install them yourself (`libwebkit2gtk-4.1-0` on Debian and Ubuntu).
- **NixOS:** the flake gives TwinDesk 3.6.5 for now.
- **Something not right?** [Tell us](https://github.com/InukaAsith/TwinDesk/issues). [TwinDesk 3.6.5](https://github.com/InukaAsith/TwinDesk/releases/tag/v3.6.5) is still there.

## ⬇️ Get TwinDesk 4.0.1

Pick your device. Every computer and phone you pair should run 4.0.1; an older one still connects, and a new feature turns on once both sides have it.

#### Standard

| Device | Download | Runs on |
|---|---|---|
| 🪟 **Windows** | [Installer x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-Setup-4.0.1.exe) · [Installer ARM](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-Setup-4.0.1-arm64.exe) | Windows 10 or 11 (ARM: Windows 11 on ARM) |
| 🍎 **Mac** | [Apple silicon](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1-arm64.dmg) · [Intel](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1-x64_Intel.dmg) | macOS 13 Ventura or newer |
| 🤖 **Android** | [Full](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1-full.apk) · [Limited](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1.apk) | Android 10 or newer (wireless debugging: 11). Full adds notification access, SMS and Accessibility |
| 📺 **Android TV** | [TwinDesk TV](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-TV-4.0.1.apk) | Android TV 7.0 or newer |
| 📱 **iPhone and iPad** | [TwinDesk.ipa](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk.ipa) | iOS and iPadOS 16 or newer, sideloaded |
| 🐧 **Linux** | [.deb x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1-amd64.deb) · [.deb ARM](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1-arm64.deb) · [AppImage x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1-x86_64.AppImage) · [AppImage ARM](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1-arm64.AppImage) · [Arch x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/twindesk-bin-4.0.1-1-x86_64.pkg.tar.zst) | .deb: Debian, Ubuntu and their family. AppImage: most 64-bit distributions |
| 🌐 **Any browser** | Turn on **TwinDesk Web** on a computer, then open `twindesk.local` | Any recent browser |

#### Pro (free)

Everything in Standard, plus a system service, so the mouse and keyboard also reach UAC prompts, the lock screen, Ctrl+Alt+Del and (System-wide) the login screen. Pro adds biometric unlock from your phone and can manage the mesh. It installs over Standard.

| Device | Download | Runs on |
|---|---|---|
| 🪟 **Windows** | [Installer x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-FullKVM-Setup-4.0.1.exe) · [Installer ARM](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-FullKVM-Setup-4.0.1-arm64.exe) | Windows 10 or 11 |
| 🐧 **Linux** | [.deb x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-FullKVM-4.0.1-amd64.deb) · [.deb ARM](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-FullKVM-4.0.1-arm64.deb) · [AppImage x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-FullKVM-4.0.1-x86_64.AppImage) · [AppImage ARM](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-FullKVM-4.0.1-arm64.AppImage) · [Arch x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/twindesk-fullkvm-bin-4.0.1-1-x86_64.pkg.tar.zst) | As Standard |

#### Portable

No install. Without administrator rights it does everything that doesn't need them; run as administrator it also sets up the firewall, folder sharing and Wake on LAN.

| Device | Download | Runs on |
|---|---|---|
| 🪟 **Windows** | [x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-Portable-4.0.1.exe) · [ARM](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-Portable-4.0.1-arm64.exe) | Windows 10 or 11 |
| 🐧 **Linux** | [AppImage x64](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1-x86_64.AppImage) · [AppImage ARM](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/TwinDesk-4.0.1-arm64.AppImage) | Most 64-bit distributions |

**Other ways to install.** Mac: `brew install --cask inukaasith/twindesk/twindesk`. Debian and Ubuntu: the [APT repository](https://inukaasith.github.io/twindesk-apt). iPhone: add the [AltStore / SideStore source](https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/altstore.json) and updates come to you.

**Verify a download.** [SHA256SUMS.txt](https://github.com/InukaAsith/TwinDesk/releases/download/v4.0.1/SHA256SUMS.txt) has the SHA-256 of every file here. In the folder you downloaded to: `shasum -a 256 -c SHA256SUMS.txt --ignore-missing` (Mac, Linux) or `Get-FileHash .\TwinDesk-Setup-4.0.1.exe` (Windows PowerShell).


## Other Changes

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

## More Others 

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



</details>

<details>
<summary><b>💙 Thank you</b></summary>

For 4.0.0: @Furqan136, @HaseebUllahButt, @Gianlu1107, @anonysoul, @flslwl1412, @hasanmostafa0103, @centopw, @nullifyr, @hardiksethi22, @icariantk, @bercedev, @animatorluffy, @mehmedyusufo, @r1shabhsharma05 and Felipe Nogueira.
 @r1shabhsharma05, @qianeric-backup, @vaibhav011286, @icariantk, @hasanmostafa0103, @amirwolf512k, @m2kyungmin, @nullifyr, @Alamgir-Office, @bercedev, @DavidGao520, @nxbeeeel, @wwlWang and @GallagherX15, for the code and translations in this release, and everyone who reported a problem or tested.

</details>
