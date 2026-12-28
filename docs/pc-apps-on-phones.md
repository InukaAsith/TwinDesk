# A computer's apps on the phone (plan, branch phone-pc-apps)

Goal: an Apps tab on Android and iOS that lists the connected computer's apps, opens each app
window as its own window on the phone, and (Android only) pins a PC app to the home screen.

## What already exists (no new protocol needed)
- The computers already send app windows to computer viewers: mac/appsend.js, windows/pcapps.js
  (+ sender.js), linux/pcapps.js. Messages (shared/protocol.js 244–253): papp.policy {accept},
  papps.list → papps.result {apps:[{id,name,icon}]}, papp.launch {id} → papp.launched {id,ok,why?},
  papp.windows {windows:[{wid,id,title,w,h,scale,popup?,owner?,x?,y?}]}, papp.focus/close/size/return.
- Each window is its own WebRTC session: rtc2.offer {session, sdp, kind:'window', wid, win:'send'};
  the viewer answers rtc2.answer / rtc2.ice with win:'view'; rtc2.stop ends it. Input is in.* + wid.
- Phones reach these handlers: the Mac's server emits `t:papp.*` for any client; Windows' peer.js
  delivers a hosted phone's messages to the same `link.on` handlers (swapRole leaves `win` messages alone).
- Mesh: mac/mesh/services.js makes an AppSend per peer (phones included); consent.get(pid,'apps','out')
  gates it, and its Overview row is hidden for phones (`notPhone` in mac/mesh/ui-overview.js:100,
  windows/mesh/ui-overview.js:99) — show it for phones too, or phones always get an empty list.

## Android
- PcApps.kt (Feature, add to Core.features): list/launch, papp.windows, papp.policy accept while a
  window is open, routes rtc2.* by session/wid to the window's WebHost.
- AppWindowActivity: viewer.html unchanged inside a WebHost, with a translator:
  in: rtc2.offer→rtc.offer, rtc2.ice→rtc.ice, rtc2.stop→stream.stop;
  out: rtc.answer/rtc.ice→rtc2.* + win:'view', every in.* gets wid. WebHost needs an outbound hook
  (Bridge.send and Bridge.move both go straight to core today). Send opts with touch 'direct'.
  Launch with FLAG_ACTIVITY_NEW_DOCUMENT|MULTIPLE_TASK so each window is its own task/window;
  closing it sends papp.close, resizing papp.size (physical px).
- Home screen: ShortcutManagerCompat.requestPinShortcut, icon from the app's PNG, intent with host id
  + app id; opening it connects if needed, then papp.launch.
- Apps tab in MainActivity (the main tree has another session's uncommitted Home/Intro redesign there).

## iOS
- Same feature in Core; window view = WKWebView with the viewer; iPad opens a new scene
  (openWindow), iPhone a full-screen cover. No home-screen pinning.

## Status (2026-12-21)
Built, uncommitted on branch phone-pc-apps:
- Android: PcApps.kt, AppWindowActivity.kt (a task per window, pop-ups overlaid, Keyboard / Fit / ✕),
  PcAppsPage.kt (Apps page: open windows, app grid, long-press › Add to Home screen),
  PcAppShortcutActivity.kt (pins; HMAC-signed so other apps can't use it). Compiles; unit and i18n tests pass.
- iOS: PcApps.swift, PcAppsView.swift (Apps page; windows full screen with a switcher bar, keys via
  Screen.keyWid). Not compiled here (no Xcode on this Mac). Info.plist has no multiple scenes, so no
  separate iPad windows yet.
- Desktop: the phone's Apps page has the switch (shared/ui-apps-share.js; Mac apps.offer, PC/Linux pcApps.allow):
  above an Android phone's apps, a page of its own (`ios-papps`) with an iPhone or iPad. `hidden` (the same groups)
  leaves apps out of papps.result and refuses papp.launch, for every device (shared/apps-offer.js).

## TwinDesk Web
web/pcapps.js shows the list and the windows; shared/web/appsbus.js is the link the computers' own senders (windows/pcapps.js,
linux/pcapps.js, mac/appsend.js) get for it. One web device at a time; the last to open Apps has it. It needs the device's
"Allow this device to open apps" and control. Not on Linux with Wayland. Not tried on a real device yet.

## Still to check
Not tried on devices yet. Linux's phone path and Multi-device per-phone consent are unverified.
