# Changelog

Everything that changed in TwinDesk, newest first. Each version links to its full release notes,
with pictures, on the [releases page](https://github.com/InukaAsith/TwinDesk/releases).

Update every device you pair. A newer TwinDesk still talks to an older one, and a new feature
switches on only when both sides have it ([how that's decided](docs/capabilities.md)).

Numbers like (#143) are [issues and pull requests](https://github.com/InukaAsith/TwinDesk/issues).
Everyone who sent code, reported a problem or tested is thanked under their version.

## 4.0.1

- **Mac:** TwinDesk no longer crashes when the display turns off, the Mac sleeps or it's locked (#1034, #1035 by [@bercedev](https://github.com/bercedev)).
- **Mac:** the menu bar icon has its size and its colour again, in light and dark (#1036, #1038 by [@bercedev](https://github.com/bercedev)).
- **Mac:** the menu bar icon can be the coloured one of Windows and Linux: General › Appearance › Menu bar. It's plain at first.
- **Windows:** when the window's page can't start, TwinDesk says so, with the error's code, in place of an empty window (#1037 by [@bercedev](https://github.com/bercedev)).
- **Android:** Search finds the Terminal's settings and *When this phone isn't near*'s Advanced.

## 4.0.0

- **What TwinDesk 4 is, in four pages:** native, TdStream, Flick with its switch for this computer, and the plugin store with Notchie. Once after the
  update, and part of the setup on a new computer.
- **TdStream has a sign.** At the bottom of Share screen and Receive screen, and in a shown screen's window, on the phone too, while there's no
  picture yet. Not where the picture comes through WebRTC.

- **Plugins' pages on an Android phone can record** (`record`): after a tap, 45 seconds at most, with a sign while it does; nothing is kept.
- **Every kind of download:** Windows on ARM, TwinDesk Portable, AppImage, ARM and Arch on Linux, Pro. The ARM AppImage no longer needs zlib's development files.
- **Plugins can use the trackpad's edges** as sliders (`trackpad`), and the light under the keys (`computer.keyboard`).

Bugs from the issues and pull requests that TwinDesk 4 still had:

- **Android, less battery** (#1027, after #1030 by [@bercedev](https://github.com/bercedev)): *When this phone isn't near* by Bluetooth scans every 4 minutes
  instead of every minute while the phone lies still; *Advanced* there has 1, 2, 4, 5 or 10. It looks at once when it's picked up. With the screen off and the phone on another network than the computer, TwinDesk tries
  to get back to it less and less often, to every 4 minutes, and at once on another network. The phone's state is no longer looked up every minute with the screen off.
- **Linux on Wayland:** the pointer goes over all your monitors again, not over one of 1920 × 1080 (#183).
- **Windows with a VPN on:** TwinDesk reaches the devices on your own network, also when the VPN takes that network's route (#1008, #1009 by [@Furqan136](https://github.com/Furqan136)).
- **Phone apps:** a lock screen that only needs a swipe is opened before the app's window starts (#894, #1002 by [@anonysoul](https://github.com/anonysoul)).
- **Messages:** picture messages' previews read right in every script on Android (#916, #1001 by [@anonysoul](https://github.com/anonysoul)), and search in Calls and
  Messages finds accented names with plain letters (#1023, #1025 by [@HaseebUllahButt](https://github.com/HaseebUllahButt)).
- **Now playing on Windows** follows the player that plays, and no longer empties when the look at it fails (#915, #1026 by [@Gianlu1107](https://github.com/Gianlu1107)).
- **Deck:** a slider stays where you let it go, on Android and iPhone (#686).
- **Dragging a folder to a Mac** that has one of that name with something in it says so; the files in it stay as they are (#932).
- **Fixes** by [@r1shabhsharma05](https://github.com/r1shabhsharma05): #991 to #1000.
- **Engines in use** names TwinDesk 4's: TdFast for the mouse and keyboard, TdStream for a screen, a phone's too.
- **Android, a computer's screen:** the line with its size and speed is gone from the bar. *Statistics* there shows it, and counts pictures that were left out as left out.
- **Use USB:** an Android phone that's connected over Wi-Fi or Bluetooth while it's on a cable here has a button for it on Overview (#1010, #1011 by [@hardiksethi22](https://github.com/hardiksethi22)).
- **Pictures in Drop and Messages** keep their shape (#1028, #1029 by [@bercedev](https://github.com/bercedev)).
- **Mac:** Caps Lock comes home with the pointer with one device, and *Uses the whole edge* and the Flick preview with files work.
- **Screen from a Mac's window:** "Reconnecting…" goes as soon as the connection is back.
- **Updates:** a release taken back while it was downloading isn't installed.
- **Deck's GitHub token** is still there after a restart. A computer that rang for two minutes tells the other device that it stopped.

## 3.6.6 (never released on its own: part of 4.0.0)

- **A title bar of TwinDesk's own** on Windows and Linux (#990 by [@anonysoul](https://github.com/anonysoul)). The logo and name head the sidebar, and glide up into the
  bar once you scroll. General › Appearance › Logo and name keeps them in the title bar instead.
- **A new, flat logo.** No box around it on the Windows taskbar and in Start. On Macs with Liquid Glass its pointer is of real glass. 3.6.5's
  Liquid Glass, Flat, 3.6.4's, Classic and Classic Light are there to pick, and now **on Android and iPhone too** (General › Appearance › App icon).
- **Android's icon** follows the launcher's shape, with room around the logo, a dark and a light ground, and themed icons.
- **Scrolling is direct:** a page no longer holds the scroll back between its sections.
- **Phones find each other from the start:** Connect with phones is on, unless you turned it off. Home has its switch, and one for Discoverable over Bluetooth.
- **Connection on phones** shows phones, tablets and TVs beside the computers, in Nearby.
- **iPhone: General in sections,** as on Android, and Clipboard and Notifications with a line each for Share and Receive.
- **The first start** has a page for Flick, as it looks, and the plugin store.
- **Gamepad has a page of its own** on the computer, with a phone connected.
- **Tailscale:** a phone's screen and sound connect to Macs, Linux and one-to-one Windows through a relay on the computer (#980 by [@hardiksethi22](https://github.com/hardiksethi22)).
- **Biometric unlock with Windows** works again from Android and iPhone, and Home no longer shows a card for it twice (#947 by [@anonysoul](https://github.com/anonysoul)).
  On Android, the key that wraps the unlock message no longer asks for a fingerprint itself; the key that signs still does, each time.
- **Fixes** by [@r1shabhsharma05](https://github.com/r1shabhsharma05): the computers' quiet check (#966), keep history after a failed key (#970), no copy from a left-out app (#964),
  the Send to shortcut (#965), the Mac's network defaults (#973), saved pair settings (#976), files pasted in the same moment (#978), the laser after its window closes (#979),
  shortcut names and languages on the web page (#971, #972), and the invited phone when another connects (#977).
- **Fixes** by [@Furqan136](https://github.com/Furqan136): a window whose page crashed is replaced (#983), the input lane stays up as the pointer crosses (#982), the network
  adapters are looked up less often (#974), the portable launcher leaves a running TwinDesk's files alone (#960), and a test on Windows (#975).
- **Linux on Wayland:** a push at the screen's edge from another device opens the dock and the hot corner (#989 by [@Alamgir-Office](https://github.com/Alamgir-Office)).
- **Sidebar tidied,** right-to-left included (#948 by [@hardiksethi22](https://github.com/hardiksethi22)), and Turkish capitals (#984 by [@mehmedyusufo](https://github.com/mehmedyusufo)).

## 3.6.5

- **The window opens in every language again:** 3.6.4's computer apps froze on the start screen in any language but English.
- **A new logo in Liquid Glass,** everywhere: without a box in the apps and on the Windows taskbar, on a larger one in the Dock, Start and on
  phones. General › Appearance › Logo also has Flat, 3.6.4's and Classic, each automatic, dark or light.
- **Opens faster from the tray,** by about a fifth: the window reads its styles and scripts from a few files. The start screen is a still picture, gone as
  soon as the window is ready, with the version at the bottom.
- **A click in a page's own menu** (Connection, General and the others) is there at once, without gliding, and Connect is inside the address box.
- **Home's Controller card** goes away when the phone's gamepad closes, not only when the phone disconnects.

## 3.6.4

- **A faster start:** the window opens at once with TwinDesk's logo and a load bar in it, and the app's own files load from one pack.
- **New logo in Liquid Glass,** on the computers, the phones, the TV and the web. General › Appearance › Logo has Flat and Classic too, each dark or light.
- **Snappier:** a page opens on the press, and Connect and Disconnect show a loading ring at once.
- **Less memory:** about 8 to 14 MB less with the window open, as the app's own text takes less than half the room in memory. The file
  engine (19 MB) no longer runs for computers nearby that aren't paired with this one, and hidden windows for sound and pop-ups go when unused.
- **Android TV: its screen on the computer** without wireless debugging. Android asks on the TV first (#921 by [@anonysoul](https://github.com/anonysoul)).
- **Android TV: the computer's camera on the TV** (#918 by [@anonysoul](https://github.com/anonysoul)).
- **Android TV in 19 languages,** with a choice in General (#921 by [@anonysoul](https://github.com/anonysoul)).
- **Android TV stays light:** one network client for all its connections and files, nothing that runs each second without a phone connected,
  and a smaller download than 3.6.3's, languages included.
- **Unlock the computer from the phone's Home, Remote and screen** with a button, on Android and iPhone (#921 by [@anonysoul](https://github.com/anonysoul)).
- **Camera and Controller are two pages** on the computer, each with its own icon and its own switch in Plugins & Modules (#921 by [@anonysoul](https://github.com/anonysoul)).
- **Korean (한국어)** on every app: the computers and Android by [@flslwl1412](https://github.com/flslwl1412) (#913), and iPhone, iPad, Android TV and TwinDesk Web.
- **Choose TwinDesk's ports** (#922): General › Advanced has a TCP port and a UDP port, and **Everything through one port** for networks that open
  only one: screens, sound, files, mouse and keyboard all use the TCP port. Off unless you set them; a change needs a restart.
- **Flick on Wayland** (Hyprland, KDE, niri and sway) shows its light and files at the edge, and bends the screen where the desktop allows it
  (by Felipe Nogueira).
- **Mac: the pointer keeps crossing,** and TwinDesk's helper no longer uses 34 to 60 % of a processor core
  (#895; fixes by [@hasanmostafa0103](https://github.com/hasanmostafa0103) #896, [@centopw](https://github.com/centopw) #917 and [@nullifyr](https://github.com/nullifyr) #920).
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

## 3.6.3

- **The edge glows and bends on your phone too** (Android and iPhone): as files leave or come in, TwinDesk's own light swells there, bends the
  screen and runs over it in a ring, as on the computers, under every animation and in its colour. On Android the screen bends while TwinDesk is
  open; over other apps it's the light alone.
- **Flick on the phones starts as the photo reaches the edge,** a little sooner than the finger does, with the right animation at once, and it plays to
  its end.
- **Android: the On-screen gamepad's buttons are in their places again** over the computer's screen, not all at the top (#872).
- **Every Flick animation has an opening of its own in the edge** (Flick plugin 1.2.0), half on each screen: a ringed portal with planets for the
  UFO and the rocket, a whirlpool for the wave, a turning storm with lightning, a swell of water for the bubble, ice for the comet, and clouds
  that part for the paper plane. The file comes out of it, and it breaks up behind.
- **iPhone and iPad: pictures and videos you receive are saved to Photos,** from the computer or another phone. On by default; the switch is in File
  Sharing and in Flick's settings. They stay in Received too.
- **iPhone Duo:** open, TwinDesk fills the inner screen, with the sidebar beside the page; closed, it's the phone's tab bar, on the same page.
- **Galaxy Z Fold and other folding phones:** half open like a laptop, the computer's screen stays on the upper half, and the Remote and the Deck
  on the lower one. Half open like a book, the sidebar and the page have a half each.
- **Screen sharing to an Android phone over Tailscale** no longer stays on Connecting, in Multi-device on Windows
  (#868 by [@GallagherX15](https://github.com/GallagherX15)).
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

## 3.6.2

- **The Flick animation you choose on the computer plays on your phones too** (Android and iPhone): the rocket or any other, as soon as the
  plugin is installed, with nothing to update in the plugin.
- **Animations for dragged files too:** the Flick plugin (1.1.0) has all nine for files you drag across the edge without flicking them, picked apart
  from the flick's, and its card is now above TwinDesk's own Flick card in File Sharing.
- **Plugins as tabs** (Android and iPhone): each plugin's page as a tab of its own in the bottom bar, More and the sidebar. Off by default; turn it on
  in Settings › Modules or in Arrange the pages.
- **Modules has its own tab in the phones' settings** (Android and iPhone), out of General.
- **iPhone and iPad: Home no longer jumps when a computer connects.** Its controls and Quick actions fade in while the rest glides, and the app
  redraws far less while it connects.
- **Customize Home opens only from its link** (or Cmd/Ctrl+E on the computers): a right-click or a long press on Home no longer brings it up.
- **New icons:** Plugins on Android and iPhone, AirPlay & SMB everywhere, and App refresh, Shortcuts and Phone on the iPhone.
- **Dragging in Flick is easy** (Android and iPhone): hold a photo or a file, or pull it sideways, and it comes along with your finger. Holding no
  longer selects: only the Select button starts choosing.
- **iPhone and iPad:** files dragged in from another app can leave at every side and corner of the screen on every page, not only on Flick's.
- **iPhone:** Flick no longer gets stuck when the computer disconnects while you hold a file.
- **Home with nothing connected has the coloured icons** on the computers and the iPhone and iPad, as on Android.
- **Flick has its own coloured icon** in the Android and iPhone apps.
- **Text backup** keeps every message that shares its time with another (#810 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **One-time codes** written after a hyphen, like OTP-482913, are read (#812 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **AirPlay's remote control** takes only the sender's own answer, and a cut-short one no longer causes an error
  (#814 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **The phone's internet on the computer:** turned off while it was still starting, the system proxy is put back
  (#816 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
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

## 3.6.0

- **Play the computer's games on the phone** (#776, Android and iPhone): On-screen gamepad, on the page for the computer's screen, puts your
  Remote gamepad over the picture, see-through, with the layout, buttons and keys you made. The rest of the screen is a touchpad, and the
  controls hide while a controller paired to the phone is used. Off by default; its opacity has a slider, there and in Edit, and its bars fold away.
- **iPhone, connected anew over Bluetooth:** its notifications, incoming calls, what it plays and its battery on the computer (Windows, Mac and
  Linux), also while the TwinDesk app isn't open. Off until you turn it on. Connection has a guide that pairs it, with a QR code or from
  the Bluetooth settings.
- **An iPhone has its own Home, Calls and Messages on Windows and Linux:** answer or decline a call, see past calls and contacts, and read and
  answer its texts, which the iPhone sends itself. It's one tile with the TwinDesk app's session, with Connect full for files, photos and its
  screen. iOS asks on the iPhone for each of these, and has switches for them beside the computer in Settings › Bluetooth.
- **iPhone app:** Phone and Messages pages, how it's connected, less battery for its Bluetooth link, and Send Clipboard in Background for
  Shortcuts and Back Tap.
- **Tray icon:** the logo in colour or plain (General › Appearance), with a menu for each kind of device connected.
- **Flick's page is like your phone's own Photos and Files** (Android and iPhone): days, albums, search and pinch to zoom, and a Files tab on
  iPhone too. A tap opens, a quick pull sideways takes it, and Select chooses.
- **A shelf and a Send button in Flick:** what you choose waits on a shelf at the bottom. Drag it off the screen, or press Send and it flies off by itself.
- **Flick from phone to phone,** with the same animation on both, while they're connected.
- **Flick in TwinDesk Web:** choose files, put them on the shelf and send them to the computer, with the animation on both.
- **Flick's settings on the phone:** allow flicking to this device, turn its animations off and, on Android, choose the folder received files go to.
- **Flick and File Shelf are modules:** turn them off in General › Plugins & Modules on the computer.
- **Files without a picture show what kind they are:** a page with its type, instead of a plain colour, in Flick on Android and the web.
- **Send files on the phone's Home** opens Flick, in place of Send photos. A Home you arranged stays as it is, and Send photos is in Customize.
- **Multi-device: two phones' notifications no longer mix.** With the same id on both, a button, Reply or dismiss could reach the wrong phone
  (#779, #784 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Contacts backup:** phones whose names differ only in capitals, or in how an accent is written, no longer share one file on Windows and Mac
  (#781, #786 by [@r1shabhsharma05](https://github.com/r1shabhsharma05), #788 by [@qianeric-backup](https://github.com/qianeric-backup)).
- **Android after a restart:** opening TwinDesk asks for its notification access again if Android hasn't started it (#759, #777 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **KDE on Wayland:** long text in scripts such as Hindi or Chinese reaches the clipboard (#778, #783 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Pictures with large colour profiles** are no longer dropped (#780, #785 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Times** go from 59 min to 1 h, never "60 min ago" or "24 h ago" (#782, #787 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Windows installer:** it no longer copies a helper to the temporary folder and runs it there, which some antivirus programs took for a trojan.
- **Flick has its own page** on the phone and the computer. On Android and iPhone it's in the bottom bar beside Connect, where Screen was
  (Screen is under More; Page order changes it back). Android's lists your recent files as well as your photos. On the computer it's a tab in File Sharing, and its animations show their pictures again in the installed app.
- **Flicking feels like dragging a photo:** no holding first, a Select button and sweeping over several, a grid or a list, the files' own
  pictures, and the page as tall as the screen. At the edge the photo is half on each screen with light along it, on every device; let go
  or pull it back.
- **Files dragged across have their own animation**, apart from a flick's: only at the edge, and nothing when dragged back. File Sharing ›
  Flick on the computers, General on the phones.
- **The Flick plugin's animations on your phone too**, in its colours, once it's installed on the computer.
- **See a flick on its way** on both sides, with how far it is, and drop it straight into the folder or app that's open (off by default).
- **File Sharing › Flick shows where your devices are** when flicking without a shared cursor, and where to change it.
- **A flick's animation can no longer stay on the screen:** it always ends by itself.
- **TwinDesk Web has the new look,** with the coloured icons, and the TV app has those icons too.
- **TwinDesk Web has the new Home:** the connected computer with its battery, Screen and Lock, quick actions and its volume, your shortcuts,
  what plays in its cover's colour, the clipboard, notifications and files. Customize Home moves and hides the cards, and cards come and go by
  themselves for a low battery, transfers, something new in Drop, the camera or the microphone.
- **TwinDesk Web also has** Activity, Search (Ctrl/⌘ K), voice typing, solid accent colours, the computer in the sidebar and the apps' tab bar.
- **TwinDesk Web has the Deck:** its tiles, sliders and window layouts, editing them there, and full screen.
- **The computer's apps in TwinDesk Web:** open one in a browser, in a window of its own, with mouse, touch and keyboard (Mac, Windows, and
  Linux with X11). The device's Share screen page on the computer has the switch.
- **Plugins' pages in TwinDesk Web:** a plugin with a page for phones shows it in the browser too ([for plugins](docs/plugins.md#a-page-on-the-phone)).
- **Android: a Quick Settings tile for Files**, TwinDesk Files.
- **iPhone: fewer waits on the screen.** TwinDesk no longer asks iOS about Face ID each time a page is drawn, nor lets go of sound it
  wasn't playing at every connect.
- **Choose which plugins show on your phone:** General › Plugins on Android and iPhone. A plugin on the computer shows by itself; off, it
  goes from that phone with what it kept there, and stays on the computer.
- **Plugins on your phone without the computer:** a plugin that can opens as it was, to read, while the computer isn't connected, and is live
  again once it is. Changes wait for the computer ([for plugins](docs/plugins.md#a-page-on-the-phone)).
- **ADB uses far less of the network** (#760): over Wi-Fi the phone's sound comes as Opus instead of raw, about a tenth of the traffic, and
  a phone that can't be reached is looked for less often. Connection › Wireless debugging has Keep ADB connected, on as before: off, ADB
  disconnects after a minute without use and connects again when something needs it (Windows, Mac and Linux).
- **Extend on GNOME keeps your monitors as they are** (#758): the scale no longer changes from 100% to 133% while it's on.
- **Notifications after a HyperOS restart** (#759): TwinDesk asks Android for its notification access again, the computer gives it again
  through wireless debugging when that isn't enough, and General › Permissions on Xiaomi phones opens Autostart.
- **Unlock an Android phone with Touch ID or Windows Hello:** from its screen or app window's Unlock, or as the cursor reaches it. It
  enters your PIN, password or pattern, for the screen lock and, on phones that have one, the maker's app lock. Off by default: turn it on
  in Mirroring on the computer, then add the computer in General › Unlock on the phone. Your PIN stays on the phone, encrypted so it opens only
  with the computer's fingerprint. Needs the full Android app and its Accessibility service. [How it works](docs/phone-unlock.md).
- **Linux: the Full KVM .deb is its own package, `twindesk-fullkvm`** (#663, #751 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
  Installing either edition takes the other's place, and `apt upgrade` no longer turns Full KVM into the normal one.
- **Linux: an sms: link written with `&body=` keeps its message** (#752 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Plugins on Android and iPhone:** a plugin on your computer can have a page on your phone, under Plugins in TwinDesk there. The plugin
  runs on the computer, and the page opens over Wi-Fi. The first are Shared canvas, a whiteboard you draw on from both, and Shared notepad.
- **Plugins can ask you on your phone:** a notification with Allow and Deny, also while the plugin's page is closed. Allowing needs the phone unlocked.
- **For plugins:** a page on the phone can use its clipboard, share sheet, voice, motion, vibration and screen, each only when the plugin
  says so ([how](docs/plugins.md#a-page-on-the-phone)). The phone's notifications say whether they have a picture, and give it.
- **Connect an Android phone, step by step:** Connection has a guide in a popup, like the iPhone’s. It pairs with a QR code, also gets the app on the
  phone, sets up wireless debugging with your phone maker’s own steps, and shows what works. Set Up on the phone’s Home opens the debugging part.
- **Tray icon on Windows:** a green dot while a device is connected (#775 by [@vaibhav011286](https://github.com/vaibhav011286)).
- **Multi-device on Windows:** Control TVs through ADB is in the Mouse settings too (#775 by [@vaibhav011286](https://github.com/vaibhav011286)).
- **For plugins:** a plugin can stream a song, a film or a picture to its own pages, piece by piece, also from another computer, and a window
  with a frame can fill the screen ([how](docs/plugins.md#streams), #773 by [@icariantk](https://github.com/icariantk)).
- **Bluetooth setup guide** under the Bluetooth switches in General (#768, #770 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **One Bluetooth headset on two devices:** sound is no longer sent a second time to a headset that already plays it. Pick the other device's
  speakers, or mute this computer while sending, to send it all the same (#764, #769 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Search** takes the device after "to" as where it goes: "audio to phone from pc" (#763, #767 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Shared folders** named like a Windows device (CON, AUX…) work on Windows (#761, #765 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **QR share** shows 1.0 MB, not 1024 KB (#762, #766 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Arabic (العربية)** on every app, right to left (#719, #733 by [@hasanmostafa0103](https://github.com/hasanmostafa0103)).
- **Persian (فارسی)** on every app, right to left (#753 by [@amirwolf512k](https://github.com/amirwolf512k)).
- **Contacts backup:** a birthday that isn't a real date is kept in the contact's note instead of making a line other apps refuse
  (#754, #756 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Small pictures in an old kind of BMP** are no longer refused as too big (#755, #757 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Drag straight out of the pages** (Windows, Mac and Linux): a photo or video from Photos, a file or folder from Phone Files, a received
  file from File Sharing › Recent, onto the desktop, a folder or an app. Several selected go together. The file is fetched as the drag
  starts; let go before it's here and it's kept, so the next drag starts at once. Android and iPhone. Dragging out of Phone Files on an
  iPhone, and folders on either, need the new phone app.
- **Flick (file drags):** files dragged over the edge of the screen are seen leaving here and coming in there, with their pictures. With the
  cursor shared, the drag goes on on the next screen, an Android phone's too, and drops anywhere. Without it, turn on Flick without a shared
  cursor: pull the file away from the edge, throw it at the edge and let go, and it's in Downloads there. In File Sharing › Settings, where the
  animation can also be off; nine more are in the Flick plugin. Nothing is drawn until a file is at the border, and nothing runs in between.
  On Linux it needs X11. [How it works](docs/flick.md).
- **Flick from your phone:** pull a photo sideways on Android's or iPhone's Flick page, or choose several, and flick it off any side of the screen: it comes in on the opposite side of the computer. On iPhone, files held from another app can go over an edge too.
- **Videos play in Photos,** from Android and iPhone: Play over the picture, with how far it is while it comes. Open plays it in this
  computer's own player.
- **File Sharing on Windows and Linux** lists the last files received, each with Show.
- **iPhone: File Sharing:** Files and Photos show their whole names, TwinDesk Drive is named once, and the tab bar no longer shrinks to a
  "…" over the list in pages opened from More.
- **The first crossing after a while no longer comes straight home** with "stopped answering", and changing the computer's clock while the
  mouse is shared no longer does it either (#727, #729 by [@m2kyungmin](https://github.com/m2kyungmin)).
- **Scrolling on a Mac from another Mac:** apps that change the wheel, such as LinearMouse, count there too, and slow scrolling at 1× loses no steps
  (#742, #744 and #743, #745 by [@nullifyr](https://github.com/nullifyr)).
- **Thunderbolt between Macs** is named as what it is, and direct links are used before slower ones (#747, #748 by [@nullifyr](https://github.com/nullifyr)).
- **Reach the computer through a phone on its USB cable:** a second phone on that phone's Wi-Fi or hotspot connects too, the screen included
  (#678, #717 by [@Alamgir-Office](https://github.com/Alamgir-Office)).
- **Mac: a call pauses what plays in any app,** browsers too, not only Music and Spotify (#725, #726 by [@bercedev](https://github.com/bercedev)).
- **Mac, Multi-device:** a device that reconnects keeps its own cursor sharing (#731, #732 by [@DavidGao520](https://github.com/DavidGao520)), and addresses remembered from
  the last time no longer keep Tailscale from being tried.
- **Mac: Caps Lock** held on the other computer turns Caps Lock on where a tap switches the input source (#736).
- **Windows and Linux, Multi-device:** when a device connects, the host's switches go to it, not the other way (#728, #735 by [@nxbeeeel](https://github.com/nxbeeeel)).
  Receive files from shows what's really on, and Drop says when it's off on the other device.
- **Windows:** typing on the other computer works with a RustDesk window open here (#749 by [@icariantk](https://github.com/icariantk)). Touch and pen on a shared screen land
  on the right monitor (#647), muting the microphone also mutes the one calls use (#686), and in Multi-device a computer reached over Bluetooth is
  looked for while a phone is connected (#655).
- **Windows, Full KVM:** the pointer no longer comes back at 128 px (#708 by [@icariantk](https://github.com/icariantk)).
- **Linux on X11:** text typed by TwinDesk no longer comes out with wrong letters, or not at all (#716 by [@icariantk](https://github.com/icariantk)).
- **Linux on Wayland:** Num Lock stays as it was when the pointer returns (#706, #707 by [@wwlWang](https://github.com/wwlWang)). On Hyprland the pointer no longer crosses
  from the middle of the screen (#730).
- **Linux, Full KVM:** Login & admin shows the installed service's version and updates it after you change AppImages (#709, #710 by [@wwlWang](https://github.com/wwlWang)),
  and there's an Arch package (#711, #713 by [@wwlWang](https://github.com/wwlWang)).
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

## 3.5.1

- **Audio with a device connected is as it was in 3.4.1:** This device comes first, with System default or Choose devices, then the
  other devices. With nothing connected the page is one switch, Several speakers at once. Over Bluetooth, where the other device can't
  get sound, this computer's own speakers work once the page's switch is on, and the rest waits for Wi-Fi (Windows, Mac and Linux).
- **iPad: the computer's controls on Home are no longer cut off** in a narrow window, nor is the button beside its name.
- **The device card is shorter:** with five facts or more, one line each with a small icon.
- **Light theme:** the sidebar's icons are darker, with a light edge, so they stand out.
- **Dark theme:** switches and sliders are a little darker, with a white knob.
- **Mouse:** the pictures of Control the phone with, missing in 3.5.0, are there.
- **Plugins:** the number of updates shows in your accent colour.
- **French** has its author's latest wording.

## 3.5.0

### A new look

- **Audio: several speakers at once with nothing connected** (Windows, Mac and Linux). Audio stays in the sidebar, with a card for
  this computer's own speakers and headphones, each with its own volume and delay. It works over Bluetooth too, and with the
  page's switch off. Nothing runs until a speaker is ticked.
- **Settings as pictures:** screen mode, playback, the screen window's toolbar, pop-ups, theme, the page TwinDesk opens to, keep
  awake, clipboard sync, sound buffer, controller type, login & admin, phone unlock, the phone window's
  controls, and the Deck's style and way up. Smaller choices have an icon beside each word.
- **Aether, the new look:** it takes the place of Glass as the default, beside Simple; Classic Glass and Classic Simple, the looks until now, are themes in the plugin store. The pages' icons are frosted glass over a colour, cards are flat and rounder, the window's gradient
  fades more smoothly, and what is on is a soft tone of the accent colour with black on it. Themes from plugins keep their own look.
- **New controls:** round, flat buttons with an icon by what they do, and only the icon on a list of devices until you point at it.
  Lists open TwinDesk's own menu instead of the system's. Sliders are thick, round bars. Tabs have icons, and quick actions are no longer solid blue.
- **The media card** takes the cover's colour, with small hills for where the song is, as Notchie has. A switch on it picks what it
  shows and controls: what plays on the phone, or on this computer. The button beside the volume then plays the phone's sound here, or
  this computer's sound on the phone.
- **About the device** has an icon by each fact, and bars for its memory and storage.
- **Search (Ctrl/⌘ K)** has icons and groups, and `>` keeps actions, `@` devices, `#` settings and `/` pages.
- **ReZume, the Deck's ready-made pages and Language** are shown as pictures and flags instead of lists.
- **Home's cards that come and go** have their icon and title inside, and a low battery shows how empty it is.
- **Calls** has a dialer with its keys always there, beside your recent calls and contacts.
- **The device card** has an icon by each fact, a battery that looks like one, and the volume on one line with its name. The Deck's
  small tiles show only their symbol, so names no longer overlap.
- **Devices nearby:** the first has its own tile in the sidebar, the others fold into one line under it.
- **Android and iOS** have the new look too: Home with the connected computer, its quick actions and volume at the top, and Activity by
  day, on tablets with the picked item beside the list.
- **Lists of sections** (General, Connection, Mouse, Share screen) have icons. General › Overview is gone: Customize on a device's Home
  picks what it shows. Parts turned off there show again until you hide them in Customize.
- **Plugins & Modules** has the new look and a Refresh button, and download counts are up to date each time you open it.
- **Solid accent colours** (General › Appearance): each accent colour also comes without the gradient, on plain near-black or
  near-white surfaces with a touch of that colour. With red, orange and pink the gradient goes into plum, not into green.
- **Connection troubleshooter** (Windows, Mac and Linux) checks the network, the link, the firewall and permissions in one sheet, with a
  button that fixes what it can and a test of the connection.
- **Home's cards that come and go are on Android, iPhone and iPad too:** a low battery, a screen, apps, the webcam or a microphone in
  use, a controller, something new in Drop, and transfers. Customize lists them.
- **Android:** pages that are off or have nothing connected show a picture and how the feature works, settings are behind a gear, and
  pairing shows its two ways as pictures. Tapping the computer nearby in the sidebar connects it.
- **iPhone and iPad:** one column on every page but Home, whose cards now fill each line. The Remote's settings are behind a gear, Drop
  says how it works, and Apps says when the computer isn't sharing any.

### Also new
- **French** (#696, @vv7r), on every app: Français, in General › Language.
- **Lighter:** an open window that has nothing new to show does next to no work (a small dot kept it drawing 60 times a second at first), and
  the icons are ready-made pictures on every system, on Android read once for the whole app.
- **Hear phone calls here without Bluetooth.** A call's sound can come over TwinDesk's own connection, and you talk through this computer's
  microphone, on Windows, Linux and now on the Mac. Calls › Call sound through: Automatic (Bluetooth while it's connected, else TwinDesk's
  connection), Bluetooth or TwinDesk's connection. Needs Android 13 or later, and wireless debugging or a USB cable. Some phones keep the
  phone line's sound to themselves; TwinDesk says so and the call stays on the phone.
- **Calls and voice chats in apps and games** (WhatsApp, Discord, a game's party chat) on this computer: Calls › Voice chats.
- **Calls says how to set up its sound,** once, and the page's settings show both ways with pictures.
- **Messages: archive a conversation,** mark it read or unread, or delete it on the phone itself (these last three need wireless debugging or a USB
  cable). A new message can go to several numbers.
- **Set the phone's ring, notification and alarm volume and its auto-brightness from the computer's Overview.**
- **Desk clock, a space in the phone's Deck:** the time, battery and a task list with reminders. Turn it on in Deck › Settings.
- **Bahasa Indonesia** (#680, @tirtadhi), on every app. A start: the main names and buttons are translated, the rest shows in
  English until someone who speaks it goes on ([TRANSLATIONS.md](TRANSLATIONS.md)).
- **Capsule notifications left, centre or right** (#692): Notifications › Showing here › Position. Out of the way of Notchie.
- **Linux Full KVM on KDE Wayland: set up Move windows from TwinDesk** (#684, @wwlWang). Apps › Move windows › Go to setup builds and
  installs the KWin part for your version, and removes it again. KWin 6.6 or later.
- **Plugins can ask to see the screen** (#694, @icariantk). TwinDesk asks you first: once, for an hour, always or no. You can take it back in the
  Plugins window. ([docs/plugins.md](docs/plugins.md))

### Fixed
- **Windows: the taskbar could freeze and restart while something listened to what plays,** such as Notchie. TwinDesk no longer
  piles up questions to Windows' media service when that has stopped answering, nor asks it anything while it is telling of a change.
- **Windows and Linux: an app window streams to a phone on the USB cable too** (#687, #690, @DavidGao520).
- **Mac: a key first pressed at home could stay down on the other computer** (#574, #654, @r1shabhsharma05).
- **Linux, Wayland: the picked screen is kept** when a connection fails or the viewer closes it (#688, @Alamgir-Office).
- **Linux: a phone reached through another phone's tethering keeps its wireless debugging** (#689, @Alamgir-Office).
- **Android: TwinDesk asks Android for its notifications again** when Android stopped sending them, each time it connects (#675).

## 3.4.2

### Notchie, a new plugin
- **[Notchie](https://github.com/InukaAsith/twindesk-plugins/tree/main/plugins/notchie)** is a notch for all your devices, a dynamic island
  that does things, on Windows, Mac and Linux: music with lyrics, windows and desktops, your phones and
  computers, notifications, batteries, a file shelf, your day, notes and Gemini. A Mac's own notch is used where there is
  one. Get it in **General › Plugins & Modules › Open › Browse**. It needs 3.4.2.

### Plugins
- **Plugins can use more of this computer**, each only after you allow it: sound, media, brightness, Bluetooth, windows, virtual
  desktops, apps, Share and full screen, a window being dragged (Windows and Mac), and a connected device's battery, volume and ring
  ([docs/plugins.md](docs/plugins.md)).
- **A plugin that needs a newer TwinDesk says so** and can't be installed.
- **Download counts** in the plugin store.

### New
- **Search does things too** (⌘K, Ctrl+K in TwinDesk's window): ring, lock or disconnect the device, send files, share the screen,
  connect another paired device, change the theme. Settings still come first. Ctrl+Enter (⌘Enter) switches a setting from the
  list, or type “turn off …”.
- **Home: cards that come and go by themselves** (Windows, Mac and Linux, one-to-one and Multi-device). A call, a missed call,
  the webcam, a camera or microphone in use, a screen or apps open, a controller, new texts, something new in Drop, what waits to
  send, transfers, photo backup, a low battery and connected browsers each show at the top of the device's Home while there is
  something, with their buttons. They are on from the start; Customize lists them all, to move, resize or hide.
- **The Deck shows your virtual desktops**, at the top right of its window space (Windows, and to switch on a Mac): tap one to go
  there, drop a window on it to move it (Windows), or fold them away. A window can be dragged from the picture of the screen too.
- **The phone's controller can be a DualShock 4**, with its gyro.
- **The Remote page shows what the phone can be**: touchpad, keyboard, air mouse, presentation remote or gamepad.
- **Phone Files, Drop and Phone unlock show an animation while they are off** instead of an empty page.
- **Home has a Wireless debugging card** only while it is off.
- **Linux, KDE Plasma on Wayland: Move windows**, with an optional KWin plugin (#674 by [@wwlWang](https://github.com/wwlWang)).
- **Control TVs through ADB**: the TV's Accessibility takes over while wireless debugging is away, and **Connect after TV restart**
  in TwinDesk TV (#657 by [@vaibhav011286](https://github.com/vaibhav011286)). Both are off at first.
- **TwinDesk TV: Accessibility controls**, for the pointer, the wheel and shortcuts (#658 by [@vaibhav011286](https://github.com/vaibhav011286)).
- **Android: Reconnect over Bluetooth** (General › Connections), off: a dropped session comes back when only Bluetooth sees the
  computer (#491, #644 by [@bercedev](https://github.com/bercedev)).
- **Mac: a note on the Mouse page while Universal Control is on** and another Mac is connected (#668, #669, #670 by [@m2kyungmin](https://github.com/m2kyungmin)).

### Fixed
- **Multi-device: Multi-device, Login & UAC, Plugins, General and About are the end of the sidebar's list again**, as in
  one-to-one: they scroll with it, and sit at the bottom of the window when the list is short.
- **The Deck's sound and Bluetooth controls work again on Windows** (since 3.4.0).
- **The Deck has the icons** of Chrome's and other apps' windows, and of minimized ones, on Windows.
- **What's new shows its formatting.**
- **Windows: File Shelf no longer opens while you shake a window or a slider** (#664, #666 by [@tirtadhi](https://github.com/tirtadhi)).
- **Windows: opening This PC no longer brings unrelated windows along** (#672, #673 by [@wwlWang](https://github.com/wwlWang)).
- **TwinDesk Pro on Windows: your own cursors stay** after crossing back (#662, #671 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Linux: a text that arrived no longer goes back as an old one** (#462, #659 by [@r1shabhsharma05](https://github.com/r1shabhsharma05)).
- **Linux on Wayland: Share screen asks for the screen once** (#650, #651 by [@Alamgir-Office](https://github.com/Alamgir-Office)).
- **TwinDesk TV scrolls its settings** with the computer's mouse wheel (#658 by [@vaibhav011286](https://github.com/vaibhav011286)).

## 3.4.1

### Fixed
- **The Deck has a switch at the top of its page**, like the other features (Windows, Mac and Linux, one-to-one and
  Multi-device). It works at once, with no restart: off, phones and tablets hide their Deck and nothing they send to it
  runs. The layout stays.
- **Linux: TwinDesk opens again** (#645, #649, #646 by [@icariantk](https://github.com/icariantk)). 3.4.0 stopped while starting, on
  every distribution and in both modes, and no window came. An installed 3.4.0 can't update itself: download 3.4.1 and
  install it over it. Thanks to [@mehmedyusufo](https://github.com/mehmedyusufo), who found the cause,
  [@WAABoy](https://github.com/WAABoy), [@rad14-dev](https://github.com/rad14-dev) and [@nanikore-araiwa](https://github.com/nanikore-araiwa).
- **TwinDesk TV: a left-click in Accessibility mode** (#641, #642 by [@vaibhav011286](https://github.com/vaibhav011286)): when the TV
  refuses the tap, the item under the pointer is pressed instead.
- **Android: the names under Home's shortcuts are no longer cut off on phones** (#640 by [@bercedev](https://github.com/bercedev)).
- **Clipboard and Notifications open on their list again**, not on the settings left open there before (#484, #643 by
  [@bercedev](https://github.com/bercedev)). Search still finds those settings.
- **Mac: Now Playing no longer crashes** on a stream without a length (#627 by [@bercedev](https://github.com/bercedev)).
- **The other device's volume is kept** when its sound is connected before anything plays (#637), **ReZume finds the page in
  older Chrome and Edge profiles** (#635), and **a plugin that stopped listening no longer keeps checking** (#634), all by
  [@rudycelekli](https://github.com/rudycelekli).

## 3.4.0

### New
- **Files go on where they stopped.** A file over 8 MB that is cut off, paused or interrupted by closing TwinDesk
  continues from what had arrived, between computers and with Android. Every part is checked first.
- **Transfers.** Everything sent and received in one list, with percent, speed and time left. Pause, stop, retry and
  change the order, also in the middle of a file. The list is kept over a restart.
- **TwinDesk Drive and synced folders on Android** (Android 11 or later). Both ways or one way, with patterns for
  what to leave out and a 30-day trash. Off until you turn it on; it never uses Bluetooth and waits in Battery Saver.
- **TwinDesk Drive and synced folders on iPhone and iPad**, on the Files page, with the same choices. Files sync while
  TwinDesk is open and for a moment after you leave it. In a folder of TwinDesk's own, or one you pick in Files (not in
  iCloud). Off until you turn it on; it never uses Bluetooth and waits in Low Power Mode.
- **Home screen widgets on Android**: PC performance, Now playing, Send to computer, Quick actions and Unlock. They
  use no timers: they change when TwinDesk had something to do anyway, or when tapped. Unlock always asks for your fingerprint.
- **Manage a phone's apps.** Right-click an app on Phone apps for Open, App info, Manage… and Force stop. Manage clears
  its storage, turns it off or uninstalls it. Off until you turn it on, for each phone.
- **Work profile and cloned apps** in Phone apps, with a badge, in windows of their own.
- **Drag files out of a phone's window**: a tray with the latest photos, downloads and what the phone just sent.
- **Follow the phone's Do Not Disturb** (Notifications), off.
- **When this phone isn't near** (Android, General › Connections), off: hold notifications, or allow the screen and
  control only while near. By the same network, or by Bluetooth, which uses a little battery.
  **Lock when the phone moves away** (General › Security), off.
- **Back up contacts** (Calls, behind its gear) into one vCard file, now or once a day.
- **Hide TwinDesk from screen shares** (General › Privacy, Windows and Mac), off.
- **Plugins can add pages, cards and General sections**, and ask for more: actions, events, your phones, settings,
  shortcuts and windows. Each is shown before you install one. TwinDesk says when it needs a restart for that.
- **Keep the connected device** (Connection › Settings, one-to-one), off: a phone or tablet that opens TwinDesk no longer
  takes over from the device in use. Connecting it from the computer still does.
- **Turn off the crossing animation** (#569): Mouse › Feel, on every computer. On as before. More animations come as a plugin.
- **Plugins can do more**: windows that float at an edge or round a Mac's notch, take dropped files and give them out; their own
  crossing animation; the pointer straight to a place on another computer; and cursor portals, File Shelf, transfers,
  the other computer's apps, waking and virtual displays ([docs/plugins.md](docs/plugins.md)).
- **Themes as plugins.** General › Appearance › Style shows Glass, Simple and the themes you installed as pictures; a click uses one.
  A theme is only colours and corners, light and dark; nothing of it runs. **Pastels** is the first.
  A theme can bring accent colours of its own; with one that has none, General has no Accent colour.
- **Plugins window: a Themes tab**, and Browse shows what's featured first, then the most downloaded.
- **Plugins draw like TwinDesk:** their own icon in the sidebar, pictures to pick from, and round colour swatches with one for
  any colour.
- **iPhone apps: Choose an IPA… in TwinDesk Professional (Full KVM) for Windows**, as on the Mac and Linux.
- **General shows one section at a time.** Search and links open the right one.
- **Arrange the sidebar your way: groups and pages of your own.** Right-click the sidebar for
  Arrange sidebar and Plugins & Modules. In Arrange, drop one page on another to make a group that
  opens and closes, or a page that opens them as a grid or a list, each with a name and an icon. The ⋯ menu turns
  a page off; those turned off are at the bottom.
- **Connect to a paired phone when it’s nearby** (#517): General › Startup, off at first. A phone in another session is left alone, and one you
  disconnect stays disconnected.
- **Sound buffer** (#501): Audio › Low latency, Balanced or Steady, for Wi-Fi where the sound stutters.
- **Installing on an iPhone**: another sign-in server can be entered when Apple refuses the usual one (-29004), and the log says why a
  sign-in failed (#572).
- **Full KVM on Linux**: the AppImage’s service is unpacked once instead of at every start, and its program is labelled for SELinux (#524).
  Turn Full KVM off and on once to get it.
- **A shortcut to send what’s in front** (#430): ReZume › Sharing. The page, document or app in use opens on the other device, without the
  tray menu.
- **Windows PC with no mouse plugged in**: the pointer shows when another computer’s mouse is on it (#476).
- **Multi-device map**: moving a device while another’s monitor is off no longer saves the other devices’ temporary places (#472).
- **The screen window’s toolbar on the side you like** (#527): Receive screen › Toolbar: Top, Bottom, Left, Right or None.
- **Cards on your own pages.** Customize, under the page’s grid or list, adds settings cards from any page, as on Home:
  move them, resize them, and pick which settings each one shows.
- **A sidebar for each kind of device.** At the top of Arrange, pick Android, iPhone, Mac/PC,
  Android TV or Web. The computer's sidebar has that arrangement while such a device is connected
  (in Multi-device, picked), and changes with it. **Nothing connected**, the short
  sidebar with no device at the top, has its own too; a device that's away keeps its kind's.
- **Android and iPhone: a layout for each kind of device.** Arrange has the same picker (Mac/PC,
  Android, iPhone, TV, Nothing connected): the bottom bar and the order follow what is connected. Each phone keeps its
  own; nothing is synced with the computer.
- **Plugins & Modules** (Windows, Mac, Linux), in General and the sidebar's right-click menu: one
  window with a switch for every feature, what's installed, updates, and the plugin store, where every plugin is read before it's listed and signed. Features you don't
  use can be uninstalled there, or from Arrange's ⋯ menu, and installed again. Plugins from
  outside the store need Developer mode, which is off at first. A plugin's page is in the sidebar. Plugins is there too, above General; Arrange can hide it. The format comes from [@icariantk](https://github.com/icariantk)'s
  work (#497). With no plugins, nothing runs.
  Every plugin has a page with its author, pictures, description and permissions.
- **General scrolls on.** At the end of a section it holds back a little, then opens the next one.
- **Turn off New badges and update reminders** (General › Appearance, Windows, Mac and Linux). Without reminders,
  About still shows a new version.
- **Windows: choose what the right-click menu shows.** Settings › Right-click menu turns off all of
  TwinDesk's entries, or only some: Send to a device, Share by QR code, Import, Capture, Share
  folder and the Send to menu.
- **Home is the first page**, on the computers, Android and iPhone: cards you arrange, for what is
  connected, away or not there yet. This computer's card shows its IP address. A setup window on the computers' first start connects a device.
- **Computer apps on the phone**: an Apps page on Android and iPhone opens the computer's apps there;
  Apps on the computer allows it (with an iPhone or iPad too, and in Multi-device), says what’s open there, and picks
  which apps can be opened. The phone’s list follows by itself.
- **Share by QR code**: files, a folder or a text to a phone or computer without TwinDesk.
- **Keyboard › Key presets**, one-to-one (#514 by [@polang233](https://github.com/polang233)) and in Multi-device.
- **Mac: connect to a phone that lets computers connect**, also over Bluetooth, and trackpad gestures
  act on the phone (#525 by [@lbonini94](https://github.com/lbonini94)).
- **Multi-device: a live microphone can follow the computer in use** (#520 by [@hughesyadaddy](https://github.com/hughesyadaddy)).
  Off at first.
- **Linux, Sway: Extend** adds a screen sized to the phone (#557 by [@sandikodev](https://github.com/sandikodev)).
- **Cursor portals: export and import a computer's portals** by display name (#532 by [@pengusto](https://github.com/pengusto)).
- **Polish** (#533 by [@brzuchal](https://github.com/brzuchal)), **Punjabi** (#513 by [@kaileyventures](https://github.com/kaileyventures)) and **Italian**
  (#531, #570 by [@albanobattistella](https://github.com/albanobattistella)).

### Fixed
- **Multi-device: devices that are away say so.** Paired devices that aren't around fold into one line ("5 away") instead of
  staying at Connecting…; the ones nearby each have a tile. Away ones still connect by themselves when they are back.
- **Multi-device: Multi-device, Login & UAC, Plugins, General and About stay at the bottom of the sidebar.** Connection › Paired
  has just the paired devices, as in one-to-one; each feature's switches are on its own page.
- **A plugin's page has its on/off switch** at the top.
- **Multi-device, Windows and Linux: flags in the language list** showed as letters.
- **Receiver volume stays** when you choose devices before anything plays (#636), handoff finds pages in older Chromium
  profiles (#633), and plugins no longer leave a poll running after they stop listening (#632). Thanks to
  [@rudycelekli](https://github.com/rudycelekli).
- **A phone or tablet that took over showed the last one's wallpaper**, and an iPhone or iPad had a Wireless debugging section.
- **iPhone and iPad: held upright, every page is one column.** Home's cards are full width there until you make one half;
  sideways keeps its own widths. Buttons no longer get squeezed or cut off in a narrow card: they wrap, or show their icon. The pages' icons have their colours again.
- **iPhone and iPad: Home had an empty Computers card** with a single computer. It shows only with two or more in Multi-device.
- **A file could arrive twice** ("photo 2.jpg") when the connection dropped, or TwinDesk closed, just as it finished (#608).
- **A slow click on a sidebar page no longer opens Arrange.** Right-click the sidebar for it, or General › Sidebar order.
- **Clear All for notifications** (#543) works on the Mac, Linux and in Multi-device; its button did nothing there. On
  Notifications and Clipboard it is an icon now, above the list. Pinned clipboard items stay.
- **Clipboard's list** has rows of one width in quiet colours, the newest first, as Notifications has.
- **Login & UAC** is out of the sidebar while a phone, tablet or TV is connected; Phone unlock opens it.
- **Back up texts and calls** is in Messages' settings (its gear), no longer under the conversations.
- **Style (Glass or Simple) is kept in Multi-device** on Windows and Linux; a change there did nothing.
- **Less memory in the tray** (Windows and Mac, Multi-device): closing the window frees it, as one-to-one does.
  Started in the tray, it isn't made until you open it.
- **Less memory with no sound shared**: the speakers are listed only once a device is connected with audio sharing on,
  or when Audio opens.
- **Italian** is used in the app's windows; they stayed in English.
- Opening a new version's details from the tray while the window was closed showed only the window.
- Drive: a folder that couldn't be read, or was over the file limit, could be taken for deleted files.
- Drive: each received file made its sender look through the whole folder again.
- Windows and Linux: with several phone windows open, a file dropped on one was handled by the others too.
- Mac, one-to-one: Pause, Resume and Remove for files being sent did nothing.
- **Windows 11: TwinDesk was in “Show more options” twice.** The older entry goes once the
  Windows 11 one is there; it stays where that one can't be installed.
- **Windows 10: macshare-calls.exe crashed** (#571): calls on the PC need Windows 11, and TwinDesk
  says so now. Thanks to [@ABDO-TECK](https://github.com/ABDO-TECK).
- **Windows: Hangul, Hanja and Kana keys reach the other PC** (#565). Thanks to
  [@purnyee](https://github.com/purnyee).
- **Windows: the PC's own language switch counts again** (#519): letters of an alphabet that is
  installed on the PC follow the layout picked there. Keyboard › Always type the other keyboard's
  letters brings the old way back. Thanks to [@vppoulis](https://github.com/vppoulis).
- **Windows: a removed screen could stay behind Extend**, and the pointer went into it (#528).
  Thanks to [@caliban511](https://github.com/caliban511).
- **Microphone: “Live into CABLE Input” while it played on the speakers** (#492): the output is
  tried again, and the page says when it can't be used. Thanks to [@RicardoMiles](https://github.com/RicardoMiles).
- **Verification codes in Chinese and Japanese texts are found** (#516), also right after a colon.
  Thanks to [@Gallatnt](https://github.com/Gallatnt).
- **Android: a big file transfer no longer closes its own connection** (#496, #327): while files
  move, both ends wait 30 seconds for an answer, not 8. Thanks to [@SUZQC](https://github.com/SUZQC)
  and [@nxbeeeel](https://github.com/nxbeeeel).
- **Android: files the computer doesn't accept no longer stay at “Sending… 0%”** (#496): the phone says
  why, and they wait for Retry on the Files page. Thanks to [@SUZQC](https://github.com/SUZQC).
- **Linux: Extend and every Fix work when the desktop starts TwinDesk without the right to ask for
  a password** (#515, Deepin). Thanks to [@edulagsys](https://github.com/edulagsys).
- **Linux: touch on a phone or tablet used as a second screen landed on the main one** (#573) on
  Wayland and GNOME: with several screens, one finger is the mouse there. Share
  screen › Multitouch with several displays keeps real touch. Thanks to
  [@fish-out-water](https://github.com/fish-out-water).
- **macOS 27: trackpad swipes from the other Mac open Mission Control again** (#529, #530 by [@pengusto](https://github.com/pengusto)).
- **Cursor portals find their display again when the system renumbers displays** (#548, #549 by [@pengusto](https://github.com/pengusto)).
- **Multi-device map: a device's monitors stay put when one comes or goes** (#521, #522 by [@icariantk](https://github.com/icariantk)).
- **Crossing on through a middle computer no longer waits** (#518 by [@hughesyadaddy](https://github.com/hughesyadaddy)).
- **App and phone windows: no black bars after resizing** (#563 by [@atharva9167j](https://github.com/atharva9167j)).
- **Windows: the pointer stays while a file drop is pending** (#564 by [@tirtadhi](https://github.com/tirtadhi)).
- **Num Lock goes back to what it was** when a computer isn't driven any more (#568 by [@Velesey](https://github.com/Velesey)).
- **A received file's acknowledgement is kept when the disk is slow** (#592, #598 by [@rudycelekli](https://github.com/rudycelekli)).
- **ReZume: a video handed on in its first seconds starts there** (#594), not at an older time in its address. **Linux: artists with
  a bracket in their name are shown** (#593). **Skip this version stops an update already waiting to install** (#595). **Media
  paused for a call resumes only for that call** (#596). **Documents whose name has joining characters are found** (#597).
  All reported by [@rudycelekli](https://github.com/rudycelekli).
- **Share by QR code: a folder that can't be read, or only in part, says so** (#599, #605) instead of giving a ZIP with files missing.
  **ReZume finds the page just opened in Chrome, Edge and the like** (#600, #606). **On Windows too, a video at its very start
  opens there** (#607). All by [@rudycelekli](https://github.com/rudycelekli).
- **Phones: a feature switched on from the computer asks the phone for its permission** (#540), and
  fixes for Android's notification access and app download, phone sessions, Linux windows, logs and
  packages (#534, #535, #536, #541, #553, #554, #555, #556), all by [@sandikodev](https://github.com/sandikodev).

## 3.3.5

### New
- **iPhone signing: an expired TwinDesk is easy to bring back.** When TwinDesk or another app has
  expired on the iPhone or iPad, TwinDesk iPhone on the computer says so at its top, with one
  button that signs every app on the device again: with the session saved on the computer, or an
  Apple ID typed there once. A desktop notification says it when TwinDesk itself has expired.
  The apps and their data stay.
- **iPhone: App refresh lists every app the computer installed**, with its date, a Refresh on each
  and Refresh all under them, also while the computer doesn't see the device and after a restart.
  Install and Reinstall can use the session saved on the computer, and automatic refresh renews
  every app on the device together.
- **Traditional Chinese on every app** (#471 by [@poychang](https://github.com/poychang), #335): the computers, Android, iPhone
  and iPad, and TwinDesk Web.
- **Notifications › Disconnect alerts**: a notification when a connected phone drops and stays
  away for 5 seconds. Off at first, in the page's settings (the gear) with Phone battery alerts.
- **Messages › Back up texts and calls**: the phone's conversations and call history in one file
  on the computer.
- **Connection › Wireless debugging › Preinstalled apps**: remove the apps the phone came with, or
  bring them back.
- **Clipboard › Recent**: pin items, pause it, choose whether a copy made again moves to the top,
  double-click to copy; Windows leaves out programs you choose.
- **Windows, Linux: Audio › Media icon in the tray**, Play/Pause for what plays on the phone.
- **Android: a TwinDesk tile in Quick Settings** turns TwinDesk on and off.
- **Linux: TwinDesk opens sms: and tel: links**, with Messages or Calls ready for that number.
- **Mac: Open at login starts TwinDesk in the menu bar**, without its window.
- **Cursor portals: an in-place editor** with clearer drawing, familiar shortcuts and icons, and
  the pointer comes straight back through a portal while its key is still held (#474, #475, #480
  by [@pengusto](https://github.com/pengusto), #479).
- **Local API: the pair's switches, sound and microphone, and where the keyboard and mouse are**,
  in Multi-device and one-to-one (#482 by [@hughesyadaddy](https://github.com/hughesyadaddy)).

### Fixed
- **Linux, KDE Wayland: texts and pictures from other computers reach the clipboard** (#505 by
  [@icariantk](https://github.com/icariantk)), through Klipper and X11; and wl-paste no longer pops up windows that fill the
  taskbar and close menus (#478). Thanks to [@girikgarg132](https://github.com/girikgarg132).
- **Linux: Input access said OK while only the mouse could be read** (#508): the keyboard's typing
  stayed on this computer and Fix was hidden. Every keyboard and pointer now has to be readable.
  Thanks to [@jrseliga](https://github.com/jrseliga).
- **Linux, Fedora: a false firewall warning that Fix didn't clear** (#509): firewalld's zone marked
  “(default)” is read as its name. Thanks to [@jrseliga](https://github.com/jrseliga).
- **Linux: Full KVM from an AppImage that an AppImage manager renamed** (#510) installed a service
  that failed for good. It is copied out as an AppImage, and a service that can't start stops
  after 10 tries a minute. Thanks to [@jrseliga](https://github.com/jrseliga).
- **Linux: after updating, the mouse no longer crossed the edge** (#499, #503 by [@tlq5l](https://github.com/tlq5l)): Setup
  and the log say to Fix once more when an older Fix's helper is left. Thanks to
  [@hdescroizette](https://github.com/hdescroizette).
- **Linux: notifications with buttons** let the desktop decide how long they stay (#495 by
  [@kaileyventures](https://github.com/kaileyventures), #494).
- **Monitor 2: the drop line stuck at 100%** (#507) after a dropped file; it now says where it was
  saved and goes away. Thanks to [@qgbdm](https://github.com/qgbdm).
- **Phone unlock's Open Login & UAC landed on the phone's Overview** (#500 by [@icariantk](https://github.com/icariantk), #466):
  Login & UAC is there whatever device is in session. Thanks to [@StayALIV3](https://github.com/StayALIV3).
- **Windows: Num Lock from the other computer** turns Num Lock on and off (#486). Thanks to
  [@jpstarvin](https://github.com/jpstarvin).
- **Windows: cursor portals asked to update TwinDesk on both computers** (#461). Thanks to
  [@purnyee](https://github.com/purnyee).
- **Windows: Full KVM lost its capture state after Win+L** (#487 by [@sagasm](https://github.com/sagasm)), and the pointer
  comes back when a capture stops (#489 by [@kaileyventures](https://github.com/kaileyventures)).
- **Windows: a duplicate TwinDesk in the desktop's right-click menu** (#483 by
  [@kaileyventures](https://github.com/kaileyventures), #457). Thanks to [@AizentodX](https://github.com/AizentodX).
- **Multi-device map: devices moved when one reported no displays** (#490 by [@kaileyventures](https://github.com/kaileyventures)).
- **Share screen: typing on a PC's screen from a Mac or a phone**: digits type digits and Enter
  enters.
- **Phone camera without wireless debugging** no longer throws (#469). Thanks to
  [@girikgarg132](https://github.com/girikgarg132).
- **Glass: the update banner** blurs what scrolls under it (#470 by [@pengusto](https://github.com/pengusto)).
- **Hardening**: pictures from another device can't run TwinDesk out of memory; received files never
  replace or write through a link in Downloads, and half-received files are cleared; shared
  folders' Delete and Rename act on a link, not what it points to; settings, chats, the outbox and
  history are written whole or not at all.

## 3.3.4

### New
- **Hebrew, with right-to-left layout** (#440 by [@181aff](https://github.com/181aff)): every app
  in Hebrew (Mac, Windows, Linux, Android, iPhone and iPad, TwinDesk Web), mirrored for reading
  right to left. Pairing codes, addresses and the phone's mouse buttons stay left to right.
- **Multi-device: cursor portals between displays of the same Mac** (#454 by
  [@pengusto](https://github.com/pengusto)): a portal can lead to *This Mac*, so two monitors whose
  edges don't touch can still pass the pointer, with or without a held key. Each rule shows its
  direction; right-click one to delete it or, for a rule on this Mac, reverse it.
- **Local API: read and change the Multi-device layout live** (#455 by
  [@hughesyadaddy](https://github.com/hughesyadaddy)): `GET` and `POST /v1/layout` rearrange the
  screen grid from a script without a restart, and an outside edit of `multi.json` is picked up.
  See [docs/local-api.md](docs/local-api.md).
- **Phone windows: type Korean, Chinese and Japanese with this computer's input method** (#447):
  what can't go over as keys is pasted. Thanks to [@tyjs1876-bit](https://github.com/tyjs1876-bit).
- **Windows: Phone › App size** (#437): an Android app window at 85%, 75% or 66% density shows more
  of the app, as on a tablet. Applies to the next app opened. Thanks to
  [@m-mddev](https://github.com/m-mddev).
- **Windows: Mouse › Shake strength**: gentle, normal or firm, for Shake to bring the pointer back.
- **Remote (Android, iPhone): the Keyboard button in Air mouse, and Reverse touchpad scrolling** for
  the touchpad and the air mouse's strip (#449). Thanks to [@uqfktcehyef](https://github.com/uqfktcehyef).

### Improved
- **Notifications › Recent is a notification list**: the app's icon, app and device, time, title and
  up to three lines; newest first under a heading per day, repeats folded into one row with ×n.
- **iPhone** (#448, thanks to [@uqfktcehyef](https://github.com/uqfktcehyef)): Remote pages stay
  clear of the Dynamic Island and the home bar; Drop sends photos as JPEGs that fit (HEIC, 48 MP)
  and says when one can't be read; the model shows by name (iPhone 16 Pro, not iPhone17,1); a Wi-Fi
  tip on the cable card.
- **Better Brazilian Portuguese on the desktop** (#424 by [@alexlsilva7](https://github.com/alexlsilva7)).

### Fixed
- **Windows: stuck on “starting”, no QR code, phones can’t connect to port 47800** (#409): when
  this PC’s certificate could no longer be opened with its saved passphrase (INCORRECT_PASSWORD in
  the log), the session server never started. TwinDesk now makes a new certificate; devices paired
  before pair again once. Thanks to [@freakingdan](https://github.com/freakingdan) and
  [@szokwei](https://github.com/szokwei).
- **Security fixes** (#450 by [@icariantk](https://github.com/icariantk)): ws 8.23.0, so no one on
  the network can exhaust memory through unanswered pings; the Linux helper's input copy runs only
  for its own user; the Full KVM client on Windows checks the pipe belongs to the service; a
  beacon's address is tried, not trusted, until a session authenticates there; TwinDesk Web locks
  typing for longer after each wrong code, never sends the device key and refuses other sites;
  Drop can't be used to pose as another device and cleans misleading file names; Drive never
  follows a link out of its folder.
- **A frozen TwinDesk after a graphics driver update** (#452 by [@icariantk](https://github.com/icariantk)):
  a watchdog notices a main thread stuck for good, logs it and starts TwinDesk again. Clipboard
  pictures no longer hold up the start.
- **Windows: wireless debugging pairing failed with Android Studio or another SDK installed**
  (#441, #387, #403, #405; #442 by [@ChrisMorris26](https://github.com/ChrisMorris26)): an SDK's adb
  older than 37.0.0 no longer shadows TwinDesk's own.
- **Windows: Bluetooth advertising restarted every 8.6 s for days** (#453 by
  [@icariantk](https://github.com/icariantk), #443 by [@ChrisMorris26](https://github.com/ChrisMorris26)):
  a working service is kept, and the retry pause grows and gives up on a flapping adapter.
- **Windows: a handle leak in TwinDesk.exe** (#445): about one registry handle a second while
  connected, 70,000 after a few days. Thanks to [@yq101101](https://github.com/yq101101).
- **Windows: two TwinDesk items in the right-click menu** (#451) where Windows 11's full menu is
  turned back on. Thanks to [@caliban511](https://github.com/caliban511).
- **Android: a dozing phone's dropped session comes back by itself** (#439): the phone dials again
  when it sees the computer, and Prioritize performance keeps Wi-Fi awake while connected. Thanks
  to [@Deeptanil](https://github.com/Deeptanil).
- **Mac: a restart that never finished** (#429): Mesh mode, a new language or Restart could leave
  the old copy running with its ports closed and the phone disconnected. A quit now ends within
  15 s. Thanks to [@nxbeeeel](https://github.com/nxbeeeel).
- **Linux: Input access › Fix failed from the AppImage** (#432) with "Permission denied". Thanks to
  [@arangaran](https://github.com/arangaran).
- **Linux: Share screen on Wayland with fractional scaling was blurry** (#421, #423 by
  [@skylightlim](https://github.com/skylightlim)): it streams at physical pixels.
- **Num Lock follows the input, as Caps Lock does**, Full KVM too (#435 by
  [@icariantk](https://github.com/icariantk)).
- **Share screen from a Mac: a stuck Shift on the PC**: a modifier whose key-up macOS kept to
  itself no longer stays down (digits as symbols, capitals, Shift+Enter), and Caps Lock toggles
  off on the PC.

## 3.3.3

### Improved
- **Smaller downloads for every computer**: the Mac, Windows and Linux apps no longer carry the
  full Android app (about 30 MB). **Install** under the phone's notifications downloads it from the
  release of the same version, checks it against the release's SHA-256 and keeps it, as the iPhone's
  app is fetched. The first install needs the internet; later ones don't.
- **Multi-device portals: back through any portal, and when to hold the keys** (#401, #408 by
  [@pengusto](https://github.com/pengusto)): the pointer can come back through any of the driving
  computer's portals and lands on that portal's own stretch, also after coming over an ordinary
  edge. The Cursor portals card has a new "When to hold the keys": going there, coming back or both.
- **Android screen viewer: zoom in Touchpad mode on any screen** (#390 by
  [@alexlsilva7](https://github.com/alexlsilva7)): pinch to enlarge the picture even when the
  computer can't send a sharper one, three fingers to pan, and clicks and drags still work while
  zoomed.

### Fixed
- **Photos: the viewer opened below the grid instead of over the window** (#413): since 3.3.1 it
  sat inside the page's animated part, which held it to the scrolled grid, so a photo showed half
  off screen or not at all. Mac, Windows, Linux and Multi-device.
- **Windows: an iPhone's Bluetooth link stays up beside Wi-Fi**: Bluetooth no longer goes quiet on
  the same Wi-Fi while an iPhone or iPad is in the session or linked, since iOS ends its Wi-Fi
  socket in the background and Bluetooth is what keeps the session. The computer's invites to a
  linked iPhone failed every time (sent with the wrong Bluetooth subscription), so it was never
  woken to come back. The log now says when this computer advertises, which phone links or goes,
  and which device read its Bluetooth service.
- **Android: says when Android blocks TwinDesk from the Wi-Fi network** (#411): when Android refuses
  every discovery packet (EPERM: Android 17's local network protection while Nearby devices isn't
  allowed, or restricted network access), Overview now says computers only find the phone over
  Bluetooth and opens TwinDesk's permissions to allow Nearby devices. General › Permissions no
  longer shows Nearby devices as Allowed meanwhile. Before, the packets were dropped silently.
- **iPhone and Windows PCs whose Bluetooth can't advertise**: some Windows adapters abort Bluetooth
  advertising every time, so an iPhone never found that computer and its session had nothing to fall
  back on when Wi-Fi went. The iPhone now advertises for such a computer and Windows links to it, so
  reconnecting, Bluetooth in the background and Bluetooth-only pairing work. The Windows helper
  reports the advertising state as Windows does, retries an aborted one with a growing pause, and
  stops after five aborts in a row. Macs are unchanged.
- **Windows: "Location is not available" for Z:\ at every phone connect** (#415): with the phone's
  shared folder set to mount by itself, each connect opened Explorer on its drive, and Windows said
  the drive was unavailable when the phone's server didn't answer yet. The automatic mount now maps
  it quietly; Open still shows it. Mac and Linux the same (no Finder or file manager window each time).
- **Photos › Copy did nothing on the computer** (#414): Electron 44 took out the call it used; the
  picture goes on the clipboard as every other picture does. Pictures sent from TwinDesk Web too.
- **Windows: copying files selected on the desktop with the copy shortcut** (#410): the desktop's
  selection is read through a typed call to Windows' shell, as the late-bound one could fail and
  gave nothing to copy. When it can't be read, the log says why.

## 3.3.1

### Fixed
- **Phones on Android 17 couldn't connect over Wi-Fi** (#403, #405): 3.3.0 declared Android 17's new
  local network permission without asking for it, and that switched off the permission Android 17
  otherwise gives the app by itself. Android then blocked every packet between the phone and the
  computers on the network: no discovery, a session that stayed on Bluetooth, QR and address pairing
  that timed out, and screens that fell back to Wi-Fi Direct and failed. The phone and TV apps no
  longer declare it, as in 3.2.1. Thanks to [@nxbeeeel](https://github.com/nxbeeeel) for tracking it
  down to the phone's socket, and to [@abdelmoumenegue](https://github.com/abdelmoumenegue) and
  [@clxud-code](https://github.com/clxud-code) for the reports.
- **Deck: OBS Connect did nothing in Multi-device** (#394): the computer's Deck page had no way to
  save OBS's port and password there. It does now on the Mac, Windows and Linux, and OBS tiles show
  OBS's scenes and sources in Multi-device too.
- **Deck: a new Go to page tile turned into a Label** (#394): it stays a Go to page tile with
  Choose a page until one is picked. A tile whose page was removed waits for another the same way.
- **Deck brightness on Windows laptops** (#395): the built-in display is also found through Windows'
  own brightness (WMI), which most Windows 11 laptops answer, when the display driver's doesn't.
- **The Cursor portals card shows on the Mouse page** (#398, #399 by
  [@pengusto](https://github.com/pengusto)): it was missing in Multi-device on the Mac, and on every
  Windows and Linux Mouse page. And the Jump to a device card is translated and padded
  (#400 by [@pengusto](https://github.com/pengusto)).
- **Shortcuts from Logi Options+, Stream Deck and other tools keep their modifiers** when they go to
  another computer from a Mac (#396, #397 by [@hughesyadaddy](https://github.com/hughesyadaddy)).
- **Windows: the pointer keeps up with fast moves** over the fast input lane when Windows is slow to
  take each move (#392, #393 by [@hughesyadaddy](https://github.com/hughesyadaddy)).

## 3.3.0 

### New
- **Several virtual displays** (Mac and Windows, Multi-device › Share screen): Add virtual display (1280 × 720 up to
  3840 × 2160, up to ten) makes one more screen, there while this Mac's screen is shared; drag it onto
  any device like a real screen, each to a different computer. Remove gives the devices it was shared
  to nothing. The map has no separate Extend tile now: the TwinDesk virtual display shows among the
  screens while Extend is on. Older devices that ask for Extend get it as before.
  On Windows they are more monitors of the display driver Extend uses, there as long as they're added;
  adding or removing one starts the driver again, so its monitors blink once.
- **iPhone over USB** (iOS 27 and later, Developer Mode): an iPhone on a computer's cable, its screen
  and real touches, buttons and keys through the cable, on the Mac, Windows and Linux; and from any
  other computer of the mesh through the one with the cable. The cable is linked to the iPhone's
  TwinDesk app once (a Link prompt on the iPhone) and recognised on every computer after that. The
  developer disk image comes from Xcode, a Mac of the mesh or the public mirror. On Linux without an
  HEVC decoder the picture is converted with ffmpeg (#357 by [@icariantk](https://github.com/icariantk)).
- **Phone's internet** (Connection, off by default, #361): this computer's browsers and most apps go
  through the phone's mobile data, Wi-Fi or VPN (NetBird, WireGuard, a work VPN), on the same Wi-Fi or
  the phone's hotspot, with no hotspot setup, root or per-app proxy. The system proxy points at
  TwinDesk while it's on (Windows; Linux with GNOME's settings; elsewhere the card gives the address)
  and comes back when it stops, when the phone goes, when TwinDesk exits, or at the next start after a
  crash. Each connection proves the session's secret to the phone. Apps that ignore the system proxy
  keep this computer's own network. Shows the data passed and whether the phone's VPN is up.
- **Deck look and ready-made pages** (#362): Classic, Glass, Minimal or Big text to start from, then
  solid, glass or outline tiles, text size, spacing, corners and background, previewed live on the
  Deck page and drawn on Android and iPhone. Ready-made Media, Development, Gaming and Streaming pages
  for the phone held sideways. A page or the whole Deck as a file to share, and Import (files,
  folders and scripts of this computer are left out). On Android the media widget shows the cover,
  and wide CPU, memory and heat widgets a graph of the last minutes.
- **Deck as a desk dashboard**: new widgets for a tablet beside the monitor. Coding agents lists the
  Claude Code and Codex sessions on the computer, which are working and which wait for you. Agent
  usage shows when their usage limits reset (Claude Code's five-hour window; Codex's share used and
  resets). Build status shows a GitHub repository's latest Actions runs; a tap opens the run, and
  private repositories take a token kept sealed on the computer. Volume mixer (Windows, Linux) gives
  each app playing sound its own level and mute. The agents' session files are only read while one of
  these widgets is on the Deck, and nothing goes anywhere but to the paired device. The Development
  page now has agents, usage and builds beside the shortcuts; the Media page gives the cover most of
  the screen, with the mixer beside it. Look: tile opacity, wallpaper dimming and wallpaper blur
  (Android 12 and later), a Dashboard preset, and the Deck page's preview over a sample wallpaper.
  Each Deck page can be a shortcut on the phone's Overview that opens the Deck on it.
- **Multi-device sidebar**: with a TwinDesk TV or a TwinDesk Web device picked, the pages it can't
  use stay below a line, "With {computer}", and open for another computer of the mesh.
- **Android Settings in sections**: General, Connections, Permissions, Unlock, Security and
  Appearance as a list to open, in place of the row of tabs.
- **Debug in General** (Multi-device): the Debug page opens from General › Debug, which also shows
  when someone is debugging this computer, instead of a place of its own in the sidebar.
- **Phone Files settings behind a gear**: Saving and Shared folders open from the gear at the end of
  the file bar, so the files fill the page.
- **Enter sends in every app** (Phone windows › In every app, off, #359): with the phone's
  Accessibility, Enter in any app presses the field's Send, Post, Reply or Comment, else its own
  Enter action (search, go), else adds a new line; Shift+Enter is a new line. Linux gets Enter sends
  with its keyboard on the phone, as Windows and the Mac had.
- **Hide the on-screen keyboard** (Android › Keyboard, off, #359): while a computer is connected, a
  tap in a text field leaves Android's keyboard closed.
- **Mission Control key** (Mac): F3 on an Apple keyboard opens Recent apps on the phone (#358 by
  [@rayjaywolf](https://github.com/rayjaywolf)).
- **Modifier keys** (Keyboard, one-to-one, off by default): set how each modifier key from the other
  computer lands here, left and right apart, e.g. a Mac's left Option as this PC's left Ctrl while
  its right Option stays Alt. A key left As it is behaves as before, Swap Ctrl and Command included,
  and a key held while the table changes still comes up as it went down. Multi-device comes later.
- **Capsule notifications** (Notifications › Showing here › Look, with TwinDesk's pop-ups): a phone's
  notification as a small capsule at the top centre of the screen that opens into the whole card,
  with Reply, the app's buttons and pictures, while the pointer is on it. Card stays the default (#355).
- **Network fallback** (General › Network and Bluetooth, off by default, one-to-one, #345): when the
  Wi-Fi drops and the session carries on through Bluetooth, the phone makes a Wi-Fi Direct link and
  the computer joins it, so screens, sound and files go on. When the phone sees its own Wi-Fi again
  the link goes and the session moves back onto the network. A computer that hosts the link itself
  (Windows) watches its own network instead. Not with an iPhone, which hosts nothing.
- **Network for TwinDesk** (Linux, General): with Ethernet and Wi-Fi on separate networks, pick the
  one whose address TwinDesk shows, puts in the pairing QR code and uses for Wake. Automatic now
  prefers the network of the default route after the connected device's, so a direct cable to
  another computer no longer comes first; discovery still looks on every network (#350).
- **TwinDesk TV** (new app for Android TV and Google TV, Android 7.0 and later, under 400 KB): pair it with
  a computer as you would a phone (the code shows on the TV), then the computer's screen on the TV
  (Mirror or Extend, sized to the TV), its sound, files both ways (to Downloads › TwinDesk, or Share
  from any TV app) and the computer's cursor and keyboard over the TV (switch on TwinDesk TV in the
  TV's Accessibility settings; the arrows and Enter move the TV's focus on Android 13 and later).
  Computers show it with a TV icon and only the pages a TV can use, with its own Overview.
  The TV app is laid out like the TV's own settings: a rail with Overview, Connection, Screen
  (Mirror or Extend, Resolution and Smoothness, shared with the computer's Share screen), Sound
  (on or off, volume), Files (send, recent), General and About, and the computer and its ping
  under the title with a green dot while connected.
  A phone connects to a TV too (Connection › Connect with Android lists TVs; pair with the code on
  the TV): its Remote page becomes a trackpad for the TV (drag to move a pointer, tap to click, hold
  for a long press, two fingers to scroll) with Back, Home, Recent, the arrows and OK. The TV keeps a
  computer connected at the same time. Tested against the TV emulator with a scripted phone.
  Nothing runs on the TV while it isn't connected or open. A TV whose Android System WebView is
  older than 72 is asked to update it for the screen and sound (files and the cursor still work).
- **Biometric unlock** (Full KVM, Windows and Linux, off by default): a phone's fingerprint, Face ID or
  Touch ID unlocks this computer's lock screen, and its login screen in Always. Add a device from the
  Full KVM tab: one administrator prompt, and both screens show the key's fingerprint to compare.
  **Ask the phone when the lock screen opens** (on): waking the lock screen asks the phone by itself and
  the computer signs in once it says yes; on Windows TwinDesk's tile is the default sign-in option, with
  the password and PIN still under Sign-in options. The phone also gets a notification when the
  computer locks, and Unlock on Overview. Each unlock is a fresh signature that the computer's service
  checks itself; on Windows the password is kept encrypted under a key only the phone holds. Only on
  this network or USB; 5 failures lock it for 15 minutes. **Allow phones** (on) and **Allow computers**
  (off) on the computer; General › Biometric unlock on the phone (off).
- **TwinDesk Pro**: the Full KVM edition is now called TwinDesk Pro (free; Pro as in professional) and
  shows a PRO pill next to the app's name. Nothing else changes in it.
- **Unlock other computers** (Mac with Touch ID, Windows with Windows Hello, off by default): unlock a
  TwinDesk Pro computer that allows computers, in one-to-one from Overview and in Multi-device from
  the Mesh manager page.
- **Mesh managers** (Multi-device, off by default): a TwinDesk Pro computer or any Mac can be a manager.
  It picks computers one by one, and each is added only once it accepts on its own screen; then the
  manager may lock, sleep, restart or shut it down. Biometric unlock is a separate choice per computer,
  off by default, only for a TwinDesk Pro computer, and that computer accepts the risk itself. Revoke
  on the managed computer, or the manager turning the mode off, drops everything. Phones are never
  managers: a phone shows the mesh's computers read only and unlocks only the computer it's connected
  to, directly. Other editions show the switch grayed with a link to the Professional edition.
- **Battery levels of computers**: a laptop's battery (and Charging) shows on the phone's Overview ›
  Computers and on a computer's Overview. A computer without a battery shows none.
- **Jump to a device** (Multi-device, Mouse › Screen and Keyboard): click a device on the map and record
  a shortcut of 2 to 4 keys; pressing it puts the cursor on that device, in the middle of the edge it's
  reached by. This computer can have one too, to come back. Works while driving another computer; at
  home it's a global shortcut, so not on Linux under Wayland, and a shortcut another app holds shows
  an error under the map.
- **Controller sharing** (Camera & Controller › Controller, one-to-one and Multi-device, off by default): pick
  which of this computer's controllers to share (the ones it sees are listed once a button is pressed)
  and the computers it plays on, several at once in Multi-device. A receiving Windows or Linux computer
  turns on **Let a shared controller play here**, sees the controllers shared with it and picks the one
  that plays (only one at a time); games there see an Xbox 360 or DualShock 4 controller through the
  same driver as Real gamepad, with **Install driver** (Windows, ViGEmBus) or **Set up** (Linux) on the
  page. It lets go after 30 seconds without input. The states go straight to that computer on the
  input lane (UDP) with the session as backup, about 7 KB/s while playing. Sending works while a
  TwinDesk window is on screen (not minimized or hidden); a Mac sends but can't receive, and the page
  says so. Older settings keep working.
- **Camera & Controller in two tabs**, each with its own switch at the right edge of the tab bar; the
  page's switch turns the whole module on or off. In Multi-device, sharing this computer's camera asks
  who may see it (the device selected in the sidebar ticked), with Change later; a computer that gets
  more than one camera picks where it comes from (**Camera from**).
- **Photo backup** (Photos › the settings button, Mac, Windows and Linux, with Android and iPhone; off by
  default): pick the phone's albums and they're copied into a folder here (Pictures/TwinDesk/<phone>, or
  one you choose), each album in a folder of its own, new photos following whenever the phone is
  connected over USB or Wi-Fi. **Videos too** and **Remove here what's removed on the phone** (to the
  Trash or Recycle Bin, only this backup's unchanged copies) are off too. One file at a time, after any
  files you're sending yourself, never over Bluetooth. While it's off nothing of it loads or runs, here
  or on the phone; on, it works only when the phone connects or says its library changed, with no
  polling. The iPhone's Photos page lists albums too now.
- **New** pill on what this version adds (the sidebar's pages, Photo backup's button, File Shelf), on
  the computers, Android and iPhone, gone once it's opened.
- **File Shelf** (Mac, Windows and Linux, one-to-one and Multi-device; tray menu and Files › Recent): the
  last files received, to drag into another app or show in Finder, Explorer or the file manager (#377
  by [@alexfoxtm](https://github.com/alexfoxtm)). It now also holds files of your own: drop or paste them
  in, drag them out (one or all), or right-click for Copy, Copy to… and Move to…; they stay where they
  are, held while the shelf is open, and its close button lets them go. Each shake opens a new shelf;
  the tray and Files show the last one open. File Sharing › File Shelf (its own tab) shows how it works and has
  **Shake to open** (off by default): shake a file while dragging it and the shelf opens under the
  pointer (Mac, Windows, Linux under X11; while off nothing watches the pointer; a firm shake does it,
  longer and quicker than shaking the pointer home), and it turns on or off with nothing connected.
  The icon at its top
  right switches to Recently received. Files dragged from the shelf into its share corner show the
  devices connected: let go on one to send to its Downloads, or hold for its choices, where **Portal**
  takes the pointer there with the files still held (a Mac one-to-one for now).
- **Sidebar spaces and separators** (Mac, Windows and Linux): the groups are set apart by a space again,
  with a line only above Multi-device, General and About. Arrange has both: Add space and Add separator.
- **Task alerts** (#378 by [@alexfoxtm](https://github.com/alexfoxtm)): put `twindesk-notify` before a command in a terminal on the
  Mac, Windows or Linux and the phone tells you when it ends, with its exit code. General › Local API
  installs the command (it runs with TwinDesk's own runtime, no Node.js needed); turn on Task alerts on
  the phone (Android: per computer; iPhone: Notifications).
- **Phone battery alerts** (Notifications, off): one notice when the phone falls to 15% and one when
  it's full (#379 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **Lock when the phone disconnects** (General › Security, off; Mac, Windows and Linux): this computer
  locks when the phone goes. On Linux the logind watcher runs only while the switch is on (#380 by
  [@alexfoxtm](https://github.com/alexfoxtm)).
- **Activity** (every computer, Android and iPhone): one searchable page with the recent clipboard,
  notifications, files and calls, newest first, built from what TwinDesk already keeps. It has its own
  switch (off: nothing is read or listed) and is a module (off: none of it loads) (#381 by
  [@alexfoxtm](https://github.com/alexfoxtm)).
- **Scan document** (Camera, Android and iPhone): pages from the phone's camera into one PDF on the
  computer; the iPhone uses the system's document camera, and also takes photos for the computer
  (#382 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **Modules on the iPhone** (General › Modules): a switch per page, as on the computers and Android.
- **Stay while an app is fullscreen** (Mouse, off; Mac, Windows and Linux on X11): the pointer doesn't
  leave at an edge while a game, video or presentation fills the screen; the hotkey still switches (#373).
- **Use the whole edge** (Multi-device › Layout, per device, off): a small device takes the whole edge
  of the monitor it alone touches, positions scaled along it, both ways (#376).
- **Linux on ARM** (Raspberry Pi 5 and other 64-bit ARM computers): AppImage and .deb for arm64, with every
  helper built for ARM. Phones use the system's adb (`sudo apt install adb`, recommended by the .deb), as
  Google ships adb for x64 Linux only (#384 by [@Spifey](https://github.com/Spifey)).
- **Send with TwinDesk** (Mac, Finder › Quick Actions): send any files and folders. In one-to-one they
  go to the other device; in Multi-device TwinDesk asks which devices.

  Tested: the PAM module against the service on Ubuntu 24.04 (yes signs in; a no and a forged key don't),
  and every message flow with simulated devices. Not yet on devices: the Windows credential provider and
  Windows Hello (built by CI), Android's and the iPhone's prompts, the Mac's Touch ID, and unlocking
  from a mesh manager.
- **Drop** (Share › Drop, Mac, Windows, Linux, Android, iPhone and iPad, one-to-one and Multi-device): one
  conversation with every TwinDesk device. Send text, links, pictures and files (up to 5 MB) to
  everyone or to one device. No server: the mesh passes each message on, and each device keeps a
  history (500 messages on a computer, 300 on a phone). A device that was away catches up when it
  connects, in the same order everywhere. Delete for me, Delete for everyone (your own messages),
  Block a device, Clear All, an unread badge, and a notification while TwinDesk isn't in front. Off
  on a new install: turn it on on each device that takes part. TwinDesk Web keeps its own Drop. Tested with
  simulated devices; not yet between real ones.
- **Audio mixer** (Audio, Mac, Windows and Linux, Multi-device and one-to-one): From this computer, tick
  the computers that play its sound, and on each one the speakers, several at once, with a volume per
  speaker; To this computer, the same for each computer's sound here. Each computer shows Playing and
  the delay heard (ms). The receiver keeps the choice, so it stays when either side changes it. A phone
  keeps the Audio page as before.
- **Keep speakers in sync** (Audio, off by default): every computer playing this computer's sound
  plays it 0.2 s late, so speakers of several computers in one room play together instead of
  echoing. This computer's own speakers aren't delayed.
- Android, iPhone and iPad, Overview › Computers: every computer of the mesh, connected or not, with a
  laptop's battery, read only. Biometric unlock shows **Unlock needs TwinDesk Pro on the computer
  (free)** when the connected computer can't be unlocked.
- **Pages, simpler** (Mac, Windows, Linux):
  - **Clipboard and Notifications**: a switch to share and one to receive at the top, each with an
    Edit list of devices in Multi-device (All devices by default), then what came in as a feed of
    bubbles. The settings button at the end of the top card opens the rest.
  - **Apps, Phone and Messages**: only the main switches and the content; the settings button at the
    end opens everything else.
  - **File Sharing** in Multi-device: **Receive files from** and **Show shared folders from** lists (All
    devices by default), and **Send to** for Send files.
  - **Sound**: the mixer in sections, this device's speakers first, then each computer with its
    sound sources; in one-to-one too, phones and TVs included.
  - The two-sided direction cards are gone: one section per feature, worded **this device** and
    **the other device** (in Multi-device, the device picked). Overview keeps its routes.
  - **Share screen** (Screens, Quality, Sound and control, Statistics), **Connection** (Nearby, Paired,
    Settings) and **Mouse** (Sharing, Screen, Look and feel, More) are grouped and scroll like General.
  - **Hotkey** moved from Keyboard to Mouse; switching the keyboard alone with it is one-to-one only.
  - TwinDesk Web's list has no Open button.
- Multi-device, phone share sheet: Send to TwinDesk asks which computer, the connected one first. The
  connected computer takes the files and passes them on to the one picked (Android; Mac, Windows, Linux
  pass them on). With no other computer in the mesh it sends straight away, as before.

- **Shared folders** (File Sharing › Shared folders, separate from TwinDesk Drive): up to 10 folders,
  each shared with the devices you choose (or All, which includes devices added later), changeable at
  any time. Stop sharing leaves the files in place. Folders another computer shares with this one
  appear under Shared with you, to Accept or Decline. Phones need no update: their folders appear in
  the phone's Files app. Folders shared only with phones don't load the sync engine. One-to-one and
  Multi-device, on the Mac, Windows and Linux. Tested here; not yet between devices.
- **File Sharing in four tabs**: Send & receive, TwinDesk Drive, Shared folders and Settings, one at a
  time, switched only with the tab bar (glass, the tab shown lit like the sidebar's selection). Shared
  folders are a list (folder, path, a chip per device, sync state, Edit); invitations have their own
  section, Shared with you, with Accept and Decline. Share a folder, Edit and the file manager's Share folder all open one
  centred pop-up: All devices or a tick per device (with its system, or Not connected), Save or Share,
  Stop sharing.
- **Share screen map** (Multi-device, Mac, Windows and Linux): this computer's screens on the left,
  every device on the right. Drag a screen onto a device (or select a screen, then the device) and its
  window opens there: a real screen is mirrored, TwinDesk Virtual Display extends (one device at a
  time). Each device shows what it gets, with Stop sharing here; devices not connected show Wake; the
  Sharing now bar lists every share, with Stop all. The device in use (Multi-device's selected one)
  comes first, marked In use. Fixed on the Mac: a per-device screen choice sent
  only the device, so it never applied. Each device now shows its own monitors as they're arranged
  (two, three, a portrait one, a phone as a phone); drop a screen on the monitor it should fill there.
  One screen can go to several devices, and two or more screens can share one monitor (side by side).
  **More than one screen of a computer to the same device**: each extra screen is a stream of its own
  (up to four screens a device), started only when a second screen goes to a device that already gets
  one and says it can take more; one screen per device works exactly as before, and an older device
  gets the second screen in place of the first.
  **Mirror | Extend card**: the main screen is one wide card, Mirror on one half and TwinDesk Extend on the
  other; click a half to pick it, drag the card to give what's picked. Under it, which monitor Mirror shows
  or Extend's size. TwinDesk Extend can't be removed: it's made while a device is on it, and a device that
  asks for Extend from its own window gets it alone (the others keep theirs). Other monitors and added
  virtual displays follow as screens of their own; a device shown one of those has no Mirror | Extend
  switch (the Mac, Windows and Linux as the sharer). Share screen › Virtual displays lists TwinDesk Extend
  first, then the added ones, each with its size (Mac and Windows). Only connected devices are listed.
- **Notifications › Across devices** (Multi-device): a grid of who shows whose notifications. A cell on Some has **Configure**, which opens its apps in a pop-up. Each
  cell reads All, the number of apps, or Off; selecting one of this computer's cells opens a panel
  (All, Some, Off, and a switch per app). Any other cell can be changed from any device too (All or
  Off): the change goes to the two devices it belongs to, which take it only while their own top
  switches for that way are on (and never for the device they have selected). Apps are filtered on the receiving computer, so phones and
  older versions need no update. **Receive all notifications** (off by default) shows every device's
  notifications here and greys the grid out. Notifications left the Multi-device grid.
- **Wording**: no middle dots in the interface; the Multi-device heading is just Multi-device.
- **ReZume asks which device** in Multi-device: turned on with none selected, the top of the ReZume
  tab lists the connected devices (a single device is selected automatically); a computer you select
  also selects this one.
  Cancel leaves ReZume off. The ReZume with picker on its page still changes it later.
- **Manage the mesh from the phone** (Android, Overview › Multi-device, on unless a computer turns it
  off): wake, lock, sleep, restart or shut down any computer of the mesh, unlock it (Full KVM),
  approve or remove devices and move them in the layout. Unlock, restart, shut down, approve and
  remove ask for the fingerprint first. Each computer can revoke a phone or switch it off in
  Multi-device › Phones.
- **TwinDesk in Windows 11's first right-click menu** (not only under Show more options): Send to
  each paired device, and Share folder on a folder. Its own small signed package for this PC's
  architecture (x64 or ARM64), registered for you when TwinDesk starts and removed by the
  uninstaller; Windows 10, the Store build and the portable build keep the classic menu. Needs the
  helper built with Visual Studio's C++ tools.
- **Share folder from the file manager**: Explorer (classic and Windows 11 menus), Finder (Quick
  Actions › Share folder (TwinDesk)) and Nautilus, Caja, Nemo, Dolphin and Thunar on Linux. A
  Share "<folder>" window asks which devices (or All); one-to-one confirms the other computer. Finder's Quick Action checked on a Mac with Automator.
- **TwinDesk iPhone › Refresh all**, on the computer's Installed apps and in the iOS app's App refresh:
  every sideloaded app on the device in one run, as AltStore does it. One sign-in, every app's new
  provisioning profiles asked of Apple at once (four at a time) and installed together; only an app
  that has to be signed again is (its certificate or Apple ID changed), TwinDesk last. What Apple's
  limits don't allow yet is skipped with the reason: no app ID left this week (and the day Apple frees
  one), a free Apple ID's 3 apps at a time, or no stored IPA. Progress per app on both sides.
  Automatic refresh uses it too when two or more apps are due at once.
- **Multi-device, every feature per device** (#313, #256, #344 by [@icariantk](https://github.com/icariantk)): sound both ways with each
  device at once, the microphone and camera, clipboard, notifications and files by each pair's own
  choices, Wake, the Terminal's keys, Apps, Send to (an entry per computer), network folders and
  Chats from every phone, no longer only the selected device's. **Monitor 2 per device**: two
  computers' screens in two windows at once, and only the computer that asked opens it by itself.
  **Multi-device › Who shares what**: one grid of every device and feature across the mesh.
- **Lock together** (General, one-to-one and Multi-device, off): one computer locks, the others do
  too (#322, #344 by [@icariantk](https://github.com/icariantk)).
- **Cursor › Scrolling speed** (Mac): another computer's wheel here from 0.25× to 4× (#315, #344).
- **Phone › Mouse hover** can be switched off (#330); **Shift-click, Ctrl/⌘+A and All** select in
  the phone's Files and Photos (#319); a laptop's **touchscreen in a phone window** is multi-touch
  (#316); a **gamepad plugged into the phone** works on the Remote page (#324); all from #344 by [@icariantk](https://github.com/icariantk).
- **Bluetooth to Wi-Fi without discovery** (#287): a phone that came through Bluetooth on a network
  that drops broadcasts dials the computer's own LAN addresses from the session (#344 by [@icariantk](https://github.com/icariantk)),
  link-local ones too on a network with no DHCP server (#294 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **Displays & desktops** (Android viewer of a Mac): a sheet with this Mac's displays and its
  desktops, a still of each (macOS 14 and Screen Recording; only while the sheet is open, and never
  while the Mac is locked), previous/next desktop on the bar, and a tap switches the desktop on the
  screen being shown. In Multi-device each phone sees the display it is shown (#264 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **Pinch to zoom sharpens** a Mac's, Windows' or Linux's shared screen on Android: the computer
  sends the zoomed part at a higher resolution (#286 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **Touchpad feedback** on Android: a ring shows where the pointer goes on a desktop share, only
  while the computer takes input (#288 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **Connection troubleshooter** (Overview, every computer and Android, folded until opened): the
  link's transport, round trip and the stream's resolution, frame rate and bitrate, read from what
  the session already measures; it starts no checks (#289 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **NixOS:** the flake builds today's Linux app (TwinDesk Web, the fast input lane, the iPhone
  signer, runtime tools), and Full KVM is set in the configuration (`programs.twindesk.fullKvm`);
  the app's Full KVM tab shows it and changes nothing (#281 by
  [@ShivanshuKantPrasad](https://github.com/ShivanshuKantPrasad); the flake wasn't evaluated here).
- **Themed icon** (Android 13 and later): with themed icons on, TwinDesk's icon takes the system's
  colours (#345).
- **Don't ask again** on the phone's Turn on wireless debugging prompt, for a device that can't keep
  it on; Overview still sets it up (#345).
- **Phone screen off while using apps** (Mac, Phone page, off): the phone's own panel stays dark
  while its app windows are open, and a minimized app window stops painting (#284 by [@alexfoxtm](https://github.com/alexfoxtm)).

- **Debug** (a new tab in Multi-device, on Windows, Linux and the Mac; off until a device lets another
  in): from any computer, every device of the mesh, connected directly or through another one. Its
  live status (each link: how long since anything was heard, its round trip, queued bytes, quiet
  links, the input lane; the cursor's mode, Full KVM, the last wake), a verbose log for a while, any
  of its logs (whole, the end, a search; the Full KVM service's too, which only it may read), a
  screenshot, fixed diagnostics (network, adapter power saving, sleep and wake events, reaching
  another device, sockets, firewall), any command while *Allow any command* is on (an hour), and a
  restart. Each device chooses who may debug it; a relayed request counts only if the device that
  passed it on is let in too. Big answers go in pieces that wait for the link, so the link's pings
  keep going. For a code agent on the same computer, **tools/twindesk-mcp** (an MCP server) has the
  same tools through General › Local API, now in Multi-device too ([docs](docs/debug.md)).
- **Internet over USB** (Connection page, Android, off until switched on): the phone on the cable
  uses this computer's internet, through a VPN on the phone and USB debugging, with nothing else to
  install. It comes back by itself when the phone is plugged in again; Stop in the phone's
  notification switches it off. IPv4 only; DNS goes to this computer's own DNS server (#277).
- **Multi-device uses the helper's fast input lane for every device**, as one-to-one already did:
  the pointer and keys to each computer go from the native helper, not through the app (#273, from
  #274 by [@hughesyadaddy](https://github.com/hughesyadaddy)). An older helper keeps the old lane.
- **Clipboard › While away** (on every computer, Multi-device and Android; on by default): copies
  made while the other device is away wait (in memory, up to 50) and go to its Recent when it's back,
  not onto its clipboard. **Put the latest on the clipboard** (off) puts the newest one there.
- **Calls from WhatsApp, Instagram and other apps** on the computer: their incoming call shows in the
  call window as Incoming WhatsApp call, with Answer, Decline and End.
- **Phones come back by themselves to Windows and Linux** (#266): a paired Android that dropped for
  longer than half a minute reconnects without Take over or Tap to connect, as with a Mac (never
  taking the session from another device). Overview shows Reconnecting… with Disconnect (#217 by
  [@alexfoxtm](https://github.com/alexfoxtm)).
- **Keep the display awake** on Windows and Linux (General, on like the Mac's): while another
  computer is connected the display stays on and the computer doesn't sleep (#240). Now Off, While
  connected or Always, on every computer (#372 by [@icariantk](https://github.com/icariantk)).
- **Real gamepad as a PlayStation controller** (Remote, Windows and Linux): Controller › PlayStation
  (DualShock 4) for games that take only one (#266).
- **Notifications › Pop-ups › None:** the other device's notifications go in Recent only (#266).
- **Photos and Phone Files:** an Into {folder}… button shows where Save puts things and changes it (#266).
- **Pointer over the lock screen** (Android, Pointer): says why the pointer can't show there and
  turns on the Accessibility service that lets it (#261).
- **Sound › Only on the computer** (Android, on by default): without wireless debugging, the phone's
  speaker goes quiet while its sound plays on the computer, and its volume comes back after.
- **A laptop's battery** on the other computer's page.
- **Waiting to send:** files sent while the other device isn't connected wait for it and go when it
  connects. Files › Keep files to send sets how long (1 hour, 1 day, 1 week, or off). On every
  computer and on Android, phone ↔ computer and computer ↔ computer.
- **Pause and Resume** a Send files batch: the files that hadn't arrived wait under Waiting to send.
  If the connection drops in the middle, the rest goes again by itself when it's back, into the same
  folders.
- **Phone window side rail** (Mac and Linux; Windows' side panel gets the same): Screenshot (copied,
  and saved in Pictures › TwinDesk), Record (the picture and the phone's sound, as MP4 in Movies ›
  TwinDesk; WebM where MP4 can't be made), the volume keys, Rotate, Power and Phone screen off. Its
  button in the title bar shows or hides it; on Windows it switches the side panel.
- **Banking apps** (Android): when a banking app opens, TwinDesk switches off debugging, Developer
  options and its Accessibility service and closes; opening TwinDesk turns them back on. More banks
  are recognized (France, Italy, Brazil, Turkey, Russia, China, the Nordics, Benelux), and the
  notice says to reopen a bank's app that already warned (#279).
- **Linked with Android** (General): link a computer through Android's own companion device
  chooser, and Android keeps TwinDesk running and connected in the background, with no battery
  optimization prompt. **Start TwinDesk when it's near** (off unless switched on, Android 12+):
  Android watches for the computer over Bluetooth and TwinDesk starts and connects when it shows up.
- **Open, Email and Call** in Clipboard › Recent: a copied link, email address or phone number gets
  a button that opens it in the computer's own app (on every computer, and the phone's page in
  Multi-device).
- **Put received files on the clipboard** (Files, off unless switched on): files sent to this
  computer are ready to paste with ⌘V or Ctrl+V.
- **Take a photo with the phone** (Camera, with an Android phone): the phone's camera opens, and
  the photo comes to the computer already copied, ready to paste into a document or a chat.
- **Voice note** (Android, a notification button to choose in General › Notification buttons):
  records on the phone, and Send puts it on the computer (it waits if the computer isn't
  connected). A copy stays in Recordings › TwinDesk.
- **Local API** (General, off unless switched on; Mac, Windows, Linux): your own scripts on this
  computer can send files and set the clipboard, with a key that changes each start; nothing from
  a browser ([docs/local-api.md](docs/local-api.md)).
- **Live Updates on Android 16:** a file transfer's progress shows on the lock screen and as a chip
  in the status bar, with Pause and Cancel.
- **Deck › OBS Studio:** record, pause, stream, switch scenes, mute a source, save a replay and
  turn on the virtual camera, with the tile showing what OBS is doing. Uses OBS's own WebSocket
  server on the computer.
- **Auto-rotate** on the phone window's side rail and Windows' side panel: an app window turns with
  its app (a video in full screen), the phone's screen with the phone; switch it off to keep the
  window's shape. On Android, the computer's screen and another phone's screen get a side rail too
  (a tab at the right edge): Auto-rotate and Screenshot.
- **iPhone and iPad:** the computer's screen gets Auto-rotate and Screenshot (into Photos) in its bar.

- **Cursor portals** (Mac, Windows and Linux): a stretch of one display's edge leads to a chosen stretch of the other
  computer's screen, and the pointer comes back through it (#177 by [@pengusto](https://github.com/pengusto)).
  Now at the bottom of Mouse with its own switch (off by default), drawn instead of typed: click an
  edge on each side's displays and drag the handles; a preview shows the portal opening as the
  pointer comes close and goes through. While portals are on, Hold key to switch steps aside (each
  portal has its own key). Multi-device too, a portal per computer; never towards a phone. On Windows
  and Linux (X11 and Wayland) the helpers place the pointer on the portal and keep the way back to that
  stretch (portal version 3), in one-to-one and Multi-device, with Win/Super, Ctrl, Alt and Shift as
  keys.
- **Share screen › Capture** (Windows): Original (Chromium, the default), Automatic, Desktop
  Duplication or Windows Graphics Capture; the pointer is shared at its real size, an enlarged
  accessibility pointer too (#235 by MOVE).
- **Several networks** (Windows): with a cable and Wi-Fi (or a VPN) on both computers, Found nearby
  lists each network, and a paired computer has a Network menu: Automatic or one of them (#236 by MOVE).
- **Mac with no display** (lid closed, monitor unplugged): screen sharing goes on through a TwinDesk
  virtual display until a real one is back (#219 by [@alexfoxtm](https://github.com/alexfoxtm), #184).
- **German and Spanish** on every app: the computers, Android, iPhone and iPad, and TwinDesk Web,
  each picked by the system language until one is chosen in General (German #368 by
  [@pengusto](https://github.com/pengusto); Spanish asked for in #354 by [@xTony7](https://github.com/xTony7)).
- **An Android phone's screen from any computer of the mesh**: the computer the phone is connected
  to serves its screen to the others (touches, keys, Back and screen power go through), and answers
  Debug for the phone with its own log, status, files and a screenshot (#363 by [@icariantk](https://github.com/icariantk)).
- **Mac:** the Clipboard page notes that Handoff shares the clipboard too, and where to turn it off
  if switching or pasting stalls right after a copy (#366 by [@pengusto](https://github.com/pengusto)).

### Fixes

- **Camera, redesigned** (Multi-device): Receive a camera from, at the top of Camera, lists the devices
  sharing theirs (the sidebar's device first, Android phones too) and the one picked shows here,
  whatever the sidebar selects. This computer's camera goes to several computers at once, picked under
  Share this camera with other computers, each listed while viewing it with its own Stop, and one camera
  can show here at the same time. Phones only send a camera; none is offered a computer's.
- **Controller, redesigned**: Receive a controller comes first, with the controller to receive; Share my
  controller with other computers is a switch with a computer picker (several in Multi-device), and the
  controller to share is picked only when more than one is found. The tab's switch turns both off. The
  Controller tab is hidden when a phone is picked in the sidebar in Multi-device.
- **Biometric unlock** asks the phone or computer only when its Unlock is pressed, not as soon as the
  computer locks (Ask the phone when the lock screen opens is now off by default, turned off once on
  every computer). Add a computer and Add a phone list the device by its name instead of its id in
  one-to-one on Windows and Linux.
- **Android:** Screenshot and Auto-rotate are in the computer screen's bar beside Mirror, Extend and
  Stop; the separate handle that covered the bar's own is gone.
- **Lighter**: pages are built the first time they're opened instead of all at start (the Mac's window
  starts with about 900 page elements instead of 6,400), OBS and the iPhone cable code load only when
  used, and Drop and Debug can be turned off in Modules. The window's decorative animations stop after
  a few runs: with the window open and idle, CPU went from about 30% to 2% (Mac, Multi-device). Idle
  with the window open, both editions now use less CPU than 3.2.1 and the main process starts at
  71 MB instead of 117 MB.
- **Monitor map:** a phone or tablet shows at its real size and the way it's turned (#375).
- **Grouped pages:** a card titled like its group no longer shows the heading twice (Connection › Paired).
- **Dialogs** (folder sharing, device picker) are centred.

- **Windows:** a click or drag on TwinDesk's own window from another computer no longer freezes the
  session (#312, #334 by [@vullnetlimani](https://github.com/vullnetlimani), #344); back from a UAC
  prompt, the local mouse isn't needed to reconnect (#210, #344).
- **Full KVM:** no native input lane before the service is up, so on Linux the pointer comes back
  (#311, #338 by [@VISHVAJITH-REDDY](https://github.com/VISHVAJITH-REDDY), #344).
- **Multi-device:** a phone clicked to connect is selected once it's up (#317, #341 by [@VISHVAJITH-REDDY](https://github.com/VISHVAJITH-REDDY));
  the Android clipboard reaches the Mac without its page open (#257); several phones show the right
  screen (#263); every device uses the native input lane (#273); all from #344.
- **Messenger:** Enter sends (#331, #342 by [@VISHVAJITH-REDDY](https://github.com/VISHVAJITH-REDDY)).
- **Mac:** going to sleep ends the session cleanly and waking invites the guests back (#301 by [@alexfoxtm](https://github.com/alexfoxtm));
  a clipboard read still in flight is dropped when a newer copy arrives, and While away copies stay
  with their pair (#280 by [@alexfoxtm](https://github.com/alexfoxtm)); no freeze at the first session after an update; Quit isn't undone
  by opening TwinDesk during it (#307 by [@alexfoxtm](https://github.com/alexfoxtm)); the release DMG is notarized and stapled when the
  credentials are set (#75, #343 by [@VISHVAJITH-REDDY](https://github.com/VISHVAJITH-REDDY)).
- **Linux:** on COSMIC the Full KVM pointer reaches every monitor (#244); Identify's labels no longer
  overlap on KDE Wayland (#182); both from #344.
- **Terminal:** the keys TwinDesk installs can't forward ports (#318 by
  [@OAK06](https://github.com/OAK06)).
- **AirPlay:** no second advertiser when port 7000 is taken (#299 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **Logs:** why a session socket closed, on every computer (#327, #337, #340 by [@VISHVAJITH-REDDY](https://github.com/VISHVAJITH-REDDY)).
- **Typing into a phone** from a French (AZERTY) or other non-US keyboard: letters, AltGr's @ and
  €, accents and Ctrl+A land as typed, and the numpad works (#260).
- **Several Android phones** (Windows, Linux, Mac): a second phone no longer shows the first one's
  screen or takes its input (#263, #269 by [@alexfoxtm](https://github.com/alexfoxtm)).
- **Phone app windows on Xiaomi, Redmi and POCO** (HyperOS): the app fills its window (#265).
- **Multi-device on Linux and Windows:** Mount works (#259). Two computers that list each other keep
  one link, so control no longer flaps (#272, #275 by [@hughesyadaddy](https://github.com/hughesyadaddy)).
- **Fedora (firewalld):** Fix firewall opens the ports in every active zone (#267, #268 by
  [@DistroAgnostic](https://github.com/DistroAgnostic)).
- **Windows:** the pointer stuck over a window run as administrator now comes home with a note
  about it (#278); a copy arriving from the other device shows once in Win+V, not twice.
- **Mac:** Photos and Files saves from a phone are taken with Accept files off (#270 by
  [@alexfoxtm](https://github.com/alexfoxtm)).
- **Android:** the bottom bar's labels (Shortcuts and the rest) are readable (#266, #271 by
  [@alexfoxtm](https://github.com/alexfoxtm)).
- **Copy code** no longer takes a card's last digits, a price, an account, order or tracking number,
  a date, a phone number or a zip, promo or error code for a one-time code.
- **Phone app windows:** a video in full screen came in landscape into a portrait window, small
  between bars (#258); an app opened on an asleep phone waited for a picture that never came (#247,
  #239), and its window has Phone screen off too.
- **Mac:** Ctrl+Space and Ctrl+Option+Space reach apps on a controlled Mac unless they are its
  input-source shortcut with two or more sources (#241, #243 by [@hughesyadaddy](https://github.com/hughesyadaddy)).
- **Multi-device:** moving the pointer to another computer no longer stops the sound playing to a
  third one, and one computer without cursor sharing no longer blocks the rest (#245, #220, #246 by
  [@icariantk](https://github.com/icariantk)). Move windows sends a window to the computer the pointer went to, also back to the
  one driving this one (#250, #251); Monitor 2 follows a computer that starts sharing (#256).
- **Move windows:** a window brought back returns where it was (Windows Multi-device and Linux,
  #252); the Apps page says when the other computer's Move windows is off (#253), and that Wayland
  can't move windows (#249).
- **Extend to a Linux or Windows viewer** is the viewer's size and shape, portrait too, instead of
  1920 × 1080 (#254), and Monitor 2 takes the shape of what it shows (#255).
- **Linux:** the phone's Media page shows what plays without playerctl (MPRIS over D-Bus, #242); on
  COSMIC the pointer from another computer reaches every monitor (#244); Bluetooth that BlueZ
  refused once is tried again instead of staying off until a restart.
- **Android clipboard:** on a phone whose copies didn't reach the computer in the background
  (Android 17), they do now (#257). A Pixel on the USB cable is no longer asked again and again to
  turn on wireless debugging (#239).
- **Phone windows** no longer wait for the picture for good when the computer's video decoder fails
  on the phone's stream: they switch to software decoding (#233).
- **Several phones on adb:** one phone's address no longer matches another's that starts the same
  (192.168.8.17 and 192.168.8.175), so screens, apps and the camera come from the right phone (#239).
- **Photos › Save and Files › Save** from a phone (Windows, Linux): the files are taken even with
  Take files from {name} off, since they were asked for; they stayed at 0% (#239).
- **Photos › Save and Files › Save** from a phone (Mac): the files are taken even with Accept files
  off, since this computer asked for them on that connection; they stayed at 0% (#239).
- **The log** can't fill the disk: a line repeated in a loop is written once and counted, and a
  packaged Linux app started from the menu no longer copies everything to the desktop's own log (#239).
- **Linux on Wayland** (Hyprland, niri): the log says why a push against the screen's edge didn't cross (#237).
- **Windows:** a key held while the pointer comes home no longer stays down (#248); the pointer
  coming home always gets its cursors back (#238).
- **Android 15 and later:** one-time codes reach Copy code (the phone setup over wireless debugging
  lets TwinDesk read the codes Android hides).
- **Passwords copied on an Android phone** (marked sensitive by the password manager) stay on the
  phone, as the computers' already did.
- **Idle sessions use less:** a computer no longer reads its volume, Bluetooth and Do not disturb
  every minute for the whole session (two PowerShell runs a minute on Windows), only while the
  other computer shows them; and no `adb` process every 2 seconds while a phone is linked.
- A phone on wireless debugging found by name (`adb-…(2)._adb-tls-connect`) kept its state, and
  Mount no longer took it for a phone on the USB cable.

### Fixed
- Sound sent both ways no longer loops. Windows and Linux captured
  everything their speakers played, TwinDesk's own playback of the other computer included, and sent
  it back. Windows now captures with process loopback, leaving TwinDesk out (Windows 10 build 20348
  and later, so Windows 11 in practice; older Windows keep the old capture). Linux plays the other
  apps through a TwinDesk capture output that is passed on to the speakers, and TwinDesk's own sound
  goes straight to the speakers. Mute while sending now works on Linux too. The Linux part was tested
  on Ubuntu 24.04 (PipeWire).

- **Drive** no longer sends its whole index to every computer each time a connection comes back.
  A computer whose network card kept dropping every few seconds sent 2.5 MB (10,000 files) to each
  device on every reconnect, tens of MB a minute. Now a returning computer gets only what changed
  since it last had everything (usually nothing), the index goes in parts a little apart, and a
  computer that came back 3 times within a minute waits until its link stays up before Drive syncs.
  An older TwinDesk on the other side still gets the whole index, as before. A merge that changed
  nothing no longer writes the whole index file again (2.7 MB for 10,000 files) (#352, #353 by
  [@icariantk](https://github.com/icariantk)).
- The TwinDesk window no longer keeps repainting while it's open behind other windows, about 5% CPU
  each for it and the GPU process. A connected device's breathing dot (and the other endless
  animations) now wait while another window is in front and go on when you come back; the Debug page
  draws its device list again only when something on it changed, not on every update (more than 100
  changes a second); and a hint or note set to the text it already shows is left alone (#353 by
  [@icariantk](https://github.com/icariantk)).
- **Windows:** installing the display driver (Extend) or the gamepad driver no longer fails on a
  network that reaches GitHub only through a proxy: TwinDesk downloads it itself, through Windows'
  proxy settings, before the administrator prompt, and the prompt checks the file as before. When the
  download fails, the message says why in English instead of question marks on Chinese Windows (#348).
- **Linux:** files sent from a phone open one file manager window, not one per file; on Linux Mint
  (Nemo) and MATE (Caja) the window selects the first file (#346).
- **Linux on Wayland:** with a fast-polling mouse (4-8 kHz), the pointer no longer crosses to the
  other device before it reaches the screen's edge, the slower the earlier: TwinDesk now follows the
  pointer to a fraction of a pixel, as the desktop does. On niri, the `mouse` block's acceleration is
  used for the mouse (it was the touchpad's) (#349).
- **Linux on X11:** the crossing animation Windows has: a glow along the edge and a ring at the
  pointer where it leaves or arrives, one-to-one and Multi-device, only with a compositor and the
  desktop's animations on. Wayland stays without it (no app may place a window there) (#345).
  Its drawing was checked in the Ubuntu VM; on-screen transparency wasn't (the VM's capture can't show it).
- Phone app windows open and resize to a phone-like size (a multiple of 16, no shape past 22:9):
  some apps, a phone maker's Camera among them, stopped on odd sizes.
- **Shared folders between computers** (found testing a Mac and Linux in Multi-device): a folder offered
  to a computer with Drive off and no shared folder of its own now shows there to Accept (its engine
  loads on the first offer), and on Windows and Linux the Shared folders buttons (Share, Accept,
  Remove, devices) did nothing at all; checked live, files and deletes going both ways.
- **ReZume between two computers:** the second to turn ReZume on now hears that the first is on (its
  "on" was said while ReZume wasn't loaded there yet), so offers flow at once instead of only after
  the first is switched off and on again.
- The HUD's page failing to load (its files replaced by a package upgrade under the running app) is
  logged instead of a crash report; the phone link no longer warns of a listener leak (#356's log).
- **Mac:** a copy from another Apple device (Universal Clipboard) no longer blocks switching for
  seconds: the helper reads it off TwinDesk's main thread, up to 3 s, so the other computer's switch
  is still answered; a Mac that only receives no longer fetches it to compare. One-to-one and
  Multi-device (#364, #365 and #367 by [@pengusto](https://github.com/pengusto)).
- **Mac:** injected arrows, navigation keys, F1–F20 and the keypad carry the Fn and numeric-pad
  flags a Mac keyboard gives them, so shortcuts such as Rectangle's ⌃⌥↑ work on the driven Mac (#369,
  #370 by [@pengusto](https://github.com/pengusto)).
- **Linux and Windows:** a focused phone window keeps only the side of the screen it touches from
  crossing, as in Multi-device, instead of every edge; on native Wayland, where a window can't tell
  where it is, it never holds the edge (#356).
- Android's settings search index is up to date again (#371 by [@pengusto](https://github.com/pengusto)).
- **Dock icons of phone and PC apps on the Mac** no longer fill Launchpad and Spotlight. An icon shown only
  while the app has windows (ReZume, phone apps, PC apps) is built in Application Support, out of their
  sight, and deleted when it goes unless you kept it in the Dock. Add to Dock still puts the app in
  ~/Applications/MacShare Apps. The ones older versions left there are removed at start (#389).
- **Pairing code** (Connection › Wireless debugging): the code field stays while wireless debugging is off
  or still being looked for, instead of showing for an instant and going away (#387).
- **KVM after a network hiccup**: a computer that stops hearing the one driving it tells it, so the
  pointer comes home instead of staying on a computer that let go, on every platform, one-to-one and
  Multi-device. Windows Full KVM: TwinDesk is back 2 s after signing in instead of waiting for Windows'
  startup apps, Keep the display awake › Always covers the login screen, and at the login screen each
  device goes by its own permission to drive this computer (#388 by [@icariantk](https://github.com/icariantk)).
- **Linux on ARM**: the .deb builds with the system's fpm, and the package carries only its own
  architecture's iPhone helper (#385 by [@Spifey](https://github.com/Spifey)).

### Thanks

- [@icariantk](https://github.com/icariantk) for iPhone over USB (#357), tested on a four-computer mesh.
- [@rayjaywolf](https://github.com/rayjaywolf) for the Mission Control key (#358).
- [@harafuhub](https://github.com/harafuhub) for the phone's internet (#361) and the Deck look (#362) ideas.
- [@neslokayaa](https://github.com/neslokayaa) for Enter and the on-screen keyboard (#359).
- [@Ksanbah](https://github.com/Ksanbah) and [@iMohamedSamir](https://github.com/iMohamedSamir) for the reports and logs in #356.
- [@pengusto](https://github.com/pengusto) for German (#368), the Universal Clipboard fixes (#365, #366, #367), the Mac key flags (#370) and the search index (#371).
- [@icariantk](https://github.com/icariantk) for an Android phone's screen and log from any computer of the mesh (#363).
- [@xTony7](https://github.com/xTony7) for asking for Spanish (#354).
- [@alexfoxtm](https://github.com/alexfoxtm) for File Shelf, task alerts, battery alerts, lock on disconnect, Activity and Scan document (#377 to #382), and the Google Messages idea (#383).
- [@icariantk](https://github.com/icariantk) for Keep the display awake's three modes (#372).
- [@harafuhub](https://github.com/harafuhub) for the phone's size on the map (#375) and the whole edge (#376).
- [@Spifey](https://github.com/Spifey) for Linux on ARM, built and tested on a Raspberry Pi 5 (#384).
- [@looking-16138](https://github.com/looking-16138) for staying while an app is fullscreen (#373).
- [@nxbeeeel](https://github.com/nxbeeeel) for the Dock bundles report (#389).
- [@xeshan88](https://github.com/xeshan88) for the pairing code report (#387).
- [@icariantk](https://github.com/icariantk) for KVM after a network hiccup and Full KVM at sign-in (#388), tested on a four-computer mesh.
- [@Spifey](https://github.com/Spifey) for the ARM packaging work (#385).

## 3.2.1 

Ideas from [@rahulpatel902](https://github.com/rahulpatel902)'s list of suggestions (#231), in
TwinDesk's own look.

### New

- **TwinDesk pop-ups** (Notifications › Showing here › Pop-ups): a phone's notifications in
  TwinDesk's own small window, if you pick it. Reply is typed right in it, the app's own buttons
  (Mark as read, Mute…) are there, a picture shows when the notification has one, a one-time code
  has Copy, and a download or a timer fills its bar in place instead of a new notification each time.
  The system's notifications stay the default everywhere, as the lightest: with them the phone
  sends no pictures or progress.
- **Buttons on Linux's own notifications:** the phone app's buttons and a one-time code's Copy, as
  on a Mac (through notify-send 0.7.9 or later; without it, the plain notification as before).
- **Each app its own way:** Show, No pop-ups (only in Recent) or Hide for each phone app.
- **Pause pop-ups on a schedule:** from one time to another, overnight too. Notifications still go
  in Recent and Messages.
- **Copy codes by themselves:** a one-time code goes on the clipboard when it arrives, never to the
  other devices or the clipboard history, and off the clipboard after 2 minutes.
- **Messages:** contact and chat pictures with the app's badge, a search box over the chats and the
  texts, Delete for a chat or a text thread (here only), and Apps… to choose which chat apps show.
  Progress notifications ("Sending video…", "Deleting…") no longer turn into chats.
- **Photos:** the phone's albums in a sidebar, with their covers and counts. Open, and on Windows
  Open with…, for the photo in the viewer.
- **The media card** stays compact: its chevron slides open back and forward 10 s, the phone's
  volume and where the sound plays. Its colour can follow the artwork (General).
- **Calls pause the music** (Calls › Sound, off by default): a call ringing or under way pauses what
  plays on this computer, and the end of the call plays it again, only if it was the call that
  paused it.
- **Camera:** Mirror (here, in its window and in the virtual camera), Quality from 720p to 4K, the
  light, zoom in and out, and Snapshot for the picture as it shows.
- **Keep on top:** a pin in the toolbar of the phone's screen, the phone's camera and a computer's
  shared screen keeps that window over the others.
- **Skip adbd** (Mirroring, off unless you switch it on): over Wi-Fi the phone's screen, sound and input go straight to
  this computer, encrypted, instead of through wireless debugging's adbd and adb server. Its
  biggest gain is while adb is busy: with a big file going to the phone, a tap showed up in about
  90 ms instead of 210 ms (400 ms at the slow end). If the phone can't be reached directly, it goes
  through wireless debugging as before. Over USB nothing changes.
- **Low latency** (Mirroring, off): asks the phone's video encoder to send each frame as soon as
  it's ready. Some phones ignore it.

### Fixes

- Multi-device on a Mac: the Camera page's picture showed a broken image (the page didn't allow
  it to load).

### Thanks

- [@rahulpatel902](https://github.com/rahulpatel902) for the suggestions in #231.

## [3.2.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v3.2.0) (2026-11-14)

The first release since 3.0.0: what was going to be 3.1.1, and everything under 3.1.0 below, which
was never released on its own.

### New

- **Hold a key to cross** (#230): pick Command (Win, Super), Control, Alt or Shift on the Mouse page,
  and the pointer leaves this computer at its edge only while it's held. One-to-one, the way back
  needs it too when the other computer has 3.2. In Multi-device it's for this computer's own mouse
  or trackpad at its edges. Mac, Windows and Linux (X11 and Wayland). Thanks
  [@pengusto](https://github.com/pengusto).
- **Emergency return** (#178): a shortcut (Control+Alt+Command+Esc by default, Win or Super for
  Command, or your own, in Mouse) that stops sharing at once: the helper lets go first, then the
  mouse and keyboard come home and sharing turns off. Nothing the other computer sends gets in until
  then. Mac, Windows and Linux, one-to-one and Multi-device. Thanks
  [@pengusto](https://github.com/pengusto).
- **The tour in Multi-device:** someone new to TwinDesk gets the same tour in Multi-device as in
  one-to-one (how to install TwinDesk on the other device, pair it, and what each page does), with a
  last stop on the Multi-device page. After an update, What's new shows there too. Both are in
  General › Tutorial.
- **Every edition on one release:** the installers, TwinDesk Portable and the Full KVM builds
  (Windows and Linux) are all on the 3.2.0 release. The updater takes your own edition's file: Full
  KVM updates to Full KVM, Portable to Portable, and the normal app never to either.
- **What's new for 3.2:** the list after updating covers everything since 3.0, including TwinDesk
  Drive, the monitor map and the touchpad gestures.
- **TwinDesk Drive** (File Sharing): one folder kept the same on your computers, with no cloud.
  Each keeps its own copy and works offline; they swap what changed when they connect. A file
  changed on two at once keeps both, one as "(conflict from …)", and deleted files go to the Trash
  or Recycle Bin. Off until you turn it on, and nothing of it runs until then
  ([how it works](docs/drive.md)). Mac, Windows and Linux, one-to-one and Multi-device: in
  Multi-device every connected computer syncs, and a change passes on to the ones it didn't reach.
- **Multi-device catches up with one-to-one:** ReZume with any one device of the mesh, picked on the
  ReZume page and the same on both (picking a computer picks this one there; the one either was
  with before lets go). Mouse and keyboard over Bluetooth between Macs and Windows PCs. Pages that are
  switched off in General › Modules aren't loaded, and their tray menus go. The Connection page has the
  full wireless debugging card, and Windows and Linux open in the right Style.
- **The monitor map in Multi-device** (#225): every device's monitors in one picture, arranged by
  dragging. The pointer crosses only where monitors touch, keeps its place along the edge, and goes
  through an offline device to the next one. Phones hang off a computer's edge, and red shows where
  an offline computer stops the pointer.
- **Linux touchpad driving another device** (#222): tap to click with one, two or three fingers,
  two-finger scrolling and pinch, read from the desktop's own settings (GNOME, KDE, Hyprland, Sway,
  niri). A pinch reaches an Android phone as two fingers.
- **Pick which Mac display an Android phone mirrors** (#221), from the Screen page or the viewer's
  toolbar. One-to-one only; if that monitor goes, another one is shown.
- **A custom size for Extend** (Windows, #226): any width and height from 320 to 7680, and a
  Resolution that follows it, so the other side gets exactly the extra screen.
- **Overview cards end level** (#224): cards side by side are as tall as each other.
- **The Full KVM page in every build** (Windows, Linux): with its own icon and an animation of it at
  work. The normal build shows what it does and says it's only in the Full KVM builds; none of Full
  KVM's service or helpers are in it. Full KVM is also a module now (General › Modules).
- **TwinDesk Portable** (Windows): one .exe that runs without installing. Run normally it does
  everything that needs no administrator (PORTABLE · LIMITED beside the name); run as administrator,
  also the firewall, folder sharing, Wake on LAN and SSH keys of administrators (PORTABLE · FULL).
  Drivers, OpenSSH Server, the calls' sound and Full KVM need the installed TwinDesk. General ›
  Portable says which is which.

### Fixes

- **Arrange looks like Search:** the sidebar's Arrange popup has the same deeper dim and solid panel
  as Search instead of a blur over the window, in one-to-one and Multi-device.
- **Full KVM at the login screen** (Windows): after signing out, a computer connected but the pointer
  didn't move. The service never told the machine node its helper was ready.
- **Full KVM at the login screen after pairing again** (Windows): a computer paired again (or a
  device forgotten, or the map changed) while signed in couldn't connect after signing out: the login
  screen still had the pairings from when System-wide was turned on, and one the other side refused
  was forgotten there for good. The service now takes them again from your TwinDesk at each sign-out,
  and the login screen never forgets a pairing itself.
- **Coming back to a PC with two monitors** (mesh and one-to-one): with a MacBook under the main
  monitor, the pointer could come back on the second monitor, or in the middle of the screen after a
  fast move. It now comes back on the edge that touches the device it left, where it left.
- **Full KVM** stays at the bottom of the sidebar with Multi-device, General and About; Arrange
  doesn't move it.
- **General's Portable** showed in the list beside the page on an installed TwinDesk, which has no
  Portable card. A card that's hidden has no link there now.
- **Clipboard:** copying the same text again after the other side copied something sends it again
  (#223), on the computers and now on Android and iPhone too (#227).
- **Pinch on Android** from a Mac trackpad or a Linux touchpad (#228): pinching in did nothing,
  because the two fingers started closer than Android needs to see a pinch. They now start far
  enough apart, a long pinch keeps zooming, and it works without wireless debugging too.
- **Phone keyboard layout in Multi-device:** the Phone page on Linux and Windows now has **Type as
  a hardware keyboard**, so an AZERTY or other layout reaches an Android phone as it is (#188).

### Thanks

Code from [@alexfoxtm](https://github.com/alexfoxtm) (#221, #227, #228),
[@youyouhdhd](https://github.com/youyouhdhd) (#226) and [@pengusto](https://github.com/pengusto) (#178, #230).
Reported by [@ElMahaster](https://github.com/ElMahaster) (#188).

## 3.1.0 (not released: in 3.2.0)

### New

- **Deck.** A Stream Deck style grid of buttons on the phone (Android, iPhone, Web) for the computer:
  spaces and pages, tiles of any size, live sliders for sound and brightness, Bluetooth devices, the
  sound output and microphone, files and saved scripts opened like a double-click (never through a
  shell), and a full-screen mode with widgets.
- **The window space on the Deck.** The computer's windows on the phone: tap an app, pick a layout,
  and they're arranged. Save a few apps as a set on the shelf and arrange them again with one tap.
  Snap, minimize, maximize and close from the phone.
- **Air mouse and Presentation** in Remote on Android, iPhone and Web: point the phone to move the
  pointer, hold Left click to drag, and a laser pointer for slides. A three-finger tap on the
  touchpad is a middle click.
- **Search everywhere** (⌘K, Ctrl+K on Windows and Linux, or the search button): settings, shortcuts
  and features found by what they do.
- **Arrange** the sidebar and the phone's bottom bar, and **General › Modules**: every page but
  General, About, Connection and Overview can be switched off, and a module that's off isn't loaded.
- **Clipboard and notification history kept across restarts**, encrypted, when you ask: for a day,
  a week, 30 days or a year. On the phones too, in their own views.
- **Updates install in place.** The Mac swaps in the new app and keeps its permissions, Windows runs
  the installer silently, Android installs the APK over itself, and TwinDesk on an iPhone is
  re-signed by the computer.
- **TwinDesk iPhone** (opt in, off by default): the computer signs TwinDesk for iPhone with your own
  free Apple ID, installs it over the cable or Wi-Fi and refreshes it before it expires.
- **A tour for someone new** on Mac, Windows and Linux: what TwinDesk is for, how to install it on
  the other device (with a QR code for a phone), and a demo device that lights up the real pages.
- **Phone-to-phone sound**: low-latency audio between two Android phones over UDP (#205).
- **Photos**: Copy and Share in the viewer.
- **Overview shortcuts** in as many rows as you want, one to eight.

### Multi-device (Mesh) out of beta

- Fast files (fx and fx2) per session, as in the one-to-one app, phones included.
- The Camera, Remote, Deck, ReZume (with one phone alone), TwinDesk iPhone and Modules pages.
- Every device's notifications with their buttons, Reply and a Copy button for one-time codes.
- Clipboard pictures and screenshots to every device that takes them.
- Now Playing both ways for every phone, and the phone's sound over Bluetooth on Windows and Linux.
- Pair a phone with a QR code, and wireless debugging's Pair with QR code for the active phone.
- Pairing gives up with a reason, says which side to update on a version mismatch, and names once
  what a device with an older TwinDesk lacks.

### Installing

- **APT repository** for Debian, Ubuntu, Mint and Pop!_OS, updated by `apt upgrade`.
- **winget**: each release is sent to winget-pkgs by itself (the first listing is in review).
- **F-Droid** build and recipe (the full app without Google's code scanner and without the updater).
- **Microsoft Store** MSIX build, ready for the Store listing.
- **AltStore and SideStore** install the 3.0.0 IPA again (#229).

### Fixes

- Android reconnects to its computer after a long Wi-Fi interruption (#192, #217).
- Android settings and notification settings refresh at once (#190, #191, #214).
- Mac: the screen capture names its display and size (#198, #199), General asks for a missing
  screen permission (#200, #201), and the screen viewer fits the Android window (#215).
- Mac: a Universal Clipboard item no longer delays pasting (#211).
- Windows: right Shift from keyboards that flag it as extended is no longer lost (#212), and a click
  on TwinDesk's own minimize, maximize or close buttons from the other computer no longer freezes
  the session (#203, #208, #209).
- Windows: dragging and pasting files no longer writes zeros from fast files.
- Windows Multi-device starts without the helper when Windows blocks it (#216).
- Multi-device: sound stays on its device when the selection moves (#194, #196), and per-pair
  switches stay in step when another device is selected (#193, #195).
- Linux: Open at login works under systemd's autostart generator (#189, #202).
- Nix: starts with its window and tray again (#213).

### Thanks

Code from [@alexfoxtm](https://github.com/alexfoxtm) (#190, #199, #201, #214, #215, #217),
[@hughesyadaddy](https://github.com/hughesyadaddy) (#195, #196),
[@ShivanshuKantPrasad](https://github.com/ShivanshuKantPrasad) (#205, #213),
[@Yashkush06](https://github.com/Yashkush06) (#197) and
[@YashvanthSankar](https://github.com/YashvanthSankar) (#202).

## [3.0.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v3.0.0) (2026-11-09)

Now on iPhone, iPad and any browser.

### New

- **TwinDesk for iPhone and iPad**, a native SwiftUI app: the computer's screen on the iPhone
  (mirrored or as a second display) with touch, touchpad mode and the Apple Pencil as a pen; Share
  Screen; files both ways on fx2; Photos on the computer; clipboard, notifications, sound, camera
  and microphone; Remote and Media; Shortcuts and Back Tap. Pairs over Wi-Fi, USB or Bluetooth.
- **TwinDesk Web**: type `twindesk.local` in any browser on the network and pair once. The
  computer's screen, files, clipboard, notifications (Web Push sent by the computer itself, no
  server), Remote, camera and microphone. Add to Home Screen and it runs like an app.
- **Phone to phone**: Android to Android, iPhone to iPhone and Android to iPhone, with clipboard,
  notifications, files, photos, messages and screens.
- **Glass look** (General › Appearance › Style).
- **Receive AirPlay on Windows and Linux**, with sound.
- **Tailscale** (#161): away from home, devices reach each other over your tailnet.
- **Mouse and keyboard over Bluetooth** for crowded Wi-Fi (#158, off by default).
- **The phone keyboard as a real USB keyboard** (#123, off by default).
- **Pens in screen viewers**, real multitouch on Windows, 4K, Playback › Steady and a frame-rate cap.
- **Now Playing on a Mac** for the phone.
- **KDE Plasma on Wayland**: the Screen page shows how to extend with krfb-virtualmonitor (#69).
- **Five languages on every app**: English, Simplified Chinese, Russian, Turkish and Brazilian
  Portuguese (#156).
- **Idle links go quiet** (#143), so phones and laptops can sleep.

### Security (#154)

- Pairing locks out an address after 5 failed attempts in 10 minutes, on computers and phones. A QR
  link pairs only once.
- At most 16 unauthenticated sockets per address. Forget ends a pairing still in progress.
- Android's wireless-debugging shortcut can't be triggered by other apps. Windows downloads are
  pinned by SHA-256.
- [SECURITY.md](SECURITY.md) explains how to report a vulnerability.

### Fixes

- A copy/paste shortcut or lock key no longer freezes input after a fall back to Bluetooth.
- Linux: Open at login no longer feeds a crash loop through a dead terminal pipe (#172).
- Snapping irregular display groups (#174), and permission resets that targeted another app (#173).

### Thanks

Brazilian Portuguese by Jairo Abreu ([@jairo-ab](https://github.com/jairo-ab), #156).

## [2.5.3](https://github.com/InukaAsith/TwinDesk/releases/tag/v2.5.3) (2026-11-05)

Hot patches on 2.5.0 (2.5.1 to 2.5.3).

- Big single files no longer stop after about 5 minutes, and files over 4 GiB work (#143).
- Faster files with the phone: the direct HTTPS stream instead of base64 on the session (#143).
- New: **Files › Encrypt file transfers** (on by default).
- Linux: mouse sharing works again on distros with glibc older than 2.32 (#149).
- Linux: input access is TwinDesk's helper's alone, never the `input` group (#144).
- Multi-device: the General page is no longer blank (#142).

## [2.5.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v2.5.3) (2026-11-05)

ReZume, an all-new look, and a new engine underneath.

### New

- **ReZume**: carry the web page, the video (at the same second), the document (Preview, Edit live
  or the app's Window) or the app's windows to the other device. Off until you turn it on.
- **A new look** on every app, light, dark or system, with your own accent color. Devices in the
  sidebar, a new Overview, two-way features as one card per direction.
- **tdv2**: mouse and keyboard on an encrypted UDP lane, in Rust (`tdfast`) inside the native
  helpers, with no allocation per move and a fallback to TCP ([details](docs/protocol.md)).
- **fx2**: files in their own process, parallel ranges, hashed while they stream.
- **Move windows** across the edge with Right Ctrl (Right Command on a Mac).
- **Microphone sharing** between computers, and the phone as a microphone.
- **H.265** screen sharing, a hardware encoder switch on Windows, and the Mac's screen sound on 14.2+.
- Media, volume and brightness keys, Caps Lock that follows you (#131), shake to find the pointer.
- Phone: Full (ADB) or Limited control, install APKs from the computer, notifications per app,
  remove photos.
- **Русский, Türkçe and 简体中文** on the computers.

### Security

- Pairing lockout on every platform (#136). The Windows identity passphrase is sealed with DPAPI
  (#137). Electron 44.

### Fixes

- A busy Wi-Fi no longer drops the session: 8 seconds of silence, not 4 (#74).
- Connect by address no longer leaves the window waiting (#73).
- The cursor no longer jumps to the middle when it comes back to Windows (#121).
- Ethernet shows as Ethernet (#140). Two PCs no longer echo audio settings (#83).

### Thanks

Testing by [@sitharapunchihewa](https://github.com/sitharapunchihewa). Code from
[@ari7hkm](https://github.com/ari7hkm) (#138, #139), [@hughesyadaddy](https://github.com/hughesyadaddy) (#129),
[@Ahmedcodedk](https://github.com/Ahmedcodedk) (#113, #120), [@cashflowbeatz](https://github.com/cashflowbeatz) (#117),
[@Southertly](https://github.com/Southertly) (#106–#110), [@GlazeCookie](https://github.com/GlazeCookie) (#95),
[@iiiiiuri](https://github.com/iiiiiuri) (#85), [@atse25029-collab](https://github.com/atse25029-collab) (#82),
[@VighneshKunjir](https://github.com/VighneshKunjir) (#78–#80), [@AmriteshKhare](https://github.com/AmriteshKhare) (#76)
and [@jayden99236](https://github.com/jayden99236) (#71).

## [2.4.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v2.4.0) (2026-10-28)

### New

- **Any keyboard language**: Russian, Arabic, Hindi, Sinhala, Thai and more type correctly, and
  Chinese, Japanese and Korean input methods switch over with you (#10).
- **Phone stylus as a pen** with pressure, tilt and the eraser.
- **Crossing map**: both computers' monitors on the Cursor tab, and the pointer crosses only where
  they meet.
- 1000 Hz mice stay smooth, a new file transfer protocol, and Open Log Folder in the tray.
- The in-app updater with release notes (#61).

### Fixes

- Phone touch and gesture navigation no longer lock after the pointer visited the phone (#67).
- Quick flicks no longer cross by accident (#66). File drags no longer stick at the edge.
- Shortcuts and accent keys across keyboard layouts (#10). Remote input wakes a sleeping screen.

### Thanks

The updater by [@benzntech](https://github.com/benzntech) (#61).

## [2.3.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v2.3.0) (2026-10-26)

- **Camera sharing**: the phone's or the other computer's camera, and a virtual camera
  ("TwinDesk Camera") for Zoom, Teams and Meet on Windows, Mac and Linux (#35).
- **The phone as a remote and a gamepad**, a real controller on Windows and Linux, and a Bluetooth
  gamepad for any computer.
- **Pictures on the clipboard** up to 10 MB, screenshots straight away, and Ctrl+Alt+V pastes files
  into apps.
- WhatsApp, Instagram and Telegram replies press the app's own Send button.
- **Cursor lock** with Scroll Lock (F14 on a Mac).
- What's playing on the phone, on Overview.
- Intel Macs (#52), a NixOS flake and module (#21), a received files folder (#47).
- 40% less memory, modules load lazily, every feature off on a fresh install.

## [2.2.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v2.2.0) (2026-10-23)

- **Multi-device (Mesh, beta)**: many computers and phones at once, one clipboard, one notification
  pool and one screen layout where each edge leads to a different device (#26, #27, #28).
- Every feature introduces itself until you turn it on.
- Android: Play Protect no longer blocks the downloaded app (#20).

### Thanks

Multi-device is built on the mesh by Erdoğan Yeşil ([@erdodo](https://github.com/erdodo), #29).
Ideas from [@benzntech](https://github.com/benzntech) (#26, #27, #28).

## [2.1.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v2.1.0) (2026-10-21)

- **No shared Wi-Fi needed**: Bluetooth LE, Wi-Fi Direct, the phone's hotspot and the USB cable (#7).
- **The phone on the computer**: calls, messages, photos, the phone's storage, shared folders both
  ways, the phone as a drive on Windows and Linux.
- Live file progress, Disconnect, Switch and Take over.

### Fixes

- Windows: mouse sharing keeps working from the tray (#16), the cursor stays after a UAC prompt
  (#15), scrolling no longer leaks into background apps (#17), Extend on ARM says why it can't (#14).

### Thanks

[@benzntech](https://github.com/benzntech) (#15, #16, #17), [@NacreousDawn596](https://github.com/NacreousDawn596) (#7),
[@IzzulZain11](https://github.com/IzzulZain11) (#14), [@hensamuel](https://github.com/hensamuel) (#6),
[@dt-memyrlabs](https://github.com/dt-memyrlabs) (#12), [@ColdMan023](https://github.com/ColdMan023) (#10, #11),
and code from [@Jay-Prajapati01](https://github.com/Jay-Prajapati01) (#13) and [@erdodo](https://github.com/erdodo) (#8, #9).

## [2.0.1](https://github.com/InukaAsith/TwinDesk/releases/tag/v2.0.1) (2026-10-19)

- Linux no longer crashes on start with `EADDRINUSE` (#5), and a port that's really taken is named.
- Windows: the installer's PowerShell setup no longer matches an antivirus heuristic (#12).

## [2.0.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v2.0.0) (2026-10-18)

- **Android**: the tablet as a second screen, phone apps in windows, mirroring, file sharing,
  clipboard, notifications and sound, and Mount on the Mac.
- Every feature missing on Linux, and Windows on ARM.

## [0.2.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v0.2.0) (2026-10-16)

- An About page with the version, an update check and system info.

## [0.1.0](https://github.com/InukaAsith/TwinDesk/releases/tag/v0.1.0) (2026-10-14)

The first public beta: a Mac, Windows PC or Linux machine on the same network as one desk. Second
screen (Extend or Mirror), one mouse and keyboard with gestures, the clipboard both ways, files and
folders, the other computer's apps in windows, notifications, a terminal (`ssh twindesk`) and sound.
