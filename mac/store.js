// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// JSON files in Electron's userData, written atomically (temp file + rename).
'use strict';

const fs = require('fs');
const path = require('path');

let baseDir = null;
let profileName = 'MacShare';

function profilePath(appData) {
  return process.env.MACSHARE_PROFILE || path.join(appData, profileName);
}

function init(dir) {
  baseDir = dir;
  fs.mkdirSync(baseDir, { recursive: true });
}

function filePath(name) {
  return path.join(baseDir, name);
}

function read(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath(name), 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error(`[store] ${name} unreadable, using defaults:`, e.message);
    return fallback;
  }
}

function write(name, data) {
  const target = filePath(name);
  const tmp = `${target}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, target);
}

// Settings with defaults; missing keys are filled in. Every feature is off until it's turned on:
// a setting the file doesn't hold is off, whatever wrote the file.
const DEFAULT_SETTINGS = {
  macId: null,
  macName: null,
  rev: 9, // settings revision: older files are upgraded once in loadSettings
  // `on` is reset to false at every start. remote: the other computer may start/stop
  // sharing and switch Extend/Mirror (screen.ctl). pace: playback of shared screens, both
  // directions, the same on both computers (pair.sync): 'fast' (shown the moment it arrives) |
  // 'smooth' (about one frame of buffer, even motion).
  sharing: { on: false, displayId: null, audio: false, remote: true, pace: 'fast', codec: 'h264', webrtc: false, fps: 0 }, // fps: frame rate cap, 0 = the display's refresh rate (stream.js) // codec: Share screen › Encoder (shared/screencodec.js)
  virtual: { enabled: true, width: 1920, height: 1080, hiDPI: false, hz: 60 },
  virtuals: [], // Multi-device › Share screen › Add virtual display: [{slot, name, width, height, hiDPI}] (displays.js)
  bitrateMbps: 30,
  streamInput: true, // accept mouse/keyboard from Monitor 2
  streamMaxHeight: 1080, // 0 = capture at the display's pixel size; else scale down (GPU) to this height
  kvm: {
    pcSide: 'right',
    along: null, // the other computer's place along that side, points (shared/kvm-geom.js); null: centred
    mouse: false, // Cursor tab
    keyboard: false, // Keyboard tab
    driveOther: true,
    beDriven: true,
    resistancePx: 120,
    crossCooldownMs: require('../shared/protocol.js').KVM_CROSS_COOLDOWN_MS,
    arrivalGuardMs: require('../shared/protocol.js').KVM_ARRIVAL_GUARD_MS,
    arrivalGuardPx: require('../shared/protocol.js').KVM_ARRIVAL_GUARD_PX,
    crossingModifier: '', // optional modifier held while leaving this Mac at an edge
    stayFullscreen: false, // #373: the pointer stays while an app is fullscreen
    speed: 1.0,
    reverseScroll: false,
    scrollSpeed: 1, // Scrolling speed here: another computer's wheel on this Mac (shared/wheelscale.js, #315)
    linked: true, // mouse and keyboard sharing on (the hotkey's double-tap switches it); synced with the peer
    linkedBy: {}, // The last `linked` per paired device id, restored on connect
    portalsOn: false, // Cursor portals (Mouse › Cursor portals): off by default; on, Hold key to switch steps aside
    portalsByPeer: {}, // opt-in directional display-edge portals, stored per paired device
    gestures: true, // Trackpad gestures work on the other computer (synced per pair)
    shakeHome: false, // shake this Mac's mouse while driving: the pointer comes home (the helper's Shake.swift)
    crossAnim: true, // the animation where the pointer leaves or arrives (#569)
    syncPads: false, // every mouse and trackpad moves the one pointer; off: a computer's own takes it back (synced per pair)
    ble: true, // cursor sharing while the session runs through Bluetooth (synced per pair)
    hotkeySwitch: false, // keyboard only (mouse off): double-tap the hotkey to move the keyboard over and back
  },
  // swap: keys from the PC, Ctrl -> Cmd, Win -> Control. hotkey: double-tap = everything home. lockKeys: cursor lock
  // on/off (shared/cursorlock.js): F14, where a PC keyboard's Scroll Lock lands on a Mac
  keys: { swapCtrlCmd: true, hotkey: 'AltRight', lockKeys: 'F14', emergencyKeys: 'Control+Alt+Command+Escape', modMap: { on: false, keys: {} } }, // modMap: Keyboard › Modifier keys (shared/modmap.js)
  clipboard: {
    enabled: false,
    send: true, // this Mac -> PC
    receive: true, // PC -> this Mac
    mode: 'instant', // 'instant' (whenever you copy, the default) | 'switch' (Monitor 2 focus, crossing)
    skipConcealed: true, // passwords from password managers
    maxKB: 256,
    historySize: 20, // memory only
    historyPaused: false, // Pause Recent (shared/cliprecent.js)
    historyToTop: true, // Move a copied item to the top
    images: false, // pictures too, up to 10 MB (shared/clipimage.js); screenshots put on the clipboard among them
    queue: true, // copies made while the other device is away go to its Recent when it's back (shared/clipqueue.js)
    queueLatest: false, // … and the latest of those it sends lands on this clipboard
  },
  // setupSkipped: the missing items when Setup was skipped; setupDone: Setup has been through once
  // (everything allowed, or skipped), so it never takes over the window again (General shows the rest).
  ui: { tab: 'overview', setupSkipped: '', setupDone: false, language: '', style: 'glass', theme: 'system', accent: '', themeAccent: '', backdrop: '' }, // style/theme/accent: General › Appearance
  app: { openAtLogin: false, keepAwake: true, keepAwakeAlways: false, hud: true, proximityLock: false, inputProtocol: 'udp', tcpPort: 0, udpPort: 0, onePort: false, keepPinging: false, localApi: false, lockTogether: false, hideFromShares: false, proximityLockAway: false }, // lockTogether: General › Lock together (shared/locksync.js) // localApi: General › Local API (shared/localapi.js), off // inputProtocol: udp = tdv2 input lane, tcp = tdv1 // hud = popup when switching computers
  updates: { auto: true, remind: true, notified: '', skipped: '', install: false }, // check GitHub for new releases; notified = last version announced, skipped = version ignored
  audio: { send: false, receive: false, muteLocal: false, engine: 'helper', volume: 1, phoneMedia: false, micSend: false, micReceive: false, micDevice: '', micOut: '', micFollow: false, micFollowMs: 2000, routes: {}, sync: false, buffer: 0 }, // Independent, both ways; phoneMedia: a phone's media controls on Overview
  rezume: require('../shared/rezume.js').DEFAULTS, // ReZume tab (shared/rezume.js): off until turned on; what goes, which ways, where it shows
  remote: { allow: false }, // Remote tab (shared/phone-remote.js): the phone's Remote page moves the pointer and types here
  camera: { on: false, share: false, device: '', virtual: false, rotate: 0, target: 'obs' }, // Camera tab (shared/camshare.js): this Mac's camera to the other computer, off until turned on; virtual: the running camera's picture also goes to the virtual camera (shared/vcam.js); rotate: its picture turned clockwise; target: the virtual camera it feeds, 'obs' (OBS Virtual Camera, the default) or 'twindesk'
  terminal: { allowPc: false, connectPc: false }, // the other computer -> this Mac shell; this Mac -> the other one (`ssh twindesk`)
  files: { flick: 'glow', flickThrow: false, dragShow: true, dragStyle: 'edge', shelf: false, acceptDrops: false, folder: '', reveal: true, dragEdge: false, // '' = Downloads; dragEdge = drag.policy
    flickOpen: false, // flicked files go into the folder or app that's open (shared/flick-land.js)
    clipReceived: false, // Put received files on the clipboard (drop.js), off unless switched on
    outboxHours: 24, // Keep files to send: hours they wait for the other device (shared/outbox.js), 0 = off
    plain: false, // Encrypt file transfers off: plain HTTP for file bytes where both allow it (shared/fastfile.js fxPlain)
    shortcuts: false, copyKeys: 'Control+Alt+C', pasteKeys: 'Control+Alt+V' }, // Copy/paste files
  notifs: { send: false, receive: false, hideText: false, muted: [], style: '', look: 'card', at: '', otpCopy: false, takeAll: false, followDnd: false, quiet: { on: false, from: '22:00', to: '07:00' }, phoneApps: {}, fromApps: {}, batteryAlerts: false, disconnectAlerts: false }, // style…phoneApps: how a phone's show here (shared/notifrules.js); batteryAlerts: phone battery on this Mac (shared/battery-alerts.js)
  apps: { offer: false, onVirtual: false, moveWindows: false, moveKey: 'MetaRight', hidden: [] }, // The PC can list and open this Mac's apps; onVirtual: they open on the virtual display, in Mirror mode too (off: on the shared display, as always); moveWindows: a window dragged past the edge with moveKey held moves there (movewin.js)
  papps: { on: false }, // PC apps on this Mac, each window here with its own Dock icon
  // A phone as the peer: its screen window, apps and setup.
  phone: { sound: false, bitrateMbps: 8, maxSize: 0, wallpaper: true, input: 'adb', inputPicked: false, mirror: 'auto', soundVia: 'auto', enterSends: true, enterAll: false, arrowSwipe: false, hover: true, hopWake: true, adbHold: true, fingerUnlock: false, uhid: false, direct: false, lowLatency: false, keepPanelOff: false, manageApps: [] }, // mirror, soundVia: 'auto' | 'adb' | 'native' (shared/phonemodes.js) // input: 'adb' | 'phone' (phone-bridge.js ctl), automatic until picked (inputMode)
  mount: { on: false }, // the phone in Finder (phonedrive.js), only when Mount is clicked
  drive: { on: false, folder: '' }, // File Sharing › TwinDesk Drive (shared/drive-host.js): off until turned on; folder '' = ~/TwinDesk Drive
  // Calls, Messages, Photos and Files from a phone (shared/phonehub.js), each off until switched on.
  // callAudio: the calls' sound on this Mac over Bluetooth (btDevices: which paired device each phone is).
  hub: { calls: false, messages: false, media: false, files: false, callAudio: true, callVia: 'auto', callRing: true, callPause: false, shareMount: false, shareServe: false, shareFolder: '', tether: false, phoneNet: false }, // share*: shared folders (foldershare.js); tether: Internet over USB (tether.js)
  // Not on one network: Bluetooth for the session (blepipe.js), Wi-Fi for files and screens
  // (netlink.js). hotspots: {deviceId: {ssid, pass (safeStorage)}}, a phone's hotspot as typed once.
  net: { ble: true, blePc: false, bleWifiOff: true, autoPhone: false, hotspots: {}, tailscale: true, bleInput: false, fallback: false, keepDevice: false }, // fallback: General › Network fallback (shared/netlink.js), off by default // ble: with phones, blePc: with computers; bleWifiOff: none on the same Wi-Fi (blepolicy.js wifiQuiet); tailscale: shared/tailnet.js; bleInput: mouse and keyboard over Bluetooth beside Wi-Fi (shared/bleinput.js)
  // An iPhone's own notifications, incoming calls, now-playing and battery over Bluetooth with no app
  // on the phone (ANCS/AMS/Battery; shared/ancsfeed.js). Each off by default: it's a second BLE link to
  // the iPhone (this Mac as its central), which can disturb the main one, so strictly opt-in.
  ancs: { notif: false, call: false, media: false, battery: false }, // mode and dev too (shared/ancsmanager.js clean)

  // The other computer's screen in a window here; framegen: shared/framegen.js; bar: the side its toolbar comes in from.
  receive: { on: false, fullScreen: false, input: true, framegen: false, bar: 'top', webrtc: false },
  wake: { peers: {} }, // {deviceId: {name, macs, address, at}} from wol.info, for Wake
  pairSync: {}, // {deviceId: {feature: {out, in}}} two-way switches per pair (pairsync.js)
  smb: { connectPc: false, sharing: false, folder: '', secret: '' }, // secret = safeStorage
  // TwinDesk Web (shared/web/webhub.js): this Mac as a page for iPhones and browsers; off until turned on.
  // screen / control / camera: what web devices may do; port: https there, http on port + 1.
  web: { on: false, port: 47870, screen: true, control: true, camera: true, mic: true },
};

function loadSettings() {
  const s = read('settings.json', {});
  if (s.sharing) s.sharing.on = false; // screen sharing never starts by itself
  const out = { ...DEFAULT_SETTINGS, ...s };
  for (const k of ['wake', 'sharing', 'virtual', 'kvm', 'keys', 'clipboard', 'ui', 'app', 'audio', 'terminal', 'files', 'smb', 'apps', 'receive', 'papps', 'notifs', 'updates', 'phone', 'mount', 'drive', 'hub', 'camera', 'remote', 'web', 'ancs', 'net']) out[k] = { ...DEFAULT_SETTINGS[k], ...(s[k] || {}) };
  out.ancs = require('../shared/ancsmanager.js').clean(s.ancs);
  out.app.proximityLock = out.app.proximityLock === true;
  out.app.proximityLockAway = out.app.proximityLockAway === true;
  if (!['', 'Command', 'Control', 'Alt', 'Shift'].includes(out.kvm.crossingModifier)) out.kvm.crossingModifier = '';
  Object.assign(out.kvm, require('../shared/kvm-cross-timing.js').normalizeCrossTiming(out.kvm));
  out.keys.modMap = require('../shared/modmap.js').clean(out.keys.modMap, true);
  out.keys.presets = require('../shared/key-presets').clean(out.keys.presets);
  out.rezume = require('../shared/rezume.js').normalize(s.rezume);
  out.modules = require('../shared/modules.js').normalize(s.modules); // General › Modules
  out.ui.language = require('../shared/i18n.js').savedLanguage(out.ui.language);
  { const Look = require('../shared/look.js'); out.ui.style = Look.style(out.ui.style); out.ui.theme = Look.theme(out.ui.theme); out.ui.accent = Look.accent(out.ui.accent); out.ui.themeAccent = Look.themeAccent(out.ui.themeAccent); out.ui.backdrop = Look.backdrop(out.ui.backdrop); out.ui.logo = Look.logo(out.ui.logo); out.ui.brand = Look.brand(out.ui.brand); }
  if (s.ui && s.ui.setupSkipped && s.ui.setupDone === undefined) out.ui.setupDone = true;
  if ((s.rev || 0) < 7) { // Clipboard instant by default
    out.clipboard.mode = 'instant';
    out.rev = 7;
  }
  // Camera is never turned on by an upgrade: once, off unless this Mac's camera is shared.
  if ((s.rev || 0) < 8) {
    if (!out.camera.share) out.camera.on = false;
    out.rev = 8;
  }
  // Move windows: Right Command, not Right Control (most Mac keyboards have no Right Control).
  if ((s.rev || 0) < 9) {
    if (out.apps.moveKey === 'ControlRight') out.apps.moveKey = 'MetaRight';
    out.rev = 9;
  }
  return out;
}

function saveSettings(s) {
  write('settings.json', s);
}

module.exports = { init, filePath, read, write, loadSettings, saveSettings, profilePath };
