// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Main process: lifecycle, windows, tray, IPC and the state pushed to the main window.
// Launch: a package's modules come from one file, their compiled code kept on disk (shared/apppack.js).
// Nothing changes where neither can be: they're read and compiled one by one.
try { require('../shared/apppack.js').start(require('path').join(__dirname, '..')); } catch {}
const Mods = require('../shared/modules.js'); // General › Modules: the ones off at start aren't loaded
const MenuItems = require('../shared/menuitems.js'); // General › Right-click menu
const FolderMenu = require('../shared/foldermenu.js'); // the file manager's Share this folder
let ownSound = null; // This device's extra speakers (own-sound.js)
let modulesAtStart = [];
const Engines = require('../shared/engines.js'); // General › Advanced › Engines in use
const { lanType } = require('../shared/lantype.js'); // Wi-Fi or Ethernet for Overview (#140)
const { app, BrowserWindow, Tray, Menu, nativeImage, nativeTheme, Notification, shell, globalShortcut, systemPreferences } = require('electron');
require('../shared/wallpaper.js').install(); // Home's This computer card: the desktop picture, small
const Look = require('../shared/look.js');
const { Updates } = require('../shared/updates.js');
const { aboutInfo } = require('../shared/about.js');
const { execFile } = require('child_process');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const P = require('../shared/protocol.js');
const { createPhoneBatteryWatch, showDesktopNotification } = require('../shared/battery-alerts.js');
const { createDisconnectWatch, showDisconnectNotification } = require('../shared/disconnect-alerts.js');
const { receivedDir } = require('../shared/received.js'); // General › Received files
const CL = require('../shared/cursorlock.js');
const trayMenu = require('../shared/traymenu.js');
const I18n = require('../shared/i18n.js');
let i18n = I18n.create('en');
const t = (...args) => i18n.t(...args);
const store = require('./store');
const { Discovery, interfaces, isIPv4, ipToInt } = require('./discovery');
const Link = require('./link');
const Peer = require('./peer');
const { Server } = require('./server');
const { installProximityLock } = require('../shared/proximity-lock-desktop.js');
const { Pairing: HostPairing } = require('./hostpair');
const identity = require('./identity');
const Screen = require('./screen');
const Clip = require('./clip');
const setupIpc = require('./ipc');
const { HistoryKeeper } = require('../shared/histkeeper.js');
const Helper = require('./helper');
const Kvm = require('./kvm');
const firewall = require('./firewall');
const FileDrop = require('./filedrop');
const Smb = require('./smb');
const Apps = require('./apps');
const Sound = require('./sound');
const FileRecv = require('./filerecv');
const DragRecv = require('./dragrecv');
const Sshd = require('./sshd');
const PcScreen = require('./pcscreen');
const PcApps = require('./pcapps');
const PeerApps = require('./peerapps');
const Sender = require('./sender');
const Vdd = require('./vdd');
const Hud = require('./hud');
const Notifs = require('./notifs');
const { Ancs } = require('../shared/ancsmanager.js');
const { Explorer } = require('./explorer');
const { DevCtl } = require('../shared/devctl.js');
const { DevLocal } = require('../shared/devlocal.js');
const { startAdbQr } = require('../shared/adbqr.js');
const FileClip = require('./fclip');
const Wake = require('./wake');
const SendTo = require('./sendto');
const { PairSync } = require('./pairsync');
const { PhoneLink } = require('./phone-link');
const { Wired } = require('./wired');
const { PhoneDrive } = require('./phonedrive');
const { Phone } = require('./phone');
const { PhoneBridge } = require('./phone-bridge');
const { PhoneViews } = require('./phoneview');
const { BleHost, BleGuest, BlePhones } = require('../shared/blepipe.js');
const { wifiQuiet } = require('../shared/blepolicy.js');
const { NetLink } = require('../shared/netlink.js');
const { Wifi } = require('./wifi');
const { normalize, apply: applySettings } = require('./settings');

// Packaged: electron-builder's appId is the shortcut's AppUserModelID. In development Windows
// only shows toasts for an id it knows, and electron.exe's path works.
// The Store's MSIX: the package's own app id (storepkg.js).
const Store = require('./storepkg');
const AUMID = Store.STORE ? Store.AUMID : app.isPackaged ? 'org.macshare.windows' : process.execPath;

app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');
// Every sent video frame says "show me now" (RTP playout delay 0/0), the lowest latency
// whatever the viewer app does; a viewer in "Smooth" playback adds its own small buffer on top
// (jitterBufferTarget). FlexFEC repairs lost packets without a resend round trip; it costs bandwidth
// only while packets are lost. The Mac sets the same trials.
app.commandLine.appendSwitch('force-fieldtrials', 'WebRTC-ForceSendPlayoutDelay/min_ms:0,max_ms:0/WebRTC-FlexFEC-03/Enabled/WebRTC-FlexFEC-03-Advertised/Enabled/');
// Renamed MacShare → TwinDesk: settings, pairing and keys stay in the folder they've always been
// in (Electron would follow the new product name). A dev copy's --user-data-dir still wins.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'MacShare'));
require('../shared/applog.js').start(app); // console.* and crashes into the log folder, both apps
require('../shared/watchdog.js').start(app); // a main thread stuck for good (a hung GPU process): logged, started again
require('./encoder').start(app); // General › Advanced › Hardware encoder (#133), both apps: a switch read at startup
// Screen share codec (shared/screencodec.js): H.265 available in WebRTC, so the
// Encoder setting works on the next share. One enable-features switch for the app: Chromium keeps only the last one.
{
  const codec = require('../shared/screencodec.js');
  const on = codec.features([]);
  if (on) app.commandLine.appendSwitch('enable-features', on);
}
require('../shared/plugin-stream.js').register(); // what plugins stream to their pages: before ready, both modes
// Multi-device switched on (multi.js, docs/multi-device.md): mesh/main.js runs instead of everything below.
if (require('./multi').on()) return void require('./mesh/main.js');
if (!app.requestSingleInstanceLock()) {
  require('../shared/applog.js').handover(); // the "started" line above was this start's
  app.quit();
} else {
  Menu.setApplicationMenu(null); // its accelerators would steal keys meant for the Mac
  app.setAppUserModelId(AUMID); // toasts need it; the installer's shortcut carries the same id
  // A pinned Mac app starts "TwinDesk.exe --mac-app=<id>": open it, else show the window.
  // twindesk: links (a toast's Copy, Explorer's TwinDesk menu) come to this copy of TwinDesk.
  // The Store's MSIX declares twindesk: in its manifest; an NSIS install registers itself.
  if (Store.STORE) { /* the manifest's */ } else if (app.isPackaged) app.setAsDefaultProtocolClient('twindesk');
  else app.setAsDefaultProtocolClient('twindesk', process.execPath, [path.resolve(process.argv[1] || '.')]);
  app.on('second-instance', (_e, argv) => {
    if (argv.includes('--hidden')) return; // Windows' startup apps, after the Full KVM service started us at sign-in
    if (openLink(argv)) return;
    if (sendTo && sendTo.handle(argv)) return; // Explorer › Send to
    if (shareFolderArg(argv)) return; // Explorer › Share this folder
    if (!openMacAppArg(argv) && !openPhoneAppArg(argv)) showMain();
  });
  app.whenReady().then(start);
}

// twindesk:copy?code=… (a one-time code's Copy on a toast), twindesk:open?app=… (the toast itself:
// the app on the phone), twindesk:go?tab=… (a page). True: it was one of them.
function openLink(argv) {
  if (explorer && explorer.handle(argv)) return true; // Explorer's TwinDesk › Import / Capture from phone
  const a = (argv || []).find((x) => /^twindesk:/i.test(String(x)));
  if (!a) return false;
  let u;
  try { u = new URL(a); } catch (_) { return true; }
  const q = u.searchParams;
  const what = u.pathname.replace(/^\/+/, '');
  if (what === 'copy' && /^\d{3,10}$/.test(q.get('code') || '')) {
    require('electron').clipboard.writeText(q.get('code'));
    if (hud) hud.show('clip', { key: 'Code copied' });
  } else if (what === 'open' && notifs && notifs.onClick && q.get('app')) {
    notifs.onClick({ app: q.get('app').slice(0, 200), appName: (q.get('name') || '').slice(0, 100) });
  } else if (what === 'go' && q.get('tab')) {
    goTab(q.get('tab').slice(0, 30));
  }
  return true;
}

let mainWin = null;
let tray = null;
let trayKey = '';
let hud = null;
let about = null; // shared/about.js, read once for the About page
let quitting = false;
let discovery = null;
let link = null;
let padShare = null; // controller sharing with the other computer (shared/pad-share.js)
let iosNet = null; // shared/iosnet.js: iPhones on a USB cable
let settings = null;
const batteryAlerts = createPhoneBatteryWatch({
  getEnabled: () => settings?.notifs?.batteryAlerts === true,
  notify: (alert) => showDesktopNotification(alert, { Notification, t, onClick: () => { if (!quitting) showMain(); } }),
});
// Notifications › Disconnect alerts (shared/disconnect-alerts.js): a phone that drops and stays away.
const disconnectAlerts = createDisconnectWatch({
  getEnabled: () => settings?.notifs?.disconnectAlerts === true,
  notify: (alert) => showDisconnectNotification(alert, { Notification, t, onClick: () => { if (!quitting) showMain(); } }),
});
let awake = null; // shared/keepawake.js
let device = null;
let drive = null; // File Sharing › TwinDesk Drive (shared/drive-host.js), only once it's on
let folders = null; // File Sharing › Shared folders and the Share folder sheet (shared/folders-host.js)
let drop = null; // Drop: one conversation with every device (shared/drop-host.js)
let plugins = null; // the plugins: {open, query()}
let unlocker = null; // Biometric unlock from this PC (shared/unlock-client.js)
let screen = null;
let clip = null;
let historyKeeper = null; // Clipboard and Notifications › History: kept encrypted when asked (shared/histkeeper.js)
let camShare = null; // Camera tab: the cameras of the two computers (shared/camshare.js)
let vcam = null; // Camera: the running camera's picture, to the tab and the virtual camera (shared/vcam.js, vcam.js)
let nowPlaying = null; // what plays on the phone, for the Overview's media controls (shared/nowplaying.js)
// Audio › Media icon in the tray (shared/mediatray.js): Play/Pause for what plays on the phone, beside our own icon.
const mediaTray = require('../shared/mediatray.js').createMediaTray({
  electron: { Tray, Menu, nativeImage, nativeTheme }, nowPlaying: () => nowPlaying, t,
  getEnabled: () => !!(settings && settings.audio && settings.audio.mediaTray && settings.audio.phoneMedia !== false),
});
let btAudio = null; // the phone's sound here over Bluetooth (shared/btaudio.js)
let rezume = null; // ReZume (shared/rezume.js), only once it's turned on
let rezumeShelf = null; // … its notification and taskbar button (shared/rezume-shelf.js)
let helper = null;
let ancs = null; // an iPhone's notifications/calls/now-playing/battery over Bluetooth (windows/ancs.js), opt-in
let ancsCalls = null; // its calls (shared/ancscall.js)
let terminal = null; // only while Terminal is on (loadTerminal)
let phoneServer = null; // the phones' session (PhoneLink), for features loaded later
let fileDrop = null;
let fileQueue = null; // File Sharing › Transfers (shared/transfers.js)
let localApi = null; // General › Local API (shared/localapi.js), made with fileDrop
let flick = null; // the animation of files over an edge (shared/flick.js)
let fileShelf = null; // File Shelf: its windows (shared/file-shelf.js FileShelves), made when first opened
let taskAlerts = null; // Local API › task alerts (shared/task-alerts.js); its server attaches when it is up
let smb = null;
let apps = null;
let sound = null;
let mic = null; // Audio › Microphone (shared/mic.js), loaded only while one of its switches is on
let pcScreen = null;
let pcApps = null;
let peerApps = null; // The other PC's apps here
let vdd = null;
let wake = null;
let updates = null;
let updateNote = null; // the update notification, kept so it isn't collected before a click
let sendTo = null;
let pairSync = null;
let fileRecv = null;
let notifs = null;
let explorer = null; // Explorer's right-click › TwinDesk (explorer.js)
let classicEntry = null; // whether the classic menu (explorer.js) is the one to show; null: not known yet
let shellMenu = null; // Windows 11's first-level right-click menu (shellmenu.js)
let iosSign = null; // shared/iossign.js: TwinDesk iPhone
let pcNowRef = null; // what plays here (shared/pcnow.js), for Calls › Pause what plays here
let devctl = null; // Overview's controls of the other device, and this PC's for it (shared/devctl.js)
let chats = null; // Messages' chat apps from a phone, kept per phone (shared/chats.js)
let fileClip = null;
let sshd = null;
let kvm = null;
let lockKey = null; // the cursor lock key at home (shared/cursorlock.js)
let wired = null; // wired.js, with the phone
let tailTurn = null; // shared/tailturn.js, WebRTC relay bound only to Tailscale IPv4
let hostServer = null; // server.js, once the certificate exists
let proximityLock = null;
let phoneState = null; // each phone's Do Not Disturb, near or away (shared/phonestate.js)
let phone = null; // A phone as the peer: phone.js (its .bridge: phone-bridge.js)
let phoneViews = null; // its screen and apps in windows here (phoneview.js)
let phoneRemote = null; // its Remote page: touchpad, keyboard and gamepad here (shared/phone-remote.js)
let phoneDrive = null; // its storage as a drive here (phonedrive.js)
let bleHost = null; // Bluetooth, for devices not on this network: we host (blepipe.js)
let bleGuest = null; // … we connect to a host
let blePhones = null; // phones that advertise: we connect to them (a PC's Bluetooth often can't advertise)
let bleOff = false; // General's Turn off Bluetooth on Wi-Fi connections, in effect (bleQuiet)
const bleQuiet = wifiQuiet();
let net = null; // Wi-Fi for a session through Bluetooth (netlink.js)
let wifi = null; // this PC's Wi-Fi for it: hosting, joining (wifi.js)
let lastMode = 'home';
let web = null; // TwinDesk Web (shared/web/webwire.js): browsers and iPhones as devices of their own
let fw = { checking: true, ok: null, message: 'Checking…' }; // firewall self-check
// Started at sign-in (tray only), or by a pinned Mac app's shortcut (that app only).
const startHidden = process.argv.includes('--hidden') || process.argv.some((a) => a.startsWith('--mac-app=') || a.startsWith('--phone-app='));
let pendingMacApp = null; // {id, until}: opened once the Mac connects (2 min)
let lastPairPhase = null;

function loadDevice() {
  let d = store.read('device.json', null);
  if (!d || typeof d.id !== 'string') {
    d = { id: crypto.randomUUID() };
    store.write('device.json', d);
  }
  return { id: d.id, name: os.hostname() + (process.env.TWINDESK_PREVIEW ? ' (4.0 preview)' : '') };
}

function start() {
  device = loadDevice();
  settings = normalize(store.read('settings.json', {}));
  modulesAtStart = settings.modules.off; // fixed for this run: the window's scripts are
  require('../shared/edition.js').moduleOff(modulesAtStart.includes('fullkvm')); // General › Modules › Full KVM, before the helper is made
  require('../shared/ports.js').use(settings.app); // General › Advanced: the TCP and UDP ports, before anything listens
  require('../shared/inputlane.js').setLaneProtocol(require('../shared/ports.js').one() ? 'tcp' : settings.app.inputProtocol); // General › Advanced, before any lane binds
  hideShares(); // before the first window
  // Quiet links (#143): an idle session stops pinging every second; General › Advanced › Keep pinging.
  require('../shared/quiet.js').use(() => !!(settings && settings.app && settings.app.keepPinging === true));
  require('../shared/tailnet.js').use(() => !(settings && settings.net && settings.net.tailscale === false)); // General › Tailscale (#161)
  i18n = I18n.create(I18n.resolveLanguage(settings.ui.language, app.getLocale()));

  discovery = new Discovery({ ...device, rc: true }); // a paired Android may come back by itself after a long drop (#266)
  discovery.on('change', pushState);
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
  }); // a Mac wants to connect: Pair is focused
  discovery.start();

  // link = the peer layer (peer.js): guest of a Mac or another computer, or host of a PC/Linux.
  // Every feature below talks to it as it talked to link.js.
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
  // General › Keep the display awake while a computer is connected, or Always (shared/keepawake.js, #240).
  awake = require('../shared/keepawake.js').keepAwake(() => settings.app.keepAwake !== false && (settings.app.keepAwakeAlways === true || (link && link.status.state === 'connected' && !(link.current && P.isPhoneOs(link.current.os)))));
  link.setPlain(settings.files.plain === true); // Files › Encrypt file transfers
  if (settings.drive.on || (settings.drive.folders || []).length) loadDrive(); // Drive, or shared folders
  require('../shared/drive-wake.js').driveWake((t, fn) => link.on(t, fn), () => drive, loadDrive); // a computer's shared folder offered here
  // Drop (shared/drop.js): one conversation with every TwinDesk device, through this app's links.
  if (!modulesAtStart.includes('drop')) drop = require('../shared/drop-host.js').start({ selfId: device.id, name: () => device.name, os: P.OS.WIN, settings: () => settings, save: saveSettings, push: pushState, link }, () => mainWin);
  // Plugins (shared/plugins-app.js, docs/plugins.md): the Plugins window, and the store's plugins that are on.
  plugins = require('../shared/plugins-app.js').start({ system: 'win', modules: () => Mods.view(settings.modules, modulesAtStart), language: () => i18n.locale, id: () => device.id, name: () => device.name, updates: () => settings.updates.auto !== false, link,
    deps: () => ({ flick, settings, t, goTab, discovery, notifs, devctl, kvm, helper, actions: ipc.calls, phone, views: phoneViews, fileRecv, files: fileDrop, api: localApi && localApi.actions, hub: loadHub, shelf: showFileShelf }) }, () => mainWin);
  // Controller sharing (the Controller page, shared/pad-share.js): a controller here plays on the other
  // computer, or its controller here. Nothing runs until it's shared or one is offered.
  padShare = new (require('../shared/pad-share.js').PadShare)({
    ...require('../shared/pad-share.js').PadShare.link(link),
    getSettings: () => settings, save: saveSettings, loadPad: () => require('./gamepad'), onChange: pushState,
  });
  link.on('welcome', () => { const c = link.current; if (c && c.deviceId) padShare.hello(c.deviceId); });
  // Shared folders (shared/folders-host.js): the File Sharing card, and the sheet the file manager's Share folder opens.
  folders = require('../shared/folders-host.js').foldersHost({
    settings: () => settings, save: saveSettings, push: pushState, getDrive: () => drive, folders: () => folders, loadDrive,
    on: (t, fn) => link.on(t, (m) => fn(m)),
    phoneShare: () => { const h = hub || (phoneLink ? loadHub() : null); return h && h.share; },
    devices: () => (() => { const v = peerView(); return v && v.id ? [{ id: v.id, name: v.name, os: v.os }] : []; })(),
    pick: async () => { const r = await require('electron').dialog.showOpenDialog(mainWin, { properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? '' : r.filePaths[0] || ''; },
    show: () => goTab('files'),
    open: (f) => require('electron').shell.openPath(f),
  });
  // The files engine (shared/fx2.js) stays up while a paired computer is on the network: a session with it
  // then starts without waiting for it. Otherwise it isn't running (19 MB): a connection coming or going starts it.
  const fx2Known = (d) => !!(guest.pairing && guest.pairing.macId === d.id) || !!(link.pairing && link.pairing.list().some((p) => p.id === d.id));
  const fx2Nearby = () => { if (link.fx2) link.fx2.need('nearby', [...discovery.found.values()].some(fx2Known)); };
  discovery.on('change', fx2Nearby);
  fx2Nearby();
  startHost(guest);
  link.onState(() => {
    discovery.wantProbes = link.snapshot().link.state !== 'connected'; // probe every 10 s only while not connected
    fx2Nearby(); // paired or forgotten meanwhile
    pushState();
  });
  clip = new Clip(link, () => settings.clipboard, pushState, { popup: (kind, text) => hud && hud.show(kind, text), peerName, frontExe: async () => { const r = helper && helper.running !== false ? await helper.request('frontActivity', {}, 1500).catch(() => null) : null; return r && typeof r.exe === 'string' ? path.basename(r.exe) : ''; } });
  devctl = new DevCtl({
    watching: () => !!(mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && !mainWin.isMinimized()), // Overview may show the other side's controls (shared/devctl.js Looking)
    link, local: new DevLocal(), version: app.getVersion(), peerName, adb: () => {
    const br = phone && phone.bridge;
    return br && br.state === 'ready' && br.serial ? { adb: br.adb, serial: br.serial } : null;
  } });
  devctl.on('change', pushState);
  app.on('browser-window-focus', () => devctl && devctl.look()); // back on screen: a fresh state of the other side now
  // TwinDesk iPhone (shared/iossign.js): TwinDesk for iPhone signed with the person's Apple ID.
  if (!modulesAtStart.includes('iossign')) iosSign = require('../shared/iossign-host.js').create({ // off in General › Modules: not loaded
    app, safeStorage: require('electron').safeStorage, link,
    near: { list: () => (bleHost ? bleHost.list() : []), invite: (devId) => bleHost && bleHost.invite(devId) }, // iPhones linked over Bluetooth
    usbSerials: () => (iosNet ? iosNet.view.devices.filter((x) => x.app).map((x) => x.serial) : []),
    onChange: pushState,
    t, open: () => goTab('iossign'), // TwinDesk expired on the device: its notification opens this page
  });
  // ReZume off here (not loaded): still answer the other side's policy, so it shows ReZume as off
  // here, not missing, and offers nothing.
  link.on(P.T.RZ_POLICY, () => { if (!rezume) link.send({ t: P.T.RZ_POLICY, on: false, web: false, docs: false, apps: false, push: false }); });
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
  screen = new Screen({
    link,
    clip,
    inputAllowed: () => !kvm || kvm.mode === 'home', // no Monitor 2 input while driving or driven
    settings,
    saveSettings,
    onChange: pushState,
    isQuitting: () => quitting,
  });
  loadTerminal(); // only while it's on
  sshd = new Sshd({ link, settings, save: saveSettings, onChange: pushState });
  // The queue of files, both ways (File Sharing › Transfers, shared/transfers.js).
  const transfers = require('../shared/transfers.js').setup({ data: app.getPath('userData'), shell, onChange: pushState, shown: () => !!mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && !mainWin.isMinimized() });
  fileDrop = new FileDrop({ link, settings, tx: transfers.tx, outboxFile: path.join(app.getPath('userData'), 'outbox.json'), peer: () => { const v = link.snapshot().session; return v ? { id: v.id || v.name || '', name: v.name || '' } : null; }, onProgress: (v) => { screen.sendDropProgress({ ...v, peerName: peerName() }); pushState(); } });
  {
    const { LocalApi } = require('../shared/localapi.js');
    if (!taskAlerts) taskAlerts = new (require('../shared/task-alerts.js').TaskAlerts)();
    localApi = new LocalApi({ dir: app.getPath('userData'), actions: {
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
      }),
    } });
    if (settings.app.localApi) applyLocalApi();
  }
  screen.fileDrop = fileDrop;
  apps = new Apps({ link, allowed: () => settings.macApps.on, getLanguage: () => i18n.locale, getMonitor: () => screen.win, popup: (kind, text) => hud && hud.show(kind, text), peerName, onChange: pushState, onWatch: () => screen.policy() });
  screen.apps = apps;
  sound = new Sound({ link, settings, save: saveSettings, onChange: pushState }); // save: the mixer's routes (shared/sound-route.js)
  loadMic();
  smb = new Smb({ link, settings, save: saveSettings, onChange: pushState });
  helper = new Helper();
  require('./syscapture').useHelper(helper); // Send sound: this PC's sound without TwinDesk's own (no loop both ways)
  ownSound = new (require('../shared/own-sound.js').OwnSound)({ settings: () => settings, save: saveSettings, onChange: pushState, capture: require('./syscapture'), dir: __dirname, unsupported: 'Needs Windows 10 build 20348 or later: TwinDesk would hear its own copies and echo' }); // This device's extra speakers (the mixer), from the same capture
  ownSound.apply();
  require('../shared/web/pcmedia.js').PcMedia.useHelper((cmd, args) => helper.request(cmd, args, 8000)); // what plays, without PowerShell
  if (require('../shared/edition.js').fullKvm()) require('./fullkvm/manager.js').attach({ helper, link, name: () => device.name, settings: () => settings, save: saveSettings }); // the Full KVM build: its tab and service (docs/full-kvm.md)
  // Biometric unlock from this PC (shared/unlock-client.js): Windows Hello unlocks the partner when it allows computers.
  unlocker = require('../shared/unlock-client.js').unlockClient({
    link, signer: require('../shared/unlock-client.js').helloSigner(helper), settings: () => settings, save: saveSettings, push: pushState,
    name: (pid) => (pid ? peerName() : device.name), // the partner as this PC paired with it
  });
  screen.helper = helper; // Wi-Fi low-latency mode while a screen is shown (Wlan.cs)
  clip.useHelper(helper); // its "clipboard" event: something was copied
  fileRecv = new FileRecv({ link, helper, settings, onChange: pushState, tx: transfers.tx, partials: transfers.partials, peer: () => { const v = link.snapshot().session; return v ? { id: v.id || v.name || '', name: v.name || '' } : null; } });
  fileQueue = transfers.list(fileDrop, () => [fileRecv]);
  const dragRecv = new DragRecv({ link, helper, settings, isDriven: () => kvm && kvm.mode === 'driven', onChange: pushState });
  kvm = new Kvm({ link, helper, clip, fileDrop, fileRecv, dragRecv, settings, save: saveSettings, onChange: onKvmChange });
  // Flick (shared/flick.js, docs/flick.md): the animation where files leave or come in over an edge. It only listens until then.
  if (modulesAtStart.includes('edgeflick')) require('../shared/flick-land.js').turnOff(); // General › Modules
  else {
    flick = new (require('../shared/flick.js').Flick)({ dragging: () => dragRecv.dragging, settings: () => settings, link, language: () => i18n.locale });
    flick.still = async (b) => (await helper.request('screenStill', require('electron').screen.dipToScreenRect(null, b), 400)).image || ''; // for ours to bend (Still.cs)
    kvm.onFlick = (e) => flick.cross(e);
    kvm.onStrip = (m) => flick.strip(m, (side, at) => kvm.flickTo(side, at), (paths) => require('../shared/flick-land.js').sendFlick(fileDrop, paths));
  }
  kvm.laneReady.then(laneGo);
  require('../shared/applog.js').linkStats(() => kvm.linkSample()); // the link's line in the log every 30 s
  hud = new Hud(() => settings);
  hud.keep = () => link.status.state === 'connected';
  link.on('welcome', () => hud.warm());
  link.on('closed', () => hud.idle());
  // Cursor sharing switched on/off (hotkey double-tap, tray, or the other computer): the big card.
  // ble: Over Bluetooth was switched (kvm.setShared through Bluetooth).
  kvm.onLinked = (on, here, ble) => {
    const p = peerView();
    const name = link.snapshot().link.state === 'connected' && p ? p.name : '';
    const key = P.hotkeyName(settings.keys.hotkey, 'win');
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
  // The lock key at home: a global shortcut, held while connected (pushState syncs it).
  lockKey = new CL.GlobalLockKey(globalShortcut, () => kvm.toggleLock());

  vdd = new Vdd({ helper, onChange: pushState });
  // Notifications both ways, Send files, copy/paste files with shortcuts
  notifs = new Notifs({ link, helper, settings, save: saveSettings, selfIds: [AUMID, 'org.macshare.windows'], peerName, onChange: pushState });
  // An iPhone's own notifications, incoming calls, now-playing and battery over Bluetooth (ANCS, no app
  // on the phone; windows/ancs.js). Off by default: each finished signal goes to a sink below — a toast
  // for a notification or ringing call, the phone tile for battery, the media card for now-playing.
  ancs = new Ancs({
    helper, getSettings: () => settings,
    sinks: {
      notif: (item) => notifs && notifs.showPhone(item, (peerView() || {}).name || t('iPhone')),
      call: () => ancsCalls && ancsCalls.ring(),
    },
    onChange: () => { if (ancsCalls) ancsCalls.apply(); if (ancs && ancs.app) ancs.app.tell(); pushState(); },
    save: (dev) => { const was = settings.ancs.dev; if (was && was.addr === dev.addr && was.name === dev.name) return; settings.ancs.dev = dev; saveSettings(); },
  });
  // Its contacts and past calls, once the iPhone allows Sync Contacts (shared/ancsbook.js).
  ancs.book = new (require('../shared/ancsbook.js').AncsBook)({
    helper, name: () => ancs.name || (settings.ancs.dev && settings.ancs.dev.name) || 'iPhone',
    allowed: () => settings.ancs.book === true, allow: (v) => { settings.ancs.book = v; saveSettings(); }, onChange: () => ancs.onChange(),
  });
  // Its texts, answered from the Messages page (shared/ancstext.js).
  ancs.text = new (require('../shared/ancstext.js').AncsText)({ helper, name: ancs.book.name, log: ancs.log, book: () => ancs.book.contacts });
  // Its calls in the call window, and on this computer after Answer where that's possible (shared/ancscall.js).
  ancsCalls = new (require('../shared/ancscall.js').AncsCalls)({
    ancs, on: () => settings.ancs.talk !== false, rings: () => settings.ancs.ring !== false, onChange: pushState,
    soundSettings: () => shell.openExternal('ms-settings:sound').catch(() => {}),
    makeAudio: Store.STORE ? null : (opts) => require('./callaudio.js').create({ helper, guard: true, picks: () => ({ mic: settings.ancs.mic || '', out: settings.ancs.out || '' }), ...opts }),
    picks: () => ({ mic: settings.ancs.mic || '', out: settings.ancs.out || '' }),
    bridge: Store.STORE ? null : (fn) => new (require('../shared/callbridge.js').CallBridge)(fn),
    show: (h) => { callwin = callwin || require('../shared/callwin.js'); callwin.update(h, { corner: 'bottom', open: () => goTab('iossign'), getLanguage: () => i18n.locale }); },
    close: () => callwin && callwin.close(),
  });
  historyKeeper = new HistoryKeeper({ dir: app.getPath('userData'), clip, notifs, changed: pushState });
  fileClip = new FileClip({ link, helper, fileDrop, fileRecv, dragRecv, settings, peerName, popup: (kind, text) => hud.show(kind, text), onChange: pushState });
  // A paste Windows copies itself (dragrecv.js) — its files skip filerecv.js.
  fileRecv.claims = (m) => dragRecv._pasteOf(m);
  dragRecv.onPasted = (b) => fileClip.pasted(b);
  kvm.fileClip = fileClip; // Our copy/paste shortcut while driving → fclip.key
  fileClip.kvm = kvm; // …also when the keyboard isn't shared
  sendTo = new SendTo({ link, fileDrop, peerName: () => (peerView() || {}).name || '', popup: (kind, text, sub) => hud.show(kind, text, sub), shown: () => MenuItems.names(settings.app.menu).includes('sendto') });
  shellMenu = new (require('./shellmenu').ShellMenu)({ t, markFile: path.join(app.getPath('userData'), 'shellmenu.json'), items: () => settings.app.menu,
    onClassic: (on) => { classicEntry = on; if (explorer) explorer.install(on); } }); // one TwinDesk in the menu: the first-level one, or the classic one
  shellMenu.start();
  // Copy/paste and Send files show progress in the popup, like a drag. Receiving: every
  // batch that takes longer than a moment; sending: batches over 5 MB.
  const pct = (n, total) => Math.min(99, Math.floor((n / total) * 100));
  let lastPopup = 0;
  const progressPopup = (kind, text, done) => {
    const now = Date.now();
    if (!done && now - lastPopup < 250) return;
    lastPopup = now;
    hud.show(kind, text);
  };
  // …and in a notification with a live progress bar (the helper's Toast.cs), one each way.
  const live = { recv: 0, send: 0 }; // when each toast was last updated (0: none showing)
  const liveToast = (tag, title, got, total) => {
    if (Date.now() - live[tag] < 500) return;
    live[tag] = Date.now();
    helper.send('toastProgress', { aumid: AUMID, tag, title, status: peerName(), value: total ? got / total : -1, label: total ? pct(got, total) + ' %' : '' });
  };
  const liveDone = (tag, title, text) => {
    if (!live[tag]) return;
    live[tag] = 0;
    helper.send('toastDone', { aumid: AUMID, tag, title, text });
  };
  fileRecv.onBatchProgress = (b) => {
    if (!b.flick && Date.now() - b.at < 400) return; // small batches: only the "Pasted" / "Received" popup
    const part = b.total ? pct(b.got, b.total) : pct(b.done, b.count);
    const key = b.kind === 'paste'
      ? b.count === 1 ? 'Pasting {count} file from {name}' : 'Pasting {count} files from {name}'
      : b.count === 1 ? 'Receiving {count} file from {name}' : 'Receiving {count} files from {name}';
    const vars = { count: b.count, name: peerName(), percent: part };
    progressPopup('driven', { key: key + ' · {percent} %', vars });
    liveToast('recv', t(key, vars), b.total ? b.got : b.done, b.total || b.count);
  };
  fileDrop.onBatchProgress = (b) => {
    if (!b.flick && !(b.bytes > 5 * 1024 * 1024)) return; // a flick: always
    const file = b.itemCount > 1 ? { key: '{count} items', vars: { count: b.itemCount } } : b.name;
    const label = b.itemCount > 1 ? t('{count} items', { count: b.itemCount }) : b.name;
    if (b.done) {
      if (b.flick) live.send ||= 1;
      liveDone('send', b.ok ? t('Sent {file}', { file: label }) : t('Not everything arrived'), t(b.ok ? 'On {name}' : 'On {name}: some files didn’t make it', { name: peerName() }));
      return progressPopup('away', { key: b.ok ? 'Sent {file} to {name}' : 'Not everything arrived on {name}', vars: { file, name: peerName() } }, true);
    }
    progressPopup('away', { key: 'Sending {file} to {name} · {percent} %', vars: { file, name: peerName(), percent: pct(b.sent, b.bytes) } });
    liveToast('send', t('Sending {file}', { file: label }), b.sent, b.bytes);
  };
  link.on('closed', () => {
    liveDone('recv', t('Files stopped'), t('{name} disconnected', { name: peerName() }));
    liveDone('send', t('Files stopped'), t('{name} disconnected', { name: peerName() }));
  });
  fileRecv.onBatch = (b) => {
    if (b.flick) live.recv ||= 1; // said also when it was in at once
    liveDone('recv', b.files ? t(b.files === 1 ? 'Received {count} file' : 'Received {count} files', { count: b.files }) : t('Nothing arrived'), b.files ? t('From {name}', { name: peerName() }) : '');
    if (b.kind === 'send' && phonePhoto && phonePhoto.arrived(b.placed)) return; // photo: copied; scan: the PDF stays in received files
    if (rezume && rezume.received(b)) return; // a document taken here: it opens
    if (b.kind === 'paste') fileClip.pasted(b);
    else if (b.files) hud.show('driven', { key: b.files === 1 ? 'Received {count} file from {name}' : 'Received {count} files from {name}', vars: { count: b.files, name: peerName() } });
  };
  wake = new Wake({ link, settings, save: saveSettings, onChange: pushState, address: () => ownAddresses()[0] }); // Wake over the network
  const sender = new Sender(link); // every rtc2 video session we send (screen, app windows)
  sender.on('stats', (_, s) => { screenStats = { codec: s.codec, encoder: s.encoder, at: Date.now() }; }); // Engines in use
  sender.codec = () => settings.pcScreen.codec; // Share screen › Encoder
  require('./native-screen').setting = () => settings.pcScreen.capture; // Share screen › Capture
  pcScreen = new PcScreen({ link, helper, sender, vdd, settings, inputAllowed: () => kvm.mode === 'home', onChange: pushState, needDriver: () => goTab('pc-mac') });
  pcApps = new PcApps({ link, helper, sender, settings, inputAllowed: () => kvm.mode === 'home', onChange: pushState });
  peerApps = new PeerApps({ link, settings, popup: (kind, text) => hud.show(kind, text), peerName, onChange: pushState });
  // Apps › Move windows: a window grabbed with the move key crossed with the pointer. A
  // copy of the other computer's window goes home there (peerapps.js); one of this PC's goes over (pcapps.js).
  kvm.onMoveWindow = (m) => {
    const wid = Number(m.moving);
    if (!wid || peerApps.returnWindow(wid)) return;
    if (settings.pcApps.moveWindows) pcApps.moveOut(wid, { x: Number(m.fromX), y: Number(m.fromY) });
  };
  helper.on('exit', pushState);
  // General › Lock together (#322, shared/locksync.js): this computer locked, the other one locks too.
  const lockSync = new (require('../shared/locksync.js').LockSync)({
    platform: 'win', helper, enabled: () => settings.app.lockTogether === true,
    send: (m) => { const c = link.current; if (c && !P.isPhoneOs(c.os)) link.send(m); },
  }).start();
  link.on('lock.now', () => lockSync.onMessage(peerName()));
  setupNet(guest);
  helper.start();
  helper.once('ready', () => vdd.check()); // switches a virtual monitor left on by a crash off
  // New releases on GitHub: a notification once per version, the tray item and About › Updates.
  // TwinDesk Portable (portable.js): a new version is downloaded by the browser, never installed by itself.
  updates = new Updates({
    current: app.getVersion(), platform: 'win', store: Store.STORE, ...(require('./portable').ON ? { selfUpdate: null, prefer: 'portable' } : {}), getSettings: () => settings, getLanguage: () => i18n.locale, save: saveSettings, onChange: pushState,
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
  // TwinDesk Web (web.js): an iPhone's (or any browser's) own pages here, beside the one session.
  web = require('./web').setupWeb({ flick: () => flick, deck: (bus) => (loadDeck() ? deck.web(bus) : null), settings: () => settings, save: saveSettings, pushState, t, device: () => device, helper, smb, notifs, fileClip, vdd, pcScreen,
    kvm: () => kvm, devctl: () => devctl, loadVcam });
  // File Sharing › Share by QR code (shared/qrshare-host.js): for a device without TwinDesk on this network.
  require('../shared/qrshare-host.js').installQrShare({ win: () => mainWin, saveDir: () => receivedDir(settings, app.getPath('downloads')), addresses: () => ownAddresses().filter((a) => isIPv4(a)).slice(0, 4), name: () => device.name });
  const ipc = setupIpc({
    padShare: () => padShare, // Controller sharing
    ownSound: () => ownSound, // This device's extra speakers (own-sound.js)
    showFileShelf, // File Shelf (shared/file-shelf.js)
    flick: () => flick,
    unlocker: () => unlocker,
    batteryAlerts,
    disconnectAlerts,
    takePhoto: () => !!phonePhoto && phonePhoto.take(),
    scanDocument: () => !!phonePhoto && phonePhoto.scan(),
    loadDrive,
    getDrive: () => drive, folders: () => folders,
    history: (r) => historyKeeper && historyKeeper.act(r),
    deck: () => loadDeck(),
    get fileRecv() { return fileRecv; },
    clearFiles: () => { fileDrop.last = null; if (fileDrop && fileDrop.sent) fileDrop.sent.length = 0; if (fileRecv) { fileRecv.last = null; if (fileRecv.clearRecent) fileRecv.clearRecent(); } if (kvm && kvm.dragRecv) kvm.dragRecv.last = null; pushState(); }, // Files › Recent › Clear: only the list
    fileQueue: () => fileQueue, iosSign: () => iosSign, devctl: () => devctl, chats: () => chats, explorer: () => explorer, qrPair: qrPairView, adbQr: adbQrDo, link, discovery, screen, clip, kvm, sshd, fileDrop, smb, apps, sound, pcScreen, pcApps, peerApps, vdd, notifs, fileClip, wake, updates, settings, save: saveSettings, push: pushState, buildState,
    get rezume() { return rezume; }, loadReZume,
    get phone() { return phone; }, get phoneViews() { return phoneViews; }, get camShare() { return camShare; }, get vcam() { return vcam; }, get phoneRemote() { return phoneRemote; }, get nowPlaying() { return nowPlaying; }, mediaTray, get btAudio() { return btAudio; }, get phoneDrive() { return phoneDrive; }, get terminal() { return terminal; }, loadRemote, setCamera, loadNowPlaying, loadBtAudio, loadMic, loadTerminal, connectPhoneDev, cancelPhoneInvite, hub: loadHub,
    get proximityLock() { return proximityLock; },
    get phoneState() { return phoneState; },
    get net() { return net; }, applyNet, joinHotspot, get ancs() { return ancs; }, tellBond, deviceName: () => device.name,
    checkFirewall, fixFirewall, setStartup, onApp: () => { hideShares(); updateTray(); applyLocalApi(); if (awake) awake.update(); }, onMenu: () => { if (shellMenu) shellMenu.apply(); if (explorer) explorer.apply(); }, onLanguage: changeLanguage, onLook: () => { applyLogo(); Look.applyTheme(nativeTheme, settings.ui.theme); applyTray(); } });
  Look.applyTheme(nativeTheme, settings.ui.theme);
  systemPreferences.on('accent-color-changed', () => pushState());
  pairSync = new PairSync({ link, settings, save: saveSettings, set: ipc.set }); // Two-way switches per pair
  nativeTheme.on('updated', () => { checkTaskbar(); pushState(); });
  loadReZume(); // only while it's on
  afterLane().then(() => link.start());

  link.on('welcome', () => { // a pinned Mac app started while the Mac wasn't connected
    if (pendingMacApp && Date.now() < pendingMacApp.until) openMacApp(pendingMacApp.id);
    pendingMacApp = null;
  });
  createTray();
  if (!startHidden) createMainWindow(); // in the tray: made when it's first opened
  if (!openLink(process.argv) && !sendTo.handle(process.argv) && !shareFolderArg(process.argv) && !openMacAppArg(process.argv)) openPhoneAppArg(process.argv);
  setTimeout(checkFirewall, 3000);
  if (process.argv.includes('--test-monitor')) screen.open(true); // dev: ?test=1 pattern
}

// The first session, either way, waits for the helper's input lane (kvm.laneReady), so it's native
// from the start: about 0.3 s at launch, at most LANE_WAIT_MS when the helper doesn't answer.
const LANE_WAIT_MS = 1500;
let laneGo;
const laneGate = new Promise((r) => (laneGo = r));
const afterLane = () => Promise.race([laneGate, new Promise((r) => setTimeout(r, LANE_WAIT_MS))]);

// Host role: our own server, once the certificate exists (made on first start).
async function startHost(guest) {
  try {
    const id = await identity.load();
    await afterLane();
    if (quitting) return;
    discovery.self.fp = id.fp; // beacons carry it now
    const server = new Server(id);
    if (taskAlerts) taskAlerts.attach(server); // the phones of this computer (Local API › task alerts)
    discovery.self.port = server.port;
    // A phone's hello takes the session: the computer we're a guest of is dropped (yieldTo).
    const pairing = new HostPairing(server, { id: device.id, name: device.name, fp: id.fp }, { busy: () => guest.authed, yieldTo: () => guest.yieldSession(), keep: () => settings.net.keepDevice === true });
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
      if (P.isPhoneOs(ctx.os)) { batteryAlerts.begin(ctx); disconnectAlerts.begin(ctx); }
      else batteryAlerts.reset();
    });
    server.on('closed', (ctx) => { if (ctx && P.isPhoneOs(ctx.os)) { batteryAlerts.end(ctx); if (!quitting) disconnectAlerts.end(ctx); } });
    server.on('client', (ctx) => { if (ctx && ctx.os === P.OS.IOS) { iosCtxs.add(ctx); tellBleHost(ctx); } });
    server.on('closed', (ctx) => iosCtxs.delete(ctx));
    pairedIds = () => pairing.list().map((p) => p.id);
    if (ancs) ancs.app = new (require('../shared/ancsapp.js').AncsApp)({ ancs, server, paired: () => pairing.list(), mode: () => settings.ancs.mode });
    server.on(`t:${P.T.PHONE_INFO}`, (msg, ctx) => {
      if (liveClient(ctx) && P.isPhoneOs(ctx.os)) batteryAlerts.info(msg, ctx);
    });
    applyNet(); // your own relay, now that there's a server to hand its connections to
    bleHost = new BleHost({
      helper, server,
      info: () => ({ id: device.id, name: device.name.slice(0, 40), os: P.OS.WIN, port: server.port, fp: id.fp }),
      enabled: () => !bleOff && (settings.net.ble || settings.net.blePc),
      accept: (g) => (P.isPhoneOs(g.os) ? settings.net.ble : settings.net.blePc), // General's two Bluetooth switches
      // Quiet on Wi-Fi with an iPhone or iPad in the session or linked: its link stays (the helper's bleHold).
      hold: () => settings.net.ble && (iosNow() || bleHost.list().some((g) => g.os === P.OS.IOS)),
      // …but advertising until the iPhone or iPad in the session has linked (another device's link
      // kept it silent: an iPhone paired over Wi-Fi never found it, and fell back to nothing).
      holdAds: () => iosNow() && !bleHost.list().some((g) => g.id === link.current.deviceId),
      // Forced "PC hosts" (Connection › iPhone Bluetooth link): never give up advertising (the helper's
      // BleAdvertiseBackoff keeps retrying instead of letting the phone advertise instead).
      keepTrying: () => !bleOff && bleForceAds(),
    });
    bleHost.on('change', pushState);
    bleHost.on('state', () => { for (const c of iosCtxs) tellBleHost(c); }); // advertising came or went: the iPhones know
    discovery.extras.unshift(bleHost);
    blePhones = new BlePhones({ helper, server, hello: bleHost.info });
    blePhones.on('change', () => { applyAncs(); pushState(); });
    discovery.extras.push(blePhones);
    server.on('phoneFree', () => { guest.poke(); pushState(); });
    startPhone(server, pairing);
  } catch (e) {
    console.error('[host]', e.message);
    link.host = { on: false, error: 'No certificate: ' + e.message };
    pushState();
  }
}

// A phone as the peer (port of the Mac's): the sidebar tile and Phone page (phone.js), its screen,
// touch, mouse, keyboard and clipboard through wireless debugging (phone-bridge.js), and its
// screen and apps in windows here (phoneview.js).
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
  // Connect to a paired phone when it's nearby (General › Startup): only while this computer has no session.
  require('../shared/autophone.js').autoPhone({ on: () => settings.net.autoPhone === true, nearby: () => phone.nearby(), changes: [discovery, phone], powerMonitor: require('electron').powerMonitor,
    idle: () => !server.current && !server.phoneHolds() && !['connected', 'pairing'].includes(link.link.status.state), invite: (address) => discovery.invite(address, true) });
  // The phone's Keyboard page names this PC's hotkey (double-tap = everything back here).
  pl.on('client', (ctx) => P.isPhoneOs(ctx.os) && pl.sendToClient({ t: 'phone.mac', hotkey: P.hotkeyName(settings.keys.hotkey || P.HOTKEY_WIN, 'win') }));
  phone.bridge = new PhoneBridge({ server: pl, phone, getSettings: () => settings, clipboard: clip });
  phone.bridge.on('save', saveSettings);
  // Touch ID or Windows Hello unlocks the phone (shared/phonekey.js): off until turned on. Windows' prompt may want a PIN
  // or a click, so the pointer comes back for it.
  phone.bridge.finger = new (require('../shared/phonekey.js').PhoneKey)({
    server: pl, signer: require('../shared/unlock-client.js').helloSigner(helper), settings: () => settings, save: saveSettings, selfId: device.id,
    push: () => phone.bridge.emit('change'), onPrompt: () => phone.bridge.kvm && phone.bridge._goHome(),
  });
  // A phone on a USB cable: pairing, the session, screen and sound through it (no Wi-Fi needed).
  wired = new Wired({ adb: phone.bridge.adb, raw: server, peer: pl, getId: () => device.id, getName: () => device.name });
  tailTurn = new (require('../shared/tailturn.js').TailTurn)({
    enabled: () => !(settings && settings.net && settings.net.tailscale === false),
  });
  server.tailTurnWait = (ctx) => tailTurn.waitFor(ctx);
  server.tailIceFor = (ctx) => tailTurn.iceFor(ctx);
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
  phoneDrive = new PhoneDrive({ adb: phone.bridge.adb, bridge: phone.bridge, phone });
  phoneDrive.on('change', pushState);
  phone.bridge.on('change', () => {
    pushState();
    if (pendingView && phone.bridge.serial) {
      const v = pendingView;
      pendingView = null;
      if (Date.now() < v.until) v.kind === 'app' ? phoneViews.openApp(v.app, v.title) : phoneViews.openScreen();
    }
    if (pendingPhoneApp && phone.bridge.state === 'ready') {
      const p = pendingPhoneApp;
      pendingPhoneApp = null;
      if (Date.now() < p.until) openPhoneApp(p.pkg);
    }
  });
  phone.bridge.on('popup', (kind, text) => hud.show(kind, text));
  phoneViews = new PhoneViews({ bridge: phone.bridge, phone, getSettings: () => settings, server: pl, fileSend: fileDrop });
  phoneViews.vcam = vcam;
  // Each phone's Do Not Disturb, and near or away (shared/phonestate.js, docs/phone-state.md): it listens; nothing runs until a phone asks.
  phoneState = new (require('../shared/phonestate.js').PhoneState)({
    settings: () => settings, helper: () => helper, lock: () => proximityLock, onChange: pushState,
    popup: (key, vars) => hud && hud.show('away', { key, vars }),
  });
  phoneState.add({ link: pl, phone, views: phoneViews });
  server.on('forget', () => phoneState.forget());
  phoneServer = pl;
  loadDeck(); // the phones' Deck (General › Modules: not while it's off)
  loadNowPlaying(); // each only while it's on
  // What plays on this computer, for the phone's Media page and its media notification (shared/pcnow.js).
  pcNowRef = new (require('../shared/pcnow.js').PcNow)({ server: pl, key: (code) => {
    if (!helper) return;
    helper.send('inject', { ev: { t: P.T.K_KEY_DOWN, code } });
    helper.send('inject', { ev: { t: P.T.K_KEY_UP, code } });
  } });
  loadBtAudio();
  phoneViews.on('change', pushState);
  // Remote off: its page hears so; on, PhoneRemote answers instead.
  pl.on(`t:${P.T.REMOTE_HELLO}`, () => !phoneRemote && pl.current && P.isPhoneOs(pl.current.os)
    && pl.sendToClient({ t: P.T.REMOTE_STATE, allowed: false, off: true, why: 'Remote is off on this computer: turn it on in TwinDesk’s Remote page there', voice: false, voiceWhy: P.KEYBOARD_OFF }));
  loadRemote();
  viaWifi(phoneViews, 'openScreen', 'phone');
  viaWifi(phoneViews, 'openApp', 'phone');
  // On Wi-Fi after Bluetooth, wireless debugging takes a moment more: the window opens once it's up.
  phoneViews.hub = () => loadHub(); // its tray of photos and downloads (shared/phonetray.js)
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
  explorer = new Explorer({
    phoneOn: () => !!(pl.current && pl.current.os === P.OS.ANDROID), send: (m) => pl.sendToClient(m), on: (t, fn) => pl.on('t:' + t, fn),
    goTab, popup: (kind, text, sub) => hud && hud.show(kind, text, sub), onChange: pushState,
    items: () => settings.app.menu,
  });
  if (classicEntry !== null) explorer.install(classicEntry); // else shellMenu says so when it knows
  phoneViews.on('focus', () => kvm.applyConfig());
  kvm.local = phone.bridge; // driving a phone goes through adb
  kvm.blockEdge = () => phoneViews.blocksEdge(kvm.crossingSide); // a focused phone window holds only the side it reaches (#356)
  pushState();
}

// Calls, Messages, Photos and Files from a phone (shared/phonehub.js): loaded when a phone connects with
// one of them on, or the first time a page uses it. Before that none of it exists: no module, no
// listener, nothing sent to the phone. The call window (shared/callwin.js) only with a call.
let hub = null;
let phoneLink = null; // phone-link.js, the phone's session (startPhone)
let phonePhoto = null; // Camera › Take a photo with the phone (shared/phonephoto.js), made in startPhone
let callwin = null;
// Features loaded only while their switch is on: made (and applied) when it's first turned on.
// Audio › Media controls: what plays on the phone.
function loadNowPlaying() {
  if (nowPlaying || !phoneServer || settings.audio.phoneMedia === false) return nowPlaying;
  const { NowPlaying } = require('../shared/nowplaying.js');
  nowPlaying = new NowPlaying({ server: phoneServer, cfg: () => settings.audio });
  nowPlaying.on('change', pushState);
  nowPlaying.on('change', () => mediaTray.update()); // Audio › Media icon in the tray
  nowPlaying.apply();
  return nowPlaying;
}

// Audio › Play phone sound here (Bluetooth): this PC as the phone's Bluetooth speaker (A2dp.cs).
function loadBtAudio() {
  if (btAudio || !phoneServer || !settings.audio.phoneBt) return btAudio;
  const { BtAudio } = require('../shared/btaudio.js');
  btAudio = new BtAudio({
    server: phoneServer,
    backend: {
      list: async () => ((await helper.request('a2dpList', {}, 15000)).devices || []).map((d) => ({ id: String(d.id || ''), name: String(d.name || '') })),
      open: (id) => helper.request('a2dpOpen', { dev: id }, 40000),
      close: () => helper.request('a2dpClose'),
      on: (fn) => helper.on('event', (name, m) => name === 'a2dp.state' && fn(m.state)),
    },
    cfg: () => settings.audio,
    save: saveSettings,
  });
  btAudio.on('change', pushState);
  btAudio.apply();
  return btAudio;
}

// Camera: the cameras of the two computers (shared/camshare.js; a phone's is phoneview.js
// openCamera), and the running one's picture to the tab and the virtual camera (shared/vcam.js).
// Camera › Virtual camera (shared/vcam.js, vcam.js): the running camera's picture also goes to a
// camera apps can pick. Also loaded by itself for a web device's camera (TwinDesk Web).
function loadVcam() {
  if (vcam) return vcam;
  const { VirtualCam } = require('../shared/vcam.js');
  // On or off, the phone's Camera page says so (phone-bridge.js).
  vcam = new VirtualCam({ driver: require('./vcam'), cfg: () => settings.camera, save: saveSettings, onChange: pushState, onReady: () => phoneViews && phoneViews.bridge._tellPhone(), ui: () => mainWin });
  if (phoneViews) phoneViews.vcam = vcam;
  vcam.check();
  return vcam;
}

function loadCamera() {
  if (camShare || !settings.camera.on) return camShare;
  const { CamShare } = require('../shared/camshare.js');
  loadVcam();
  const isComp = () => link.status.state === 'connected' && !(link.current && P.isPhoneOs(link.current.os));
  const isTv = () => !!(phoneServer && phoneServer.current && phone && phone.info && Array.isArray(phone.info.caps) && phone.info.caps.includes('tv'));
  const computer = () => isComp() || isTv();
  camShare = new CamShare({
    getLanguage: () => i18n.locale,
    link: {
      on: (t, fn) => {
        link.on(t, fn);
        if (phoneServer) {
          if (t === 'welcome') phoneServer.on(`t:${P.T.PHONE_INFO}`, (m) => m && Array.isArray(m.caps) && m.caps.includes('tv') && fn());
          else phoneServer.on(`t:${t}`, (m) => isTv() && fn(m));
        }
      },
      send: (m) => (isComp() ? link.send(m) : isTv() ? phoneServer.sendToClient(m) : false),
      get current() { return isComp() ? link.current : null; },
      connected: computer,
      ble: () => !!(isComp() && link.current && link.current.transport === 'ble'),
      closed: (fn) => {
        link.on('closed', fn);
        if (phoneServer) phoneServer.on('closed', fn);
      },
    },
    cfg: () => settings.camera,
    save: saveSettings,
    popup: (kind, text, presentation) => hud && hud.show(kind, presentation || text),
    peerName: () => (isComp() ? peerName() : (phoneServer && phoneServer.current && phoneServer.current.name) || peerName()),
    onChange: pushState,
  });
  camShare.sendPolicy(); // connected already: the other computer hears whether it's shared
  return camShare;
}

// Camera's switch: on loads it; off, whatever runs stops (the phone's camera too) and nothing is shared.
function setCamera(on) {
  settings.camera.on = !!on;
  saveSettings();
  if (on) loadCamera();
  else {
    if (camShare) {
      camShare.closeView();
      camShare.stopSending();
      camShare.sendPolicy();
    }
    if (phoneViews) for (const v of phoneViews.list()) if (v.kind === 'camera') phoneViews.close(v.id);
  }
  if (phoneViews) phoneViews.bridge._tellPhone();
  pushState();
}

// Remote: the phone's Remote page here (shared/phone-remote.js). Off, the page hears why (remote.state).
function loadRemote() {
  if (phoneRemote || !phoneServer || (!settings.remote.allow && !settings.kvm.keyboard)) return phoneRemote; // Keyboard: voice typing
  const { PhoneRemote } = require('../shared/phone-remote.js');
  phoneRemote = new PhoneRemote({ server: phoneServer, helper, getSettings: () => settings, atHome: () => !kvm || kvm.mode === 'home', onChange: pushState,
    loadPad: () => require('./gamepad'), save: saveSettings }); // Real gamepad: loaded when turned on
  phoneRemote.refresh(); // its page may be open already
  return phoneRemote;
}

// The Deck (shared/deck.js): a phone's or web device's buttons run here. Never loaded while its module
// is off (General › Modules); TwinDesk Web asks for it first, the phones' session joins when it's made.
let deck = null;
function loadDeck() {
  if (modulesAtStart.includes('deck')) return null;
  if (!deck) {
    const { clipboard: cb } = require('electron');
    deck = require('../shared/deck.js').startDeck({
      platform: 'win', helper: () => helper, server: null, settings: () => settings, saveSettings,
      readClipboard: () => cb.readText(), onChange: pushState,
    });
  }
  return deck.attach(phoneServer);
}

// ReZume: what's in use here goes on on the other device, and theirs here (shared/rezume.js).
// Loaded the first time it's turned on: until then nothing is looked at.
function loadReZume() {
  if (rezume || !settings.rezume.on) return rezume;
  try { return loadReZumeNow(); } catch (e) { console.error('[rezume] couldn’t start: ' + (e && e.stack || e)); rezume = null; return null; }
}
function loadReZumeNow() {
  const { ReZume } = require('../shared/rezume.js');
  const { ReZumeShelf } = require('../shared/rezume-shelf.js');
  const act = require('./activity').create({ helper });
  rezume = new ReZume({
    link: {
      on: (t, fn) => link.on(t, fn),
      send: (m) => link.send(m),
      peer: () => (link.status.state === 'connected' && link.current ? { os: link.current.os, name: peerName() } : null),
      welcome: (fn) => link.on('welcome', fn),
      closed: (fn) => link.on('closed', fn),
    },
    cfg: () => settings.rezume,
    detect: () => act.detect(),
    appIcon: (exe) => (path.isAbsolute(exe) ? act.appIcon(exe) : ''),
    open: { url: (u) => shell.openExternal(u), file: (p) => shell.openPath(p), phoneApp: (pkg) => openPhoneApp(pkg) },
    sendFile: (p, batch) => !!fileDrop.sendBatch([p], 'rezume', batch),
    expectFile: (batch, dir) => fileRecv.expectBatch(batch, dir || receivedDir(settings, app.getPath('downloads')), 0, true),
    // Documents opened in place (shared/rzlive.js), the chooser (shared/rzpick.js), and where copies go.
    cacheDir: path.join(app.getPath('temp'), 'TwinDesk ReZume'),
    live: liveDocs(),
    pick: (o, ways) => require('../shared/rzpick.js').pick(o, ways, { peer: peerName(), language: i18n.locale }),
    adb: () => phoneAdb(phone && phone.bridge),
    phoneApps: () => (phone && phone.apps) || [],
    save: saveSettings,
    // An app's window between two computers: ours streamed there as the Apps tab's are (pcapps.js),
    // theirs shown here (peerapps.js; a Mac's come through apps.js, which takes them as they come).
    window: {
      canSend: () => !!pcApps,
      send: (app) => !!(pcApps && pcApps.adopt(app)),
      accept: (on) => {
        const set = () => { if (peerApps) peerApps.acceptReZume(on); return true; };
        return on ? waitWifi('apps', set) : set();
      },
      stop: (app) => pcApps && pcApps.unadopt(app),
    },
  });
  rezume.on('change', pushState);
  rezume.on('opened', (o) => hud && hud.show('home', { key: o.how === 'sent' ? 'Sent to {name}: {title}' : 'From {name}: {title}', vars: { name: peerName(), title: o.title } }));
  rezumeShelf = new ReZumeShelf({ rezume, cfg: () => settings.rezume, peerName, appIcon: path.join(__dirname, 'assets', 'icon.png'), appId: 'org.macshare.windows.rezume' });
  rezume.apply();
  return rezume;
}

// ReZume's live documents: shared with the session's certificate, mounted as the phone drive is.
function liveDocs() {
  const { LiveShare } = require('../shared/rzlive.js');
  const ls = new LiveShare({ tls: () => hostServer && hostServer.tls, mounter: require('./phonedrive').mounter });
  return {
    share: (p) => ls.share(p),
    mount: (info) => waitWifi('folder', () => ls.mount(info), () => { throw new Error('The other computer could not be reached over Wi-Fi'); }),
    stop: () => ls.stop(),
    shutdown: () => ls.shutdown(),
  };
}

// The phone through wireless debugging, for ReZume: its app in front, and a tab opened there at once.
function phoneAdb(b) {
  if (!b || b.state !== 'ready' || !b.serial) return null;
  return {
    ready: true,
    front: async () => {
      const r = await b.adb.shell(b.serial, 'dumpsys activity activities | grep -m 1 -E "topResumedActivity|mResumedActivity"', { timeout: 4000 });
      const m = /\s([\w.]+)\/[\w.$]+/.exec(r.out || '');
      return m ? m[1] : '';
    },
    openUrl: (u) => b.adb.shell(b.serial, `am start -a android.intent.action.VIEW -d '${String(u).replace(/'/g, "'\\''")}'`, { timeout: 6000 }),
  };
}

// The tray's ReZume items: Continue the other side's, Send ours there.
function rezumeItems() {
  const h = rezume && settings.rezume.tray ? rezume.view : null;
  if (!h || !h.connected) return [];
  const cut = (t) => (t.length > 48 ? t.slice(0, 47) + '…' : t);
  const items = [];
  if (h.incoming) items.push({ label: t('Continue {title} from {name}', { title: cut(h.incoming.title || h.incoming.name || h.incoming.appName), name: peerName() }), click: () => rezume.take() });
  if (h.last && h.send) items.push({ label: t('Send {title} to {name}', { title: cut(h.last.title), name: peerName() }), click: () => rezume.push() });
  return items;
}

// What the Remote tab shows while Remote isn't loaded.
const REMOTE_OFF = { allow: false, why: '', opened: false, using: false, pad: { on: false, supported: true, live: false, busy: '', message: '', name: '' } };

// Terminal: a shell on the other computer.
function loadTerminal() {
  if (terminal || !settings.terminal.enabled) return terminal;
  const Terminal = require('./terminal');
  terminal = new Terminal({ link, settings, onChange: pushState });
  terminal.apply();
  return terminal;
}

function setupHub(pl) {
  phoneLink = pl;
  if (fileRecv) fileRecv.peerId = () => (pl.current ? pl.current.deviceId : ''); // whose files they are (the phone window's tray)
  const anyOn = () => settings.hub.calls || settings.hub.messages || settings.hub.media || settings.hub.files || settings.hub.shareServe || settings.hub.tether || settings.hub.phoneNet || !!(settings.drive.folders || []).length; // shared folders: the phone's are served
  pl.on('client', (ctx) => P.isPhoneOs(ctx.os) && !hub && anyOn() && loadHub());
  // The phone shares a folder: loaded for it (its listener comes with it, so this one passes it on).
  pl.on(`t:${P.T.SHARE_OFFER}`, (m, ctx) => ctx && ctx.os === P.OS.ANDROID && !hub && loadHub().share && hub.share.onOffer(m));
  pl.on(`t:${P.T.SHARE_SET}`, (m, ctx) => ctx && ctx.os === P.OS.ANDROID && !hub && loadHub().share && hub.share.act('serve', { on: !!m.serve }));
  pl.on('t:tether.state', (m, ctx) => ctx && ctx.os === P.OS.ANDROID && m.can === true && !hub && loadHub().tether && hub.tether._state(m)); // a phone that can take Internet over USB (shared/tether.js)
  pl.on('t:phonenet.state', (m, ctx) => ctx && ctx.os === P.OS.ANDROID && m.can === true && !hub && loadHub().phoneNet && hub.phoneNet._state(m)); // a phone that can share its internet (shared/phonenet.js)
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
    // The calls' sound over Bluetooth; not in the Store's MSIX (Partner Center doesn't grant its phone line capabilities).
    audio: Store.STORE ? null : (opts) => require('./callaudio.js').create({ helper, ...opts }),
    audioLimit: Store.STORE ? '' : require('./callaudio.js').LIMIT,
    audioStore: Store.STORE,
    btSettings: () => shell.openExternal('ms-settings:bluetooth').catch(() => {}), // pairing the phone for the calls' sound
    shareSheet: (paths, title) => helper && helper.send('share', { paths, title }), // Photos › Share: Windows' Share (Share.cs)
    send: (paths, batch) => !!(fileDrop && fileDrop.sendBatch(paths, 'send', batch)), // Files: into a folder on the phone
    choose: () => require('electron').dialog.showOpenDialog(mainWin && !mainWin.isDestroyed() ? mainWin : undefined, { properties: ['openFile', 'multiSelections'] }) // files only: with folders too it picks only folders here
      .then((r) => (r.canceled ? [] : r.filePaths)),
    callSound: { adb: phone && phone.bridge.adb, serial: () => { const b = phone && phone.bridge; return (b && b.state === 'ready' && b.serial) || null; } }, // a call's sound over the connection (shared/callsound.js)
    tether: { adb: phone && phone.bridge.adb, cableSerial: (id) => wired && wired.cableSerial(id) }, // Internet over USB (shared/tether.js)
    phoneNet: { sysProxy: require('../shared/phonenet.js').systemProxy({ winHelper: (m) => helper ? helper.request(m.cmd, m, 8000) : Promise.reject(new Error('no helper')) }), stateFile: path.join(app.getPath('userData'), 'phonenet-proxy.json') }, // the phone's internet here (shared/phonenet.js, #361)
    // Photo backup (Photos › settings, off): loaded only while it's on (shared/photo-backup.js).
    backup: {
      file: path.join(app.getPath('userData'), 'photo-backup.json'), pictures: app.getPath('pictures'), receiver: () => fileRecv,
      trash: (p) => require('electron').shell.trashItem(p), reveal: (d) => require('electron').shell.openPath(d),
      chooseFolder: () => require('electron').dialog.showOpenDialog(mainWin && !mainWin.isDestroyed() ? mainWin : undefined, { properties: ['openDirectory', 'createDirectory'] }).then((r) => (r.canceled ? '' : r.filePaths[0])),
    },
    share: { // shared folders with the phone (shared/foldershare.js)
      mounter: require('./phonedrive').mounter, adb: phone && phone.bridge.adb, serialOf: (id) => wired && wired.serialOf(id),
      chooseFolder: () => require('electron').dialog.showOpenDialog(mainWin && !mainWin.isDestroyed() ? mainWin : undefined, { properties: ['openDirectory', 'createDirectory'] }).then((r) => (r.canceled ? '' : r.filePaths[0])),
      defaultFolder: path.join(os.homedir(), 'MacShare'),
      tls: () => hostServer && hostServer.tls, // served with the session's certificate, which the phone pinned
      wifi: (on) => (!net ? Promise.resolve(false) : on ? net.need('folder') : Promise.resolve(net.release('folder'))), // through Bluetooth
    },
  });
  hub.on('asked', () => { if (fileRecv) fileRecv.askedSends(); }); // its files come back as a Send (#239)
  hub.on('change', pushState);
  hub.on('data', (m) => mainWin && !mainWin.isDestroyed() && mainWin.webContents.send('hub', m));
  hub.on('drag', (d) => mainWin && !mainWin.isDestroyed() && mainWin.webContents.startDrag(d)); // out of Photos or Phone Files (shared/phoneout.js)
  const popup = () => {
    if (!hub.call && ancsCalls && (ancsCalls.call || ancsCalls.ended)) return; // the iPhone's call has the window
    if (!callwin && (!hub.call || hub.quietCall)) return; // quietCall: the phone's Do Not Disturb, followed here
    callwin = callwin || require('../shared/callwin.js');
    callwin.update(hub, { corner: 'bottom', open: goTab, getLanguage: () => i18n.locale });
  };
  hub.on('call', popup);
  // Calls › Pause what plays here: what plays on this computer pauses for a call (shared/callpause.js).
  const callPause = new (require('../shared/callpause.js').CallPause)({ media: () => pcNowRef && pcNowRef.media, on: () => settings.hub.callPause === true && !hub.quietCall });
  hub.on('call', (c) => callPause.onCall(c));
  hub.on('change', popup);
  if (phoneLink.current && P.isPhoneOs(phoneLink.current.os)) hub.started();
  return hub;
}

// ---- not on the same network: Bluetooth, and Wi-Fi when it's needed ----

// The session through Bluetooth (blepipe.js) when the other device isn't on this network; files
// and screens move it onto a Wi-Fi network one side hosts (netlink.js). This PC hosts with Wi-Fi
// Direct (it keeps its own Wi-Fi) or joins the other side's (wifi.js). Nothing here runs with a
// device that doesn't know about it: those never come through Bluetooth. netsh refusing to join
// for want of Location opens its settings, once a run (the status says what to switch on).
function setupNet(guest) {
  bleGuest = new BleGuest({ helper, hello: () => ({ id: device.id, name: device.name.slice(0, 40), os: P.OS.WIN }) });
  bleGuest.on('change', pushState);
  bleGuest.on('invite', () => { pushState(); showMain(); });
  guest.ble = bleGuest;
  discovery.extras.push(bleGuest);
  let locationShown = false;
  wifi = new Wifi(helper, () => {
    if (!locationShown) shell.openExternal('ms-settings:privacy-location').catch(() => {});
    locationShown = true;
  });
  // What this PC can do (a Wi-Fi adapter plugged in, Wi-Fi Direct): the other side hears when it changes.
  const recheck = () => wifi.refresh().then((changed) => changed && net.caps(), () => {});
  helper.on('ready', () => {
    applyNet();
    recheck();
  });
  net = new NetLink({
    os: P.OS.WIN,
    send: (m) => link.sendNow(m),
    current: () => link.current,
    host: {
      can: () => wifi.canHost(),
      start: (ssid, pass) => wifi.host(ssid, pass),
      stop: () => { proximityLock?.wifiDown(); return wifi.unhost(); },
    },
    join: {
      can: () => wifi.can(),
      start: (ssid, pass) => wifi.join(ssid, pass),
      stop: () => { proximityLock?.wifiDown(); return wifi.leave(); },
    },
    // Connect with hotspot (a phone): it switches its hotspot on, this PC joins it (the Overview asks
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
  });
  link.on('closed', () => net.ended());
  link.on('transport', () => {
    net.transport(); // Network fallback: a link when the network dropped
    pushState();
    screen.policy();
    if (!net.onBle && settings.files.mountMac && smb.mac && !smb.drive) smbMount(); // on Wi-Fi now: the folder too
  });
  // The other computer's folder through Bluetooth: not mapped there (its address is the pipe's);
  // Open moves the session onto Wi-Fi Direct and maps it then, kept up while it's mapped.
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
      if (smb.drive) shell.openPath(smb.drive + '\\');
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
  pcScreen.setMode = (mode) => setMode(mode, mode !== 'off' && net.onBle ? () => waitWifi('share', () => true) : null);
  viaWifi(peerApps, 'launch', 'apps');
  viaWifi(apps, 'launch', 'apps');
  setInterval(() => {
    if (!screen.watching()) net.release('screen');
    if (pcScreen.mode === 'off') net.release('share');
    if (!peerApps.view().open && !screen.watching()) net.release('apps');
    if (phoneViews && !phoneViews.list().length && !pendingView) net.release('phone');
    if (!smb.drive && !smbWait) net.release('smb');
    link.useBleInput(settings.net.bleInput === true); // Cursor › Mouse and keyboard over Bluetooth (shared/bleinput.js)
    // Never with an iPhone or iPad, in the session or linked: iOS ends its Wi-Fi socket in the background, and
    // Bluetooth is what keeps it (and brings it back), so its link stays fully on beside the Wi-Fi.
    applyQuiet(bleQuiet({ on: settings.net.bleWifiOff && !settings.net.bleInput && !iosNear(), current: () => link.current, onGroup: () => net.onGroup }));
    // An iPhone paired with this PC keeps its Bluetooth link to the app beside Wi-Fi or USB, and gets it back.
    if (blePhones && ancs && ancs.linked && settings.net.ble && (iosNow() || settings.ancs.mode === 'hybrid') && !(bleHost && bleHost.list().some((g) => g.os === P.OS.IOS))) blePhones.look(ancs.addr, settings.net.bleSteady === true);
    inviteIos();
    const near = link.snapshot().link.state !== 'connected' && !link.hosting && !bleOff;
    bleGuest.scan(near && settings.net.blePc); // looking for a host only while there's no session
    // … and for phones; also while an iPhone is here and this computer can't advertise: linked to it now,
    // the session has Bluetooth to go on with when the iPhone's Wi-Fi goes
    if (blePhones) blePhones.scan((near || (iosNear() && !bleAds() && !bleOff)) && settings.net.ble);
  }, 2000);
}

// An iPhone or iPad as the session (its Bluetooth link is held through quiet: BleHost hold).
const iosNow = () => !!link.current && link.current.os === P.OS.IOS;
// …or one linked over Bluetooth, to us or we to it (BlePhones): Bluetooth is never quieted for it (applyQuiet).
const iosNear = () => iosNow() || (!!bleHost && bleHost.list().some((g) => g.os === P.OS.IOS)) || (!!blePhones && blePhones.list().some((f) => f.os === P.OS.IOS));
// This computer's Bluetooth advertises (BleHost on): an adapter Windows aborts it on can't (Realtek here).
const bleAds = () => !!bleHost && bleHost.state === 'on';

// How an iPhone links over Bluetooth (Connection › iPhone Bluetooth link): a per-device override, else
// the global default, else 'auto'. 'pc' hosts here and never gives up; 'phone' makes the phone advertise.
const bleRoleFor = (deviceId) => {
  const by = settings.net.bleRoleBy || {};
  const r = (deviceId && by[deviceId]) || settings.net.bleRole || 'auto';
  return r === 'pc' || r === 'phone' ? r : 'auto';
};
// Any iPhone forced to 'pc': keep retrying advertising instead of giving up (BleHost keepTrying).
const bleForceAds = () => settings.net.bleRole === 'pc' || Object.values(settings.net.bleRoleBy || {}).includes('pc');
// What to tell this iPhone: 'phone' forces the phone to advertise (ads false); otherwise the real state
// ('pc' keeps trying but, until advertising is actually up, the phone can still advertise — the fallback).
const bleAdsFor = (ctx) => (bleRoleFor(ctx && ctx.deviceId) === 'phone' ? false : bleAds());

// iPhones/iPads seen over BLE now, for the ANCS device picker (Connect › Notifications & Calls only).
function ancsNear() {
  if (!blePhones) return [];
  return blePhones.list().filter((x) => x.os === P.OS.IOS).map((x) => ({ id: x.id, name: x.name || 'iPhone', linked: !!blePhones.linked(x.id) }));
}
// The iPhone it linked to before, else a placeholder: the helper finds one paired with this PC itself. The
// address the TwinDesk app advertises under is another one, which Windows has no pairing for.
function applyAncs() { if (ancs) ancs.setDevice((settings.ancs.dev && settings.ancs.dev.addr) || '000000000000'); }

// iPhones and iPads in a session here, told whether this computer advertises (ble.host {ads, ble}):
// while it can't, they advertise instead and BlePhones links to them, also while the session is on Wi-Fi.
const iosCtxs = new Set();
let pairedIds = () => [];
function tellBleHost(ctx) {
  if (!hostServer || !ctx) return;
  try { hostServer.send(ctx, { t: P.T.BLE_HOST, ads: bleAdsFor(ctx), ble: !!settings.net.ble, steady: settings.net.bleSteady === true }); } catch (_) { /* gone */ }
}
// Every iPhone in a session: pair over Bluetooth now, or that's over (shared/ancsmanager.js bond).
function tellBond(m) { for (const c of iosCtxs) { try { hostServer.send(c, { t: P.T.ANCS_BOND, ...m }); } catch (_) { /* gone */ } } }

// No session, and an iPhone or iPad linked over Bluetooth (it links only to computers it's paired
// with): invited now and then, which wakes TwinDesk there to come back (its Ble.swift).
let iosInvitedAt = 0;
function inviteIos() {
  if (settings.ancs.mode === 'ancs' && settings.ancs.dev) return; // Bluetooth only: the app connects when it's opened there
  if (!bleHost || bleOff || link.current || Date.now() - iosInvitedAt < 20000) return;
  for (const g of bleHost.list()) {
    if (g.os !== P.OS.IOS) continue;
    iosInvitedAt = Date.now();
    bleHost.invite(g.id);
  }
  // An iPhone that advertises for us (we can't), linked and paired here: a pipe, which wakes it to come back.
  if (!blePhones || !settings.net.ble) return;
  const paired = new Set(pairedIds());
  for (const f of blePhones.list()) {
    if (f.os !== P.OS.IOS || !paired.has(f.id) || !blePhones.linked(f.id)) continue;
    iosInvitedAt = Date.now();
    blePhones.invite(f.id);
  }
}

// The session on the same Wi-Fi a while (General's Turn off Bluetooth on Wi-Fi connections,
// blepolicy.js wifiQuiet): no advertising, scanning or links, its Bluetooth fallback closed with
// them; back as it was when the session ends.
function applyQuiet(off) {
  if (off !== bleOff) {
    bleOff = off;
    if (off) proximityLock?.bluetoothOff();
    console.log(`[ble] ${off ? 'off: the session is on the same Wi-Fi' : 'on again'}`);
    if (bleHost) bleHost.apply();
    pushState();
  } else if (off && bleHost) bleHost.apply(); // an iPhone linked or gone while quiet: held or stopped
  if (!off) return;
  if (bleGuest) bleGuest.drop();
  if (blePhones) blePhones.stop();
}

// Bluetooth on or off (General), or the helper restarted.
function applyNet() {
  // Your own relay (shared/relay.js): started, changed or stopped with its setting.
  if (hostServer) require('../shared/relay.js').apply({ server: hostServer, fp: discovery && discovery.self && discovery.self.fp, relay: settings.net.relay, onState: () => pushState() });
  if (!settings.net.bleWifiOff || settings.net.bleInput) applyQuiet(false);
  if (bleHost) bleHost.apply();
  for (const c of iosCtxs) tellBleHost(c); // the iPhone Bluetooth link setting may have changed (ads)
  if (bleGuest && !settings.net.blePc) bleGuest.scan(false);
  if (blePhones && !settings.net.ble) blePhones.stop();
  applyAncs();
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
    try { pass = safeStorage.decryptString(Buffer.from(saved.pass, 'base64')); } catch (_) { /* another user's, or DPAPI gone */ }
  }
  const sealed = pass && safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(pass).toString('base64') : '';
  settings.net.hotspots[c.deviceId] = { ssid, pass: sealed };
  saveSettings();
  net.joinHotspot(ssid, pass);
}

// fn once the session is on Wi-Fi (now, if it isn't on Bluetooth); a popup if it can't be.
function waitWifi(why, fn, failed) {
  if (!net || (!net.onBle && !net.linked)) return fn();
  if (net.onBle) hud.show('home', { key: 'Moving to Wi-Fi with {name}…', vars: { name: peerName() } });
  return net.need(why).then((ok) => {
    if (ok) return fn();
    hud.show('home', net.error || { key: 'Wi-Fi with {name} didn’t come up', vars: { name: peerName() } });
    if (failed) failed();
    return false;
  });
}

// obj[method] waits for Wi-Fi first.
function viaWifi(obj, method, why) {
  const orig = obj[method].bind(obj);
  obj[method] = (...args) => waitWifi(why, () => orig(...args));
}

// A phone found nearby: a paired one is asked to connect, any other to pair with this PC (the
// popup says Pair has to be pressed on it, until it starts pairing or a minute went by).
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
  else {
    discovery.invite(d.address);
    setTimeout(() => phoneInvite && phoneInvite.id === d.id && discovery.invite(d.address), 700); // UDP may drop one
  }
}
function phoneInviteView(s) {
  if (phoneInvite && (Date.now() > phoneInvite.until || s.pairing || (s.peer && s.peer.id === phoneInvite.id))) phoneInvite = null;
  return phoneInvite && { name: phoneInvite.name };
}
function cancelPhoneInvite() {
  phoneInvite = null;
  pushState();
}

// ---- pinned Mac apps ----

function openMacAppArg(argv) {
  const arg = (argv || []).find((a) => typeof a === 'string' && a.startsWith('--mac-app='));
  if (!arg) return false;
  const id = arg.slice('--mac-app='.length).slice(0, 1024);
  if (id) openMacApp(id);
  return true;
}

// A pinned phone app starts "TwinDesk.exe --phone-app=<package>": open it once the phone's
// wireless debugging is ready (connecting a paired phone nearby first, if none is connected).
let pendingPhoneApp = null; // {pkg, until}
let pendingView = null; // a phone window waiting for wireless debugging (phoneViews.onNoAdb)
function openPhoneAppArg(argv) {
  const arg = (argv || []).find((a) => typeof a === 'string' && a.startsWith('--phone-app='));
  if (!arg) return false;
  const pkg = arg.slice('--phone-app='.length);
  if (/^[\w.]{1,200}(@\d{1,5})?$/.test(pkg)) openPhoneApp(pkg);
  return true;
}

function openPhoneApp(pkg) {
  if (phone && phoneViews && phone.connected && (phone.bridge.state === 'ready' || (net && net.onBle))) return phoneViews.openApp(pkg, (phone.apps.find((a) => a.id === pkg) || {}).name);
  const first = !pendingPhoneApp;
  pendingPhoneApp = { pkg, until: (pendingPhoneApp && pendingPhoneApp.until) || Date.now() + 2 * 60 * 1000 };
  if (first && hud) hud.show('home', { key: 'Opening it when the phone is ready…' });
  // Until then, every 2 s: the phone may not be up (TwinDesk just started) or nearby yet.
  clearTimeout(openPhoneApp.timer);
  if (Date.now() > pendingPhoneApp.until) return (pendingPhoneApp = null);
  if (phone && !phone.connected && !phone.connecting) {
    const near = phone.nearby()[0];
    if (near) phone.connect(near.id);
  }
  openPhoneApp.timer = setTimeout(() => pendingPhoneApp && openPhoneApp(pendingPhoneApp.pkg), 2000);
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
  if (!fileRecv || modulesAtStart.includes('files') || modulesAtStart.includes('fileshelf')) return;
  fileShelf ||= new (require('../shared/file-shelf.js').FileShelves)({ recent: () => (fileRecv && fileRecv.recent) || [], t,
    devices: () => { const v = link.snapshot().session; return v ? [{ id: 'peer', name: v.name || '', os: v.os || '' }] : []; },
    send: (paths) => fileDrop.send(paths),
    copyFiles: (paths) => helper.request('clipFiles', { paths }),
    clipFiles: () => helper.request('fileSource').then((r) => (r && r.files) || []), });
  fileShelf.show({ view: o.view || 'recent', at: o.at, add: o.add });
}
// File Sharing › File Shelf › Shake to open (shared/shelf-watch.js): made only once it has been on.
let shelfWatcher = null;
function applyShelfWatch() {
  if (!helper || (!shelfWatcher && settings.files.shelf !== true)) return;
  shelfWatcher ||= require('../shared/shelf-watch.js').shelfWatch({ helper: () => helper,
    on: () => settings.files.shelf === true && !modulesAtStart.includes('files') && !modulesAtStart.includes('fileshelf'), open: (at) => showFileShelf({ view: 'shelf', at }) });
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
    if (lockKey) {
      lockKey.sync(kvm.connected ? settings.keys.lockKeys : '');
      s.kvmState.lockError = lockKey.error;
    }
    if (fileClip) fileClip.syncConnected(kvm.connected); // the file shortcuts too
    if (pcScreen) pcScreen.sendState(); // The viewer learns what we share
    if (sendTo) sendTo.sync(s.peer && s.peer.name);
    if (shellMenu) shellMenu.devices(s.peer && s.peer.name);
    if (pairSync) pairSync.check(); // Tell the other computer what changed here // the Send to entry follows the peer's name
    // A pairing code to compare: bring the window to the front.
    const phase = s.pairing ? s.pairing.phase : null;
    if (phase === 'code' && lastPairPhase !== 'code') showMain();
    lastPairPhase = phase;
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('state', s);
    updateTray(s);
  });
}

// Device names everywhere: fill {me} (this PC's name),
// {name} / {Name} (the other computer's) in a message shown outside the main window.
function fillNames(t) {
  if (!t || !String(t).includes('{')) return t || '';
  const name = peerName();
  const v = { me: (device && device.name) || 'This PC', name, Name: name.charAt(0).toUpperCase() + name.slice(1) };
  return String(t).replace(/\{(me|name|Name)\}/g, (m, k) => v[k]);
}
const fillAll = (o) => (typeof o === 'string' ? fillNames(o) : Array.isArray(o) ? o.map(fillAll)
  : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fillAll(v)])) : o);

// The other computer's name for popups and the tray ("PC2" when it has none yet).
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
      peerId: () => link.current && link.current.deviceId,
      isComputer: () => !(link.current && P.isPhoneOs(link.current.os)),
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

// The other computer: {os, name, role}, null when nothing is paired.
// role: the other computer's role ('host' = we connected to it).
function peerView() {
  const s = link.snapshot();
  if (s.session) return { os: s.session.os, name: s.session.name, id: s.session.id, role: s.session.role === 'host' ? 'guest' : 'host' };
  if (s.paired) return { os: s.paired.os, name: s.paired.macName, id: s.paired.macId, role: 'host' };
  const g = s.guests.slice().sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0))[0];
  return g ? { os: g.os, name: g.name, id: g.id, role: 'guest' } : null;
}

// Setup items that aren't ready. The driver is optional.
function missing() {
  const m = [];
  if (fw.ok === false && !fw.checking && !fw.error) m.push('firewall');
  const h = kvm.view().helper;
  if (h && h !== 'starting') m.push('helper');
  const v = vdd.view();
  if (v.checked && !v.installed) m.push('driver');
  return m;
}

// Setup shows once: until everything is ready or it's skipped.
function setupShows(miss) {
  if (!settings.setup.done && !fw.checking && !miss.length) {
    settings.setup.done = true;
    saveSettings();
  }
  return (!settings.setup.done && !fw.checking && miss.some((x) => !settings.setup.skipped.includes(x)));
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

// General › Privacy › Hide TwinDesk from screen shares (shared/hideshare.js): not loaded while it's off.
let sharesHidden = false;
function hideShares() {
  const on = settings.app.hideFromShares === true;
  if (on === sharesHidden) return;
  sharesHidden = on;
  require('../shared/hideshare.js').apply(require('electron'), on);
}

// General › Local API switched (setApp → onApp).
function applyLocalApi() {
  if (!localApi) return;
  if (!settings.app.localApi && taskAlerts) taskAlerts.clear(); // no watch outlives the API
  localApi.apply(!!settings.app.localApi).catch((e) => console.error('[api] ' + e.message)).then(() => pushState());
}

function buildState() {
  const miss = missing();
  return {
    device,
    modules: Mods.view(settings.modules, modulesAtStart), // General › Modules
    deck: deck ? deck.view() : null, // the Deck page: shown while a device has a Deck
    ...link.snapshot(),
    peer: peerView(),
    found: discovery.list(),
    discovery: { ...discovery.status },
    addresses: ownAddresses(),
    stream: { ...screen.state, remote: screen.remote, watching: screen.sentAccept === true },
    wake: wake.view(),
    macInput: screen.macInput, // the Mac's "Receive input" switch
    input: kvm.mode,
    kvmState: kvm.view(),
    kvm: { ...settings.kvm, pcSide: kvm.pcSide },
    keys: settings.keys,
    monitor: settings.monitor,
    clipboard: { ...settings.clipboard, ...clip.view },
    camera: camShare ? { ...camShare.state, on: !!settings.camera.on } : { on: false }, // on: the switch (off, it stays loaded but stopped)
    web: web ? web.view() : { cfg: { ...settings.web }, devices: [] }, // TwinDesk Web
    vcam: vcam ? vcam.view() : { checked: true, supported: true, on: false },
    remote: phoneRemote ? phoneRemote.view : phoneServer ? REMOTE_OFF : null,
    phoneMedia: ancs ? ancs.phoneMedia(nowPlaying ? nowPlaying.view : null) : nowPlaying ? nowPlaying.view : null,
    btAudio: btAudio ? btAudio.view : null,
    rezume: rezume ? rezume.view : { ...settings.rezume, connected: false }, // ReZume tab (shared/rezume.js)
    ui: settings.ui,
    look: Look.view(settings.ui, systemPreferences),
    app: settings.app,
    ports: require('../shared/ports.js').now(), // the ones this run uses (General › Advanced)
    proximityLockSupported: proximityLock?.supported === true,
    phoneState: phoneState ? phoneState.view() : [],
    engines: enginesView(),
    encoder: require('./encoder').view(), // General › Advanced › Hardware encoder
    version: app.getVersion(),
    about: about || (about = aboutInfo(app)), // About page: this app and this computer
    updates: updates ? updates.view : null,
    localApi: localApi ? localApi.view() : null,
    firewall: fw,
    audio: { ...settings.audio, ...sound.view(), mic: mic ? mic.view() : null, own: ownSound ? ownSound.view() : null },
    pcScreen: { ...pcScreen.view(), own: require('../shared/tdsend.js').there() },
    pcApps: pcApps.view(),
    macApps: settings.macApps,
    terminal: { ...settings.terminal, ...(terminal ? terminal.view() : { status: 'off', message: '', command: 'ssh twindesk' }), installedKey: undefined, installedKeys: undefined, server: sshd.view() },
    files: { ...settings.files, importTo: explorer ? explorer.view : null, ...fileDrop.view(), transfers: fileQueue ? fileQueue.view : [], recent: fileRecv ? fileRecv.recent : [], received: receivedDir(settings, app.getPath('downloads')), smb: smb.view(), incoming: fileRecv.view(), drag: kvm.dragRecv.view(), macDrags: kvm.peerDrags, clip: fileClip.view() },
    notifs: { ...settings.notifs, ...notifs.view() },
    history: historyKeeper ? historyKeeper.view() : null,
    chats: chats ? chats.view() : null, // Messages' WhatsApp, Instagram… conversations
    apps: link.peerOs !== P.OS.MAC ? peerApps.view() : apps.view(), // A PC's (or Linux computer's) apps come through peerapps.js
    startup: getStartup(),
    portable: require('./portable').view(), // TwinDesk Portable: its pill and General's card (null: installed)
    setup: { missing: miss, show: setupShows(miss) },
    phone: phone ? { ...phone.view, settings: settings.phone, ...phoneCtl() } : null,
    adbQr: adbQrState, // wireless debugging's pairing QR code (shared/ui-adbqr.js)
    peerCtl: !P.isPhoneOs(link.peerOs) && devctl ? devctl.view : null, // a computer's controls on Overview
    iosSign: iosSign ? iosSign.view : null, // TwinDesk iPhone
    mount: { ...(phoneDrive ? phoneDrive.view : {}), on: settings.mount.on },
    drive: drive ? drive.view() : { on: false, folder: settings.drive.folder || path.join(os.homedir(), 'TwinDesk Drive'), custom: !!settings.drive.folder },
    folders: folders ? folders.view() : null, // File Sharing › Shared folders, and the Share folder sheet
    pads: padShare ? padShare.view() : null, // the Controller page (shared/pad-share.js)
    drop: drop ? drop.state() : null, // Drop (shared/drop-host.js): the page asks for the room when rev changes
    unlocker: unlocker ? unlocker.state() : null, // Unlock other computers (shared/unlock-client.js), on Overview
    // Calls, Messages and Photos: the settings alone until the hub is loaded (setupHub).
    hub: hub ? hub.view : { ...settings.hub, connected: false },
    net: { ...(net ? net.view : {}), relay: { ...require('../shared/relay.js').clean(settings.net.relay), ...require('../shared/relay.js').view() }, ...hotspotView(), location: !!wifi && wifi.refusedLocation, ble: settings.net.ble, blePc: settings.net.blePc, bleRole: settings.net.bleRole || 'auto', bleRoleBy: { ...(settings.net.bleRoleBy || {}) }, autoPhone: settings.net.autoPhone === true, bleWifiOff: settings.net.bleWifiOff, bleOff, radio: bleHost ? bleHost.state : bleGuest ? bleGuest.state : 'off', transport: link.current ? link.current.transport : '', lan: lanType(link.current && link.current.address), tailscale: settings.net.tailscale !== false, tailnet: require('../shared/tailnet.js').mine(), bleInput: settings.net.bleInput === true, fallback: settings.net.fallback === true, keepDevice: settings.net.keepDevice === true },
    // An iPhone's signals over Bluetooth (ANCS; General › iPhone over Bluetooth). The four switches,
    // whether the link is running, whether an iPhone address is available, and the live now-playing/battery.
    ancs: ancs ? ancs.view(ancsNear()) : { ...settings.ancs, running: false },
  };
}

// A phone's controls on Overview (dev.state): its quick settings, volume and ringer, most used apps.
function phoneCtl() {
  const v = devctl && P.isPhoneOs(link.peerOs) ? devctl.view : null; // an iPhone's too: Ring (its Overview, shared/ui-device-ios.js)
  return v ? { ctl: v, qs: v.qs || null, top: v.top || [] } : { ctl: null, qs: null, top: [] };
}

// Connection › Pair a phone with a QR code (shared/ui-qrpair.js): this PC's id, name, addresses and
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

// This PC's addresses for the Overview: Wi-Fi and Ethernet first, VPN/WSL/VM adapters last
// (Copy takes the first one).
// The address the other computer can reach comes first (Overview shows only that one):
// on the peer's network, then physical adapters, never a VPN / Hyper-V / WSL adapter if avoidable.
function ownAddresses() {
  const peer = String(link.snapshot().link.address || '').replace(/^::ffff:/, '');
  const onPeerNet = (i) => isIPv4(peer) && ((ipToInt(i.address) ^ ipToInt(peer)) & ipToInt(i.netmask)) === 0;
  const virt = /vEthernet|Hyper-V|WSL|VirtualBox|VMware|Loopback|tun|tap|TAP|VPN|WireGuard|Tailscale|ZeroTier|OpenVPN|Npcap|Bluetooth/i;
  const rank = (i) => (onPeerNet(i) ? 0 : virt.test(i.name) ? 4 : /^Ethernet/i.test(i.name) ? 1 : /^Wi-?Fi/i.test(i.name) ? 2 : 3);
  return interfaces().sort((a, b) => rank(a) - rank(b)).map((i) => i.address);
}

// KVM mode changed: Monitor 2 stops/starts sending input, and the UI updates.
function onKvmChange() {
  if (kvm.mode !== lastMode) {
    lastMode = kvm.mode;
    screen.refreshInput();
  }
  pushState();
}

// ---- firewall, start with Windows ----

async function checkFirewall() {
  fw = { ...fw, checking: true };
  pushState();
  fw = { ...(await firewall.check()), checking: false };
  pushState();
}

async function fixFirewall() {
  fw = { ...fw, checking: true };
  pushState();
  try {
    fw = { ...(await firewall.fix(fw)), checking: false };
  } catch (e) {
    fw = { ...fw, checking: false, message: 'Not fixed: ' + (/cancel/i.test(e.message) ? 'the administrator prompt was declined' : e.message) };
  }
  pushState();
}

// In development the login item starts electron.exe with this app's folder.
const loginItem = () => ({ path: Store.launcher(), args: app.isPackaged ? ['--hidden'] : [app.getAppPath(), '--hidden'] });
// Electron's getLoginItemSettings leaves a registry handle open (Explorer\StartupApproved\Run) at
// every call, and the state is built many times a second in a session: 70,000 handles after a few
// days (#445). Read once, again when it's set, and when the window opens (Task Manager can turn it off).
let startupSeen = null;
function getStartup() {
  if (startupSeen === null) startupSeen = !!app.getLoginItemSettings(loginItem()).openAtLogin;
  return startupSeen;
}
function setStartup(on) {
  app.setLoginItemSettings({ openAtLogin: !!on, ...loginItem() });
  startupSeen = null;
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

// ---- IPC ----

// ---- windows and tray ----

// The main window exists only while it's open: closing it (to the tray) frees its page, about
// 50-100 MB; opening it again makes it anew (showMain).
// The window's and the taskbar's: General › Appearance › Logo.
// The taskbar: the mark without a box, each size of it (shared/icon/make-icon.py), unless another logo is picked.
function windowIcon() { return Look.logoFile(path.join(__dirname, 'assets'), settings.ui.logo) || path.join(__dirname, 'assets', 'window.ico'); }
function applyLogo() { if (mainWin && !mainWin.isDestroyed()) mainWin.setIcon(windowIcon()); }

let mainCrashed = 0; // when the main window's page last crashed
function createMainWindow(tab) {
  startupSeen = null; // General › Start at login as it is now (getStartup)
  const b = settings.windows.main || {};
  mainWin = new BrowserWindow({
    width: b.width || 900,
    height: b.height || 680,
    x: b.x,
    y: b.y,
    minWidth: 720,
    minHeight: 480,
    title: 'TwinDesk',
    icon: windowIcon(),
    frame: false,
    titleBarStyle: 'hidden',
    autoHideMenuBar: true,
    backgroundColor: Look.ground(settings.ui, nativeTheme.shouldUseDarkColors),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload-app.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (typeof require === 'function') require('../shared/titlebar-main.js').attach(mainWin, require('electron'));
  mainWin.loadFile(path.join(__dirname, 'app.html'), { query: { language: i18n.locale, line: i18n.t('All your computers and phones as one workspace'), by: `${i18n.t('by inukaasith')}\nv${app.getVersion()}`, look: Look.style(settings.ui.style), backdrop: Look.backdrop(settings.ui.backdrop), brand: Look.brand(settings.ui.brand), accent: Look.view(settings.ui, systemPreferences).color, off: Mods.offQuery({ off: modulesAtStart }), ...(plugins && plugins.query()) } });
  const win = mainWin;
  if (tab) win.webContents.once('did-finish-load', () => { if (!win.isDestroyed()) win.webContents.send('go', tab); });
  win.on('close', () => saveBounds());
  win.on('closed', () => { if (mainWin === win) mainWin = null; });
  // Its page crashed: the window would stay, dead, and be the one shown whenever it's asked for (#949). It goes, and
  // if it was in view a new one takes its place, once a minute at most: a page that keeps crashing waits to be asked for.
  win.webContents.once('render-process-gone', () => setImmediate(() => { // not from within its own event
    if (quitting || win.isDestroyed()) return;
    const again = win.isVisible() && !win.isMinimized() && Date.now() - mainCrashed > 60000;
    mainCrashed = Date.now();
    if (mainWin === win) saveBounds(); // destroy() skips 'close'
    win.destroy();
    if (again && !mainWin) createMainWindow();
  }));
  // As soon as its page is there, before the page's scripts have run: the first thing it paints is TwinDesk's icon
  // (shared/boot.css), over which the rest loads.
  let shown = false;
  const show = () => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    win.show();
    win.focus();
  };
  win.webContents.once('did-navigate', show);
  win.webContents.once('did-finish-load', show);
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

// Show the window on one tab (tray items, popups).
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
  whenLoaded(mainWin, (wc) => wc.send('show-update'));
}

// A window just made hears nothing until its page has loaded.
function whenLoaded(w, fn) {
  if (!w || w.isDestroyed()) return;
  if (w.webContents.isLoading()) w.webContents.once('did-finish-load', () => fn(w.webContents));
  else fn(w.webContents);
}

// Tray: the app's mark in colour, for dark and light taskbars alike (shared/icon/make-tray.py: every size drawn
// for itself, Windows takes the one its scaling needs). Its menu by kind (shared/traymenu.js); only
// connecting while nothing is connected.
// Plain (General › Appearance): white on a dark taskbar, black on a light one.
const { hasConnection, trayIconFile } = require('./tray-status.js');
let trayLight = false;
let trayConnected = false;
let trayFile = '';
function applyTray() {
  const file = trayIconFile(settings.ui.tray, trayLight, trayConnected);
  if (tray && file === trayFile) return;
  trayFile = file;
  const img = nativeImage.createFromPath(path.join(__dirname, 'assets', trayFile));
  if (tray) tray.setImage(img);
  return img;
}

// The taskbar follows "Windows mode" (SystemUsesLightTheme), not the apps' light/dark.
function checkTaskbar() {
  execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', '/v', 'SystemUsesLightTheme'], { windowsHide: true }, (err, out) => {
    trayLight = !err && /SystemUsesLightTheme\s+REG_DWORD\s+0x1\b/.test(out);
    applyTray();
  });
}

function createTray() {
  tray = new Tray(applyTray());
  tray.setToolTip('TwinDesk');
  tray.on('click', showMain);
  checkTaskbar();
  updateTray();
}

function updateTray(s = buildState()) {
  if (!tray) return;
  trayConnected = hasConnection(s);
  applyTray();
  const connected = s.link.state === 'connected';
  const name = connected && s.peer ? s.peer.name : '';
  const k = settings.kvm;
  const away = kvm.mode === 'driving' || kvm.mode === 'driven';
  const sharing = s.pcScreen.mode !== 'off';
  const found = s.found.filter((d) => !s.peer || d.id !== s.peer.id);
  const rtt = connected && s.link.rtt != null ? ' · ' + s.link.rtt + ' ms' : '';
  tray.setToolTip('TwinDesk: ' + statusLine(s));
  // Rebuild only when something in the menu changed (state pushes are frequent).
  const watching = screen.sentAccept === true;
  const host = s.paired && s.paired.macName;
  const again = !connected && host && (s.link.state === 'stopped' || !!s.link.busy);
  const dev = require('../shared/traydevice.js').trayDevice({ // what this kind of device has
    s, t, go: goTab, ring: () => devctl && devctl.do({ do: 'ring' }), ancsMedia: (a) => ancs && ancs.mediaControl(a), connectPhone: (id) => phone && phone.connect(String(id)),
    setAncs: (v) => { settings.ancs = require('../shared/ancsmanager.js').merge(settings.ancs, v); saveSettings(); if (ancs) ancs.applySettings(); pushState(); },
  });
  const key = JSON.stringify([dev.key, name, rtt, again, away, pcApps ? pcApps.moved.size : 0, kvm.linked, kvm.paused, kvm.locked, kvm.mode, settings.keys.lockKeys, sharing, s.pcScreen.mode, watching, k.driveOther, k.beDriven, settings.clipboard.enabled,
    settings.audio.send, settings.app.hud, k.keyboard, settings.files.edgeDrag, settings.files.shortcuts, settings.files.copyKeys, rezumeItems().map((i) => i.label), found.map((d) => [d.id, d.name, d.os]), s.updates && s.updates.available && s.updates.latest]);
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
    device: dev.device, ancs: dev.ancs, extra: dev.extra,
    off: modulesAtStart, // General › Modules
    t,
    connected,
    status: connected ? t('Connected to {name}', { name }) + rtt : t('Not connected'),
    home: away ? () => kvm.home() : null,
    windowsBack: pcApps && pcApps.moved.size ? { label: t(pcApps.moved.size === 1 ? 'Bring the Window Back from {name}' : 'Bring {count} Windows Back from {name}', { count: pcApps.moved.size, name: other }), click: () => pcApps.bringBack() } : null,
    shared: { checked: kvm.linked && !kvm.paused, set: (on) => kvm.setShared(on) },
    lock: connected ? { label: t('Lock Cursor on {name} ({keys})', { name: kvm.mode === 'driving' ? other : device.name, keys: CL.keysLabel(settings.keys.lockKeys, 'win') }), checked: kvm.locked, set: (on) => kvm.setLocked(on) } : null,
    keyboard: { checked: k.keyboard, set: (on) => set('kvm', { keyboard: on }, () => kvm.applyConfig()) },
    drive: { label: t('Use Mouse and Keyboard on {name}', { name: other }), checked: k.driveOther, set: (on) => set('kvm', { driveOther: on }, () => kvm.applyConfig()) },
    driven: { label: t('Let {name} Control {me}', { name: other, me: device.name }), checked: k.beDriven, set: (on) => set('kvm', { beDriven: on }, () => kvm.applyConfig()) },
    popup: { checked: settings.app.hud, set: (on) => set('app', { hud: on }) },
    screen: [
      { label: t('Share Screen'), checked: sharing, set: (on) => pcScreen.setMode(on ? 'last' : 'off') }, // in the mode last picked here
      { label: t('Extend'), checked: pcScreen.mode === 'extend', set: (on) => (on ? pcScreen.extend() : pcScreen.setMode('off')) },
      { label: t('Mirror'), checked: pcScreen.mode === 'mirror', set: (on) => pcScreen.setMode(on ? 'mirror' : 'off') },
      { sep: true },
      // Opens/closes the screen window (opening starts the other computer's sharing).
      { label: t('Receive Screen'), checked: watching, set: (on) => (on ? screen.open(false) : screen.close()) },
    ],
    clipboard: { checked: settings.clipboard.enabled, set: (on) => set('clipboard', { enabled: on }, () => clip.applySettings()) },
    sound: { checked: settings.audio.send, set: (on) => set('audio', { send: on }, () => sound.apply()) },
    drag: { checked: settings.files.edgeDrag, set: (on) => set('files', { edgeDrag: on }, () => kvm.applyConfig()) },
    shortcuts: { label: t('Copy and Paste Files ({copy}, {paste})', { copy: CL.keysLabel(settings.files.copyKeys, 'win'), paste: CL.keysLabel(settings.files.pasteKeys, 'win') }), checked: settings.files.shortcuts, set: (on) => set('files', { shortcuts: on }, () => { kvm.applyConfig(); fileClip.apply(); }) },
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
    rezume: rezumeItems(),
    fileShelf: showFileShelf,
    open: showMain,
    quit: () => app.quit(),
  })));
}

// Audio › Microphone: loaded the first time one of its switches is on (each change applies it).
function loadMic() {
  if (mic || !(settings.audio.micSend || settings.audio.micReceive)) return mic;
  const { Mic } = require('../shared/mic.js');
  mic = new Mic({ link, cfg: () => settings.audio, onChange: pushState });
  return mic;
}

app.on('before-quit', () => {
  if (fileShelf) fileShelf.shutdown();
  proximityLock?.shutdown();
  require('./syscapture').shutdown(); // a speaker mute it made, given back
  if (localApi) localApi.stop();
  batteryAlerts.reset();
  disconnectAlerts.reset();
  mediaTray.destroy();
  if (web) web.shutdown();
  if (mic) mic.shutdown();
  quitting = true;
  saveBounds();
  if (discovery) discovery.stop();
  if (pcScreen) pcScreen.shutdown();
  if (vdd) vdd.shutdown(); // no virtual monitor stays behind (#528)
  if (pcApps) pcApps.shutdown();
  if (peerApps) peerApps.shutdown();
  if (fileClip) fileClip.shutdown();
  if (phoneViews) phoneViews.shutdown();
  if (rezumeShelf) rezumeShelf.shutdown();
  if (rezume) rezume.shutdown();
  if (wired) wired.stop();
  if (tailTurn) tailTurn.stop();
  if (devctl) devctl.stop();
  if (chats) chats.stop();
  if (phoneDrive) phoneDrive.shutdown();
  if (phone) phone.bridge.adb.killServer();
  if (hub && hub.audio) hub.audio.stop(); // the phone's calls go back to it
  if (hub && hub.share) hub.share.stop();
  if (hub && hub.phoneNet) hub.phoneNet.close(); // this computer's proxy as it was (shared/phonenet.js)
  if (ancsCalls) ancsCalls.stop();
  if (callwin) callwin.close();
  if (kvm) kvm.shutdown(); // gives back any captured input and stops the helper
});

// Closing the main window only hides it; the app lives in the tray until Quit.
app.on('window-all-closed', () => {});
