// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Where TwinDesk's own code and plugins meet, both ways (docs/plugins.md). Like shared/deck-ext.js, one
// registry for the process, so the mains don't wire each plugin.
// Hooks (ctx.hooks): the app calls call(name, ...args) where it used to call a feature directly, and gets
// undefined while no plugin provides it. One provider per name.
//   airplayTarget() → this computer's AirPlay name, the receiver switched on first (the AirPlay plugin;
//                     shared/nativescreen.js: an iPhone's Show screen mirrors there instead)
//   fileReceived(batch) → true when a plugin took it (ReZume's document): the receivers don't offer it then
//   cameraFrom(id) → true when Camera sharing took Receive's pick (Multi-device): the app keeps it otherwise
//   terminalUnit(id) → {ready, why} of that computer's Terminal (Multi-device's Terminal page), null: none
//   hubBackup() → true while Photo backup wants the phone to watch its library (shared/phonehub.js, hub.policy)
//   callSound() → true where Calls' sound can be the phone's hands-free and Talk and listen here is on (hub.policy bt)
//   callMute(on) → true when Calls' sound muted the call here (else the phone is asked to)
//   callSoundView(), callSoundDo({a}) → Calls' sound: its view and actions, for the call's small window (shared/plugins/calls/callwin.js)
//   phoneMessages() → true while the Messages plugin runs (hub.policy messages: the phone sends its texts)
//   phoneCalls() → true while the Calls plugin runs (hub.policy calls: the phone sends its calls)
//   phonePhotos() → true while the Photos plugin runs (hub.policy media: the phone offers its photos)
//   phoneFiles() → true while the Phone Files plugin runs (hub.policy files: the phone offers its files)
//   phoneCallNow() → the call going on (the Calls plugin's), or null: Multi-device keeps that phone while it lasts
//   phoneBattery(what, …) → Notifications' battery and disconnect alerts hear the phones through the mains: ('begin', ctx),
//                     ('end', ctx, quiet) (quiet: TwinDesk quitting, no disconnect alert), ('info', phone.info, ctx),
//                     ('reset'): a computer instead, ('forget', deviceId)
// Services (ctx.app): what only an app's main has, which a plugin asks for by name; the main serves it
// once, as it would have handed it to the feature.
//   iphones   {link (the iPhone's session: on, send, current), near {list(), invite(id)} (Bluetooth),
//             usbSerials() (on a cable)}: TwinDesk iPhone (shared/plugins/iossign)
//   hud       {show(kind, {key, vars})}: the popup when switching (hud.js), for any plugin; window(): TwinDesk's
//             window shown (a click on a battery alert, the Notifications plugin)
//   rezume    what ReZume needs of the app (shared/plugins/rezume/main.js says what)
//   phones    the phone's session, the PhoneSet, the Bluetooth speaker backend (shared/plugins/phone-media)
//   gamepad   the virtual controller driver, Multi-device's input lanes (shared/plugins/pad-share)
//   camera    running(v): the Camera plugin on or off (Camera as if its switch were off while it's off); on():
//             Camera's switch while it runs; the link or the mesh (shared/plugins/camera)
//   phoneLink the phone's session as Calls and Messages have it, USB debugging, the cable (shared/plugins/phone-internet),
//             the file receiver, what the phone said it can, hub.policy (shared/plugins/photo-backup), the shared
//             folders' mounter, chooser, default folder, certificate and Wi-Fi Direct (shared/plugins/phone-folders),
//             callaudio.js's maker, Bluetooth settings and a Save's unasked() (shared/plugins/calls/sound.js)
//   web       make() → TwinDesk Web on this computer (shared/web/webwire.js, with each system's pieces), stop():
//             the TwinDesk Web plugin (shared/plugins/web)
//   notifs    on(v): notification sync (each system's notifs.js setOff) switched by the Notifications plugin
//             (shared/plugins/notifications)
//   clipboard on(v): clipboard sync (each system's clip.js / clipboard.js setOff) switched by the Clipboard plugin
//             (shared/plugins/clipboard)
//   audio     on(v): sound both ways, the microphone and this device's extra speakers (each engine's setOff)
//             switched by the Audio plugin (shared/plugins/audio)
//   remote    running(v): the Remote plugin on or off (Remote and its gamepad as if switched off while it's off;
//             Keyboard's voice typing goes on) (shared/plugins/remote)
//   apps      running(v): the Apps plugin on or off (its engines read their switches off while it's off)
//             (shared/plugins/apps)
//   phoneScreen running(v): the Phone screen plugin on or off (shared/phone-screen-gate.js: no phone screen window,
//             and none served to the others, while it's off) (shared/plugins/phone-screen)
//   phoneUnlock running(v): the Phone unlock plugin on or off (mirrored into settings.fullkvm.phonePlugin: no phone
//             unlocks this computer, here or at the login screen, while it's off) (shared/plugins/phone-unlock)
//   shareScreen / receiveScreen running(v): the Share screen / Receive screen plugin on or off (shared/screen-gate.js:
//             no share starts / no screen window opens while it's off; Apps' and ReZume's windows still go)
//             (shared/plugins/share-screen, receive-screen)
//   proximityLock running(v): the Proximity lock plugin on or off (shared/proximity-gate.js: as if its switch in
//             General › Security were off while it's off) (shared/plugins/proximity-lock)
//   unlocker  running(v): the Unlock other computers plugin on or off (unlock-client.js plugin(): as if its switch
//             were off while it's off) (shared/plugins/unlocker)
//   fullKvm   running(v): the Login & admin plugin on or off (shared/fullkvm-gate.js: the Full KVM service used, or let
//             go while it runs) (shared/plugins/full-kvm)
//   files     running(v): the Files plugin on or off (shared/files-gate.js: the file engines read their switches off,
//             the shared folder is let go and Drive pauses while it's off) (shared/plugins/files)
//   terminal  the link (the Mac: its peer server), Multi-device's mesh and nicknames (the Mac: a peer per device),
//             Windows' PowerShell runner (shared/plugins/terminal)
// Events (any number of listeners): emit(name, ...args), on(name, fn) → off.
//   settings(section)   the app's settings changed there by something else (a pair's sync, a pair switch,
//                       its own page's switch that a plugin's feature hangs on; 'drive': the folders shared
//                       with devices, which Phone folders offers the phone again)
//   phoneUnit(unit)     Multi-device: a new phone's stack (PhoneSet's onUnit)
//   phoneCall(now, was) a phone call started, changed or ended (the Calls plugin): its sound moves,
//                       Multi-device lets the phone it held go
//   callSound()         Calls' sound changed: the call's small window draws it again
//   forgotten(id?)      the device in session forgotten (Connection's Forget): what it was let in to goes
//   termNames(ids)      Multi-device: those computers' nicknames changed (shared/term-names.js)
'use strict';

const hooks = new Map(); // name -> {owner, fn}
const services = new Map(); // name -> what the app serves
const waiting = new Map(); // name -> [resolve]: plugins start before the main has served everything
const events = new Map(); // name -> Set of fn

module.exports = {
  // → a function that takes it back
  provide(name, owner, fn) {
    const had = hooks.get(name);
    if (had && had.owner !== owner) throw new Error(`${name} is ${had.owner}’s`);
    hooks.set(name, { owner, fn });
    return () => { if (hooks.get(name) && hooks.get(name).owner === owner) hooks.delete(name); };
  },
  has: (name) => hooks.has(name),
  call(name, ...args) {
    const h = hooks.get(name);
    return h ? h.fn(...args) : undefined;
  },
  serve(name, value) {
    services.set(name, value);
    for (const fn of waiting.get(name) || []) fn(value);
    waiting.delete(name);
  },
  service: (name) => services.get(name) || null,
  // → a Promise of it, once the main has served it.
  ready: (name) => (services.has(name) ? Promise.resolve(services.get(name)) : new Promise((r) => { if (!waiting.has(name)) waiting.set(name, []); waiting.get(name).push(r); })),
  emit(name, ...args) { for (const fn of [...(events.get(name) || [])]) { try { fn(...args); } catch (_) { /* one listener's bug */ } } },
  on(name, fn) {
    if (!events.has(name)) events.set(name, new Set());
    events.get(name).add(fn);
    return () => events.get(name).delete(fn);
  },
  _reset: () => { hooks.clear(); services.clear(); waiting.clear(); events.clear(); },
};
