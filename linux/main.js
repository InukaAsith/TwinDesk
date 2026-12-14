// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Main process (Linux): lifecycle, windows, tray, IPC and the state pushed to the
// main window. Follows windows/main.js: L0–L2 discovery, pairing, clipboard, the other screen in a
// window; L3 mouse and keyboard (kvm.js + linux-helper); L4 the host role (server, pairing
// responder, peer.js with P.swapRole: Linux ↔ Linux, Linux ↔ PC); L5 this screen and sound on the
// other computer, files, notifications, wake; L6 Wayland (portal screen capture; input through the
// helper's uinput backend); L7 packages (package.json "build"); L8 the shared folder (Samba + GVFS),
// copy/paste of files with shortcuts, file drags across the edge, the file managers' Send to, and
// Extend (a virtual monitor from Mutter on Wayland, a spare output on X11).
// Launch: the compiled code of every module after this one is kept on disk (Node's compile cache).
try {
  const m = require('module');
  if (typeof m.enableCompileCache === 'function') m.enableCompileCache();
} catch {}
const Mods = require('../shared/modules.js'); // General › Modules: the ones off at start aren't loaded
const FolderMenu = require('../shared/foldermenu.js'); // the file manager's Share this folder
let ownSound = null; // This device's extra speakers (shared/own-sound.js)
let modulesAtStart = [];
const Engines = require('../shared/engines.js'); // General › Advanced › Engines in use
const { lanType } = require('../shared/lantype.js'); // Wi-Fi or Ethernet for Overview (#140)
const { app, BrowserWindow, Tray, Menu, nativeImage, nativeTheme, Notification } = require('electron');
const { Updates } = require('../shared/updates.js');
const { aboutInfo } = require('../shared/about.js');
const { spawn } = require('child_process');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const P = require('../shared/protocol.js');
const Hooks = require('../shared/app-hooks.js'); // what plugins and this app give each other
// The Files plugin's switch (shared/plugins/files): the file engines read their switches off until it runs.
const FilesGate = require('../shared/files-gate.js');
FilesGate.set(false);
// The Phone screen plugin's switch (shared/plugins/phone-screen): no phone's screen window until it runs.
const PhoneScreenGate = require('../shared/phone-screen-gate.js');
PhoneScreenGate.set(false);
// The Share screen and Receive screen plugins' switches (shared/plugins/share-screen, receive-screen): off until they run.
const ScreenGate = require('../shared/screen-gate.js');
ScreenGate.set('share', false);
ScreenGate.set('receive', false);
// The Proximity lock plugin's switch (shared/plugins/proximity-lock): nothing watched or locked until it runs.
const ProximityGate = require('../shared/proximity-gate.js');
ProximityGate.set(false);
// The Login & admin plugin's switch (shared/plugins/full-kvm): the Full KVM service is used only while it runs.
const FullKvmGate = require('../shared/fullkvm-gate.js');
FullKvmGate.set(false);
const { receivedDir } = require('../shared/received.js'); // General › Received files
const CL = require('../shared/cursorlock.js');
const trayMenu = require('../shared/traymenu.js');
const I18n = require('../shared/i18n.js');
let i18n = I18n.create('en');
const t = (...args) => i18n.t(...args);
const store = require('./store');
const { Discovery, interfaces, isIPv4, defaultIface, rankAddresses, ifaceChoices } = require('./discovery');
const Link = require('./link');
const Peer = require('./peer');
const { Server } = require('./server');
const { installProximityLock } = require('../shared/proximity-lock-desktop.js');
const { Pairing: HostPairing } = require('./hostpair');
const identity = require('./identity');
const Screen = require('./screen');
const Clip = require('./clip');
const Helper = require('./helper');
const Kvm = require('./kvm');
const Hud = require('./hud');
const Sound = require('./sound');
const FileDrop = require('./filedrop');
const FileRecv = require('./filerecv');
const DragRecv = require('./dragrecv');
const FileClip = require('./fclip');
const Smb = require('./smb');
const SendTo = require('./sendto');
const Vdd = require('./vdd');
const PcScreen = require('./pcscreen');
const Sender = require('./sender');
const Notifs = require('./notifs');
const { DevCtl } = require('../shared/devctl.js');
const { DevLocal } = require('../shared/devlocal.js');
const { startAdbQr } = require('../shared/adbqr.js');
const theme = require('./theme');
const Look = require('../shared/look.js');
const Apps = require('./apps');
const PcApps = require('./pcapps');
const PeerApps = require('./peerapps');
const desktopApps = require('./desktopapps');
const loopback = require('./loopback');
loopback.usePids(() => require('electron').app.getAppMetrics().map((m) => m.pid)); // TwinDesk's own streams stay out of what Send sound captures
const autostart = require('./autostart');
const { PairSync } = require('./pairsync');
const { PhoneLink } = require('./phone-link');
const { Wired } = require('./wired');
const { Phone } = require('./phone');
const { PhoneBridge } = require('./phone-bridge');
const { PhoneViews } = require('./phoneview');
const setupIpc = require('./ipc');
const { HistoryKeeper } = require('../shared/histkeeper.js');
const system = require('./system');
const { LiveProgress } = require('./liveprogress');
const { BleHost, BleGuest, BlePhones } = require('../shared/blepipe.js');
const { blePolicy, wifiQuiet } = require('../shared/blepolicy.js');
const { NetLink } = require('../shared/netlink.js');
const { Wifi } = require('./wifi');
const { normalize, apply: applySettings } = require('./settings');

app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');
// Every sent video frame says "show me now" (RTP playout delay 0/0); FlexFEC repairs
// lost packets without a resend round trip. Same trials as the Mac and the PC.
app.commandLine.appendSwitch('force-fieldtrials', 'WebRTC-ForceSendPlayoutDelay/min_ms:0,max_ms:0/WebRTC-FlexFEC-03/Enabled/WebRTC-FlexFEC-03-Advertised/Enabled/');
// Wayland (L6): screen capture through the desktop portal and PipeWire: WebRTCPipeWireCapturer, in the
// enable-features switch below (with the screen codec's).
// Renamed MacShare → TwinDesk: settings, pairing and keys stay in the folder they've always been
// in (Electron would follow the new product name). A dev copy's --user-data-dir still wins.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'MacShare'));
require('../shared/applog.js').start(app); // console.* and crashes into the log folder, both apps
require('../shared/watchdog.js').start(app); // a main thread stuck for good (a hung GPU process): logged, started again
// Screen share codec (shared/screencodec.js): H.265 available in WebRTC, so the
// Encoder setting works on the next share. One enable-features switch for the app: Chromium keeps only the last one.
{
  const codec = require('../shared/screencodec.js');
  const on = codec.features(['WebRTCPipeWireCapturer']);
  if (on) app.commandLine.appendSwitch('enable-features', on);
}
require('../shared/gpufallback.js').start(app); // a Wayland GPU crash loop: start again through XWayland
// Multi-device switched on (multi.js, docs/multi-device.md): mesh/main.js runs instead of everything below.
if (require('./multi').on()) return void require('./mesh/main.js');
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  Menu.setApplicationMenu(null); // its accelerators would steal keys meant for the other computer
  // Starting TwinDesk again shows the window (no tray on some desktops); a Mac app's launcher starts
  // "twindesk --mac-app=<id>": open that app instead; the file managers' Send to, --send-files.
  app.on('second-instance', (_e, argv) => {
    if (openPhoneLink(argv)) return;
    if (sendTo && sendTo.handle(argv)) return;
    if (shareFolderArg(argv)) return; // the file manager's Share this folder
    if (!openMacAppArg(argv)) showMain();
  });
  app.whenReady().then(start);
}

let mainWin = null;
let tray = null;
let hud = null;
let about = null; // shared/about.js, read once for the About page
let quitting = false;
let discovery = null;
let link = null;
let iosNet = null; // shared/iosnet.js: iPhones on a USB cable
let settings = null;
let device = null;
let drive = null; // File Sharing › TwinDesk Drive (shared/drive-host.js), only once it's on
let folders = null; // File Sharing › Shared folders and the Share folder sheet (shared/folders-host.js)
let plugins = null; // Plugins (shared/plugin-host.js, docs/plugins.md)
let screen = null;
let clip = null;
let wlClipboardMissing = false;
let historyKeeper = null; // Clipboard and Notifications › History: kept encrypted when asked (shared/histkeeper.js)
let phoneRemote = null; // the phone's Remote page: touchpad, keyboard and gamepad here (shared/phone-remote.js)
let vcam = null; // Camera: the running camera's picture, to the tab and the virtual camera (shared/vcam.js, vcam.js)
let helper = null;
let kvm = null;
let sound = null;
let remotePlugin = false; // the Remote plugin runs (shared/plugins/remote): off, Remote is as if its switch were off
let appsPlugin = false; // the Apps plugin runs (shared/plugins/apps): off, its engines read their switches off
// The settings as the Apps engines read them: while the plugin is off, letting another open this computer's apps,
// Move windows and Open its apps here read off (shared/feature-off.js gatedSettings; the settings kept).
const appsSettings = require('../shared/feature-off.js').gatedSettings(() => settings, () => !appsPlugin, { pcApps: { allow: false, moveWindows: false }, macApps: { on: false } });
let cameraPlugin = false; // the Camera plugin runs (shared/plugins/camera): off, Camera is as if its switch were off
let mic = null; // Audio › Microphone (shared/mic.js), loaded only while one of its switches is on
let fileDrop = null;
let localApi = null; // General › Local API (shared/localapi.js), made with fileDrop
let fileShelf = null; // File Shelf: its windows (shared/file-shelf.js FileShelves), made when first opened
let taskAlerts = null; // Local API › task alerts (shared/task-alerts.js); its server attaches when it is up
let fileRecv = null;
let fileClip = null;
let smb = null;
let sendTo = null;
let vdd = null;
let pcScreen = null;
let notifs = null;
let pcNowRef = null; // what plays here (shared/pcnow.js), for Calls › Pause what plays here
let devctl = null; // Overview's controls of the other device, and this computer's for it (shared/devctl.js)
let chats = null; // Messages' chat apps from a phone, kept per phone (shared/chats.js)
let updates = null;
let updateNote = null; // the update notification, kept so it isn't collected before a click
let pairSync = null;
let phoneServer = null; // the phones' session (PhoneLink), for features loaded later
let apps = null;
let pcApps = null;
let peerApps = null;
let pendingMacApp = null; // {id, until}: opened once the Mac connects (2 min)
let wired = null; // wired.js, with the phone
let hostServer = null; // server.js, once the certificate exists
let proximityLock = null;
let phone = null; // A phone as the peer: phone.js (its .bridge: phone-bridge.js)
let phoneViews = null; // its screen and apps in windows here (phoneview.js)
let driveMaker = null; // Mount's drive on this computer's phone (phonedrive.js), made by the Mount plugin
let bleHost = null; // Bluetooth, for devices not on this network: we host (blepipe.js, the helper's ble.c)
let bleGuest = null; // … we connect to a host
let blePhones = null; // phones that advertise: we connect to them
let bleOff = false; // General's Turn off Bluetooth on Wi-Fi connections, in effect (bleQuiet)
const bleQuiet = wifiQuiet();
let net = null; // Wi-Fi for a session through Bluetooth (netlink.js)
let wifi = null; // this computer's Wi-Fi for it: hosting, joining (wifi.js, NetworkManager)
let pendingView = null; // a phone window waiting for wireless debugging (phoneViews.onNoAdb)
let lastMode = 'home';
let web = null; // TwinDesk Web (shared/web/webwire.js): browsers and iPhones as devices of their own
let fw = { checking: true, ok: null, message: 'Checking…' };
const session = system.session();
// Started at login (tray only), or by a Mac app's launcher (that app only).
const startHidden = process.argv.includes('--hidden') || process.argv.some((a) => a.startsWith('--mac-app='));
let lastPairPhase = null;

function loadDevice() {
  let d = store.read('device.json', null);
  if (!d || typeof d.id !== 'string') {
    d = { id: crypto.randomUUID() };
    store.write('device.json', d);
  }
  return { id: d.id, name: os.hostname() };
}

function start() {
  theme.start();
  autostart.refresh(); // an older entry gets the output redirect (#162)
  device = loadDevice();
  settings = normalize(store.read('settings.json', {}));
  modulesAtStart = settings.modules.off; // fixed for this run: the window's scripts are
  require('../shared/inputlane.js').setLaneProtocol(settings.app.inputProtocol); // General › Advanced, before any lane binds
  // Quiet links (#143): an idle session stops pinging every second; General › Advanced › Keep pinging.
  require('../shared/quiet.js').use(() => !!(settings && settings.app && settings.app.keepPinging === true));
  require('../shared/tailnet.js').use(() => !(settings && settings.net && settings.net.tailscale === false)); // General › Tailscale (#161)
  theme.setPref(settings.ui.theme);
  i18n = I18n.create(I18n.resolveLanguage(settings.ui.language, app.getLocale()));

  discovery = new Discovery({ ...device, rc: true }); // a paired Android may come back by itself after a long drop (#266)
  discovery.on('change', pushState);
  // Asleep: the session we host ends and dark wakes refuse it; awake, the device that was connected is invited back.
  require('../shared/sleepwake.js').sleepWake({ powerMonitor: require('electron').powerMonitor, server: () => hostServer, discovery: () => discovery });
  discovery.on('invite', (d) => {
    // Connect on this computer in our host's list: back to it, taking the session over.
    // A phone connected here (or about to come back) goes first, as with Take over here: it would
    // keep us from connecting.
    if (guest.pairing && d && d.id === guest.pairing.macId) {
      discovery.clearInvite(d.id);
      const busy = !!(hostServer && (hostServer.current || hostServer.phoneHolds()));
      if (busy) hostServer.release();
      return void setTimeout(() => link.connect(true), busy ? 800 : 0);
    }
    pushState();
    showMain();
  }); // another computer wants to connect: Pair is focused
  discovery.start();

  // link = the peer layer (peer.js): guest of a Mac or another computer, or host of a PC/Linux.
  const guest = new Link({
    device,
    blocked: () => link.hosting || !!(hostServer && hostServer.phoneHolds()), // a phone keeps it while it may come back
    store: {
      load: () => {
        const p = store.read('pairing.json', null);
        return p && p.macId && p.token && p.fp && p.address ? p : null;
      },
      save: (p) => store.write('pairing.json', p),
      clear: () => store.remove('pairing.json'),
    },
    resolveAddress: (macId) => discovery.get(macId),
  });
  link = new Peer(guest);
  link.setPlain(settings.files.plain === true); // Files › Encrypt file transfers
  if (FilesGate.on && (settings.drive.on || (settings.drive.folders || []).length)) loadDrive(); // Drive, or shared folders (the Files plugin's)
  require('../shared/drive-wake.js').driveWake((t, fn) => link.on(t, fn), () => drive, () => (FilesGate.on ? loadDrive() : null)); // a computer's shared folder offered here (while Files runs)
  // Plugins (docs/plugins.md): the features people add, each one with only what it asked for.
  plugins = require('../shared/plugin-host.js').start({ system: 'linux', push: pushState, helper: () => helper, busy: () => (kvm && kvm.mode && kvm.mode !== 'home' ? 'Mouse and keyboard sharing is in use on this computer: not now' : ''), legacy: () => settings, settingsChange: (section, partial) => { if (partial && !applySettings(settings, section, partial)) return false; saveSettings(); pushState(); return true; }, language: () => i18n.locale, t, id: () => device.id, name: () => device.name, address: () => ownAddresses()[0], link }, () => mainWin); // Keep the display awake, Lock together and Wake-on-LAN: the Power plugin (shared/plugins/power)
  // Phone unlock (shared/plugins/phone-unlock): settings.fullkvm.phonePlugin says whether it runs, for the unlock host
  // here (fullkvm/manager.js) and the login screen's, which reads a copy of these settings (shared/fullkvm/headless.js):
  // phones unlock only while it does. Set now from whether it will run, then each time it turns on or off.
  const phoneUnlockRuns = (on) => {
    const f = settings.fullkvm || (settings.fullkvm = {});
    if (f.phonePlugin === !!on) return;
    f.phonePlugin = !!on;
    saveSettings();
    if (require('../shared/edition.js').fullKvm()) require('./fullkvm/manager.js').unlockChanged(); // the phones hear it
  };
  { const pu = plugins.plugins.get('phone-unlock'); phoneUnlockRuns(!!(pu && pu.fit.ok && plugins.wanted(pu))); }
  Hooks.serve('phoneUnlock', { running: phoneUnlockRuns });
  // The virtual controller driver, for the plugins (Controller sharing: a controller shared to this computer plays here).
  Hooks.serve('gamepad', { loadPad: () => require('./gamepad') });
  // Shared folders (shared/folders-host.js): the File Sharing card, and the sheet the file manager's Share folder opens.
  folders = require('../shared/folders-host.js').foldersHost({
    settings: () => settings, save: saveSettings, push: pushState, getDrive: () => drive, folders: () => folders, loadDrive,
    devices: () => (() => { const v = peerView(); return v && v.id ? [{ id: v.id, name: v.name, os: v.os }] : []; })(),
    pick: async () => { const r = await require('electron').dialog.showOpenDialog(mainWin, { properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? '' : r.filePaths[0] || ''; },
    show: () => goTab('files'),
    open: (f) => require('electron').shell.openPath(f),
  });
  // The files engine (shared/fx2.js) stays up while another TwinDesk computer is on the network: a
  // session with it then starts without waiting for it. Alone, it isn't running at all.
  const fx2Nearby = () => { if (link.fx2) link.fx2.need('nearby', discovery.found.size > 0); };
  discovery.on('change', fx2Nearby);
  fx2Nearby();
  startHost(guest);
  link.onState(() => {
    discovery.wantProbes = link.snapshot().link.state !== 'connected'; // probe every 10 s only while not connected
    pushState();
  });
  clip = new Clip(link, () => settings.clipboard, pushState, { popup: (kind, text) => hud && hud.show(kind, text), peerName });
  clip.switchedOff = true; // until the Clipboard plugin turns it on (Hooks 'clipboard')
  wlClipboardMissing = require('./wlclip').missing(); // other apps' copies unseen here (#97)
  if (wlClipboardMissing) console.log('[clip] Wayland without wl-clipboard (wl-paste, wl-copy): copies made in other apps aren’t seen here, so they aren’t sent');
  devctl = new DevCtl({
    watching: () => !!(mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && !mainWin.isMinimized()), // Overview may show the other side's controls (shared/devctl.js Looking)
    link, local: new DevLocal(), version: app.getVersion(), peerName, adb: () => {
    const br = phone && phone.bridge;
    return br && br.state === 'ready' && br.serial ? { adb: br.adb, serial: br.serial } : null;
  } });
  devctl.on('change', pushState);
  app.on('browser-window-focus', () => devctl && devctl.look()); // back on screen: a fresh state of the other side now
  // TwinDesk iPhone is a plugin (shared/plugins/iossign): what it asks for, served once (shared/app-hooks.js).
  require('../shared/app-hooks.js').serve('iphones', {
    link,
    near: { list: () => (bleHost ? bleHost.list() : []), invite: (devId) => bleHost && bleHost.invite(devId) }, // iPhones linked over Bluetooth
    usbSerials: () => (iosNet ? iosNet.view.devices.filter((x) => x.app).map((x) => x.serial) : []),
  });
  // The other side runs an older TwinDesk (shared/appinfo.js): say so once.
  devctl.on('outdated', (o) => {
    const { FEATURES } = require('../shared/appinfo.js');
    const title = o.version ? t('{name} has an older TwinDesk ({version})', { name: o.name || t('The other device'), version: o.version })
      : t('{name} has an older TwinDesk', { name: o.name || t('The other device') });
    const body = o.missing.length ? t('Update it there for: {features}', { features: o.missing.map((k) => t(FEATURES[k])).join(', ') })
      : t('Update it there: some features need the same version on both');
    try { new Notification({ title, body }).show(); } catch {}
  });
  const { Chats } = require('../shared/chats.js');
  chats = new Chats({ link, dir: app.getPath('userData'), want: () => settings.ui.chats === true, onChange: pushState });
  loadCamera(); // only while it's on
  // The link, for the plugins (Camera sharing: a computer's camera, or an iPhone's; an Android phone's is phoneview.js).
  Hooks.serve('camera', {
    on: () => cameraOn(),
    running: cameraRunning, // the Camera plugin on or off
    peerName,
    link: {
      on: (t, fn) => link.on(t, fn), send: (m) => link.send(m), closed: (fn) => link.on('closed', fn),
      connected: () => link.status.state === 'connected' && !(link.current && link.current.os === P.OS.ANDROID),
      ble: () => !!(link.current && link.current.transport === 'ble'),
    },
  });
  screen = new Screen({
    link,
    clip,
    inputAllowed: () => !kvm || kvm.mode === 'home', // no Monitor 2 input while driving or driven
    settings,
    saveSettings,
    onChange: pushState,
    isQuitting: () => quitting,
  });
  fileDrop = new FileDrop({ link, settings, outboxFile: path.join(app.getPath('userData'), 'outbox.json'), peer: () => { const v = link.snapshot().session; return v ? { id: v.id || v.name || '', name: v.name || '' } : null; }, onProgress: (v) => { screen.sendDropProgress(fillAll(v)); pushState(); } });
  {
    const { LocalApi } = require('../shared/localapi.js');
    if (!taskAlerts) taskAlerts = new (require('../shared/task-alerts.js').TaskAlerts)();
    localApi = new LocalApi({ dir: app.getPath('userData'), actions: {
      get plugins() { return plugins; }, // /v1/plugins (shared/plugin-host.js)
      status: () => ({ connected: link.snapshot().link.state === 'connected', device: link.snapshot().link.state === 'connected' ? peerName() : '' }),
      send: (paths) => fileDrop.send(paths),
      clipboard: (text) => require('electron').clipboard.writeText(text),
      taskAlerts, // terminal task alerts to the phones (shared/task-alerts.js, bin/twindesk-notify)
      // The pair's switches, sound and microphone, where the keyboard and mouse are: through the
      // settings as the window changes them (pair sync then tells the other computer).
      control: require('../shared/mesh-control-api.js').createPairControlApi({
        features: require('./pairsync').FEATURES, settings: () => settings, kvm: () => kvm,
        setSwitch: (f, dir, on) => { const p = require('./pairsync').FEATURES[f][dir]; ipc.set(p[0], { [p[1]]: on }); },
        setAudio: (partial) => ipc.set('audio', partial),
        running: (pid) => !plugins || plugins.running(pid), // a switch whose plugin is off: shown so, not changed
      }),
    } });
    if (settings.app.localApi) applyLocalApi();
  }
  screen.fileDrop = fileDrop;
  sound = new Sound({ link, settings, save: saveSettings, onChange: pushState }); // save: the mixer's routes (shared/sound-route.js)
  sound.switchedOff = true; // until the Audio plugin turns it on (Hooks 'audio')
  // This computer's sound on more of its own speakers (Audio › This device › Choose devices), from loopback.js's
  // source, which TwinDesk's own streams never reach: nothing played here is heard again.
  ownSound = new (require('../shared/own-sound.js').OwnSound)({ settings: () => settings, save: saveSettings, onChange: pushState, capture: { source: require('./loopback').LABEL, acquire: () => require('./loopback').acquire().then(() => true, () => false), release: () => require('./loopback').release() }, dir: __dirname, unsupported: 'PulseAudio or PipeWire couldn’t give TwinDesk this computer’s sound without its own, so nothing plays on more speakers' });
  ownSound.switchedOff = true; // until the Audio plugin turns it on (Hooks 'audio')
  ownSound.apply();
  loadMic();
  smb = new Smb({ link, settings, save: saveSettings, onChange: pushState });
  // The session, for the plugins (Terminal: a shell there from here, and here from there).
  Hooks.serve('terminal', {
    link,
  });
  // The helper: X11 (XInput2 + XTest), or on Wayland its uinput backend when /dev/uinput is ours.
  helper = new Helper(() => system.inputBlocker(session));
  if (require('../shared/edition.js').fullKvm()) require('./fullkvm/manager.js').attach({ helper, link, name: () => device.name, settings: () => settings, save: saveSettings }); // the Full KVM build: its tab and service (docs/full-kvm.md)
  fileRecv = new FileRecv({ link, helper, settings, onChange: pushState });
  hud = new Hud(() => settings);
  const dragRecv = new DragRecv({ link, helper, settings, isDriven: () => kvm && kvm.mode === 'driven', popup: (kind, text) => hud.show(kind, text), onChange: pushState });
  kvm = new Kvm({ link, helper, clip, fileDrop, fileRecv, dragRecv, settings, save: saveSettings, onChange: onKvmChange });
  kvm.laneReady.then(laneGo);
  require('../shared/applog.js').linkStats(() => kvm.linkSample()); // the link's line in the log every 30 s
  // Popups: a {key, vars} is translated in the popup (hud-renderer.js) with the device names added;
  // English text with {me}/{name} (from modules not translated yet) gets the names filled in here.
  const hudShow = hud.show.bind(hud);
  const named = (v) => (v && typeof v === 'object' ? { ...v, vars: { me: (device && device.name) || t('This computer'), name: peerName(), Name: peerName(), ...(v.vars || {}) } } : fillNames(v || ''));
  hud.show = (kind, text, sub) => hudShow(kind, named(text), named(sub || '')); // device names in popups
  // Cursor sharing switched on/off (hotkey double-tap, tray, the Cursor tab or the other side): the big card.
  // ble: Over Bluetooth was switched (kvm.setShared through Bluetooth).
  kvm.onLinked = (on, here, ble) => {
    const name = link.snapshot().link.state === 'connected' ? peerName() : '';
    const key = t(P.hotkeyName(settings.keys.hotkey, 'win').replace('Windows key', 'Super'));
    const sub = !here && name ? { key: on ? 'Turned on on {name}' : 'Turned off on {name}', vars: { name } }
      : on ? { key: name ? 'With {name}. Double-tap {key} to turn it off' : 'Double-tap {key} to turn it off', vars: { name, key } }
        : { key: ble ? 'It comes back on Wi-Fi. Double-tap {key} to turn it on' : 'Double-tap {key} to turn it on', vars: { key } };
    hud.show(on ? 'linkOn' : 'linkOff', { key: on ? 'Cursor sharing on' : ble ? 'Cursor sharing off over Bluetooth' : 'Cursor sharing off' }, sub);
  };
  kvm.onWhere = (mode) => { // the switching popup
    const name = peerName();
    if (mode === 'driving') hud.show('away', { key: kvm.keyboardOnly ? 'Typing on {name}' : 'Using {name}', vars: { name } });
    else if (mode === 'driven') hud.show('driven', { key: '{name} is using {me}', vars: { name, me: device.name } });
    else hud.show('home', { key: 'Back on {me}', vars: { me: device.name } });
    if (phoneRemote) phoneRemote.refresh(); // the phone's Remote is taken only with the mouse at home
  };
  // Cursor lock: the popup goes where the pointer is (the other computer shows its own while we drive it).
  kvm.onLock = (on, mode) => {
    if (mode === 'driving' && !(kvm.local && kvm.local.drives())) return;
    const where = mode === 'driving' ? peerName() : device.name;
    hud.show('lock', { key: on ? 'Cursor locked on {name}' : 'Cursor unlocked', vars: { name: where } });
  };
  // Send files and drops show progress in the popup, like the PC.
  const pct = (n, total) => Math.min(99, Math.floor((n / total) * 100));
  let lastPopup = 0;
  const progressPopup = (kind, text, done) => {
    const now = Date.now();
    if (!done && now - lastPopup < 250) return;
    lastPopup = now;
    hud.show(kind, text);
  };
  // …and in a notification with a live progress bar (liveprogress.js), one each way.
  const live = new LiveProgress(path.join(__dirname, 'assets', 'icon.png'));
  fileRecv.onBatchProgress = (b) => {
    if (Date.now() - b.at < 400) return; // small batches: only the "Pasted" / "Received" popup
    const part = b.total ? pct(b.got, b.total) : pct(b.done, b.count);
    const key = b.kind === 'paste'
      ? b.count === 1 ? 'Pasting {count} file from {name}' : 'Pasting {count} files from {name}'
      : b.count === 1 ? 'Receiving {count} file from {name}' : 'Receiving {count} files from {name}';
    const vars = { count: b.count, name: peerName(), percent: part };
    progressPopup('driven', { key: key + ' · {percent} %', vars });
    live.progress('recv', t(key, vars), t('From {name}', { name: peerName() }), part);
  };
  fileDrop.onBatchProgress = (b) => {
    if (!(b.bytes > 5 * 1024 * 1024)) return;
    const file = b.itemCount > 1 ? { key: '{count} items', vars: { count: b.itemCount } } : b.name;
    const label = b.itemCount > 1 ? t('{count} items', { count: b.itemCount }) : b.name;
    if (b.done) {
      live.done('send', b.ok ? t('Sent {file}', { file: label }) : t('Not everything arrived'), t('On {name}', { name: peerName() }));
      return progressPopup('away', { key: b.ok ? 'Sent {file} to {name}' : 'Not everything arrived on {name}', vars: { file, name: peerName() } }, true);
    }
    progressPopup('away', { key: 'Sending {file} to {name} · {percent} %', vars: { file, name: peerName(), percent: pct(b.sent, b.bytes) } });
    live.progress('send', t('Sending {file}', { file: label }), t('To {name}', { name: peerName() }), pct(b.sent, b.bytes));
  };
  link.on('closed', () => {
    live.done('recv', t('Files stopped'), t('{name} disconnected', { name: peerName() }));
    live.done('send', t('Files stopped'), t('{name} disconnected', { name: peerName() }));
  });
  fileRecv.onBatch = (b) => {
    live.done('recv', b.files ? t(b.files === 1 ? 'Received {count} file' : 'Received {count} files', { count: b.files }) : t('Nothing arrived'), t('From {name}', { name: peerName() }));
    if (b.kind === 'send' && phonePhoto && phonePhoto.arrived(b.placed)) return; // photo: copied; scan: the PDF stays in received files
    if (Hooks.call('fileReceived', b)) return; // a plugin took it (ReZume's document: it opens)
    if (b.kind === 'paste') fileClip.pasted(b);
    else if (b.files) hud.show('driven', { key: b.files === 1 ? 'Received {count} file from {name}' : 'Received {count} files from {name}', vars: { count: b.files, name: peerName() } });
  };
  // Copy/paste files with shortcuts (the helper watches the keys), the file managers' Send to.
  fileClip = new FileClip({ link, helper, fileDrop, fileRecv, settings, peerName, popup: (kind, text) => hud.show(kind, text), onChange: pushState });
  kvm.fileClip = fileClip; // our copy/paste shortcut while driving → fclip.key
  fileClip.kvm = kvm; // …also when the keyboard isn't shared
  sendTo = new SendTo({ link, fileDrop, peerName: () => (peerView() || {}).name || '', popup: (kind, text, sub) => hud.show(kind, text, sub) });
  notifs = new Notifs({ link, helper, settings, save: saveSettings, peerName, onChange: pushState });
  notifs.switchedOff = true; // until the Notifications plugin turns it on (Hooks 'notifs')
  historyKeeper = new HistoryKeeper({ dir: app.getPath('userData'), clip, notifs, changed: pushState });
  const sender = new Sender(link);
  sender.on('stats', (_, s) => { screenStats = { codec: s.codec, encoder: s.encoder, at: Date.now() }; }); // Engines in use
  sender.codec = () => settings.pcScreen.codec; // Share screen › Encoder
  vdd = new Vdd({ onChange: pushState });
  pcScreen = new PcScreen({ link, helper, sender, vdd, settings, popup: (kind, text) => hud.show(kind, text), inputAllowed: () => kvm.mode === 'home', onChange: pushState , needDriver: () => goTab('pc-mac') });
  vdd.check(); // Extend: can this desktop add a virtual monitor? (and one left on by a crash goes)
  apps = new Apps({ link, allowed: () => appsSettings.macApps.on, getLanguage: () => i18n.locale, getMonitor: () => screen.win, popup: (kind, text) => hud.show(kind, text), peerName, onChange: pushState, onWatch: () => screen.policy() });
  screen.apps = apps;
  pcApps = new PcApps({ link, helper, sender, settings: appsSettings, inputAllowed: () => kvm.mode === 'home', onChange: pushState });
  peerApps = new PeerApps({ link, settings: appsSettings, popup: (kind, text) => hud.show(kind, text), peerName, onChange: pushState });
  // Apps › Move windows: a window grabbed with the move key crossed with the pointer. A
  // copy of the other computer's window goes home there (peerapps.js); one of this PC's goes over (pcapps.js).
  kvm.onMoveWindow = (m) => {
    const wid = Number(m.moving);
    if (!wid || peerApps.returnWindow(wid)) return;
    if (appsSettings.pcApps.moveWindows) pcApps.moveOut(wid, m.fromX !== undefined ? { x: Number(m.fromX), y: Number(m.fromY) } : undefined);
  };
  helper.on('exit', pushState);
  helper.on('ready', () => { sendScreens(); pushState(); });
  const { screen: displays } = require('electron');
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) displays.on(ev, sendScreens);
  setupNet(guest);
  helper.start();
  // New releases on GitHub: a notification once per version, the tray item and About › Updates.
  updates = new Updates({
    current: app.getVersion(), platform: 'linux', prefer: process.env.APPIMAGE || !app.isPackaged ? 'appimage' : 'deb', getSettings: () => settings, getLanguage: () => i18n.locale, save: saveSettings, onChange: pushState,
    onShowModal: showUpdateWindow,
    isBusy: () => !!(link && link.current), // Install automatically waits for no session
    notify: (title, body, onClick) => {
      if (!Notification.isSupported()) return;
      updateNote = new Notification({ title, body });
      updateNote.on('click', onClick);
      updateNote.show();
    },
  });
  updates.start();
  // TwinDesk Web (the TwinDesk Web plugin, shared/plugins/web): made with this computer's pieces (web.js) when the
  // plugin turns on, shut down when it turns off. The Deck plugin (shared/plugins/deck) joins its Deck bus (deck).
  Hooks.serve('web', {
    make: () => {
      if (!web) web = require('./web').setupWeb({ deck: (bus) => { deckWebBus = bus; Hooks.emit('deckWeb', bus); }, settings: () => settings, save: saveSettings, pushState, t, device: () => device, helper, smb, notifs, fileClip, vdd, pcScreen,
        kvm: () => kvm, devctl: () => devctl, loadVcam });
      return web;
    },
    stop: () => {
      if (web) web.shutdown();
      web = null;
      deckWebBus = null;
      pushState();
    },
  });
  const ipc = setupIpc({
    ownSound: () => ownSound, // This device's extra speakers
    showFileShelf, // File Shelf (shared/file-shelf.js)
    takePhoto: () => !!phonePhoto && phonePhoto.take(),
    scanDocument: () => !!phonePhoto && phonePhoto.scan(),
    loadDrive,
    getDrive: () => drive, folders: () => folders,
    history: (r) => historyKeeper && historyKeeper.act(r),
    get fileRecv() { return fileRecv; },
    clearFiles: () => { fileDrop.last = null; if (fileDrop && fileDrop.sent) fileDrop.sent.length = 0; if (fileRecv) { fileRecv.last = null; if (fileRecv.clearRecent) fileRecv.clearRecent(); } if (kvm && kvm.dragRecv) kvm.dragRecv.last = null; pushState(); }, // Files › Recent › Clear: only the list
    devctl: () => devctl, chats: () => chats, qrPair: qrPairView, adbQr: adbQrDo, link, discovery, screen, clip, kvm, fileDrop, smb, fileClip, vdd, sound, pcScreen, notifs, apps, pcApps, peerApps, updates, settings, save: saveSettings, push: pushState, buildState,
    get phone() { return phone; }, get phoneViews() { return phoneViews; }, get vcam() { return vcam; }, get phoneRemote() { return phoneRemote; }, loadRemote, setCamera, loadMic, connectPhoneDev, cancelPhoneInvite, hub: loadHub,
    get proximityLock() { return proximityLock; },
    get net() { return net; }, get wifi() { return wifi; }, applyNet, joinHotspot, openBluetoothSettings,
    checkFirewall, fixFirewall, fixInput, leaveInputGroup, removeInput, setStartup, onApp: () => { updateTray(buildState()); applyLocalApi(); }, onLanguage: changeLanguage, onLook: () => theme.setPref(settings.ui.theme) });
  pairSync = new PairSync({ link, settings, save: saveSettings, set: ipc.set }); // Two-way switches per pair
  nativeTheme.on('updated', pushState);
  // ReZume and other plugins (shared/plugins/rezume): what only this app has, served once (shared/app-hooks.js).
  Hooks.serve('hud', { show: (kind, o) => hud && hud.show(kind, o), window: () => { if (!quitting) showMain(); } }); // window(): a battery alert's click (Notifications)
  // The Notifications plugin (shared/plugins/notifications) switches notification sync on and off (notifs.js setOff).
  Hooks.serve('notifs', { on: (v) => notifs.setOff(!v) });
  // The Clipboard plugin (shared/plugins/clipboard) switches clipboard sync on and off (shared/feature-off.js).
  Hooks.serve('clipboard', { on: (v) => clip.setOff(!v) });
  // The Audio plugin (shared/plugins/audio) switches sound both ways, the microphone and this device's extra speakers.
  // The Remote plugin (shared/plugins/remote): Remote as if its switch were off while it's off (its setting kept;
  // Keyboard's voice typing goes on).
  Hooks.serve('remote', {
    running: (on) => {
      remotePlugin = !!on;
      const r = loadRemote();
      if (r) r.pluginChanged();
      pushState();
    },
  });
  // The Apps plugin (shared/plugins/apps): its engines' switches read off while it's off (appsSettings).
  // The Files plugin (shared/plugins/files): its engines read their switches off while it's off (shared/files-gate.js).
  // Their policies go again (drags, the shared folder); what waited to be sent goes once it's on; Drive pauses.
  Hooks.serve('files', {
    running: (on) => {
      if (!FilesGate.set(on)) return;
      kvm.applyConfig();
      fileClip.apply();
      smb.applyFiles();
      if (on) fileDrop.outbox.connected();
      if (!on && drive) drive.stop();
      else if (on && drive) drive.resume();
      else if (on && (settings.drive.on || (settings.drive.folders || []).length)) loadDrive();
      applyShelfWatch();
      pushState();
    },
  });
  // The Phone screen plugin (shared/plugins/phone-screen): screen windows only while it runs (shared/phone-screen-gate.js);
  // apps, the camera and the phone's sound keep theirs.
  Hooks.serve('phoneScreen', {
    running: (on) => {
      if (!PhoneScreenGate.set(on)) return;
      if (!on && phoneViews) phoneViews.closeScreens();
      pushState();
    },
  });
  // The Share screen plugin (shared/plugins/share-screen): this computer's screen goes to another device only while it
  // runs (shared/screen-gate.js); Apps' and ReZume's windows aren't its.
  Hooks.serve('shareScreen', {
    running: (on) => {
      if (!ScreenGate.set('share', on)) return;
      if (!on) pcScreen.setMode('off'); // what's shared stops (Apps' windows are Apps')
      pushState();
    },
  });
  // The Receive screen plugin (shared/plugins/receive-screen): another device's screen shows here only while it runs.
  Hooks.serve('receiveScreen', {
    running: (on) => {
      if (!ScreenGate.set('receive', on)) return;
      if (!on) for (const v of Screen.all) v.close(); // every Monitor 2 window closes (a Mac's apps keep its hidden one)
      pushState();
    },
  });
  // The Proximity lock plugin (shared/plugins/proximity-lock): the lock watches the phone only while it runs, as its
  // switch in General › Security says (shared/proximity-gate.js).
  Hooks.serve('proximityLock', {
    running: (on) => {
      if (!ProximityGate.set(on)) return;
      if (!on && proximityLock) proximityLock.cancel(); // a countdown going on ends
      if (proximityLock && proximityLock.apply) proximityLock.apply(); // Linux: the session watcher starts or stops
      pushState();
    },
  });
  // The Login & admin plugin (shared/plugins/full-kvm; the Full KVM build): the service is used only while it runs
  // (shared/fullkvm-gate.js). Off, the helper lets it go and ours takes the mouse and keyboard back; the unlock host
  // answers no one; the service stays installed.
  Hooks.serve('fullKvm', {
    running: (on) => {
      if (!FullKvmGate.set(on)) return;
      if (helper && helper.useService) helper.useService(on);
      if (require('../shared/edition.js').fullKvm()) require('./fullkvm/manager.js').unlockChanged(); // the phones and computers hear it
      pushState();
    },
  });
  Hooks.serve('apps', {
    running: (on) => {
      appsPlugin = !!on;
      pcApps.apply();
      pcApps.input.release();
      peerApps.apply();
      pushState();
    },
  });
  Hooks.serve('audio', {
    on: (v) => {
      sound.setOff(!v);
      ownSound.setOff(!v);
      const m = v ? loadMic() : mic; // on: loaded if one of its switches is
      if (m) m.setOff(!v);
    },
  });
  Hooks.serve('rezume', {
    link: {
      on: (t, fn) => link.on(t, fn),
      send: (m) => link.send(m),
      peer: () => (link.status.state === 'connected' && link.current ? { os: link.current.os, name: peerName() } : null),
      welcome: (fn) => link.on('welcome', fn),
      closed: (fn) => link.on('closed', fn),
    },
    activity: () => require('./activity').create({ helper }),
    openPhoneApp: (pkg, name) => phoneViews && phoneViews.openApp(pkg, name),
    phone: () => phone,
    files: { send: (p, batch) => fileDrop.sendBatch([p], 'rezume', batch), expect: (batch, dir) => fileRecv.expectBatch(batch, dir || receivedDir(settings, app.getPath('downloads')), 0, false) },
    live: { tls: () => hostServer && hostServer.tls, mounter: require('./phonedrive').mounter, wifi: (kind) => new Promise((r) => waitWifi(kind, () => r(true), () => r(false))) },
    // An app's window between two computers: ours streamed there as the Apps tab's are (pcapps.js),
    // theirs shown here (peerapps.js; a Mac's come through apps.js, which takes them as they come).
    window: {
      canSend: () => !!(pcApps && pcApps.canAdopt),
      send: (a) => !!(pcApps && pcApps.adopt(a)),
      accept: (on) => {
        const set = () => { if (peerApps) peerApps.acceptReZume(on); return true; };
        return on ? waitWifi('apps', set) : set();
      },
      stop: (a) => pcApps && pcApps.unadopt(a),
    },
    peerName,
    shelf: { appIcon: path.join(__dirname, 'assets', 'icon.png') },
  });
  afterLane().then(() => link.start());
  link.on('welcome', () => { // a Mac app's launcher was used while the Mac wasn't connected
    if (pendingMacApp && Date.now() < pendingMacApp.until) openMacApp(pendingMacApp.id);
    pendingMacApp = null;
  });

  createTray();
  if (!startHidden) createMainWindow(); // in the tray: made when it's first opened
  if (!openPhoneLink(process.argv) && !sendTo.handle(process.argv) && !shareFolderArg(process.argv)) openMacAppArg(process.argv);
  checkFirewall();
  if (process.argv.includes('--test-monitor')) screen.open(true); // dev: ?test=1 pattern
}

// The Wayland backend can't ask the compositor for the monitors: tell it ours (logical px).
let sentScreens = '';
function sendScreens() {
  if (!helper || (helper.kvmBackend || helper.backend) !== 'uinput') return; // ours on Wayland, or the Full KVM service's
  const { screen: displays } = require('electron');
  const primary = displays.getPrimaryDisplay().id;
  const list = displays.getAllDisplays().map((d) => [d.bounds.x, d.bounds.y, d.bounds.width, d.bounds.height, d.id === primary ? 1 : 0].join(',')).join(';');
  // In the log once per change: where the pointer may go is only what this says (#183).
  if (list !== sentScreens) console.log('[kvm] Wayland monitors (x,y,w,h,primary):', list);
  sentScreens = list;
  helper.send('screens', { list });
}

// The first session, either way, waits for the helper's input lane (kvm.laneReady), so it's native
// from the start: about 0.3 s at launch, at most LANE_WAIT_MS when the helper doesn't answer.
const LANE_WAIT_MS = 1500;
let laneGo;
const laneGate = new Promise((r) => (laneGo = r));
const afterLane = () => Promise.race([laneGate, new Promise((r) => setTimeout(r, LANE_WAIT_MS))]);

// Host role (L4): our own server, once the certificate exists (made on first start).
async function startHost(guest, tries = 0) {
  try {
    const id = await identity.load();
    await afterLane();
    if (quitting) return;
    discovery.self.fp = id.fp; // beacons carry it now
    const server = new Server(id);
    if (taskAlerts) taskAlerts.attach(server); // the phones of this computer (Local API › task alerts)
    discovery.self.port = server.port;
    // A phone's hello takes the session: the computer we're a guest of is dropped (yieldTo).
    const pairing = new HostPairing(server, { id: device.id, name: device.name, fp: id.fp }, { busy: () => guest.authed, yieldTo: () => guest.yieldSession() });
    proximityLock = installProximityLock({ server, pairing, settings, i18n, onChange: pushState,
      occupied: (ctx) => guest.authed || ['asking', 'joining', 'hotspot'].includes(net?.state) ||
        (ctx.transport === 'ble' && (bleOff || net?.linked)),
    });
    pairing.on('request', showMain); // a code to compare: bring the window up
    guest.on('welcome', () => { proximityLock.cancel(); pairing.clearReturn(); }); // a guest of another computer now: the phone doesn't come back by itself (as on the Mac)
    link.attachHost(server, pairing);
    hostServer = server;
    const liveClient = (ctx) => !quitting && hostServer === server && ctx && ctx === server.current
      && ctx.authed !== false && ctx.released !== true;
    server.on('client', (ctx) => {
      if (!liveClient(ctx)) return;
      if (P.isPhoneOs(ctx.os)) Hooks.call('phoneBattery', 'begin', ctx);
      else Hooks.call('phoneBattery', 'reset');
    });
    server.on('closed', (ctx) => { if (ctx && P.isPhoneOs(ctx.os)) Hooks.call('phoneBattery', 'end', ctx, quitting); }); // quitting: no disconnect alert
    server.on(`t:${P.T.PHONE_INFO}`, (msg, ctx) => {
      if (liveClient(ctx) && P.isPhoneOs(ctx.os)) Hooks.call('phoneBattery', 'info', msg, ctx);
    });
    applyNet(); // your own relay, now that there's a server to hand its connections to
    bleHost = new BleHost({
      helper, server,
      info: () => ({ id: device.id, name: device.name.slice(0, 40), os: P.OS.LINUX, port: server.port, fp: id.fp }),
      enabled: () => bleHostOn(),
      accept: (g) => bleAccepts(g.os),
      // Quiet on Wi-Fi with an iPhone or iPad in the session or linked: its link stays (the helper's bleHold).
      hold: () => blePhonesOn() && (iosNow() || bleHost.list().some((g) => g.os === P.OS.IOS)),
      // …but advertising until the iPhone or iPad in the session has linked (another device's link
      // kept it silent: an iPhone paired over Wi-Fi never found it, and fell back to nothing).
      holdAds: () => iosNow() && !bleHost.list().some((g) => g.id === link.current.deviceId),
    });
    bleHost.on('change', pushState);
    discovery.extras.unshift(bleHost);
    blePhones = new BlePhones({ helper, server, hello: bleHost.info });
    blePhones.on('change', pushState);
    // A phone linked or gone: advertising follows (bleHostOn), after BlePhones has seen the event.
    helper.on('event', (name) => { if (name.startsWith('blp.')) bleHost.apply(); });
    setInterval(() => bleHost.apply(), 2000); // and a pipe our end closed (no event): apply() only compares when nothing changed
    // The phone asks for a pipe: it has none, so one still held for it is dead (an open that crossed
    // its "closed"), and BlePhones, seeing it, opened nothing: our TLS answer sat in it, the phone's
    // hello timed out. Before BlePhones sees the ask: that one goes (no "closed" to the phone), a fresh one comes.
    helper.prependListener('event', (name, m) => {
      const dev = name === 'blp.want' && String(m.dev || '').slice(0, 64);
      if (dev && blePhones.pipes.has(dev)) blePhones._closePipe(dev);
    });
    discovery.extras.push(blePhones);
    server.on('phoneFree', () => { guest.poke(); pushState(); });
  } catch (e) {
    console.error('[host]', e.message);
    link.host = { on: false, error: 'No certificate: ' + e.message };
    pushState();
    if (tries < 5) setTimeout(() => startHost(guest, tries + 1), 15000); // a busy computer at login: try again
    return;
  }
  // Outside the retry: the server already holds the port, a second one would only find it in use.
  try {
    startPhone(hostServer, link.pairing);
  } catch (e) {
    console.error('[phone]', e.message);
  }
}

// A phone as the peer (port of the PC's): the sidebar tile and Phone page (phone.js), its screen,
// touch, mouse, keyboard and clipboard through wireless debugging (phone-bridge.js), and its
// screen and apps in windows here (phoneview.js). X11 and Wayland alike: the phone's input goes
// through adb, not the helper.
function startPhone(server, pairing) {
  const pl = new PhoneLink(link, server);
  {
    const { PhonePhoto, copyPicture } = require('../shared/phonephoto.js');
    phonePhoto = new PhonePhoto({
      send: (m) => pl.sendToClient(m),
      phoneOn: () => require('../shared/phonephoto.js').canCapture(pl.current, phone && phone.info),
      popup: (key, vars) => hud && hud.show('driven', { key, vars }),
      copy: (f) => copyPicture(require('electron'), f),
    });
    pl.on('t:cam.capture', (m) => { if (m && m.on === false) phonePhoto.ended(); });
    pl.on('closed', () => phonePhoto && phonePhoto.ended());
  }
  phone = new Phone({ server: pl, raw: server, discovery, pairing });
  setupHub(pl);
  phone.on('change', pushState);
  // The phone's Keyboard page names this computer's hotkey (double-tap = everything back here).
  pl.on('client', (ctx) => P.isPhoneOs(ctx.os) && pl.sendToClient({ t: 'phone.mac', hotkey: P.hotkeyName(settings.keys.hotkey || P.HOTKEY_WIN, 'win').replace('Windows key', 'Super') }));
  phone.bridge = new PhoneBridge({ server: pl, phone, getSettings: () => settings, clipboard: clip });
  phone.bridge.on('save', saveSettings);
  // A phone on a USB cable: pairing, the session, screen and sound through it (no Wi-Fi needed).
  wired = new Wired({ adb: phone.bridge.adb, raw: server, peer: pl, getId: () => device.id, getName: () => device.name });
  pairing.isWired = (nonce) => wired.knows(nonce) || qrKnows(nonce); // the cable, or Connection's QR code (Allow only)
  pairing.isQr = qrKnows;
  pairing.consumeQr = () => { qrPair = null; }; // a QR pairing that went through: the link is single-use
  wired.on('change', pushState);
  phone.bridge.wired = wired;
  phone.wired = wired;
  // An iPhone's or iPad's session through its USB cable (shared/iosnet.js: usbmuxd to the app's port):
  // this server, the WebRTC relay (wired.js) and the files engine, nothing else.
  iosNet = new (require('../shared/iosnet.js').IosNet)({
    getId: () => device.id, getName: () => device.name,
    allowed: (port) => port === server.port || port === wired.turnPort || (!!server.fx2Port && port === server.fx2Port()),
  });
  iosNet.on('change', () => { if (iosNet.view.devices.some((d) => d.app)) wired.relay(); pushState(); });
  driveMaker = () => new (require('./phonedrive').PhoneDrive)({ adb: phone.bridge.adb, bridge: phone.bridge, phone }); // made by the Mount plugin (shared/plugins/mount)
  phone.bridge.on('change', () => {
    pushState();
    if (pendingView && phone.bridge.serial) {
      const v = pendingView;
      pendingView = null;
      if (Date.now() < v.until) v.kind === 'app' ? phoneViews.openApp(v.app, v.title) : phoneViews.openScreen();
    }
  });
  phone.bridge.on('popup', (kind, text) => hud.show(kind, text));
  phoneViews = new PhoneViews({ bridge: phone.bridge, phone, getSettings: () => settings, cameraOff: () => !cameraPlugin, server: pl, fileSend: fileDrop });
  phoneViews.vcam = vcam;
  phoneServer = pl;
  Hooks.emit('deckPhone', phoneServer); // the phones' Deck (the Deck plugin, shared/plugins/deck)
  // The phone, for the plugins (Phone media: what plays there, this computer as its Bluetooth speaker).
  Hooks.serve('phones', {
    link: () => pl,
    a2dp: () => new (require('./a2dp').LinuxA2dp)(),
  });
  // What plays on this computer, for the phone's Media page and its media notification (shared/pcnow.js).
  pcNowRef = new (require('../shared/pcnow.js').PcNow)({ server: pl, key: (code) => {
    if (!helper) return;
    helper.send('inject', { ev: { t: P.T.K_KEY_DOWN, code } });
    helper.send('inject', { ev: { t: P.T.K_KEY_UP, code } });
  } });
  // Remote off: its page hears so; on, PhoneRemote answers instead.
  pl.on(`t:${P.T.REMOTE_HELLO}`, () => !phoneRemote && pl.current && P.isPhoneOs(pl.current.os)
    && pl.sendToClient({ t: P.T.REMOTE_STATE, allowed: false, off: true, why: 'Remote is off on this computer: turn it on in TwinDesk’s Remote page there', voice: false, voiceWhy: P.KEYBOARD_OFF }));
  loadRemote();
  phoneViews.on('change', pushState);
  viaWifi(phoneViews, 'openScreen', 'phone');
  viaWifi(phoneViews, 'openApp', 'phone');
  // On Wi-Fi after Bluetooth, wireless debugging takes a moment more: the window opens once it's up.
  phoneViews.onNoAdb = (v) => {
    const c = pl.current;
    if (!c || c.os !== P.OS.ANDROID || !(c.transport === 'ble' || net.linked)) return false;
    pendingView = { ...v, until: Date.now() + 60 * 1000 };
    if (net.onBle) net.need('phone').then((ok) => !ok && (pendingView = null));
    else hud.show('home', { key: 'Opening it when wireless debugging is ready…' });
    return true;
  };
  // A phone notification clicked here: its app in a window.
  notifs.onClick = (m) => pl.current && pl.current.os === P.OS.ANDROID && phoneViews.openNotified(m.app, m.appName);
  phoneViews.on('focus', () => kvm.applyConfig());
  kvm.local = phone.bridge; // driving a phone goes through adb
  kvm.blockEdge = () => phoneViews.blocksEdge(kvm.crossingSide); // a focused phone window holds only the side it reaches (#356)
  pushState();
}

// Calls, Messages, Photos and Files from a phone (shared/phonehub.js): loaded when a phone connects with
// one of them on, or the first time a page uses it. Before that none of it exists: no module, no
// listener, nothing sent to the phone. The calls and their window are the Calls plugin’s (shared/plugins/calls).
let hub = null;
let phoneLink = null; // phone-link.js, the phone's session (startPhone)
let phonePhoto = null; // Camera › Take a photo with the phone (shared/phonephoto.js), made in startPhone
// Features loaded only while their switch is on: made (and applied) when it's first turned on.

// Camera: the cameras of the two computers (the Camera plugin, shared/plugins/camera; a phone’s is phoneview.js
// openCamera), and the running one's picture to the tab and the virtual camera (shared/vcam.js).
// The virtual camera by itself: also for a web device's camera (TwinDesk Web).
function loadVcam() {
  if (vcam) return vcam;
  const { VirtualCam } = require('../shared/vcam.js');
  // On or off, the phone's Camera page says so (phone-bridge.js).
  vcam = new VirtualCam({ driver: require('./vcam'), cfg: () => settings.camera, save: saveSettings, onChange: pushState, onReady: () => phoneViews && phoneViews.bridge._tellPhone(), ui: () => mainWin });
  if (phoneViews) phoneViews.vcam = vcam; // the phone may have started first
  vcam.check();
  return vcam;
}

// Camera's virtual camera, while Camera is on; sharing a computer's camera is the Camera plugin's
// (shared/plugins/camera), on the link served below ('camera').
function loadCamera() {
  if (cameraOn()) loadVcam();
}

// Camera's switch, while the Camera plugin runs.
function cameraOn() {
  return cameraPlugin && !!settings.camera.on;
}

// The Camera plugin turned on or off: Camera as if its switch were (its setting kept).
function cameraRunning(on) {
  cameraPlugin = !!on;
  if (cameraOn()) loadCamera();
  else if (phoneViews) for (const v of phoneViews.list()) if (v.kind === 'camera') phoneViews.close(v.id);
  if (phoneViews) phoneViews.bridge._tellPhone();
  pushState();
}

// Camera's switch: on loads it; off, whatever runs stops (the phone's camera too) and nothing is shared.
function setCamera(on) {
  settings.camera.on = !!on;
  saveSettings();
  Hooks.emit('settings', 'camera'); // the Camera plugin's sharing loads, or stops what it runs
  if (on) loadCamera();
  else {
    if (phoneViews) for (const v of phoneViews.list()) if (v.kind === 'camera') phoneViews.close(v.id);
  }
  if (phoneViews) phoneViews.bridge._tellPhone();
  pushState();
}

// Remote: the phone's Remote page here (shared/phone-remote.js). Off, the page hears why (remote.state).
function loadRemote() {
  if (phoneRemote || !phoneServer || (!(remotePlugin && settings.remote.allow) && !settings.kvm.keyboard)) return phoneRemote; // Keyboard: voice typing
  const { PhoneRemote } = require('../shared/phone-remote.js');
  phoneRemote = new PhoneRemote({ server: phoneServer, helper, getSettings: () => settings, atHome: () => !kvm || kvm.mode === 'home', onChange: pushState,
    loadPad: () => require('./gamepad'), save: saveSettings, remoteOff: () => !remotePlugin }); // Real gamepad: loaded when turned on
  phoneRemote.refresh(); // its page may be open already
  return phoneRemote;
}

// The Deck (shared/plugins/deck): its engine (shared/deck.js) made on this computer only when the plugin asks, and the
// sessions it joins: the phones' (now, and 'deckPhone' / 'phoneUnit' later) and TwinDesk Web's bus ('deckWeb').
let deckWebBus = null;
Hooks.serve('deck', {
  make: (onChange) => require('../shared/deck.js').startDeck({ platform: 'linux', helper: () => helper, server: null, settings: () => settings, saveSettings: saveSettings, readClipboard: () => require('electron').clipboard.readText(), onChange }),
  phones: () => (phoneServer ? [phoneServer] : []),
  web: () => deckWebBus,
});

// What the Remote tab shows while Remote isn't loaded.
const REMOTE_OFF = { allow: false, why: '', opened: false, using: false, pad: { on: false, supported: true, live: false, busy: '', message: '', name: '' } };

function setupHub(pl) {
  phoneLink = pl;
  const anyOn = () => settings.hub.calls || settings.hub.messages || settings.hub.media || settings.hub.files;
  pl.on('client', (ctx) => P.isPhoneOs(ctx.os) && !hub && anyOn() && loadHub());
  // The phone's session as Calls and Messages have it, for the plugins (Phone internet, Photo backup, Phone folders, Calls).
  Hooks.serve('phoneLink', {
    // Mount (shared/plugins/mount): the phone's storage as a drive here, made on this computer's phone.
    mount: () => ({ make: () => (driveMaker ? driveMaker() : null) }),
    // Phone apps (shared/plugins/phone-apps): Install Apps on this computer's phone (the one picked).
    apps: () => ({ bridge: () => (phone && phone.bridge) || null }),
    // Phone Files (shared/plugins/phone-files): Upload's files to the phone, and picking them here.
    files: () => ({
      send: (paths, batch) => !!(fileDrop && fileDrop.sendBatch(paths, 'send', batch)), // Files: into a folder on the phone
      choose: () => require('electron').dialog.showOpenDialog(mainWin && !mainWin.isDestroyed() ? mainWin : undefined, { properties: ['openFile', 'multiSelections'] }) // files only: with folders too it picks only folders here
        .then((r) => (r.canceled ? [] : r.filePaths)),
    }),
    // Photos (shared/plugins/photos): a Save asked for (its files come back as a Send, #239), and the system's Share.
    asked: (c) => { const h = loadHub(); if (h && h.emit) h.emit('asked', c); },
    photos: () => ({}), // no Share on Linux
    // Calls (shared/plugins/calls): the window at a tab, where its call window goes, the language, what plays here.
    calls: () => ({ open: goTab, corner: 'top', language: () => i18n.locale, media: () => pcNowRef && pcNowRef.media }),
    link: () => pl,
    adb: () => phone && phone.bridge.adb, // Internet over USB needs it
    cableSerial: (id) => wired && wired.cableSerial(id),
    receiver: () => fileRecv, // Photo backup's files come through it, straight into their album's folder
    hubState: () => hub && hub.state, // what the phone said it can (hub.state), once the Phone hub is loaded
    policy: () => hub && hub.policy(), // Photo backup turned on or off: the phone told again (the hubBackup hook)
    unasked: () => hub && hub.emit('unasked'), // Calls' sound's Forget: a Save's exception goes, as the phone's Forget does
    // Phone folders' options (shared/plugins/phone-folders): what only this main has (USB debugging is adb() above).
    folders: () => ({
      mounter: require('./phonedrive').mounter, serialOf: (id) => wired && wired.serialOf(id),
      chooseFolder: () => require('electron').dialog.showOpenDialog(mainWin && !mainWin.isDestroyed() ? mainWin : undefined, { properties: ['openDirectory', 'createDirectory'] }).then((r) => (r.canceled ? '' : r.filePaths[0])),
      defaultFolder: path.join(os.homedir(), 'MacShare'),
      tls: () => hostServer && hostServer.tls, // served with the session's certificate, which the phone pinned
      wifi: (on) => (!net ? Promise.resolve(false) : on ? net.need('folder') : Promise.resolve(net.release('folder'))), // through Bluetooth
    }),
    // Calls' sound (shared/plugins/calls/sound.js): this computer as the phone's hands-free over Bluetooth (callaudio.js), its
    // Bluetooth settings for pairing.
    callSound: () => ({
      make: (opts) => require('./callaudio.js').create({ helper, ...opts }),
      btSettings: openBluetoothSettings,
    }),
  });
}

// Share this folder from the file manager's menu (shared/foldermenu.js): `--td share <folder>`.
function shareFolderArg(argv) {
  const dir = FolderMenu.fromArgv(argv);
  if (dir === null) return false;
  if (dir && settings) shareFolder(dir);
  return true;
}

function shareFolder(dir) {
  if (folders) folders.ask(dir); // the sheet: which devices (shared/folders-host.js)
}

function loadHub() {
  if (hub || !phoneLink) return hub || { act() {} };
  const { PhoneHub } = require('../shared/phonehub.js');
  hub = new PhoneHub({
    server: phoneLink, getSettings: () => settings, save: saveSettings,
  });
  hub.on('asked', () => { if (fileRecv) fileRecv.askedSends(); }); // its files come back as a Send (#239)
  hub.on('change', pushState);
  if (phoneLink.current && P.isPhoneOs(phoneLink.current.os)) hub.started();
  return hub;
}

// ---- not on the same network: Bluetooth, and Wi-Fi when it's needed ----

// The session through Bluetooth (blepipe.js, the helper's ble.c on BlueZ) when the other device
// isn't on this network; files and screens move it onto a Wi-Fi network one side hosts
// (netlink.js). This computer hosts an access point while its Wi-Fi isn't on a network, else joins
// the other side's (wifi.js, NetworkManager). Nothing here runs with a device that doesn't know
// about it: those never come through Bluetooth.
function setupNet(guest) {
  bleGuest = new BleGuest({ helper, hello: () => ({ id: device.id, name: device.name.slice(0, 40), os: P.OS.LINUX }) });
  bleGuest.on('change', pushState);
  bleGuest.on('invite', () => { pushState(); showMain(); });
  guest.ble = bleGuest;
  discovery.extras.push(bleGuest);
  wifi = new Wifi({ keepWifi: () => settings.net.keepWifi, onChange: pushState });
  // What this computer can do (a Wi-Fi adapter plugged in, its Wi-Fi on a network or not): the other side hears when it changes.
  const recheck = () => wifi.refresh().then((changed) => changed && net.caps(), () => {});
  helper.on('ready', () => {
    applyNet();
    recheck();
  });
  // Bluetooth LE links that survive a phone or a Mac busy with Wi-Fi (wifi.js bleTimeout); again
  // now and then: a Bluetooth adapter that resets gets the kernel's default back.
  const bleTimeout = () => wifi.bleTimeout().catch(() => {});
  setTimeout(bleTimeout, 3000);
  setInterval(bleTimeout, 60000).unref();
  net = new NetLink({
    os: P.OS.LINUX,
    send: (m) => link.sendNow(m),
    current: () => link.current,
    host: {
      can: () => wifi.canHost(link.current && link.current.os),
      start: (ssid, pass) => wifi.host(ssid, pass),
      stop: () => { proximityLock?.wifiDown(); return wifi.unhost(); },
    },
    join: {
      can: () => wifi.can(),
      start: (ssid, pass) => wifi.join(ssid, pass),
      stop: () => { proximityLock?.wifiDown(); return wifi.leave(); },
    },
    band5: () => wifi.band5,
    // Connect with hotspot (a phone): it switches its hotspot on, this computer joins it (the Overview asks
    // for its name and password once; joinHotspot).
    hotspot: (why, peerOs) => peerOs === P.OS.ANDROID && why === 'hotspot',
    fallback: () => settings.net.fallback === true, // General › Network fallback
    cable: () => {
      const c = link.current;
      return !!c && c.os === P.OS.ANDROID && !!wired && wired.toCable(c.deviceId);
    },
  });
  net.on('change', pushState);
  net.on('dropped', () => pcScreen.mode !== 'off' && pcScreen.setMode('off')); // Back to Bluetooth on the phone: it can't carry the screen
  link.hold = (m) => net.holdOut(m, (x) => link.sendNow(x));
  link.tap = (m) => net.onMessage(m);
  link.fx.active = () => net.touch('files'); // fast files on a link made for them keep it up, as file.chunk does

  // A faster way to move files failed and a slower one took over (#143): said once per way per run,
  // with why (also in Settings › General › Advanced › Engines in use).
  const fellBack = new Set();
  link.fx.onFallback = (o) => {
    const key = o.from + '>' + o.to;
    if (fellBack.has(key)) return;
    fellBack.add(key);
    const slow = { fx: t('the older fast way'), 'file.chunk': t('the slowest way, through the session') }[o.to] || o.to;
    const title = t('Files go {way} for now', { way: slow });
    const why = { why: o.why || t('no reason given') };
    const body = o.to === 'file.chunk'
      ? t('The faster way failed: {why}. TwinDesk tries it again when it next connects. Settings › General › Advanced › Engines in use', why)
      : t('The faster way failed: {why}. TwinDesk tries it again in a minute. Settings › General › Advanced › Engines in use', why);
    try { new Notification({ title, body }).show(); } catch {}
  };
  link.on('welcome', () => {
    net.started();
    recheck();
    applyBle();
  });
  link.on('closed', () => {
    bleEnded = Date.now(); // Bluetooth looks a while, window or not: the session comes back by itself
    net.ended();
    applyBle();
  });
  link.on('transport', () => {
    net.transport(); // Network fallback: a link when the network dropped
    applyBle(); // on Wi-Fi or a cable now: no more looking, the Bluetooth fallback stays
    pushState();
    screen.policy();
    if (!net.onBle && settings.files.mountMac && smb.mac && !smb.mounted) smbMount(); // on Wi-Fi now: the folder too
  });
  // The other computer's folder through Bluetooth: not connected there (its address is the pipe's);
  // Open moves the session onto Wi-Fi Direct and connects it then, kept up while it's connected.
  const smbMount = smb.mount.bind(smb);
  let smbWait = false;
  smb.canWifi = () => net.onBle;
  smb.mount = () => {
    if (!net.onBle) return smbMount();
    smb.mountMessage = '';
    smb.onChange();
    return Promise.resolve();
  };
  smb.openOverWifi = () => {
    if (smbWait) return;
    smbWait = true;
    waitWifi('smb', () => smbMount().then(() => {
      smbWait = false;
      smb.open();
    }), () => { smbWait = false; });
  };
  // Screens wait for Wi-Fi (WebRTC over Bluetooth would never work); each lets go when it closes.
  const policy = screen.policy.bind(screen);
  let screenWait = false;
  screen.policy = () => {
    if (!net.onBle || !screen.watching()) return policy();
    if (screenWait) return;
    screenWait = true;
    waitWifi('screen', () => { screenWait = false; policy(); }, () => { screenWait = false; });
  };
  const setMode = pcScreen.setMode.bind(pcScreen);
  pcScreen.setMode = (mode) => (mode !== 'off' && net.onBle ? waitWifi('share', () => setMode(mode)) : setMode(mode));
  viaWifi(peerApps, 'launch', 'apps');
  viaWifi(apps, 'launch', 'apps');
  setInterval(() => {
    if (!screen.watching()) net.release('screen');
    if (pcScreen.mode === 'off') net.release('share');
    if (!peerApps.view().open && !screen.watching()) net.release('apps');
    if (phoneViews && !phoneViews.list().length && !pendingView) net.release('phone');
    if (!smb.mounted && !smbWait) net.release('smb');
    applyBle();
    inviteIos();
  }, 2000);
  setInterval(lookForPhones, PHONE_LOOK_MS);
  const refresh = discovery.refresh.bind(discovery);
  discovery.refresh = () => { // Refresh: phones nearby answer again too
    refresh();
    lookForPhones();
  };
}

// Bluetooth, two switches (General): with phones (on unless switched off) and with computers (off
// unless switched on). Advertising runs the whole time either is on, sessions on Wi-Fi or a cable
// included: the Bluetooth fallback stays beside them, and the session goes back to it when the
// network ends. Looking for devices (scanning) only while there's no session and the window is
// open, or one just ended (shared/blepolicy.js).
let bleEnded = 0; // when the last session ended
const blePhonesOn = () => settings.net.ble !== false;
const blePcsOn = () => settings.net.blePc === true;
function bleNow() {
  return blePolicy({ enabled: () => blePhonesOn() || blePcsOn(), windowOpen: () => !!mainWin && !mainWin.isDestroyed() && mainWin.isVisible(), current: () => link.current, ended: bleEnded });
}

// Who may come in through our advertising: a phone with phones on, a computer with computers on.
function bleAccepts(os) {
  return P.isPhoneOs(os) ? blePhonesOn() : blePcsOn();
}

function bleHostOn() {
  if (bleOff || !(blePhonesOn() || blePcsOn())) return false;
  // Linked to a phone ourselves (BlePhones): not while no computer needs it. Seeing us advertise, the
  // phone connected over that same link to read who we are, and closing its side again made Android
  // drop the whole link, ours too: the phone's session went every few seconds to half a minute. It
  // asks for a pipe through our link (blp.want) without seeing us advertise.
  const pc = !!bleHost && ([...bleHost.guests.values()].some((g) => !P.isPhoneOs(g.os)) || bleHost.pipes.size > 0);
  return !(blePhones && blePhones.links.size > 0 && !pc);
}

function applyBle() {
  link.useBleInput(settings.net.bleInput === true); // Cursor › Mouse and keyboard over Bluetooth (shared/bleinput.js)
  applyQuiet(bleQuiet({ on: settings.net.bleWifiOff && !settings.net.bleInput, current: () => link.current, onGroup: () => !!net && net.onGroup }));
  const p = bleNow();
  if (bleHost) bleHost.apply();
  if (bleOff) {
    if (bleGuest) bleGuest.drop();
    if (blePhones) blePhones.stop();
    return;
  }
  if (bleGuest) bleGuest.scan(p.look && blePcsOn());
  if (blePhones) {
    if (!blePhonesOn()) {
      blePhones.stop();
      return bleHost.apply(); // no phone links now: advertising for computers may come back
    }
    blePhones.autoLink = p.look; // in a session: phones found are listed, linked only on Pair or Connect
    blePhones.scan(p.look);
    if (!p.look && !p.hold) blePhones.trim(); // links without a pipe; the session's and its fallback stay
    bleHost.apply(); // links trimmed: advertising may come back (bleHostOn)
  }
}

// An iPhone or iPad as the session (its Bluetooth link is held through quiet: BleHost hold).
const iosNow = () => !!link.current && link.current.os === P.OS.IOS;

// No session, and an iPhone or iPad linked over Bluetooth (it links only to computers it's paired
// with): invited now and then, which wakes TwinDesk there to come back (its Ble.swift).
let iosInvitedAt = 0;
function inviteIos() {
  if (!bleHost || bleOff || link.current || Date.now() - iosInvitedAt < 20000) return;
  for (const g of bleHost.list()) {
    if (g.os !== P.OS.IOS) continue;
    iosInvitedAt = Date.now();
    bleHost.invite(g.id);
  }
}

// The session on the same Wi-Fi a while (General's Turn off Bluetooth on Wi-Fi connections,
// blepolicy.js wifiQuiet): no advertising, scanning or links, its Bluetooth fallback closed with
// them; back as it was when the session ends.
function applyQuiet(off) {
  if (off === bleOff) return;
  bleOff = off;
  if (off) proximityLock?.bluetoothOff();
  console.log(`[ble] ${off ? 'off: the session is on the same Wi-Fi' : 'on again'}`);
  pushState();
}

// Phones advertise while they're open and not connected: with this window open we look for them
// now and then (PHONE_LOOK_MS) and on Refresh, in a session too (listed under Found nearby, nothing
// linked until Pair or Connect). Not while the window is closed, nor while a phone's session runs on
// Bluetooth: the phone advertises under a new address now and then, and found there it counted as
// moved, its link (the session's) dropped for the new one.
const PHONE_LOOK_MS = 5000;
const PHONE_BURST_MS = 2000;
function lookForPhones() {
  if (!blePhones || !blePhonesOn() || bleOff || !mainWin || mainWin.isDestroyed() || !mainWin.isVisible()) return;
  const c = link.current;
  if (c && P.isPhoneOs(c.os) && c.transport === 'ble') return;
  blePhones.burst(PHONE_BURST_MS);
}

// Bluetooth on or off (General), or the helper restarted.
function applyNet() {
  // Your own relay (shared/relay.js): started, changed or stopped with its setting.
  if (hostServer) require('../shared/relay.js').apply({ server: hostServer, fp: discovery && discovery.self && discovery.self.fp, relay: settings.net.relay, onState: () => pushState() });
  applyBle();
  pushState();
}

// The phone's saved hotspot, for the Overview's form.
function hotspotView() {
  const c = link.current;
  const h = c && settings.net.hotspots[c.deviceId];
  return { hotspotSsid: h ? h.ssid : '', hotspotSaved: !!(h && h.pass) };
}

// The phone's hotspot is on: join it, remembered for that phone (the password field empty = the saved one).
function joinHotspot(arg) {
  const { safeStorage } = require('electron');
  const c = link.current;
  const ssid = String((arg && arg.ssid) || '').trim().slice(0, 32);
  let pass = String((arg && arg.pass) || '').slice(0, 63);
  if (!ssid || !c || !net) return;
  const saved = settings.net.hotspots[c.deviceId];
  if (!pass && saved && saved.ssid === ssid && saved.pass) {
    try { pass = safeStorage.decryptString(Buffer.from(saved.pass, 'base64')); } catch (_) { /* another user's, or the keyring gone */ }
  }
  const sealed = pass && safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(pass).toString('base64') : '';
  settings.net.hotspots[c.deviceId] = { ssid, pass: sealed };
  saveSettings();
  net.joinHotspot(ssid, pass);
}

// Settings › Bluetooth of whichever desktop this is.
function openBluetoothSettings() {
  const tries = [['gnome-control-center', ['bluetooth']], ['cinnamon-settings', ['bluetooth']], ['blueman-manager', []],
    ['systemsettings', ['kcm_bluetooth']], ['blueberry', []], ['xfce4-settings-manager', []]];
  const next = (i) => {
    if (i >= tries.length) return;
    const p = spawn(tries[i][0], tries[i][1], { detached: true, stdio: 'ignore' });
    p.on('error', () => next(i + 1));
    p.unref();
  };
  next(0);
}

// fn once the session is on Wi-Fi (now, if it isn't on Bluetooth); a popup if it can't be.
function waitWifi(why, fn, failed) {
  if (!net || (!net.onBle && !net.linked)) return fn();
  if (!net.onBle) return void net.need(why).then(fn); // on a link made for something else: kept up for this too
  hud.show('home', { key: 'Moving to Wi-Fi with {name}…', vars: { name: peerName() } });
  net.need(why).then((ok) => {
    if (ok) return fn();
    hud.show('home', net.error || { key: 'Wi-Fi with {name} didn’t come up', vars: { name: peerName() } });
    if (failed) failed();
  });
}

// obj[method] waits for Wi-Fi first.
function viaWifi(obj, method, why) {
  const orig = obj[method].bind(obj);
  obj[method] = (...args) => waitWifi(why, () => orig(...args));
}

// A phone found nearby: a paired one is asked to connect, any other to pair with this computer.
// An unpaired one: the popup says Pair has to be pressed on it, until it starts pairing or a minute went by.
let phoneInvite = null; // {id, name, until}
function connectPhoneDev(d) {
  proximityLock?.cancel();
  discovery.clearInvite(d.id);
  const paired = phone && link.pairing && link.pairing.list().some((p) => p.id === d.id);
  if (!paired) {
    phoneInvite = { id: d.id, name: d.name, until: Date.now() + 60 * 1000 };
    setTimeout(pushState, 61 * 1000);
    pushState();
  }
  if (String(d.address).startsWith('ble:')) return discovery.invite(d.address); // near over Bluetooth only (BlePhones)
  if (paired) phone.connect(d.id);
  else discovery.invite(d.address);
}
function phoneInviteView(s) {
  if (phoneInvite && (Date.now() > phoneInvite.until || s.pairing || (s.peer && s.peer.id === phoneInvite.id))) phoneInvite = null;
  return phoneInvite && { name: phoneInvite.name };
}
function cancelPhoneInvite() {
  phoneInvite = null;
  pushState();
}

// ---- Mac apps from their launchers ----

function openMacAppArg(argv) {
  const arg = (argv || []).find((a) => typeof a === 'string' && a.startsWith('--mac-app='));
  if (!arg) return false;
  const id = arg.slice('--mac-app='.length).slice(0, 1024);
  if (id) openMacApp(id);
  return true;
}

function openMacApp(id) {
  if (link.snapshot().link.state === 'connected' && link.peerOs === P.OS.MAC) {
    apps.launch(id);
    screen.ensureHidden(); // the app windows come from the Mac's screen stream
  } else {
    pendingMacApp = { id, until: Date.now() + 2 * 60 * 1000 };
    if (hud) hud.show('home', { key: 'Opening it when {name} connects…', vars: { name: peerName() } });
  }
}

// ---- state ----

let pushQueued = false;
// File Shelf (shared/file-shelf.js): the last files received, opened from the tray or Files › Recent.
// view 'recent' (the tray, Files › Recent) or 'shelf'; at: under the pointer (a shaken file drag).
function showFileShelf(o = {}) {
  if (!fileRecv || !FilesGate.on) return;
  fileShelf ||= new (require('../shared/file-shelf.js').FileShelves)({ recent: () => (fileRecv && fileRecv.recent) || [], t,
    devices: () => { const v = link.snapshot().session; return v ? [{ id: 'peer', name: v.name || '', os: v.os || '' }] : []; },
    send: (paths) => fileDrop.send(paths), });
  fileShelf.show({ view: o.view || 'recent', at: o.at });
}
// File Sharing › File Shelf › Shake to open (shared/shelf-watch.js): made only once it has been on.
let shelfWatcher = null;
function applyShelfWatch() {
  if (!helper || (!shelfWatcher && settings.files.shelf !== true)) return;
  shelfWatcher ||= require('../shared/shelf-watch.js').shelfWatch({ helper: () => helper,
    on: () => settings.files.shelf === true && FilesGate.on, open: (at) => showFileShelf({ view: 'shelf', at }) });
  shelfWatcher.apply();
}

function pushState() {
  if (pushQueued) return;
  pushQueued = true;
  setImmediate(() => {
    pushQueued = false;
    if (fileShelf) fileShelf.refresh(); // nothing while its window is closed
    applyShelfWatch(); // nothing while File Shelf's Shake to open is off
    const s = buildState();
    s.inviting = phoneInviteView(s);
    if (pcScreen) pcScreen.sendState(); // the viewer learns what we share
    if (sendTo) sendTo.sync(s.peer && s.peer.name); // the Send to entries follow the peer's name
    if (pairSync) pairSync.check(); // tell the other computer what changed here
    const phase = s.pairing ? s.pairing.phase : null;
    if (phase === 'code' && lastPairPhase !== 'code') showMain(); // a code to compare: to the front
    lastPairPhase = phase;
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('state', s);
    updateTray(s);
  });
}

// Device names everywhere.
function fillNames(t) {
  if (!t || !String(t).includes('{')) return t || '';
  const name = peerName();
  const v = { me: (device && device.name) || 'this computer', name, Name: name.charAt(0).toUpperCase() + name.slice(1) };
  return String(t).replace(/\{(me|name|Name)\}/g, (m, k) => v[k]);
}
const fillAll = (o) => (typeof o === 'string' ? fillNames(o) : Array.isArray(o) ? o.map(fillAll)
  : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fillAll(v)])) : o);

// File Sharing › TwinDesk Drive (shared/drive-host.js, docs/drive.md): nothing of it loads until it's on.
function loadDrive() {
  if (drive) return drive;
  drive = require('../shared/drive-host.js').create({
    settings, save: saveSettings, me: device.id, meName: device.name, userData: app.getPath('userData'),
    trash: (p) => require('electron').shell.trashItem(p),
    adapter: {
      on: (t, fn) => link.on(t, fn),
      onUp: (fn) => link.on('welcome', () => fn()),
      onDown: (fn) => link.on('closed', () => fn()),
      onMoved: (fn) => link.on('transport', () => fn()),
      send: (m) => link.send(m),
      session: () => link._fxSession(),
      peerName: () => peerName(),
      setRequest: (fn) => { link.drive = fn; },
    },
    onChange: pushState,
  });
  return drive;
}

function peerName() {
  const p = peerView();
  return (p && p.name) || 'the other computer';
}

// The other computer: {os, name, id, role}, null when nothing is paired.
function peerView() {
  const s = link.snapshot();
  if (s.session) return { os: s.session.os, name: s.session.name, id: s.session.id, role: s.session.role === 'host' ? 'guest' : 'host' };
  if (s.paired) return { os: s.paired.os, name: s.paired.macName, id: s.paired.macId, role: 'host' };
  const g = s.guests.slice().sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0))[0];
  return g ? { os: g.os, name: g.name, id: g.id, role: 'guest' } : null;
}

// Setup items that aren't ready.
function missing() {
  const m = [];
  if (session.type !== 'x11' && session.type !== 'wayland') m.push('session');
  if (session.type === 'wayland' && !system.inputAccess().uinput) m.push('input');
  if (fw.ok === false && !fw.checking) m.push('firewall');
  const h = kvm.view().helper;
  if (session.type === 'x11' && h && h !== 'starting') m.push('helper');
  return m;
}

// Setup shows once: until everything is ready or it's skipped (no desktop session: always).
function setupShows(miss) {
  if (!settings.setup.done && !fw.checking && !miss.length) {
    settings.setup.done = true;
    saveSettings();
  }
  return miss.includes('session') || (!settings.setup.done && !fw.checking && miss.some((x) => !settings.setup.skipped.includes(x)));
}

// General › Advanced › Engines in use (shared/engines.js), while connected. screenStats: the
// sender's last stats (a second apart while it shares).
let screenStats = null;
function enginesView() {
  if (!link) return null;
  const live = screenStats && Date.now() - screenStats.at < 5000 ? screenStats : null;
  return Engines.snapshot({
    current: link.current, il: link.il, lane: link.lane(), fx: link.fx, fx2: link.fx2, net: net ? net.view : null,
    lan: lanType(link.current && link.current.address), screen: live,
  });
}

// General › Local API switched (setApp → onApp).
function applyLocalApi() {
  if (!localApi) return;
  if (!settings.app.localApi && taskAlerts) taskAlerts.clear(); // no watch outlives the API
  localApi.apply(!!settings.app.localApi).catch((e) => console.error('[api] ' + e.message)).then(() => pushState());
}

function buildState() {
  const miss = missing();
  const snap = link.snapshot();
  return {
    device,
    modules: Mods.view(settings.modules, modulesAtStart), // General › Modules
    ...snap,
    // The device in session (link.snapshot's `session`): `session` below is this desktop's (X11 or
    // Wayland) and replaces it, which hid every phone page (Calls, Messages, Photos, Phone Files).
    peerSession: snap.session || null,
    peer: peerView(),
    found: discovery.list(),
    discovery: { ...discovery.status },
    addresses: ownAddresses(),
    stream: { ...screen.state, remote: screen.remote, watching: screen.sentAccept === true },
    macInput: screen.macInput,
    input: kvm.mode,
    kvmState: { ...kvm.view(), message: fillNames(kvm.message) },
    kvm: { ...settings.kvm, pcSide: kvm.pcSide },
    keys: settings.keys,
    monitor: settings.monitor,
    clipboard: { ...settings.clipboard, ...clip.view, needsWlClipboard: wlClipboardMissing },
    camera: { on: !!settings.camera.on }, // the switch; sharing's state is the Camera plugin's
    vcam: vcam ? vcam.view() : { checked: true, supported: true, on: false },
    remote: phoneRemote ? phoneRemote.view : phoneServer ? REMOTE_OFF : null,
    ui: settings.ui,
    look: Look.view(settings.ui, null), // Linux has no system accent colour to read
    app: settings.app,
    proximityLockSupported: proximityLock?.supported === true,
    engines: enginesView(),
    version: app.getVersion(),
    about: about || (about = aboutInfo(app)), // About page: this app and this computer
    updates: updates ? updates.view : null,
    localApi: localApi ? localApi.view() : null,
    firewall: fw,
    session: { ...session, input: helper.backend || '', access: session.type === 'wayland' ? system.inputAccess() : null, inputNote, helperError: helper.error || '' },
    audio: { ...settings.audio, ...sound.view(), mic: mic ? mic.view() : null, own: ownSound ? ownSound.view() : null },
    pcScreen: pcScreen.view(),
    files: { ...settings.files, ...fileDrop.view(), recent: fileRecv ? fileRecv.recent : [], received: receivedDir(settings, app.getPath('downloads')), smb: smb.view(), incoming: fileRecv.view(), drag: kvm.dragRecv.view(), macDrags: kvm.peerDrags, clip: fileClip.view(), session: session.type },
    terminal: { ...settings.terminal, installedKey: undefined, installedKeys: undefined }, // its switches; what stands now is the Terminal plugin's
    apps: link.peerOs === P.OS.MAC ? apps.view() : peerApps.view(), // a PC's or Linux computer's apps come through peerapps.js
    pcApps: pcApps.view(),
    macApps: settings.macApps,
    notifs: { ...settings.notifs, ...notifs.view() },
    history: historyKeeper ? historyKeeper.view() : null,
    chats: chats ? chats.view() : null, // Messages' WhatsApp, Instagram… conversations
    startup: autostart.get(),
    setup: { missing: miss, show: setupShows(miss) },
    phone: phone ? { ...phone.view, settings: settings.phone, ...phoneCtl() } : null,
    adbQr: adbQrState, // wireless debugging's pairing QR code (shared/ui-adbqr.js)
    peerCtl: !P.isPhoneOs(link.peerOs) && devctl ? devctl.view : null, // a computer's controls on Overview
    drive: drive ? drive.view() : { on: false, folder: settings.drive.folder || path.join(os.homedir(), 'TwinDesk Drive'), custom: !!settings.drive.folder },
    folders: folders ? folders.view() : null, // File Sharing › Shared folders, and the Share folder sheet
    plugins: plugins ? plugins.view() : null, // Plugins (shared/plugin-host.js)
    // Calls, Messages and Photos: the settings alone until the hub is loaded (setupHub).
    hub: hub ? hub.view : { ...settings.hub, connected: false },
    net: { ...(net ? net.view : {}), relay: { ...require('../shared/relay.js').clean(settings.net.relay), ...require('../shared/relay.js').view() }, ...hotspotView(), side: wifi ? wifi.side : null, location: false, ble: settings.net.ble, blePc: settings.net.blePc, bleWifiOff: settings.net.bleWifiOff, bleOff, radio: bleHost ? bleHost.radio : bleGuest ? bleGuest.state : 'off', transport: link.current ? link.current.transport : '', lan: lanType(link.current && link.current.address), tailscale: settings.net.tailscale !== false, tailnet: require('../shared/tailnet.js').mine(), bleInput: settings.net.bleInput === true, fallback: settings.net.fallback === true, iface: settings.net.iface || '', ifaces: ifaceChoices() },
  };
}

// This computer's addresses: the one the other computer can reach first (Overview shows only that one).
// A phone's controls on Overview (dev.state): its quick settings, volume and ringer, most used apps.
function phoneCtl() {
  const v = devctl && P.isPhoneOs(link.peerOs) ? devctl.view : null; // an iPhone's too: Ring (its Overview, shared/ui-device-ios.js)
  return v ? { ctl: v, qs: v.qs || null, top: v.top || [] } : { ctl: null, qs: null, top: [] };
}

// Connection › Pair a phone with a QR code (shared/ui-qrpair.js): this computer's id, name, addresses and
// port, and a nonce that pairs with Allow only, as the USB cable does; a new one every 10 minutes.
// Nearby and the code stay as they were.
let qrPair = null;
function qrPairView() {
  if (!qrPair || Date.now() > qrPair.until) qrPair = { nonce: crypto.randomBytes(8).toString('hex'), until: Date.now() + 10 * 60000 };
  const port = hostServer && hostServer.port;
  const addrs = ownAddresses().filter((a) => isIPv4(a)).slice(0, 4);
  if (!port || !addrs.length) return { url: '', why: !addrs.length ? 'No network' : 'Starting…' };
  const q = new URLSearchParams({ id: device.id, n: device.name, a: addrs.join(','), p: String(port), k: qrPair.nonce });
  return { url: 'twindesk://pair?' + q.toString(), until: qrPair.until };
}
// Connection › Wireless debugging › Pair with a QR code (shared/adbqr.js): on while shown.
let adbQr = null;
let adbQrState = null; // {text} | {done: 'paired' | 'timeout' | 'failed: …'}
function adbQrDo(on) {
  if (adbQr) { adbQr.stop(); adbQr = null; }
  adbQrState = null;
  if (on && phone && phone.bridge && phone.bridge.adb.available) {
    adbQr = startAdbQr({
      adb: phone.bridge.adb,
      onPaired: () => phone.bridge.pairedNow(),
      onEnd: (why) => { adbQr = null; adbQrState = { done: why }; pushState(); },
    });
    adbQrState = { text: adbQr.text };
  }
  pushState();
  return adbQrState;
}
const qrKnows = (nonce) => !!qrPair && typeof nonce === 'string' && nonce === qrPair.nonce && Date.now() < qrPair.until;

function ownAddresses() {
  const peer = String(link.snapshot().link.address || '').replace(/^::ffff:/, '');
  return rankAddresses(interfaces(), { peer, prefer: settings.net.iface || '', def: defaultIface() }); // #350
}

function onKvmChange() {
  if (kvm.mode !== lastMode) {
    lastMode = kvm.mode;
    screen.refreshInput();
  }
  pushState();
}

// ---- firewall, open at login ----

async function checkFirewall() {
  fw = { ...fw, checking: true };
  pushState();
  fw = { ...(await system.checkFirewall(!!store.read('firewall.json', {}).fixed)), checking: false };
  pushState();
}

async function fixFirewall() {
  fw = { ...fw, checking: true };
  pushState();
  try {
    await system.fixFirewall(fw.tool);
    if (fw.tool === 'ufw') store.write('firewall.json', { fixed: true });
    fw = { ...(await system.checkFirewall(true)), checking: false };
  } catch (e) {
    fw = { ...fw, checking: false, message: 'Not fixed: ' + e.message };
  }
  pushState();
}

// Input access on Wayland (system.js, #144): the helper's own, never the user's.
async function fixInput() {
  try {
    await system.fixInput();
    inputNote = 'Done. Only the TwinDesk helper can read and control the mouse and keyboard.';
  } catch (e) {
    inputNote = 'Not fixed: ' + e.message;
  }
  helper.stop();
  helper.start(); // as its setgid copy now
  pushState();
}
async function leaveInputGroup() {
  try {
    await system.leaveInputGroup();
    inputNote = 'Done. Log out and back in once to finish.';
  } catch (e) {
    inputNote = 'Not changed: ' + e.message;
  }
  pushState();
}
async function removeInput() {
  try {
    await system.removeInput();
    inputNote = 'Removed. Log out and back in once to finish. Sharing the mouse and keyboard on Wayland needs Fix again.';
  } catch (e) {
    inputNote = 'Not removed: ' + e.message;
  }
  helper.stop();
  helper.start();
  pushState();
}
let inputNote = '';

function setStartup(on) {
  autostart.set(!!on);
  pushState();
}

function saveSettings() {
  store.write('settings.json', settings);
}

function statusLine(s) {
  switch (s.link.state) {
    case 'connected': return t('Connected to {name}', { name: s.link.macName });
    case 'connecting': return t('Connecting…');
    case 'reconnecting': return s.link.busy || t('Reconnecting…');
    case 'stopped': return t('Disconnected');
    case 'identity_changed': return t('Pair again');
    default: return t('Not paired');
  }
}

// ---- windows and tray ----

// The main window exists only while it's open: closing it (to the tray) frees its page, about
// 50-100 MB; opening it again makes it anew (showMain).
function createMainWindow(tab) {
  const b = settings.windows.main || {};
  mainWin = new BrowserWindow({
    width: b.width || 900,
    height: b.height || 680,
    x: b.x,
    y: b.y,
    minWidth: 720,
    minHeight: 480,
    title: 'TwinDesk',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#2b2b2e' : '#e9e9ee',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload-app.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWin.loadFile(path.join(__dirname, 'app.html'), { query: { language: i18n.locale, look: Look.style(settings.ui.style), plugins: plugins ? plugins.pageQuery() : '', off: Mods.offQuery({ off: modulesAtStart }) } });
  const win = mainWin;
  let shown = false;
  const show = () => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    if (tab) win.webContents.send('go', tab);
    win.show();
    win.focus();
  };
  win.once('ready-to-show', show);
  // Hidden-window painting can stall; a loaded page can already be shown on our background.
  win.webContents.once('did-finish-load', show);
  for (const ev of ['show', 'hide', 'minimize', 'restore']) win.on(ev, () => applyBle()); // Bluetooth looks only while it's open
  win.on('show', () => lookForPhones());
  // No tray on this desktop: closing quits (window-all-closed), or nothing would bring it back.
  win.on('close', () => saveBounds());
  win.on('closed', () => {
    if (mainWin === win) mainWin = null;
    applyBle();
  });
}

// A new language restarts TwinDesk: every window then loads English and that language only
// (shared/lang/pick.js), not every catalog. Settings are already saved (synchronously).
function changeLanguage() {
  app.relaunch({ args: process.argv.slice(1).filter((a) => a !== '--hidden') }); // the window shows
  app.quit();
}

function saveBounds() {
  if (!mainWin || mainWin.isDestroyed() || mainWin.isMinimized()) return;
  settings.windows.main = mainWin.getNormalBounds();
  saveSettings();
}

// sms: and tel: links (shared/phonelinks.js; the desktop entry offers TwinDesk for them): Messages
// with a new message to the number, or Calls with it ready. Nothing goes until the person sends.
function openPhoneLink(argv) {
  const l = require('../shared/phonelinks.js').fromArgv(argv);
  if (!l) return false;
  // Messages or Calls switched off: Plugins, at its switch, says so (shared/ui-plugins.js).
  const id = l.kind === 'tel' ? 'calls' : 'messages';
  const p = plugins && plugins.plugins.get(id);
  const off = !!plugins && !(p && p.fit.ok && plugins.wanted(p));
  goTab(off ? 'plugins' : id);
  const wc = mainWin && !mainWin.isDestroyed() ? mainWin.webContents : null;
  if (!wc) return true;
  const send = () => { if (!wc.isDestroyed()) wc.send('phone-link', off ? { ...l, off: id } : l); };
  if (wc.isLoading()) wc.once('did-finish-load', () => setTimeout(send, 500)); // the page sets itself up first
  else send();
  return true;
}

function goTab(tab) {
  if (!mainWin || mainWin.isDestroyed()) return void createMainWindow(tab); // goes there once loaded
  showMain();
  mainWin.webContents.send('go', tab);
}

function showMain() {
  if (!mainWin || mainWin.isDestroyed()) return void createMainWindow();
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
}

function showUpdateWindow() {
  showMain();
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.webContents.send('show-update');
  }
}

function createTray() {
  try {
    const img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png'));
    img.addRepresentation({ scaleFactor: 2, buffer: nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray@2x.png')).toPNG() });
    tray = new Tray(img);
  } catch (e) {
    console.error('[tray]', e.message); // no tray on this desktop: start TwinDesk again to show the window
    return;
  }
  tray.setToolTip('TwinDesk');
  tray.on('click', showMain);
  updateTray(buildState());
}

// The tray menu, by kind (shared/traymenu.js) like the PC's. Rebuilt when what it shows
// changes (some Linux trays only take a new menu, not changes to the old one). A new menu redraws
// an open one (GNOME's top bar flickered, #100), so nothing that changes by itself is in it: the
// round trip (ms) is only in the tooltip, and that too is set only when it changes.
let trayKey = '';
let trayTip = '';
function updateTray(s) {
  if (!tray) return;
  const tip = 'TwinDesk: ' + statusLine(s);
  if (tip !== trayTip) { trayTip = tip; tray.setToolTip(tip); }
  const connected = s.link.state === 'connected';
  const name = connected && s.peer ? s.peer.name : '';
  const k = settings.kvm;
  const away = kvm.mode === 'driving' || kvm.mode === 'driven';
  const sharing = s.pcScreen.mode !== 'off';
  const watching = screen.sentAccept === true;
  const found = s.found.filter((d) => !s.peer || d.id !== s.peer.id);
  const host = s.paired && s.paired.macName;
  const again = !connected && host && (s.link.state === 'stopped' || !!s.link.busy);
  const key = JSON.stringify([name, again, away, pcApps ? pcApps.moved.size : 0, kvm.linked, kvm.paused, kvm.locked, kvm.mode, settings.keys.lockKeys, sharing, s.pcScreen.mode, watching, k.driveOther, k.beDriven, settings.clipboard.enabled, clip.switchedOff, sound.switchedOff,
    settings.audio.send, settings.app.hud, k.keyboard, ScreenGate.share, ScreenGate.receive, FilesGate.on, settings.files.edgeDrag, settings.files.shortcuts, settings.files.copyKeys, (plugins ? plugins.trayItems('rezume') : []).map((i) => i.label), found.map((d) => [d.id, d.name, d.os]), s.updates && s.updates.available && s.updates.latest]);
  if (key === trayKey) return;
  trayKey = key;
  const other = name || t('Other Computer');
  const set = (section, partial, after) => {
    if (!applySettings(settings, section, partial)) return;
    saveSettings();
    if (after) after();
    pushState();
  };
  const kind = (os) => (os === 'mac' ? 'Mac' : os === 'linux' ? 'Linux' : os === 'ios' ? 'iPhone' : os === 'android' ? t('Phone') : 'PC');
  tray.setContextMenu(Menu.buildFromTemplate(trayMenu.template({
    off: [...modulesAtStart.filter((id) => !['clipboard', 'audio', 'files', 'share', 'receive'].includes(id)), ...(FilesGate.on ? [] : ['files']), ...(ScreenGate.share ? [] : ['share']), ...(ScreenGate.receive ? [] : ['receive']), ...(clip.switchedOff ? ['clipboard'] : []), ...(sound.switchedOff ? ['audio'] : [])], // General › Modules, and Clipboard and Audio while their plugins are off: their items aren't there
    t,
    connected,
    status: connected ? t('Connected to {name}', { name }) : t('Not connected'),
    home: away ? () => kvm.home() : null,
    windowsBack: pcApps && pcApps.moved.size ? { label: t(pcApps.moved.size === 1 ? 'Bring the Window Back from {name}' : 'Bring {count} Windows Back from {name}', { count: pcApps.moved.size, name: other }), click: () => pcApps.bringBack() } : null,
    shared: { checked: kvm.linked && !kvm.paused, set: (on) => kvm.setShared(on) },
    lock: connected ? { label: t('Lock Cursor on {name} ({keys})', { name: kvm.mode === 'driving' ? other : device.name, keys: CL.keysLabel(settings.keys.lockKeys, 'linux') }), checked: kvm.locked, set: (on) => kvm.setLocked(on) } : null,
    keyboard: { checked: k.keyboard, set: (on) => set('kvm', { keyboard: on }, () => kvm.applyConfig()) },
    drive: { label: t('Use Mouse and Keyboard on {name}', { name: other }), checked: k.driveOther, set: (on) => set('kvm', { driveOther: on }, () => kvm.applyConfig()) },
    driven: { label: t('Let {name} Control {me}', { name: other, me: device.name }), checked: k.beDriven, set: (on) => set('kvm', { beDriven: on }, () => kvm.applyConfig()) },
    popup: { checked: settings.app.hud, set: (on) => set('app', { hud: on }) },
    screen: [
      { of: 'share', label: t('Share Screen'), checked: sharing, set: (on) => pcScreen.setMode(on ? 'last' : 'off') }, // in the mode last picked here
      { of: 'share', label: t('Extend'), checked: pcScreen.mode === 'extend', set: (on) => (on ? pcScreen.extend() : pcScreen.setMode('off')) },
      { of: 'share', label: t('Mirror'), checked: pcScreen.mode === 'mirror', set: (on) => pcScreen.setMode(on ? 'mirror' : 'off') },
      { sep: true },
      // Opens/closes the screen window (opening starts the other computer's sharing).
      { of: 'receive', label: t('Receive Screen'), checked: watching, set: (on) => (on ? screen.open(false) : screen.close()) },
    ],
    clipboard: { checked: settings.clipboard.enabled, set: (on) => set('clipboard', { enabled: on }, () => clip.applySettings()) },
    sound: { checked: settings.audio.send, set: (on) => set('audio', { send: on }, () => sound.apply()) },
    drag: { checked: settings.files.edgeDrag, set: (on) => set('files', { edgeDrag: on }, () => kvm.applyConfig()) },
    shortcuts: { label: t('Copy and Paste Files ({copy}, {paste})', { copy: CL.keysLabel(settings.files.copyKeys, 'linux'), paste: CL.keysLabel(settings.files.pasteKeys, 'linux') }), checked: settings.files.shortcuts, set: (on) => set('files', { shortcuts: on }, () => { kvm.applyConfig(); fileClip.apply(); }) },
    found: found.map((d) => ({ label: d.name + ' (' + kind(d.os) + ')', click: () => {
      if (P.isPhoneOs(d.os)) return connectPhoneDev(d);
      discovery.clearInvite(d.id);
      link.startPairing({ address: d.address, port: d.port, macName: d.name, id: d.id });
      showMain();
    } })),
    byAddress: () => goTab('overview'),
    lookAgain: () => discovery.probe(),
    again: again ? { label: s.link.busy ? t('Take Over {name}', { name: host }) : t('Connect to {name}', { name: host }), click: () => link.connect(true) } : null,
    disconnect: connected ? { label: t('Disconnect {name}', { name }), click: () => { proximityLock?.cancel(); link.disconnect(); } } : null,
    update: s.updates && s.updates.available ? { label: t('Download TwinDesk {version}…', { version: s.updates.latest }), click: showUpdateWindow } : null,
    rezume: plugins ? plugins.trayItems('rezume') : [], // ReZume's items (the ReZume plugin's ctx.tray)
    fileShelf: showFileShelf,
    open: showMain,
    quit: () => app.quit(),
  })));
}

// Audio › Microphone: loaded the first time one of its switches is on (each change applies it).
function loadMic() {
  if (mic || !(settings.audio.micSend || settings.audio.micReceive)) return mic;
  const { Mic } = require('../shared/mic.js');
  mic = new Mic({ switchedOff: !!sound.switchedOff, link, cfg: () => settings.audio, onChange: pushState });
  return mic;
}

app.on('before-quit', () => {
  if (fileShelf) fileShelf.shutdown();
  proximityLock?.shutdown();
  if (localApi) localApi.stop();
  if (web) web.shutdown();
  if (mic) mic.shutdown();
  quitting = true;
  theme.stop();
  saveBounds();
  if (discovery) discovery.stop();
  if (pcScreen) pcScreen.shutdown();
  if (pcApps) pcApps.shutdown();
  if (peerApps) peerApps.shutdown();
  desktopApps.shutdown();
  if (notifs) notifs.shutdown();
  if (phoneViews) phoneViews.shutdown();
  if (wired) wired.stop();
  if (phone) phone.bridge.adb.killServer();
  if (kvm) kvm.shutdown(); // gives back any captured input and stops the helper
  loopback.shutdown();
});

// Closing the main window only hides it while there is a tray; the app lives there until Quit.
app.on('window-all-closed', () => { if (!tray) app.quit(); });
