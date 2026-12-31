// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Made by test/searchindex.js from shared/search-index.js. Don't edit it here.
// The pages and what's on them, for the engine (plugins ask for them). The search itself is the page's (ui-search.js).
#pragma once
#include <string_view>
#include <vector>

namespace td {
namespace searchindex {

enum App { Mac = 1, Windows = 2, Linux = 4 };
struct Page {
  const char *key, *mac, *win; // the sidebar's id on a Mac, and on Windows and Linux; "": it hasn't got it
};
struct Entry {
  const char *title; // English: to be translated
  const char *page, *words;
  int on; // which apps
};
inline constexpr Page kPages[] = {
  {"overview", "overview", "overview"},
  {"connection", "connection", "connection"},
  {"calls", "calls", "calls"},
  {"messages", "messages", "messages"},
  {"photos", "media", "media"},
  {"phonefiles", "pfiles", "pfiles"},
  {"mount", "mount", "mount"},
  {"mirror", "mirror", "mirror"},
  {"phoneapps", "papps", "papps"},
  {"viewpc", "", ""},
  {"sharescreen", "share", "pc-mac"},
  {"receivescreen", "receive", "mac-pc"},
  {"apps", "apps", "apps"},
  {"cursor", "cursor", "cursor"},
  {"keyboard", "keyboard", "keyboard"},
  {"remote", "remote", "remote"},
  {"deck", "deck", "deck"},
  {"clipboard", "clipboard", "clipboard"},
  {"notifications", "notifications", "notifications"},
  {"activity", "activity", "activity"},
  {"files", "files", "files"},
  {"drop", "drop", "drop"},
  {"rezume", "rezume", "rezume"},
  {"audio", "audio", "audio"},
  {"camera", "camera", "camera"},
  {"nowplaying", "", ""},
  {"terminal", "terminal", "terminal"},
  {"multi", "multi", "multi"},
  {"fullkvm", "", "fullkvm"},
  {"meshmgr", "meshmgr", "meshmgr"},
  {"web", "web", "web"},
  {"airplay", "airplay", "airplay"},
  {"shortcuts", "", ""},
  {"general", "general", "general"},
  {"about", "about", "about"},
};
inline constexpr Entry kEntries[] = {
  {"Play the computer’s sound on the phone", "audio", "share pc audio to phone, computer sound on phone, listen to laptop on mobile, speaker, music, stream audio, headphones", 7},
  {"Play the phone’s sound on the computer", "audio", "phone audio on pc, mobile sound on computer, share phone audio, music from phone, speakers", 7},
  {"Hear one computer on the other", "audio", "share audio, computer sound, other computer, pc to mac, mac to pc", 7},
  {"Several speakers at once", "audio", "play on multiple speakers, two headphones, bluetooth and tv, multi output, party, mixer", 7},
  {"Use the phone as a microphone", "audio", "phone mic on pc, share mic, microphone, voice, talk, call", 7},
  {"Switch the computer’s sound output", "deck", "audio output, speakers, headphones, change output, default device", 7},
  {"See the phone’s screen on the computer", "mirror", "mirror phone, phone screen on pc, cast phone, share phone screen, scrcpy, control phone", 7},
  {"Open phone apps on the computer", "phoneapps", "phone apps on pc, android apps, run app, window", 7},
  {"Open the computer’s apps on the phone", "phoneapps", "share apps, computer apps on phone, pc apps on ipad, windows apps, hide apps, choose apps", 7},
  {"See the computer’s screen on the phone", "viewpc", "view pc, remote desktop, computer screen on phone, control computer, vnc, share screen", 7},
  {"Use this computer as a second screen", "sharescreen", "share screen, extend display, second monitor, extra display, see my screen on other computer", 7},
  {"See the other computer’s screen here", "receivescreen", "receive screen, view other computer, remote desktop, window", 7},
  {"Apps from the other computer", "apps", "open app, other computer apps, window, run app remotely", 7},
  {"One mouse and keyboard for both computers", "cursor", "share mouse, cursor, pointer, move between computers, edges, kvm, synergy, barrier", 7},
  {"Cursor portals", "cursor", "portal, edge, jump, teleport, monitor edge, display edge, cross to other computer, hold key", 7},
  {"Type on the other computer", "keyboard", "keyboard, type, typing, keys, layout", 7},
  {"Use the phone as a touchpad", "remote", "phone as mouse, trackpad, touchpad, remote control, pointer, air mouse", 7},
  {"Air mouse", "remote", "gyro, point phone, motion, wave, laser, pointer", 7},
  {"Present slides", "remote", "presentation, slides, powerpoint, keynote, clicker, laser pointer, next slide", 7},
  {"Gamepad", "gamepad", "game controller, joystick, play games, xbox", 7},
  {"Deck: buttons on the phone for the computer", "deck", "stream deck, macro, shortcuts, buttons, tiles, launcher, hotkeys", 7},
  {"Snap windows from the phone", "deck", "window layout, tile windows, arrange windows, split screen, snap", 7},
  {"Shared clipboard", "clipboard", "copy paste, copy on phone paste on pc, universal clipboard, clipboard sync", 7},
  {"Clipboard history", "clipboard", "copied before, recent copies, paste history, past clips", 7},
  {"Keep history, encrypted", "clipboard", "save clipboard history, save notifications history, remember, keep, encrypted, restart", 7},
  {"Phone notifications on the computer", "notifications", "notifications on pc, alerts, mirror notifications, messages on computer", 7},
  {"Phone battery alerts", "notifications", "low battery, fully charged, charging, battery level", 7},
  {"Computer notifications on the phone", "notifications", "pc notifications on phone, alerts", 7},
  {"Follow the phone’s Do Not Disturb", "notifications", "dnd, silent, quiet, focus, mute notifications, calls", 7},
  {"Notification history", "notifications", "past notifications, missed, old alerts, history", 7},
  {"Activity", "activity", "activity timeline, recent activity, what happened, newest first", 7},
  {"Send files", "files", "send file, transfer, share file, airdrop, drag and drop, upload, photos to pc", 7},
  {"Flick (file drags)", "files", "flick, drag files to another computer, file drop animation, throw files, namedrop, ufo, rocket, black hole", 7},
  {"Flick without a shared cursor", "files", "flick, throw a file at the edge, drag without mouse sharing", 7},
  {"Received files", "files", "downloads, where are files, received folder, save to", 7},
  {"Message all your devices", "drop", "drop, chat, group chat, message, send text, send link, note to self, pictures, conversation, every device", 7},
  {"Browse the phone’s storage", "phonefiles", "phone files, file manager, storage, copy from phone, sd card", 7},
  {"The phone as a drive", "mount", "mount phone, finder, explorer, drive, disk", 7},
  {"Phone photos on the computer", "photos", "gallery, pictures, videos, copy photos", 7},
  {"Use the phone as a webcam", "camera", "phone camera on pc, webcam, video call, zoom, share camera, virtual camera", 7},
  {"Scan document to PDF", "camera", "scan document, document scanner, continuity camera, multi page pdf, phone camera scan, pages to pdf", 7},
  {"Use the computer’s camera on the phone", "camera", "pc camera on phone, webcam", 7},
  {"Calls on the computer", "calls", "answer calls on pc, phone calls, dial, ringing", 7},
  {"Call sound through", "calls", "call audio, call without bluetooth, hear call on pc, microphone, speakers, headset", 7},
  {"Voice chats in apps and games", "calls", "discord, whatsapp call, game chat, party chat, voice chat on pc", 7},
  {"Back up contacts", "calls", "contacts, vcard, vcf, address book, export contacts, backup", 7},
  {"Back up texts and calls", "messages", "export texts, sms backup, call history, save conversations", 7},
  {"Text messages on the computer", "messages", "sms, texts, whatsapp, chat, send message", 7},
  {"What’s playing on the computer", "nowplaying", "media controls, play pause, music, spotify, volume, next track", 7},
  {"Pick up where you left off", "rezume", "rezume, continue, handoff, resume, tabs, documents", 7},
  {"A shell on the other computer", "terminal", "terminal, ssh, command line, shell, console", 7},
  {"Several devices at once", "multi", "multi device, mesh, three computers, many phones", 7},
  {"TwinDesk Web for any browser", "web", "iphone browser, ipad, web client, no app", 7},
  {"AirPlay to this computer", "airplay", "airplay receiver, cast, smb, files app, iphone", 7},
  {"Shortcuts on Home", "overview", "quick actions, tiles, home buttons, add shortcut, rows", 7},
  {"Pair a device", "connection", "pair, connect, add phone, add computer, qr code, link, setup", 7},
  {"Connect over Bluetooth or Wi-Fi Direct", "connection", "no wifi, offline, bluetooth, wifi direct, hotspot, cable, usb", 7},
  {"Wake the other computer", "overview", "wake on lan, turn on, sleep, power", 7},
  {"Ring the phone", "overview", "find my phone, lost phone, ring, locate", 7},
  {"Lock or sleep the computer", "overview", "lock screen, sleep, shut down, restart, power", 7},
  {"Biometric unlock", "fullkvm", "unlock this computer with phone, fingerprint, face id, windows hello, touch id, lock screen, login, allow phones, allow computers", 7},
  {"Unlock with a fingerprint", "mirror", "unlock phone, touch id, windows hello, phone pin, pattern, lock screen, app lock", 3},
  {"Unlock other computers", "overview", "unlock pc with touch id, windows hello, unlock other computer, lock screen", 7},
  {"Mesh managers", "multi", "mesh manager, admin, permissions, who manages, manage computers, unlock permission", 7},
  {"Mesh manager", "meshmgr", "manage the mesh, wake, lock, restart, shut down other computers, pairings", 7},
  {"Language", "general", "language, translate, english, russian, turkish, chinese, portuguese", 7},
  {"Dark mode", "general", "theme, appearance, light, dark, look", 7},
  {"Accent colour", "general", "color, accent, tint, look, appearance", 7},
  {"Style", "general", "aether, simple look, theme, glass, transparency, blur, appearance", 7},
  {"New badges", "general", "new pill, badge, hide new, highlights", 7},
  {"Update reminders", "general", "updates, notification, banner, pop-up, stop asking, reminder", 7},
  {"Arrange the pages", "general", "sidebar order, bottom bar, reorder, customize tabs, arrange, move tabs", 7},
  {"Modules: turn pages off", "general", "modules, hide pages, disable features, lighter", 7},
  {"Plugins & Modules", "general", "plugins, plugin store, add-ons, uninstall a feature, install", 7},
  {"Tour of TwinDesk", "general", "tutorial, tour, guide, help, getting started, introduction, how to use, what is new, whats new, new features, changelog", 7},
  {"Open at login", "general", "startup, launch at login, autostart, boot", 7},
  {"Lock Mac when the phone disconnects", "general", "proximity lock, auto lock, walk away, security, paired phone", 1},
  {"Lock this computer when the phone disconnects", "general", "proximity lock, auto lock, walk away, security, paired phone", 6},
  {"Lock when the phone moves away", "general", "proximity lock, auto lock, walk away, near, bluetooth signal, security", 7},
  {"Battery and performance", "general", "battery saver, power, prioritize performance, ping, idle", 7},
  {"Permissions", "general", "allow, access, privacy, accessibility, screen recording, permission", 7},
  {"Device name", "general", "rename, name, computer name, phone name", 7},
  {"Software update", "about", "update, new version, upgrade, release, download", 7},
  {"Help and feedback", "about", "report bug, support, github, issue, contact, version", 7},
};

struct Found {
  const char *id; // the sidebar's
  const Entry *entry;
};
inline std::vector<Found> forApp(App app) {
  std::vector<Found> o;
  for (const Entry &e : kEntries) {
    if (!(e.on & app)) continue;
    for (const Page &p : kPages) if (std::string_view(p.key) == e.page && *(app == Mac ? p.mac : p.win)) o.push_back({app == Mac ? p.mac : p.win, &e});
  }
  return o;
}

} // namespace searchindex
} // namespace td
