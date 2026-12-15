// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Main process with Multi-device on (docs/multi-device.md): ../main.js starts this file instead of its
// own code when multi.json says so. Lifecycle, windows, tray, IPC, and the state pushed to the control
// window, as ../main.js, over the mesh (hub.js) instead of one peer. When a fix in ../main.js applies
// here too, make it in both.
//
// State object sent to the control window ('state' channel) on every change:
// {
//   macName, macId, fp,                       // this Mac's identity (fp = cert SHA-256 hex)
//   addresses: ['192.168.1.5', ...],           // this Mac's IPv4 addresses (the server listens on P.PORT)
//   discovery: { on, error, localNetwork },      // discovery.js status
//   found: [{ id, name, os, address, port, invited }],   // other TwinDesk computers nearby
//   guest: { status: {state, message}, pairing: null|{phase, name, address, code, error}, hosts: [...] },  // links.js
//   peers: [{id, name, os, state, rtt, role, selected, connected, direct}],   // hub.js: every device of the mesh
//   connect: { busy, message, error },           // last "Connect by address" / Pair attempt
//   serverError: null | 'message',            // e.g. port already in use
//   client: null | { id, name, os, role, address, rttMs },   // the session (peer.js); role 'host' = we are its guest
//   input: { where: 'home'|'driving'|'driven', message: '', tapError: null|'msg' },   // kvm.js
//   pairing: null | { name, code: null|'123456', confirmed, allowed },
//   paired: [{ id, name, pairedAt, lastSeen }],
//   permissions: { screen: 'granted'|'denied'|'not-determined'|..., accessibility: bool,
//                  inputMonitoring: null|bool },   // null = not checked yet (asked from the helper)
//   helper: { running: bool },
//   sharing: { on, displayId: null|id, bitrateMbps, streamMaxHeight (0 = native),
//              displays: [{ id, label, width, height, pixelWidth, pixelHeight, virtual, primary }],
//              targetId: null|id,                  // the display being shared now
//              virtual: { enabled, width, height, hiDPI, hz, active: bool, error: null|'msg' } },
//   displayMode: 'extend'|'mirror'|'custom',    // what Monitor 2 shows (Display tab)
//   streamInput: bool,                          // accept mouse/keyboard from Monitor 2
//   stream: { status, display, width, height, fps, mbps, encoder, codec, qp, ... },   // stream.js
//   kvm: settings.kvm, keys: settings.keys,     // Cursor / Keyboard tabs
//   clipboard: { ...settings.clipboard, peerAccepts, lastSkip,
//                history: [{ dir: 'out'|'in', at, size, text (preview) }] },
//   receive: { on, fullScreen, input, session, kind, status, stats, open },   // (pcview.js)
//   papps: { on, apps: [{id, name, icon}], listing, launch: {id: ''|'ok'|why}, windows: [{wid, id, title, live}] },   //
//   ui: { tab }, app: { openAtLogin, keepAwake },
// }
'use strict';

const { lanType } = require('../../shared/lantype.js'); // Wi-Fi or Ethernet for Overview (#140)
const FolderMenu = require('../../shared/foldermenu.js'); // the file manager's Share this folder
const path = require('path');
const { app, BrowserWindow, Tray, Menu, nativeImage, nativeTheme, systemPreferences, Notification, dialog, globalShortcut } = require('electron');

// ../main.js has set the command-line switches (WebRTC, autoplay) and the user data folder before handing over.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const P = require('../../shared/protocol.js');
const Hooks = require('../../shared/app-hooks.js'); // what plugins and this app give each other
// The Files plugin's switch (shared/plugins/files): the file engines read their switches off until it runs.
const FilesGate = require('../../shared/files-gate.js');
FilesGate.set(false);
// The Phone screen plugin's switch (shared/plugins/phone-screen): no phone's screen window until it runs.
const PhoneScreenGate = require('../../shared/phone-screen-gate.js');
PhoneScreenGate.set(false);
// The Share screen and Receive screen plugins' switches (shared/plugins/share-screen, receive-screen): off until they run.
const ScreenGate = require('../../shared/screen-gate.js');
ScreenGate.set('share', false);
ScreenGate.set('receive', false);
// The Proximity lock plugin's switch (shared/plugins/proximity-lock): nothing watched or locked until it runs.
const ProximityGate = require('../../shared/proximity-gate.js');
ProximityGate.set(false);
const CL = require('../../shared/cursorlock.js');
const trayMenu = require('../../shared/traymenu.js');
const I18n = require('../../shared/i18n.js');
const Look = require('../../shared/look.js');
let pcNowRef = null; // what plays here (shared/pcnow.js), for Calls › Pause what plays here
let remotePlugin = false; // the Remote plugin runs (shared/plugins/remote): off, Remote is as if its switch were off
let cameraPlugin = false; // the Camera plugin runs (shared/plugins/camera): off, Camera is as if its switch were off
let i18n = I18n.create('en');
const t = (...args) => i18n.t(...args);
let qrPair = null; // Connection's phone pairing QR code: {nonce, until}
let adbQr = null; // wireless debugging's pairing QR code while shown (shared/adbqr.js)
const qrKnows = (nonce) => !!qrPair && typeof nonce === 'string' && nonce === qrPair.nonce && Date.now() < qrPair.until;
const store = require('./store');
const identity = require('../identity');
const { Discovery, interfaces } = require('../discovery');
const { LinkManager } = require('./links');
const { Hub } = require('./hub');
const { AutoJoin } = require('./autojoin');
const { Peer } = require('./peer');
const { Server } = require('./server');
const { Pairing } = require('./pairing');
const { Mesh } = require('../../shared/mesh.js');
const LayoutSync = require('./layout-sync'); // the mesh's shared layout (docs/mesh.md)
const { startServices } = require('./services');
const { setupIpc, TABS } = require('./ipc');
const { installProximityLock } = require('../proximity-lock');
const { isAuthenticatedPhone } = require('../../shared/proximity-lock.js');
const login = require('../login');
const { Hud } = require('../hud');
const { FEATURES: PAIR_FEATURES, VALUES: PAIR_VALUES } = require('../pairsync');
const { Phone } = require('../phone');
const { PhoneBridge } = require('./phone-bridge');
const { PhoneSet, PhoneDir } = require('./phones');
const { Adb } = require('../adb');
const { Wired } = require('./wired');
const { PhoneViews } = require('../phoneview');
const { Updates } = require('../../shared/updates.js');
const { BleHost, BleLook } = require('../../shared/blepipe.js');
const { wifiQuiet } = require('../../shared/blepolicy.js');
const { NetLink } = require('../../shared/netlink.js');
const { aboutInfo } = require('../../shared/about.js');
const { PeerLogs } = require('../../shared/peerlogs.js');
const { MeshShadow } = require('../../shared/mesh-shadow.js');
const { startDebug } = require('../../shared/debug-start.js');

let win = null;
let tray = null;
let lockKey = null; // the cursor lock key at home (shared/cursorlock.js)
let jumpKeys = null; // jump shortcuts at home (shared/jumpkeys.js)
let sendWin = null; // Send window's shortcut (shared/sendwin.js)
let hud = null;
let modulesAtStart = []; // General › Modules: the ones off at start aren't loaded
let quitting = false;
let startHidden = process.argv.includes('--hidden');
// server: this Mac's server (many clients); links: the hosts we dial; hub: the mesh (hub.js);
// peer: the SELECTED device for the one-to-one features; phonePeer: the phone, wherever it is selected.
let autoJoin, settings, id, server, pairing, discovery, links, hub, mesh, layoutSync, peer, phonePeer, svc, actions, pairSync, updates;
let proximityLock = null;
let web = null; // TwinDesk Web (shared/web/webwire.js), beside the mesh as in the one-to-one app
let dbg = null; // Debug (shared/debug-start.js): this computer's tools and the mesh's
let localApi = null; // General › Local API (shared/localapi.js), with Debug's calls
let meshLayoutApi = null; // GET/POST /v1/layout (shared/mesh-layout-api.js)
let layoutWatch = null; // multi.json hot-reload (shared/multi-layout-watch.js)
let taskAlerts = null; // Local API › task alerts (shared/task-alerts.js); its server attaches when it is up
function applyLocalApi() {
  if (!localApi) return;
  if (!settings.app.localApi && taskAlerts) taskAlerts.clear(); // no watch outlives the API
  localApi.apply(!!settings.app.localApi).catch((e) => console.error('[api] ' + e.message)).then(() => pushState());
}
let folders = null; // File Sharing › Shared folders and the Share folder sheet (shared/folders-host.js)
let plugins = null; // Plugins (shared/plugin-host.js, docs/plugins.md)
let phoneHub = null; // Calls, Messages and Photos (loadHub); svc.hub is not used: the mesh's hub is `hub`
let hubLinkRef = null;
// One phone at a time, the active one, kept while it has a call (shared/phonehub-link.js, step 4): made once, for
// the Phone hub and the plugins alike (Phone internet), so both follow the same phone.
function hubLinkOf() {
  if (!hubLinkRef) {
    hubLinkRef = require('../../shared/phonehub-link.js').hubLink({
      phones: phonesLink, ctxOf: (id) => svc.phoneDir.ctxOf(id), sendTo: (id, m) => svc.phoneDir.hub.bus.send(id, m), held: () => !!Hooks.call('phoneCallNow'), // a call going on (the Calls plugin)
    });
    Hooks.on('phoneCall', () => hubLinkRef.refresh()); // a call that ended lets it go to the active phone
  }
  return hubLinkRef;
}
let consent = null; // each device's own two-way switches (shared/consent.js)
let termNames = null; // Terminal nicknames, the mesh's (shared/term-names.js)
let edges = null; // the whole mesh's (shared/mesh-edges.js): the matrix
let meshView = null; // the mesh's computers for a phone, read only (shared/mesh-view.js)
let mgr = null; // mesh managers (shared/mesh-mgr.js)
let unlocker = null; // Biometric unlock from this Mac (shared/unlock-client.js)
let unlockerPlugin = false; // the Unlock other computers plugin runs (shared/plugins/unlocker): off, as if its switch were off
let fileShelf = null; // File Shelf: its windows (shared/file-shelf.js FileShelves)
let devctl = null; // Overview's controls of the selected device (shared/devctl.js)
let chats = null; // Messages' chat apps from a phone, kept per phone (shared/chats.js)

const state = {
  macName: '',
  macId: '',
  fp: '',
  addresses: [],
  serverError: null,
  client: null,
  input: { where: 'home', message: '' },
  pairing: null,
  paired: [],
  permissions: { screen: 'unknown', accessibility: false, inputMonitoring: null },
  helper: { running: false },
  sharing: null,
  streamInput: true,
  stream: null,
  discovery: { on: false, error: '', localNetwork: true },
  found: [],
  guest: null,
  peers: [], // every device of the mesh (hub.peers()): name, os, state, selected, direct links
  layout: null, // the shared layout (layout-sync.js): { rev, by, cells, grid } for the Cursor tab
  connect: { busy: false, message: '', error: false },
};

// A phone app kept in the Dock (phoneview.js pin): open it once the phone's wireless debugging is
// ready, connecting a paired phone nearby first if none is connected; tries for 2 minutes.
let pendingPhoneApp = null; // {pkg, until}
function openPhoneApp(pkg) {
  if (!/^[\w.]{1,200}$/.test(pkg)) return;
  const phone = svc.phone;
  if (phone.connected && (phone.bridge.state === 'ready' || svc.net.onBle)) { // through Bluetooth: Wi-Fi first (onNoAdb)
    pendingPhoneApp = null;
    return svc.phoneViews.openApp(pkg, (phone.apps.find((a) => a.id === pkg) || {}).name);
  }
  if (!pendingPhoneApp) hud.show('home', { key: 'Opening it when the phone is ready…' });
  pendingPhoneApp = { pkg, until: (pendingPhoneApp && pendingPhoneApp.until) || Date.now() + 2 * 60 * 1000 };
  clearTimeout(openPhoneApp.timer);
  if (Date.now() > pendingPhoneApp.until) return (pendingPhoneApp = null);
  if (!phone.connected && !phone.connecting) {
    const near = phone.nearby()[0];
    if (near) phone.connect(near.id);
  }
  openPhoneApp.timer = setTimeout(() => pendingPhoneApp && openPhoneApp(pendingPhoneApp.pkg), 2000);
}

// macshare://pc-app/<id> from a PC app's Dock icon / Launchpad entry. It can arrive
// before the services exist, so it waits in `linkQueue`.
let linkQueue = [];
function handleLink(url) {
  if (!svc) return linkQueue.push(url);
  if (/^macshare:\/\/send\b/.test(String(url))) return handleSendLink(String(url));
  const m = /^macshare:\/\/pc-app\/(.+)$/.exec(String(url));
  if (!m) return;
  const id = decodeURIComponent(m[1]).slice(0, 1024);
  if (id.startsWith('phone:')) return openPhoneApp(id.slice(6));
  if (!settings.papps.on) actions.setPcApps({ on: true });
  svc.pcApps.openFromLink(id);
}
app.on('open-url', (e, url) => {
  e.preventDefault();
  handleLink(url);
});

let defaultIf = '';
function readDefaultIf() {
  require('child_process').execFile('/sbin/route', ['-n', 'get', 'default'], (err, out) => {
    const m = !err && /interface:\s*(\S+)/.exec(out);
    const name = m ? m[1] : '';
    if (name !== defaultIf) {
      defaultIf = name;
      pushState();
    }
  });
}

let pushQueued = false;
function pushState() {
  if (pushQueued) return;
  pushQueued = true;
  setImmediate(() => {
    pushQueued = false;
    applyShelfWatch(); // nothing while File Shelf's Shake to open is off
    // A throw here must not leave the window on the old state (it froze once): log it and go on.
    try {
      publishState();
    } catch (e) {
      console.error('[main] state push failed:', (e && e.stack) || e);
    }
  });
}

function publishState() {
    // The address the other computer can reach, first (the UI shows only this one):
    // on the peer's network, then real adapters (en*), the default route, VPN tunnels and bridges last.
    const peerNet = String((peer && peer.current && peer.current.address) || '').replace(/^::ffff:/, '').split('.').slice(0, 3).join('.');
    const rank = (i) => (peerNet && i.address.startsWith(`${peerNet}.`) ? 0 : /^en\d/.test(i.name) ? 1
      : /^(utun|bridge|vmnet|vnic|llw|awdl)/.test(i.name) ? 4 : i.name === defaultIf ? 2 : 3);
    state.addresses = interfaces().sort((a, b) => rank(a) - rank(b)).map((i) => i.address);
    state.pairing = pairing ? pairing.pendingView() : null;
    state.paired = pairing ? pairing.list() : [];
    if (discovery) {
      state.discovery = { ...discovery.status };
      state.found = discovery.list();
    }
    if (links) state.guest = links.view();
    state.peers = hub ? hub.peers() : [];
    // The phones whose screen comes through another computer of the mesh (the sidebar opens it): iPhones on a USB cable, Android phones connected there.
    if (svc && svc.android) svc.android.refresh(); // the Android phones we serve to the mesh, when that changed
    state.iosScreens = [...(svc && svc.ios && PhoneScreenGate.on ? svc.ios.screens().map((pid) => ({ id: pid, name: (mesh.known().find((x) => x.id === pid) || {}).name || 'iPhone', os: 'ios' })) : []), ...(svc && svc.android ? svc.android.screens() : [])];
    state.layout = layoutSync ? layoutSync.state() : null; // the shared layout: { rev, by, cells (this Mac's view), grid, targets }
    const c = peer && peer.current;
    state.client = c ? { id: c.deviceId, name: c.name, os: c.os, role: c.role, address: c.address, rttMs: c.rttMs } : null;
    const { helper, displays, stream, clipboard: clip, kvm } = svc || {};
    state.helper.running = !!(helper && helper.running);
    if (displays) {
      const target = displays.target();
      state.sharing = {
        on: !!settings.sharing.on,
        audio: !!settings.sharing.audio,
        pace: settings.sharing.pace || 'fast',
        fps: settings.sharing.fps || 0, // Frame rate (stream.js)
        displayId: settings.sharing.displayId,
        bitrateMbps: settings.bitrateMbps,
        streamMaxHeight: settings.streamMaxHeight,
        displays: displays.list(),
        targetId: target ? target.id : null,
        virtual: { ...settings.virtual, active: displays.virtualId !== null, error: displays.virtualError },
        virtuals: displays.extrasView ? displays.extrasView() : [], // Add virtual display (displays.js)
        virtualsMax: require('../displays.js').MAX_EXTRA,
      };
    }
    if (stream) {
      state.stream = stream.view;
      state.audio = { ...settings.audio, ...svc.audio.view, screen: stream.audio, mic: svc.mic ? svc.mic.view() : null, own: svc.ownSound ? svc.ownSound.view() : null };
    }
    state.streamInput = settings.streamInput !== false;
    state.displayMode = displayMode();
    state.kvm = settings.kvm;
    state.keys = settings.keys;
    state.clipboard = clip ? { ...settings.clipboard, ...clip.view } : null;
    state.ui = settings.ui;
    state.look = Look.view(settings.ui, systemPreferences); // General › Appearance
    state.mesh = settings.mesh;
    state.matrix = edges ? edges.view() : null; // the Multi-device tab's matrix (shared/mesh-edges.js)
    state.mgr = mgr ? mgr.view() : null; // Multi-device › Mesh managers and the Mesh manager page (shared/mesh-mgr.js)
    state.unlocker = unlocker && unlockerPlugin ? unlocker.state() : null; // Unlock other computers (shared/unlock-client.js)
    state.debug = dbg ? dbg.view() : null; // Debug tab (shared/debug-start.js)
    state.localApi = localApi ? localApi.view() : null; // General › Local API
    state.app = settings.app;
    if (kvm) state.input = kvm.view;
    // The device the pointer is with, for the Overview's sentence (not the selected one; docs/mesh-graph.md).
    if (kvm && state.input) { const ps = kvm.partner ? hub.sessions.get(kvm.partner) : null; state.input = { ...state.input, partnerName: ps ? ps.displayName() : '' }; }
    if (kvm && jumpKeys) jumpKeys.sync(kvm.hub.bus.connectedIds().length > 0 ? settings.kvm.jumps : null); // jump shortcuts at home
    if (kvm && sendWin) sendWin.sync(!!(svc.appsView && svc.appsView.apps.moveWindows) && kvm.hub.bus.connectedIds().length > 0);
    if (kvm && lockKey) {
      lockKey.sync(kvm.hub.bus.connectedIds().length > 0 ? settings.keys.lockKeys : '');
      state.input.lockError = lockKey.error;
    }
    if (kvm && svc) svc.fileClip.syncConnected(kvm.hub.bus.connectedIds().length > 0); // the file shortcuts too
    if (svc) state.terminal = { ...settings.terminal }; // its switches; what stands now is the Terminal plugin's
    if (svc && hub) state.termMesh = require('../../shared/term-mesh.js').termMeshView({ // the Terminal page's computers (shared/ui-term-mesh.js)
      selfId: state.macId, selfName: state.macName, consent, pairSync, names: termNames,
      devices: () => hub.peers({ indirect: true }).map((d) => ({ id: d.id, name: d.name, os: d.os, connected: !!d.connected })),
      unit: (pid) => Hooks.call('terminalUnit', pid) || null, // the Terminal plugin's (none while it's off)
    });
    if (svc) state.files = { ...settings.files, ...svc.drop.view, ...svc.fileSend.view, clip: svc.fileClip.view };
    if (svc) state.notifs = { ...settings.notifs, ...svc.notifs.view };
    state.history = svc && svc.history ? svc.history.view() : null; // Keep history (shared/histkeeper.js)
    if (settings) state.modules = require('../../shared/modules.js').view(settings.modules, modulesAtStart); // General › Modules
    state.remote = svc && svc.remotes && svc.remotes.view ? svc.remotes.view // Remote tab: the active phone's
      : svc ? { allow: false, why: '', opened: false, using: false, pad: { on: false, supported: false, live: false, busy: '', message: '', name: '' } } : null;
    state.camera = svc ? { on: settings.camera.on !== false, from: settings.camera.from || '' } : null; // the switch and Receive's pick; sharing's state is the Camera plugin's
    state.vcam = svc && svc.vcam ? svc.vcam.view() : svc ? { checked: true, supported: true, on: false } : null;
    // ReZume tab; mesh: why it isn't here (only with one phone, shared/rezume-solo.js)
    state.chats = chats ? chats.view() : null; // Messages' WhatsApp, Instagram… conversations
    if (svc) {
      const { secret, ...smb } = settings.smb; // never send the share password to the window
      state.smb = { ...smb, ...svc.smb.view };
      state.apps = { ...settings.apps, ...svc.apps.view };
      state.receive = { ...settings.receive, ...svc.pcView.view };
      state.papps = { ...settings.papps, ...svc.pcApps.view };
    }
    const ctlView = devctl ? devctl.view : null;
    const onPhone = !!(state.client && (state.client.os === 'android' || state.client.os === 'ios'));
    if (svc && svc.phone) state.phone = { ...svc.phone.view, settings: settings.phone, ctl: onPhone ? ctlView : null, qs: onPhone && ctlView ? ctlView.qs || null : null, top: onPhone && ctlView ? ctlView.top || [] : [] };
    state.peerCtl = !onPhone ? ctlView : null; // a computer's controls on Overview
    if (svc && svc.net) {
      const c = peer && peer.current;
      const hs = c && settings.net.hotspots[c.deviceId];
      state.net = { ...svc.net.view, ble: settings.net.ble !== false, blePc: settings.net.blePc === true, bleWifiOff: settings.net.bleWifiOff !== false, bleOff, radio: svc.ble.state, hotspotSsid: hs ? hs.ssid : '', hotspotSaved: !!(hs && hs.pass), lan: lanType(c && c.address), tailscale: settings.net.tailscale !== false, tailnet: require('../../shared/tailnet.js').mine(), bleInput: settings.net.bleInput === true };
    }
    // General › Advanced › Engines in use (shared/engines.js): the selected device's session.
    const sel = hub && hub.facade.session;
    state.engines = peer && sel && sel.connected ? require('../../shared/engines.js').snapshot({
      current: peer.current, il: sel.il, lane: sel.lane(), fx: peer.fx, fx2: hub.sessions.fxShared.fx2 ? hub.sessions.fxShared.fx2.fx2 : null, net: svc && svc.net ? svc.net.view : null,
      lan: state.net ? state.net.lan : '', screen: stream && stream.active ? stream.view : null,
    }) : null;
    // Calls, Messages and Photos: the settings alone until the hub is loaded (setupHub).
    state.hub = phoneHub ? phoneHub.view : { ...settings.hub, connected: false };
    if (svc) state.drive = svc.drive ? svc.drive.view() : { on: false, folder: settings.drive.folder || require('path').join(require('os').homedir(), 'TwinDesk Drive'), custom: !!settings.drive.folder };
    state.folders = folders ? folders.view() : null; // File Sharing › Shared folders, and the Share folder sheet
    state.plugins = plugins ? plugins.view() : null; // Plugins (shared/plugin-host.js)
    if (updates) state.updates = updates.view;
    if (pairSync) pairSync.check();
    if (edges) edges.tick(); // the matrix: ours to every device when it changed
    if (meshView) meshView.tick(); // a laptop's battery, for the phones' list of the mesh
    if (mgr) mgr.tick(); // mesh managers: what this Mac can do and granted
    sendScreenState();
    if (win && !win.isDestroyed()) win.webContents.send('state', state);
    updateTray();
}

// Tell the viewer what we share, so it can show Start / Extend / Mirror itself
// (screen.state); only when something changed or the peer is new.
let screenInputOwner = null;
let screenStateKey = '';
let sharingBy = ''; // the device whose screen.ctl started our sharing ('' = this Mac's own menu): screen.state's by
let previewShots = null;
let previewPid = null; // the device whose Displays & desktops sheet asked for stills last (one at a time: one capture budget)

// Displays & desktops stills (#264), for one device: its picture only. conn is the connection that device's
// session.send writes (the guest link while up, else the host ctx); a released host is not used. Only the
// display that device is shown is offered.
function previewSample(pid = previewPid) {
  const Preview = require('../../shared/display-preview.js');
  if (!svc || !hub || pid == null) return null;
  const session = hub.sessions.get(pid);
  const conn = Preview.outbound(session);
  if (!Preview.liveConn(conn)) return null;
  const Spaces = require('../../shared/mac-spaces.js');
  const st = svc.stream && svc.stream.byId ? svc.stream.byId.get(pid) : null;
  const look = svc.spaceLook ? svc.spaceLook.current() : null;
  const viewed = st && st.viewedDisplay ? st.viewedDisplay() : null;
  const held = !!(svc.displays.holds && svc.displays.holds.has('apps-open'));
  const offer = Spaces.catalogOffer(svc.displays.list(), { remote: settings.sharing.remote !== false, held, mesh: true });
  const catalog = Spaces.desktopCatalog(look, viewed, offer.named, { offerDisplays: false });
  const capture = viewed && Number.isSafeInteger(viewed.session) ? viewed.session : 0;
  const viewGen = viewed && Number.isSafeInteger(viewed.generation) ? viewed.generation : -1;
  const input = settings.sharing.remote !== false && settings.streamInput !== false;
  return { conn, sharing: settings.sharing.on === true, input, catalog, capture, viewGen };
}

// A device's screen.preview.want, with the socket it came on (the bus hands it over, hub.js). Accepted only
// on the connection that device's session writes: an ask on a host socket while the guest link is up is not.
function onPreviewWant(m, pid, ws) {
  const Preview = require('../../shared/display-preview.js');
  if (!previewShots || !hub) return;
  const session = hub.sessions.get(pid);
  const inbound = require('../../shared/mac-spaces.js').meshSource(session, ws);
  const sample = previewSample(pid);
  const auth = Preview.authorizeWant(sample && sample.conn, inbound);
  if (!auth || !inbound || auth.ws !== inbound.ws) return;
  if (!m || m.on !== true) {
    if (previewPid === pid && previewShots.watched && Preview.askEpoch(m && m.epoch) === previewShots.watched.epoch) previewShots.cancel('close');
    return;
  }
  if (!sample.sharing || !sample.input) {
    if (previewPid === pid) previewShots.cancel('session');
    return;
  }
  const ask = Preview.askEpoch(m.epoch);
  if (ask == null) return;
  previewPid = pid; // another device's sheet: watch() ends the previous device's (its stills cleared on its own socket)
  previewShots.watch(auth.conn, ask);
}

// To every connected device (each may watch this Mac's screen; the facade told the selected one only), once
// per device and change.
function sendScreenState() {
  updateScreenInputOwner();
  if (!svc || !hub) {
    screenStateKey = '';
    if (previewShots) previewShots.kick();
    return;
  }
  // No display list. Mesh has one capture and one input target, and each device can be off or on
  // its own screen. A phone pick would clear that choice and move every viewer that follows it.
  if (!settings.sharing.on) sharingBy = '';
  // by: who asked for it. Only that device's Monitor 2 opens by itself; the others' would watch too, and
  // the picture went to whichever answered (a Monitor 2 on every computer of the mesh opened).
  const msg = { t: P.T.SCREEN_STATE, on: !!settings.sharing.on, mode: displayMode(), remote: settings.sharing.remote !== false, modes: ['extend', 'mirror'], by: sharingBy };
  msg.input = !!svc.input.enabled(); // the screen-input gate: Android shows its touchpad cue only while input applies (#288)
  const ids = hub.bus.connectedIds();
  // Displays & desktops (#264), per device: the read covers every display (it never opens Mission Control
  // nor changes a desktop, mac-helper Spaces.swift); each device's spaces and desktops are for the display
  // that device is shown. Another viewer's display is not a choice for it.
  const Spaces = require('../../shared/mac-spaces.js');
  const viewedBy = new Map(ids.map((pid) => {
    const st = svc.stream && svc.stream.byId ? svc.stream.byId.get(pid) : null;
    return [pid, st && st.viewedDisplay ? st.viewedDisplay() : null];
  }));
  // Read only while a device is shown a display: nobody watching, no helper call. The read is fenced on the
  // first such device's view (a read that raced its picture moving is not published); each device's own
  // screen.desktops ask is fenced on its own view (DesktopRefresh).
  const fenceId = [...viewedBy.keys()].find((pid) => viewedBy.get(pid));
  if (svc.spaceLook && fenceId != null) svc.spaceLook.refresh({
    view: () => {
      const st = svc.stream && svc.stream.byId ? svc.stream.byId.get(fenceId) : null;
      return st && st.viewedDisplay ? st.viewedDisplay() : null;
    },
  });
  const look = svc.spaceLook ? svc.spaceLook.current() : null;
  const offer = Spaces.catalogOffer(svc.displays.list(), { remote: settings.sharing.remote !== false, held: !!(svc.displays.holds && svc.displays.holds.has('apps-open')), mesh: true });
  const spaceHold = Spaces.spaceHold(look);
  const per = ids.map((pid) => {
    const viewed = viewedBy.get(pid);
    const m = { ...msg, spaces: Spaces.offerSpaces(look, viewed) };
    const st = svc.stream && svc.stream.byId ? svc.stream.byId.get(pid) : null;
    if (st && st.choice && st.choice.place && msg.on) m.place = st.choice.place; // which of that device's monitors it fills (the sharing map; older viewers ignore it)
    // Its own choice: Extend (TwinDesk Extend) or Mirror of the main screen keep the Extend | Mirror switch;
    // another monitor or an added virtual display is just that screen there (no switch).
    if (st && st.choice && st.choice.mode === 'virtual') m.mode = 'extend';
    else if (st && st.choice && st.choice.mode === 'mirror') {
      const d = svc.displays.list().find((x) => Number(x.id) === Number(st.choice.displayId));
      m.mode = 'mirror';
      if (!d || !d.primary || d.virtual) m.modes = [];
    }
    const desktops = Spaces.desktopCatalog(look, viewed, offer.named, { offerDisplays: false });
    if (desktops) m.desktops = desktops;
    if (spaceHold) m.spaceHold = spaceHold;
    return [pid, m];
  });
  // Extra streams (shared/screen-ch.js): each its own screen.state with ch, on while it has a screen.
  if (svc.stream && svc.stream.extras) for (const pid of ids) for (const [ch, x] of svc.stream.extras.get(pid) || new Map()) {
    const on = !!(msg.on && x.choice && x.choice.mode === 'mirror');
    per.push([pid, { t: P.T.SCREEN_STATE, ch, on, mode: 'mirror', remote: false, modes: ['mirror'], by: sharingBy, ...(on && x.choice.place ? { place: x.choice.place } : {}) }]);
  }
  const key = JSON.stringify(per);
  if (key === screenStateKey) {
    if (previewShots) previewShots.kick();
    return;
  }
  screenStateKey = key;
  for (const [pid, m] of per) hub.bus.send(pid, m);
  if (previewShots) previewShots.kick();
}

function updateScreenInputOwner() {
  const c = peer && peer.current;
  const scoped = c && svc && svc.stream.byId.get(c.deviceId)?.peer;
  const socket = scoped && (scoped.current?.conn || scoped.current?.ws);
  if (screenInputOwner && (screenInputOwner.peer !== scoped || screenInputOwner.socket !== socket)) {
    const previous = screenInputOwner.peer.current;
    if (previous && (previous.conn || previous.ws) === screenInputOwner.socket) {
      screenInputOwner.peer.sendToClient({ t: P.T.STREAM_INPUT, on: false });
    }
    screenInputOwner = null;
    screenStateKey = '';
  }
  if (scoped && socket) screenInputOwner = { peer: scoped, socket };
}

function displayPick(m) {
  return !!m && Object.prototype.hasOwnProperty.call(m, 'displayId') && m.displayId != null && m.displayId !== '';
}

// The viewer on the other computer starts/stops our sharing or switches Extend/Mirror.
function onScreenCtl(m, from) {
  // The phone viewer's Close stops sharing even when the viewer may not start and switch it.
  if (m.share === false && m.close === true) return void (settings.sharing.on && actions.setSharing(false, 'remote'));
  if (settings.sharing.remote === false) return void (screenStateKey = '', pushState()); // re-send: remote false
  // One-to-one only. Ignore it here so the owner's per-device off or display, and every other
  // viewer's picture, stay as they are. Stop (share false) still runs below.
  if (m.share !== false && displayPick(m)) return;
  // Multi-device: Extend or Mirror asked from a viewer is that device's own: Extend gives it TwinDesk Extend,
  // Mirror the screen Mirror shows (Share screen's main card); the other devices keep what they get.
  const own = typeof from === 'string' && svc && svc.stream && svc.stream.byId && svc.stream.byId.has(from);
  if ((m.mode === 'extend' || m.mode === 'mirror') && own) {
    const main = svc.displays.list().find((d) => d.primary && !d.virtual);
    const src = settings.virtual.enabled || settings.sharing.displayId == null ? (main && main.id) : settings.sharing.displayId;
    svc.stream.setTarget(from, m.mode === 'extend' ? { mode: 'virtual' } : src != null ? { mode: 'mirror', displayId: src } : { mode: 'default' });
  } else if (m.mode === 'extend' || m.mode === 'mirror') {
    if (displayMode() !== m.mode) actions.setDisplayMode(m.mode);
  }
  if (typeof m.share === 'boolean' && m.share !== !!settings.sharing.on) {
    if (m.share) sharingBy = typeof from === 'string' ? from : '';
    actions.setSharing(m.share, 'remote');
  }
}

// macshare://send?p=<path>&p=… from the Share menu extension: Send files to the peer.
function handleSendLink(url) {
  let u;
  try { u = new URL(url); } catch { return; }
  const paths = u.searchParams.getAll('p').filter((x) => x.startsWith('/')).slice(0, 1000);
  if (!paths.length) return;
  if (!peer.current) return hud && hud.show('away', { key: 'Not connected' }, { key: 'Open TwinDesk on the other computer first' });
  actions.sendFiles(paths);
  hud && hud.show('away', { key: paths.length === 1 ? 'Sending {count} item to {name}' : 'Sending {count} items to {name}', vars: { count: paths.length, name: peer.current.name } });
}

// The menu's Share Screen, Extend and Mirror: share in that mode (null: stop), as the viewer's screen.ctl does.
function shareAs(mode) {
  if (!mode) return void (settings.sharing.on && actions.setSharing(false));
  if (displayMode() !== mode) actions.setDisplayMode(mode);
  if (!settings.sharing.on) actions.setSharing(true);
}

function displayMode() {
  const t = svc && svc.displays.target();
  if (!t) return 'custom';
  if (t.virtual) return svc.displays.fallbackOnly() ? 'mirror' : 'extend';
  return t.primary && !settings.virtual.enabled ? 'mirror' : 'custom';
}

function refreshPermissions() {
  state.permissions.screen = systemPreferences.getMediaAccessStatus('screen');
  state.permissions.accessibility = systemPreferences.isTrustedAccessibilityClient(false);
  if (svc && svc.helper.running) {
    svc.helper.request('permissions').then((r) => {
      state.permissions.inputMonitoring = !!r.inputMonitoring;
      if (r.screen === true) state.permissions.screen = 'granted'; // the helper sees a fresh grant first
      setupSeen();
      clearStalePermissions();
      pushState();
    }, () => {});
  }
  pushState();
}

// After an update signed differently (every ad-hoc build was), macOS still lists TwinDesk as
// allowed but the grant belongs to the old signature, so the switches are on and nothing works,
// and switching them on again does nothing. Once per new signature: whatever reads as missing is
// reset (tccutil drops the stale entry), so Allow asks afresh and the switch in System Settings
// really is ours. Builds signed with TwinDesk's certificate keep one signature (build-app.sh).
let staleChecked = false;
function clearStalePermissions() {
  if (staleChecked || !app.isPackaged) return;
  staleChecked = true;
  const bundle = path.resolve(process.execPath, '..', '..', '..');
  require('child_process').execFile('/usr/bin/codesign', ['-dr', '-', bundle], (err, out, errOut) => {
    const m = /designated => (.+)/.exec(`${out}${errOut}`);
    if (!m || m[1] === settings.app.signature) return;
    const p = state.permissions;
    const services = [
      p.screen !== 'granted' && 'ScreenCapture',
      !p.accessibility && 'Accessibility',
      p.inputMonitoring === false && 'ListenEvent',
    ].filter(Boolean);
    const done = (resetErr) => {
      if (resetErr) return console.warn(`[permissions] reset skipped or failed: ${resetErr.message}`);
      settings.app.signature = m[1];
      store.saveSettings(settings);
      refreshPermissions();
    };
    if (services.length) console.log(`[permissions] new signature: resetting ${services.join(', ')}`);
    require('../permission-reset').resetMissing(bundle, services, require('child_process').execFile, done);
  });
}

// Setup shows once: when everything is allowed it's done for good (like Skip for now).
function setupSeen() {
  const p = state.permissions;
  if (settings.ui.setupDone || p.screen !== 'granted' || !p.accessibility || p.inputMonitoring !== true) return;
  settings.ui.setupDone = true;
  store.saveSettings(settings);
}

// A new language restarts TwinDesk: every window then loads English and that language only
// (shared/lang/pick.js), not every catalog. Settings are already saved (synchronously).
function changeLanguage() {
  app.relaunch();
  app.quit(); // as Quit does: before-quit gives everything back (KVM, calls, the helper)
}

// General › Appearance changed: the theme; the window's vibrancy only for Simple (Glass paints its
// gradient over the whole window, the sidebar a frosted pane on it, so a blur under it would show nothing).
function applyLook() {
  Look.applyTheme(nativeTheme, settings.ui.theme);
  if (win && !win.isDestroyed()) win.setVibrancy(Look.style(settings.ui.style) === 'glass' ? null : 'sidebar');
}

function createWindow() {
  win = new BrowserWindow({
    width: 1060,
    height: 720,
    minWidth: 760,
    minHeight: 520,
    title: 'TwinDesk',
    show: false,
    titleBarStyle: 'hiddenInset', // the sidebar runs up under the traffic lights
    vibrancy: Look.style(settings.ui.style) === 'glass' ? undefined : 'sidebar', // Simple's (applyLook)
    visualEffectState: 'active',
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload-control.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.webContents.on('console-message', (e) => {
    if (e.level === 'warning' || e.level === 'error') console.log(`[window] ${e.level}: ${e.message}`);
  });
  win.loadFile(path.join(__dirname, 'control.html'), { query: { language: i18n.locale, look: Look.style(settings.ui.style), plugins: plugins ? plugins.pageQuery() : '', off: modulesAtStart.join(',') } });
  win.once('ready-to-show', () => {
    if (startHidden) startHidden = false; // started at login: stay in the menu bar
    else showWindow();
  });
  // In the Dock and ⌘-Tab only while the window is open; menu bar only otherwise.
  win.on('show', dockIcon);
  win.on('hide', dockIcon);
  win.on('closed', dockIcon);
  win.on('focus', refreshPermissions);
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });
}

function dockIcon() {
  if (!app.dock) return;
  const visible = !!(win && !win.isDestroyed() && win.isVisible());
  if (visible && !app.dock.isVisible()) {
    app.dock.show().then(() => win && !win.isDestroyed() && win.focus()); // showing the Dock icon can take focus away
  } else if (!visible && app.dock.isVisible()) {
    app.dock.hide();
  }
}

function showWindow() {
  if (!win || win.isDestroyed()) createWindow();
  else {
    win.show();
    win.focus();
  }
  app.focus({ steal: true });
}

function showUpdateWindow() {
  showWindow();
  if (win && !win.isDestroyed()) {
    win.webContents.send('show-update');
  }
}

// File Shelf (shared/file-shelf.js): the last files received, opened from the menu bar or Files › Recent.
// view 'recent' (the menu bar, Files › Recent) or 'shelf'; at: under the pointer (a shaken file drag).
function showFileShelf(o = {}) {
  if (!svc || !FilesGate.on) return;
  fileShelf ||= new (require('../../shared/file-shelf.js').FileShelves)({ drop: svc.drop, t,
    devices: () => (hub ? hub.peers().filter((d) => d.connected).map((d) => ({ id: d.id, name: d.name, os: d.os })) : []),
    send: (paths, id) => { const u = svc.fileSend.unit && svc.fileSend.unit(id); (u || svc.fileSend).send(paths); },
    clipFiles: () => svc.helper.request('fileSource').then((r) => (r && r.files) || []) });
  fileShelf.show({ view: o.view || 'recent', at: o.at });
}
// File Sharing › File Shelf › Shake to open (shared/shelf-watch.js): made only once it has been on.
let shelfWatcher = null;
function applyShelfWatch() {
  if (!svc || (!shelfWatcher && settings.files.shelf !== true)) return;
  shelfWatcher ||= require('../../shared/shelf-watch.js').shelfWatch({ helper: () => svc && svc.helper,
    on: () => settings.files.shelf === true && FilesGate.on, open: (at) => showFileShelf({ view: 'shelf', at }) });
  shelfWatcher.apply();
}

// Menu bar: the app mark as a template icon; its menu by kind (shared/traymenu.js), only connecting
// while nothing is connected.
function updateTray() {
  if (!tray) return;
  const c = state.client;
  const name = c ? c.name : t('the other computer');
  const k = settings.kvm;
  const where = state.input && state.input.where;
  tray.setToolTip(c ? `TwinDesk: ${c.name}` : 'TwinDesk');
  const found = (state.found || []).filter((d) => !c || d.id !== c.id);
  const other = c ? name : t('Other Computer');
  tray.setContextMenu(Menu.buildFromTemplate(trayMenu.template({
    off: [...modulesAtStart.filter((id) => !['clipboard', 'audio', 'files', 'share', 'receive'].includes(id)), ...(FilesGate.on ? [] : ['files']), ...(ScreenGate.share ? [] : ['share']), ...(ScreenGate.receive ? [] : ['receive']), ...(svc && svc.clipboard.switchedOff ? ['clipboard'] : []), ...(svc && svc.audio.switchedOff ? ['audio'] : [])], // General › Modules, and Clipboard and Audio while their plugins are off: their items aren't there
    t,
    connected: !!c,
    status: c ? t('Connected to {name}', { name: c.name }) + (c.rttMs != null ? ' · ' + t('{ms} ms', { ms: c.rttMs }) : '') : t('Not connected'),
    home: where === 'driving' || where === 'driven' ? () => svc.kvm.home() : null,
    shared: { checked: k.linked !== false, set: (on) => actions.setKvm({ linked: on }) },
    lock: c ? { label: t('Lock Cursor on {name} ({key})', { name: where === 'driving' ? name : id.macName, key: CL.keysLabel(settings.keys.lockKeys, 'mac') }), checked: svc && svc.kvm.locked, set: (on) => svc.kvm.setLocked(on) } : null,
    keyboard: { checked: k.keyboard, set: (on) => actions.setKvm({ keyboard: on }) },
    drive: { label: t('Use Mouse and Keyboard on {name}', { name: other }), checked: k.driveOther, set: (on) => actions.setKvm({ driveOther: on }) },
    driven: { label: t('Let {name} Control {me}', { name: other, me: id.macName }), checked: k.beDriven, set: (on) => actions.setKvm({ beDriven: on }) },
    popup: { checked: settings.app.hud !== false, set: (on) => actions.setApp({ hud: on }) },
    screen: [
      { of: 'share', label: t('Share Screen'), checked: settings.sharing.on, set: (on) => actions.setSharing(on) }, // in the mode picked here
      { of: 'share', label: t('Extend'), checked: !!settings.sharing.on && displayMode() === 'extend', set: (on) => shareAs(on ? 'extend' : null) },
      { of: 'share', label: t('Mirror'), checked: !!settings.sharing.on && displayMode() === 'mirror', set: (on) => shareAs(on ? 'mirror' : null) },
      { sep: true },
      { of: 'receive', label: t('Receive Screen'), checked: svc && svc.pcView.isOpen, set: (on) => (on ? actions.showPcView() : actions.closePcView()) },
    ],
    clipboard: { checked: settings.clipboard.enabled, set: (on) => actions.setClipboard({ enabled: on }) },
    sound: { checked: settings.audio.send, set: (on) => actions.setAudio({ send: on }) },
    drag: { checked: settings.files.dragEdge !== false, set: (on) => actions.setFiles({ dragEdge: on }) },
    shortcuts: { label: t('Copy and Paste Files ({copy}, {paste})', { copy: CL.keysLabel(settings.files.copyKeys, 'mac'), paste: CL.keysLabel(settings.files.pasteKeys, 'mac') }), checked: settings.files.shortcuts !== false, set: (on) => actions.setFiles({ shortcuts: on }) },
    found: found.map((d) => ({ label: `${d.name} (${d.os === 'mac' ? 'Mac' : d.os === 'linux' ? 'Linux' : 'PC'})`, click: () => actions.pairWith(d.id) })),
    byAddress: () => { actions.setTab('connection'); showWindow(); },
    lookAgain: () => actions.refreshDiscovery(),
    update: updates && updates.status.available ? { label: t('TwinDesk {version} available…', { version: updates.status.latest }), click: showUpdateWindow } : null,
    open: showWindow,
    fileShelf: () => actions.showFileShelf(),
    log: () => require('../../shared/applog.js').open(),
    quit: () => app.quit(),
  })));
}

app.whenReady().then(() => {
  if (app.dock) app.dock.hide();
  // Dev runs show Electron's icon otherwise; the built app has it in its bundle.
  if (app.dock && !app.isPackaged) app.dock.setIcon(path.join(__dirname, '..', '..', 'shared', 'icon', 'teindesk-dark-mac.png'));
  store.init(app.getPath('userData'));
  settings = store.loadSettings();
  // Dock app bundles nothing keeps any more (#389): a while after start, off the start path.
  setTimeout(() => { try { require('../dockstub').sweep().catch(() => {}); } catch {} }, 20000);
  modulesAtStart = require('../../shared/modules.js').normalize(settings.modules).off.filter((id) => id !== 'multi'); // General › Modules: fixed for this run (the window's scripts are)
  require('../../shared/inputlane.js').setLaneProtocol(settings.app.inputProtocol); // General › Advanced, before any lane binds
  // Quiet links (#143): an idle session stops pinging every second; General › Advanced › Keep pinging.
  require('../../shared/quiet.js').use(() => !!(settings && settings.app && settings.app.keepPinging === true));
  require('../../shared/tailnet.js').use(() => !(settings && settings.net && settings.net.tailscale === false)); // General › Tailscale (#161)
  i18n = I18n.create(I18n.resolveLanguage(settings.ui.language, app.getLocale()));
  id = identity.load(settings);
  Object.assign(state, { macName: id.macName, macId: id.macId, fp: id.fp, version: app.getVersion(), about: aboutInfo(app) });
  console.log(`[main] ${id.macName} (${id.macId}) fp ${id.fp}`);

  server = new Server(id);
  server.on('listening', () => console.log(`[server] listening on 0.0.0.0:${server.port}`));
  server.on('listenError', (err) => {
    state.serverError = `Cannot listen on port ${P.PORT}: ${err.code || err.message}`;
    console.error(`[server] ${state.serverError}`);
    pushState();
  });
  server.on('client', (ctx) => {
    console.log(`[server] ${ctx.name} connected from ${ctx.address}`);
  });
  server.on('closed', (ctx) => {
    if (ctx.authed) console.log(`[server] ${ctx.name} disconnected`);
    pushState();
  });
  server.on('rtt', (ctx) => {
    if (process.env.MACSHARE_DEBUG_STATS) console.log(`[server] rtt ${ctx.rttMs} ms`);
    pushState();
  });

  discovery = new Discovery(id, server.port);
  require('../../shared/sleepwake.js').sleepWake({
    powerMonitor: require('electron').powerMonitor, server: () => server, discovery: () => discovery,
    // A plain invite can reconnect a phone after Stop. Only invite paired computers seen since wake.
    canInvite: (d, wokeAt) => d.lastSeen >= wokeAt && !P.isPhoneOs(d.os)
      && pairing.list().some((p) => p.id === d.id && p.os === d.os),
  });
  discovery.on('change', pushState);
  discovery.start();
  mesh = new Mesh({ selfId: id.macId });
  pairing = new Pairing(server, id);
  proximityLock = installProximityLock({ server, pairing, settings, i18n, getHelper: () => svc && svc.helper,
    occupied: (ctx) => server.clients.has(ctx.deviceId) || [...server.clients.values()].some(isAuthenticatedPhone) || svc?.net?.state === 'joining',
  });
  pairing.on('change', pushState);
  pairing.on('request', showWindow);
  server.on('phoneFree', () => { links.poke(); pushState(); });
  links = new LinkManager({
    device: { id: id.macId, name: id.macName },
    hostPairing: pairing,
    resolveAddress: (macId) => discovery.get(macId),
  });
  links.on('change', pushState);
  links.on('request', showWindow);
  hub = new Hub({ device: { id: id.macId, name: id.macName }, links, mesh, server, pairing });
  hub.on('change', pushState);
  // The other devices' logs, copied into this Mac's log folder (docs/peer-logs.md).
  new PeerLogs({ bus: hub.bus, nameOf: (pid) => { const x = hub.sessions.get(pid); return x ? x.displayName() : pid; }, dir: () => require('../../shared/applog.js').dir(), share: () => settings.mesh.shareLogs !== false, collect: () => settings.mesh.collectLogs !== false }).start();
  // Joining everyone (autojoin.js, shared/intro.js): the devices a connected device knows are linked by themselves.
  autoJoin = new AutoJoin({
    hub, mesh, pairing, links, identity: id, server,
    enabled: () => settings.mesh.autoJoin !== false,
    onJoin: () => pushState(),
  });
  // The shared layout (docs/mesh.md, "Shared layout"): where every device sits. The cursor's edges come from it.
  // A Mac from before the layout: its one PC on pcSide becomes the layout once (legacyEdges).
  let noteLayoutWrite = () => {};
  layoutSync = new LayoutSync({
    bus: hub.bus,
    mesh,
    selfId: id.macId,
    storage: { get: () => settings.layout, set: (l) => { settings.layout = l; noteLayoutWrite(); store.saveSettings(settings); } },
    knownIds: () => hub.peers().map((p) => p.id),
    canDrive: (pid) => { const s = hub.sessions.get(pid); return !!s && s.connected; }, // the Multi-device tab's reach
    endsChain: (pid) => { const s = hub.sessions.get(pid); return !!s && P.isPhoneOs(s.peerOs); },
    // The monitor map (#225): ours from Electron, the others' kept for when they are offline.
    online: (pid) => { const p = hub.peers().find((x) => x.id === pid); return !!p && (p.state === 'connected' || p.state === 'via'); },
    myDisplays: () => require('../../shared/screen-mesh.js').fromElectron(require('electron').screen),
    // The phones connected here, at their real size and way round (#375; their phone.info display)
    phoneDisplays: () => {
      const out = {};
      for (const [id, u] of (svc.phone && svc.phone.byId) || []) if (u.link && u.link.current) out[id] = require('../../shared/screen-mesh.js').phoneDisplays(u.phone && u.phone.info);
      return out;
    },
    displaysStorage: { get: () => settings.layoutDisplays || null, set: (m) => { settings.layoutDisplays = m; store.saveSettings(settings); } },
    legacyEdges: () => {
      const k = settings.kvm || {};
      if (k.edges && Object.values(k.edges).some(Boolean)) return k.edges;
      const pcs = hub.peers().filter((p) => p.state !== 'via' && !P.isPhoneOs(p.os));
      return pcs.length === 1 && k.pcSide ? { [k.pcSide]: pcs[0].id } : null;
    },
    onChange: () => {
      if (svc) svc.kvm.layoutChanged();
      pushState();
    },
  });
  layoutWatch = require('../../shared/multi-layout-watch.js').watchMultiLayout({
    filePath: store.filePath('multi.json'),
    readLayout: () => (store.read('multi.json', {}) || {}).layout,
    layoutSync,
    onApplied: () => pushState(),
  });
  noteLayoutWrite = () => layoutWatch.noteWrite();
  layoutWatch.start();
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) require('electron').screen.on(ev, () => layoutSync.displaysChanged());
  // One-to-one features follow the SELECTED device; the phone follows the phone (see hub.js).
  peer = new Peer(hub.facade, server);
  hub.bus.onPeer('welcome', (pid) => {
    const x = hub.sessions.get(pid);
    if (x) console.log(`[peer] session with ${x.displayName()} (${x.peerOs}, ${x.role === 'host' ? 'we are its guest' : 'it is our guest'})`);
    if (previewShots && pid === previewPid) previewShots.cancel('session'); // a new session: its old stills go
    pushState();
  });
  // Whether this Mac takes input from its stream: to every device (each may watch it), not only the selected one.
  hub.bus.onPeer('welcome', (pid) => hub.bus.send(pid, { t: P.T.STREAM_INPUT, on: settings.streamInput !== false }));
  hub.bus.onPeer('closed', (pid) => {
    if (previewShots && pid === previewPid) previewShots.cancel('session');
    pushState();
  });
  // Overview's controls of the selected device, and this Mac's for it (shared/devctl.js).
  {
    const { DevCtl } = require('../../shared/devctl.js');
    const { DevLocal } = require('../../shared/devlocal.js');
    // A DevCtl per device (shared/devctl-mesh.js), each on its own peer: each device's Overview can reach
    // this Mac whichever device is selected here; Overview shows the selected device's.
    const { ScopedPhonePeer } = require('./phones');
    const watching = () => !!(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()); // Overview may show the other side's controls (shared/devctl.js Looking)
    const devLocal = new DevLocal();
    devctl = require('../../shared/devctl-mesh.js').devCtlSet({
      selectedId: () => hub.selectedId, local: devLocal,
      make: (pid) => {
        const p = new ScopedPhonePeer(hub, server, null);
        const d = new DevCtl({
          watching: () => watching() && hub.selectedId === pid, // asks only for the device Overview shows
          link: {
            on: (ev, fn) => (ev === 'welcome' ? p.on('client', fn) : ev === 'closed' ? p.on('closed', fn) : p.on('t:' + ev, fn)),
            send: (m) => p.sendToClient(m),
            get current() { return p.current; },
          },
          local: devLocal,
          sharedLocal: true,
          version: app.getVersion(),
          adb: () => { // the phone's wireless debugging, for that phone only
            if (hub.selectedId !== pid) return null;
            const br = svc && svc.phone && svc.phone.bridge;
            return br && br.state === 'ready' && br.serial ? { adb: br.adb, serial: br.serial } : null;
          },
        });
        p.bind(pid); // after it listens: its 'client' now
        return d;
      },
    });
    hub.bus.onPeer('welcome', (pid) => devctl.ensure(pid));
    for (const x of hub.sessions.list()) if (x.connected) devctl.ensure(x.id);
    hub.on('selected', () => devctl.look()); // Overview shows another device: its fresh state
    devctl.on('change', pushState);
    app.on('browser-window-focus', () => devctl && devctl.look()); // back on screen: a fresh state of the other side now
    // The selected device runs an older TwinDesk (shared/appinfo.js): say so once.
    devctl.on('outdated', (o) => {
      const { FEATURES } = require('../../shared/appinfo.js');
      const title = o.version ? t('{name} has an older TwinDesk ({version})', { name: o.name || t('The other device'), version: o.version })
        : t('{name} has an older TwinDesk', { name: o.name || t('The other device') });
      const body = o.missing.length ? t('Update it there for: {features}', { features: o.missing.map((k) => t(FEATURES[k])).join(', ') })
        : t('Update it there: some features need the same version on both');
      try { new Notification({ title, body }).show(); } catch {}
    });
    const { Chats } = require('../../shared/chats.js');
    chats = new Chats({ // every phone's conversations, each under its own id; the Messages page's phone answered (#313)
      mesh: { bus: hub.bus, isPhone: (id) => { const s = hub.sessions.get(id); return !!s && P.isPhoneOs(s.peerOs); } },
      who: () => (phonesLink.current && phonesLink.current.deviceId) || '',
      dir: app.getPath('userData'), want: () => settings.ui.chats === true, onChange: pushState });
  }
  hub.start();

  // Each device's own two-way switches (shared/consent.js): the settings are the selected device's pair,
  // every other device's is its saved one. The clipboard, notifications and files serve them all at once.
  consent = require('../../shared/consent.js').consent({
    features: PAIR_FEATURES, settings: () => settings, selectedId: () => hub.selectedId,
    send: (to, m) => hub.bus.send(to, m), save: () => store.saveSettings(settings),
  });
  hub.consent = consent; // sound and the pointer read each device's own pair from the hub (shared/sound-mesh.js, kvm.js)
  svc = startServices({ server: peer, getSettings: () => settings, pushState, onHelperReady: refreshPermissions,
    hub, mesh, layoutSync, selfName: () => id.macName, consent });
  consent.on('change', () => { // a device's pair: its policies (and its Terminal key) again
    svc.clipboard.applySettings();
    svc.notifs.applySettings();
    svc.pcApps.applySettings();
    pushState();
  });
  const shadow = new MeshShadow({ hub, kvm: () => svc.kvm, sound: () => svc.audio, mic: () => svc.mic, settings: () => settings, os: 'mac' }).start(); // the graph beside today's routing, logs only (docs/mesh-graph.md, step 1)
  dbg = startDebug({ // Debug: any device of the mesh, from here or the code agent's MCP server (docs/debug.md)
    // The Android phones connected here: Debug answers for them (shared/phone-debug.js).
    phones: () => ((svc.phone && svc.phone.all) || []).filter((u) => u.link.current && u.link.current.os === P.OS.ANDROID).map((u) => ({
      id: u.link.current.deviceId, name: u.link.current.name, info: u.phone.info || {},
      adb: () => (u.bridge.serial && u.bridge.state === 'ready' ? { bin: u.bridge.adb.bin, serial: u.bridge.serial } : null),
      bridge: { state: u.bridge.state, message: u.bridge.message },
    })),
    app, hub, device: { id: id.macId, name: id.macName }, settings, save: () => store.saveSettings(settings),
    kvm: () => svc.kvm, shadow, onChange: () => pushState(),
    // Asking (shared/perm-asks.js): what other devices may ask this one to switch on, and where it's answered.
    plugins: () => plugins, open: () => goTab('debug'),
    localApi: { on: () => !!settings.app.localApi, set: (on) => { settings.app.localApi = !!on; store.saveSettings(settings); applyLocalApi(); } },
    language: () => I18n.resolveLanguage(settings.ui.language, app.getLocale()),
    updates: () => updates, // its SelfUpdate: an update sent through the mesh installs as the app's own would
  });
  { // General › Local API (shared/localapi.js): in Multi-device, Debug's too, for the code agent's MCP server (docs/debug.md)
    const { LocalApi } = require('../../shared/localapi.js');
    if (!taskAlerts) taskAlerts = new (require('../../shared/task-alerts.js').TaskAlerts)(server); // the phones' server is up by now
    localApi = new LocalApi({ dir: app.getPath('userData'), actions: {
      get plugins() { return plugins; }, // /v1/plugins (shared/plugin-host.js)
      status: () => { const x = hub.selectedId && hub.sessions.get(hub.selectedId); return { connected: !!(x && x.connected), device: x && x.connected ? x.displayName() : '' }; },
      send: () => null, // Send files of the selected device is the window's; not here yet
      clipboard: (text) => require('electron').clipboard.writeText(text), // then Clipboard shares it by its rules
      debug: dbg.api,
      taskAlerts, // terminal task alerts to the phones (shared/task-alerts.js, bin/twindesk-notify)
    } });
    if (settings.app.localApi) applyLocalApi();
  }
  previewShots = new (require('../display-shots.js').DisplayShots)({
    helper: svc.helper,
    readLocked: () => require('../console-lock').readLocked(),
    freshLook: () => svc.helper.request('spacesLook', {}, 2000),
    sample: () => previewSample(),
    // To the device whose connection this is, while its session still writes on it.
    send: (conn, msg) => {
      const Preview = require('../../shared/display-preview.js');
      if (!conn || !conn.ws || !hub) return;
      for (const session of hub.sessions.list()) {
        const bound = Preview.outbound(session);
        if (bound === conn && bound.ws === conn.ws) return void session.send(msg);
      }
    },
  });
  require('electron').powerMonitor.on('lock-screen', () => {
    if (previewShots) previewShots.cancel('session');
  });
  // Audio › Microphone (shared/mic.js): loaded the first time one of its switches is on.
  svc.loadMic = () => {
    if (svc.mic || !(settings.audio.micSend || settings.audio.micReceive)) return svc.mic || null;
    const { Mic } = require('../../shared/mic.js');
    const askMic = () => (systemPreferences.getMediaAccessStatus('microphone') === 'granted' ? Promise.resolve(true) : systemPreferences.askForMediaAccess('microphone'));
    svc.mic = new Mic({ switchedOff: !!svc.audio.switchedOff, server: svc.audioPeer || peer, cfg: () => settings.audio, onChange: pushState, platform: 'mac', askMic, meshHub: hub });
    return svc.mic;
  };
  svc.loadMic();
  // File Sharing › TwinDesk Drive (shared/drive-host.js createMesh, docs/drive.md): one engine, synced
  // with every connected computer. Nothing of it is loaded until it's on.
  svc.loadDrive = () => {
    if (svc.drive) return svc.drive;
    const host = require('../../shared/drive-host.js');
    svc.drive = host.createMesh({
      settings, save: () => store.saveSettings(settings), me: id.macId, meName: id.macName, userData: app.getPath('userData'),
      trash: (p) => require('electron').shell.trashItem(p),
      mesh: host.hubAdapter(hub, () => server),
      onChange: pushState,
    });
    return svc.drive;
  };
  svc.getDrive = () => svc.drive || null;
  if (FilesGate.on && (settings.drive.on || (settings.drive.folders || []).length)) svc.loadDrive(); // Drive, or shared folders (the Files plugin's)
  require('../../shared/drive-wake.js').driveWake((t, fn) => hub.bus.on(t, fn), () => svc.drive, () => (FilesGate.on ? svc.loadDrive() : null)); // a computer's shared folder offered here (while Files runs)
  // Shared folders (shared/folders-host.js): the File Sharing card, and the sheet Finder's Share folder opens.
  folders = require('../../shared/folders-host.js').foldersHost({
    settings: () => settings, save: () => store.saveSettings(settings), push: pushState, getDrive: () => svc.getDrive(), loadDrive: () => svc.loadDrive(),
    devices: () => (hub ? hub.peers() : []).map((d) => ({ id: d.id, name: d.name, os: d.os, connected: d.state === 'connected' })),
    pick: async () => { const r = await require('electron').dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? '' : r.filePaths[0] || ''; },
    show: () => goTab('files'),
    open: (f) => require('electron').shell.openPath(f),
  });
  for (const n of ['folderShare', 'folderSheet', 'folderAdd', 'folderRemove', 'folderDevices', 'folderAccept', 'folderDecline', 'folderOpen']) require('electron').ipcMain.on(n, (_e, a) => folders && folders.actions[n](a));
  // Apps › Move windows: a window grabbed with the move key crossed with the pointer. A
  // copy of the other computer's window goes home there (pcapps.js); one of this Mac's goes over (appsend.js).
  // In Multi-device it goes to the device the pointer went to, selected first, with what that
  // device said about taking windows (shared/mesh-movewin.js: #250, #251).
  const meshMoves = require('../../shared/mesh-movewin.js').meshMoves(hub, P.T);
  svc.kvm.onMoveWindow = (m, to) => {
    const wid = Number(m.moving);
    if (!wid || svc.pcApps.returnWindow(wid)) return;
    if (!svc.appsView.apps.moveWindows) return;
    const unit = svc.appSend.unit(to); // the device the pointer went to: its own AppSend (windows may be on others too)
    if (!unit) return;
    if (!meshMoves.ready(to, (v) => { unit.accepts = v; })) return;
    unit.moveOut(wid, Number(m.movingPid));
  };
  // Send window (shared/sendwin.js): Control+Option+M sends the window in front to the computer picked in a menu at
  // the pointer, moved or shown there, without dragging it past an edge.
  sendWin = require('../../shared/sendwin.js').sendWin({
    t, rtl: () => require('../../shared/i18n.js').isRtl(i18n.locale),
    front: async () => {
      const r = await svc.helper.request('deckWins').catch(() => null); // the focused window of the app in front
      const w = r && Array.isArray(r.windows) && r.windows.find((x) => x.wid === r.front);
      return w && w.pid !== process.pid ? { wid: w.wid, pid: w.pid, title: w.title || w.app || '' } : null;
    },
    devices: () => hub.peers().filter((p) => p.connected && !P.isPhoneOs(p.os)).map((p) => ({ id: p.id, name: p.name })),
    accepts: (id) => meshMoves.accepts(id),
    send: (id, w, opts) => {
      const unit = svc.appSend.unit(id);
      if (!unit || !meshMoves.ready(id, (v) => { unit.accepts = v; })) return false;
      return unit.moveOut(w.wid, w.pid, opts);
    },
    say: (body) => { if (Notification.isSupported()) new Notification({ title: 'TwinDesk', body }).show(); },
  });
  if (settings.app.openAtLogin !== login.isOn()) login.apply(settings.app.openAtLogin);

  // Every phone gets its own stack (phone.js, phone-bridge.js, phoneview.js) on a link bound to it (phones.js);
  // svc.phone is also the single-phone API for the active one. One adb for all of them.
  const adb = new Adb();
  const phoneDir = new PhoneDir(hub, server);
  svc.phoneDir = phoneDir;
  svc.wired = new Wired({ adb, raw: server, peer: phoneDir, getId: () => id.macId, getName: () => id.macName,
    hasPhone: () => pairing.list().some((x) => P.isPhoneOs(x.os)) });
  pairing.isWired = (nonce) => svc.wired.knows(nonce) || qrKnows(nonce); // the cable, or Connection's QR code (Allow only)
  pairing.isQr = qrKnows;
  pairing.consumeQr = () => { qrPair = null; }; // a QR pairing that went through: the link is single-use
  // Connection › Pair a phone with a QR code (shared/ui-qrpair.js), and wireless debugging's (shared/adbqr.js).
  svc.qrPair = () => {
    if (!qrPair || Date.now() > qrPair.until) qrPair = { nonce: require('crypto').randomBytes(8).toString('hex'), until: Date.now() + 10 * 60000 };
    const addrs = (state.addresses || []).filter((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a)).slice(0, 4);
    if (!addrs.length) return { url: '', why: 'No network' };
    const q = new URLSearchParams({ id: id.macId, n: id.macName, a: addrs.join(','), p: String(server.port), k: qrPair.nonce });
    return { url: 'twindesk://pair?' + q.toString(), until: qrPair.until };
  };
  svc.adbQr = (on) => {
    if (adbQr) { adbQr.stop(); adbQr = null; }
    state.adbQr = null;
    const br = svc.phone && svc.phone.bridge; // the active phone's
    if (on && br && br.adb.available) {
      adbQr = require('../../shared/adbqr.js').startAdbQr({
        adb: br.adb,
        onPaired: () => br.pairedNow(),
        onEnd: (why) => { adbQr = null; state.adbQr = { done: why }; pushState(); },
      });
      state.adbQr = { text: adbQr.text };
    }
    pushState();
  };
  svc.wired.on('change', pushState);
  // An iPhone's or iPad's session through its USB cable (shared/iosnet.js: usbmuxd to the app's port):
  // this server and the WebRTC relay (wired.js), nothing else.
  svc.iosNet = new (require('../../shared/iosnet.js').IosNet)({
    getId: () => id.macId, getName: () => id.macName,
    allowed: (port) => port === server.port || port === svc.wired.turnPort,
  });
  svc.iosNet.on('change', () => { if (svc.iosNet.view.devices.some((d) => d.app)) svc.wired.relay(); pushState(); });
  // The phones, for the plugins (Phone media: what plays on each, the active one's shown; it hears of
  // each new phone: 'phoneUnit'). No Bluetooth speaker: macOS can't be one.
  Hooks.serve('phones', { link: () => (svc.phone && svc.phone.first ? svc.phone.first.link : null), set: () => svc.phone || null });
  // Each phone's Remote page drives this Mac (shared/phone-remote.js, one per phone), made once Remote
  // or Keyboard's voice typing is on; the Remote page shows the active phone's.
  svc.remotes = require('../../shared/perphone.js').phoneRemote({
    PhoneRemote: require('../../shared/phone-remote.js').PhoneRemote,
    opts: { helper: svc.helper, getSettings: () => settings, atHome: () => svc.kvm.mode === 'home', onChange: pushState, remoteOff: () => !remotePlugin,
      padNote: 'Real gamepad isn’t on the Mac. To use {name} as a gamepad, turn on Remote › As a Bluetooth gamepad on {name}, then pair it with this Mac in System Settings › Bluetooth' },
    wanted: () => !!((remotePlugin && settings.remote.allow !== false) || settings.kvm.keyboard),
    phones: () => svc.phone,
  });
  svc.loadRemote = () => (svc.remotes.load() ? svc.remotes : null);
  svc.remote = () => (svc.remotes.loaded ? svc.remotes : null);
  svc.kvm.on('where', () => svc.remotes.refresh()); // the phones' Remote is taken only with the mouse at home
  // TwinDesk iPhone is a plugin (shared/plugins/iossign): what it asks for, served once (shared/app-hooks.js),
  // for whichever iPhone connected or spoke last (shared/perphone.js anyPhone).
  svc.anyPhone = require('../../shared/perphone.js').anyPhone({ want: (c) => c.os === P.OS.IOS }); // TwinDesk iPhone: one iPhone at a time
  require('../../shared/app-hooks.js').serve('iphones', {
    link: svc.anyPhone.link,
    near: { list: () => (svc.ble ? svc.ble.list() : []), invite: (devId) => svc.ble && svc.ble.invite(devId) }, // iPhones linked over Bluetooth
    usbSerials: () => (svc.iosNet ? svc.iosNet.view.devices.filter((d) => d.app).map((d) => d.serial) : []),
  });
  // The Deck: the Deck plugin's (shared/plugins/deck), served below (Hooks 'deck'); each phone joins it as it comes ('phoneUnit').
  const { PcNow } = require('../../shared/pcnow.js');
  svc.phone = new PhoneSet({
    hub, link: phoneDir, raw: server, discovery, pairing, wired: svc.wired,
    make: (scoped) => {
      const ph = new Phone({ server: scoped, raw: server, discovery, pairing });
      const bridge = new PhoneBridge({ server: scoped, phone: ph, getSettings: () => settings, clipboard: svc.clipboard, adb });
      ph.bridge = bridge;
      ph.wired = svc.wired;
      bridge.wired = svc.wired;
      // A drop on this phone's window goes to this phone, not to the selected device (#313).
      const fileSend = { sendBatch: (...a) => { const f = scoped.id && svc.fileSend.unit(scoped.id); return f ? f.sendBatch(...a) : null; } };
      const views = new PhoneViews({ bridge, phone: ph, getSettings: () => settings, cameraOff: () => !cameraPlugin, server: scoped, fileSend });
      return { phone: ph, bridge, views };
    },
    onUnit: (u) => {
      u.phone.on('change', () => layoutSync && layoutSync.phonesChanged()); // turned, or came and went: its tile on the map (#375)
      u.phone.on('change', pushState);
      const batteryCtx = (view) => {
        const s = u.link && u.link.route && u.link.route.session;
        if (!s || !s.connected || !P.isPhoneOs(s.peerOs)) return null;
        if (view && view.deviceId && view.deviceId !== s.id) return null;
        const c = s.hostUp && s.ctx ? s.ctx : null;
        if (c && (c.authed === false || c.released === true)) return null;
        if (c) return c;
        return { deviceId: s.id, name: (view && view.name) || s.displayName(), os: s.peerOs, authed: true, session: s };
      };
      let activeBatteryCtx = null;
      u.link.on('client', (view) => {
        if (activeBatteryCtx) { Hooks.call('phoneBattery', 'end', activeBatteryCtx, true); activeBatteryCtx = null; } // a new session: no disconnect alert
        const ctx = batteryCtx(view);
        if (ctx) { activeBatteryCtx = ctx; Hooks.call('phoneBattery', 'begin', ctx); }
      });
      u.link.on('closed', (view) => {
        if (activeBatteryCtx) { Hooks.call('phoneBattery', 'end', activeBatteryCtx, quitting); activeBatteryCtx = null; } // quitting: no disconnect alert
        else if (view && view.deviceId) Hooks.call('phoneBattery', 'end', view, quitting);
      });
      u.link.on(`t:${P.T.PHONE_INFO}`, (msg, view) => {
        if (!view || view.authed === false) return;
        const ctx = batteryCtx(view);
        if (ctx) Hooks.call('phoneBattery', 'info', msg, ctx);
      });
      // The phone's Keyboard page names this Mac's hotkey (double-tap = everything back here).
      u.link.on('client', () => u.link.sendToClient({ t: 'phone.mac', hotkey: P.hotkeyName(settings.keys.hotkey || P.HOTKEY_MAC) }));
      u.bridge.on('change', pushState);
      u.views.on('change', pushState);
      if (svc.vcam) u.views.vcam = svc.vcam; // a phone's camera feeds the virtual camera too
      u.bridge.on('popup', (kind, text) => hud.show(kind, text));
      u.bridge.on('save', () => store.saveSettings(settings));
      Hooks.emit('phoneUnit', u); // a plugin's part per phone (Phone media: what plays there)
      svc.remotes.unit(u);
      svc.anyPhone.unit(u);
      // What plays on this Mac, for that phone's Media page and its media notification (shared/pcnow.js).
      const now = new PcNow({ server: u.link, key: (code) => {
        svc.helper.send('inject', { ev: { t: P.T.K_KEY_DOWN, code } });
        svc.helper.send('inject', { ev: { t: P.T.K_KEY_UP, code } });
      } });
      if (!pcNowRef) pcNowRef = now; // what plays here, for Calls › Pause what plays here (one is enough: it's this computer's)
    },
  });
  svc.phone.on('change', pushState);
  svc.phoneViews = svc.phone.viewsProxy; // the windows of the active phone
  // Camera › Take a photo / Scan document (shared/phonephoto.js): the active Android phone.
  {
    const { PhonePhoto, copyPicture } = require('../../shared/phonephoto.js');
    const phoneOn = () => require('../../shared/phonephoto.js').canCapture(svc.phone.active.link.current, svc.phone.info); // Android, or an iPhone that can
    const pp = new PhonePhoto({
      send: (m) => svc.phone.active.link.sendToClient(m),
      phoneOn,
      popup: (key, vars) => hud && hud.show('driven', { key, vars }),
      copy: (f) => copyPicture(require('electron'), f),
    });
    phoneDir.on('t:cam.capture', (m) => { if (m && m.on === false) pp.ended(); });
    phoneDir.on('closed', () => { if (!phoneOn()) pp.ended(); }); // a phone left, and no Android remains
    svc.phonePhoto = pp;
    svc.takePhoto = () => pp.take();
    svc.scanDocument = () => pp.scan();
  }
  // An iPhone with the app on a USB cable (shared/ios-mesh.js): linked to its app once, known to the
  // whole mesh, its screen through the cable on any computer (ours, or another's through it).
  svc.ios = require('../../shared/ios-mesh.js').iosMesh({
    hub, iosNet: svc.iosNet,
    store: { get: () => settings.iosLinks || {}, set: (l) => { settings.iosLinks = l; store.saveSettings(settings); } },
    dir: require('path').join(app.getPath('userData'), 'ios-ddi'),
    borrow: (udid) => svc.phoneViews.usbSession(udid), onChange: pushState,
  });
  // The Android phones connected here, their screen for the computers of the mesh; theirs here.
  svc.android = require('../../shared/android-relay.js').androidRelay({
    hub,
    phones: () => (svc.phone.all || []).filter((u) => u.link.current && u.link.current.os === P.OS.ANDROID).map((u) => ({
      id: u.link.current.deviceId, name: u.link.current.name,
      hold: (on) => u.bridge.relayHold(on), // adb up while another computer shows it
      ready: () => (u.bridge.serial && u.bridge.state === 'ready' ? { adb: u.bridge.adb, serial: u.bridge.serial, opts: u.bridge.sessionOpts('screen') } : null),
      why: () => u.bridge.message,
    })),
    Session: require('../scrcpy').Session,
    KeyState: require('../android-keys').KeyState,
    onChange: pushState,
  });
  svc.phoneViews.cableFor = (phone) => svc.ios.cableFor(phone) || svc.android.cableFor(phone);
  svc.phoneViews.makeRelay = (r) => (r.os === 'android' ? svc.android.makeRelay(r) : svc.ios.makeRelay(r));
  svc.phoneViews.onUsbScreen = svc.ios.onUsbScreen;
  // ReZume is with one device of the mesh, picked on the ReZume page and the same on both
  // (shared/rezume-solo.js, settings.rezume.with); a phone alone without a pick.
  const RzSolo = require('../../shared/rezume-solo.js');
  svc.rzSolo = RzSolo.soloLink({ bus: hub.bus, sessions: hub.sessions, partner: {
    get: () => settings.rezume.with,
    set: (v) => { settings.rezume.with = v; store.saveSettings(settings); pushState(); },
  } });
  // ReZume and other plugins (shared/plugins/rezume): what only this Mac has, served once (shared/app-hooks.js).
  // A document goes through Files, which is the selected device's: the device ReZume is with is selected
  // for it (as crossing to it with the pointer does).
  Hooks.serve('hud', { show: (kind, o) => hud && hud.show(kind, o), window: () => showWindow() }); // window(): a battery alert's click (Notifications)
  // The Notifications plugin (shared/plugins/notifications) switches notification sync on and off (notifs.js setOff).
  Hooks.serve('notifs', { on: (v) => svc.notifs.setOff(!v) });
  // The Clipboard plugin (shared/plugins/clipboard) switches clipboard sync on and off (shared/feature-off.js).
  Hooks.serve('clipboard', { on: (v) => svc.clipboard.setOff(!v) });
  // The Audio plugin (shared/plugins/audio) switches sound both ways, the microphone and this device's extra speakers.
  // The Remote plugin (shared/plugins/remote): Remote as if its switch were off while it's off (its setting kept;
  // Keyboard's voice typing goes on).
  Hooks.serve('remote', {
    running: (on) => {
      remotePlugin = !!on;
      const r = svc.loadRemote();
      if (r) r.pluginChanged();
      pushState();
    },
  });
  // The Apps plugin (shared/plugins/apps): its engines' switches read off while it's off (services.js appsView).
  // The Files plugin (shared/plugins/files): its engines read their switches off while it's off (shared/files-gate.js).
  // Their policies go again (drags, the shared folder); what waited to be sent goes once it's on; Drive pauses.
  Hooks.serve('files', {
    running: (on) => {
      if (!FilesGate.set(on)) return;
      svc.fileClip.apply();
      svc.fileSend.sendPolicy();
      svc.kvm.config();
      svc.smb.applyFiles();
      if (on) svc.fileSend.outbox.connected();
      if (!on && svc.drive) svc.drive.stop();
      else if (on && svc.drive) svc.drive.resume();
      else if (on && (settings.drive.on || (settings.drive.folders || []).length)) svc.loadDrive();
      applyShelfWatch();
      pushState();
    },
  });
  // The Phone screen plugin (shared/plugins/phone-screen): screen windows only while it runs (shared/phone-screen-gate.js);
  // apps, the camera and the phone's sound keep theirs.
  Hooks.serve('phoneScreen', {
    running: (on) => {
      if (!PhoneScreenGate.set(on)) return;
      if (!on) for (const u of ((svc.phone && svc.phone.all) || [])) u.views.closeScreens(); // every phone's
      const host = require('../../shared/phone-relay.js').ScreenHost.active;
      if (!on && host) host.endAll(); // and what this computer showed elsewhere
      pushState();
    },
  });
  // The Share screen plugin (shared/plugins/share-screen): this computer's screen goes to another device only while it
  // runs (shared/screen-gate.js); Apps' and ReZume's windows aren't its.
  Hooks.serve('shareScreen', {
    running: (on) => {
      if (!ScreenGate.set('share', on)) return;
      if (!on && settings.sharing.on && !(svc.apps && svc.apps.autoShare)) actions.setSharing(false, 'plugin'); // what's shared stops; Mac apps on the PC keep theirs
      pushState();
    },
  });
  // The Receive screen plugin (shared/plugins/receive-screen): another device's screen shows here only while it runs.
  Hooks.serve('receiveScreen', {
    running: (on) => {
      if (!ScreenGate.set('receive', on)) return;
      if (!on) for (const v of require('../pcview.js').PcView.all) v.close(); // every PC screen window closes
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
  // The Unlock other computers plugin (shared/plugins/unlocker): this computer's Touch ID or Windows Hello unlocks
  // another only while it runs (unlock-client.js plugin()); the computers hear it at once.
  Hooks.serve('unlocker', {
    running: (on) => {
      unlockerPlugin = !!on;
      if (unlocker) unlocker.changed();
      pushState();
    },
  });
  Hooks.serve('apps', {
    running: (on) => {
      svc.appsRunning(on);
      pushState();
    },
  });
  Hooks.serve('audio', {
    on: (v) => {
      svc.audio.setOff(!v);
      svc.ownSound.setOff(!v);
      const m = v ? svc.loadMic() : svc.mic; // on: loaded if one of its switches is
      if (m) m.setOff(!v);
    },
  });
  const rzUnit = () => (svc.rzSolo.id() ? svc.phone.unit(svc.rzSolo.id()) : null);
  const toPartner = () => { const to = svc.rzSolo.id(); return !!to && (hub.selectedId === to || !!hub.select(to)); };
  Hooks.serve('rezume', {
    link: svc.rzSolo.link,
    activity: () => require('../activity').create({ cfg: () => settings.rezume }),
    // Looks only when the app or window in front changed (the helper's frontWatch).
    watch: () => {
      let fn = null;
      svc.helper.on('event', (n) => n === 'front' && fn && fn());
      svc.helper.on('ready', () => fn && svc.helper.request('frontWatch', { on: true }).catch(() => {})); // a restarted helper watches again
      return {
        start: (f) => { fn = f; return svc.helper.request('frontWatch', { on: true }).then((r) => !!r.ax); },
        stop: () => { fn = null; svc.helper.send('frontWatch', { on: false }); },
      };
    },
    openPhoneApp: (pkg, n) => { const u = rzUnit(); if (u) u.views.openApp(pkg, n || (u.phone.apps.find((a) => a.id === pkg) || {}).name); },
    phone: () => { const u = rzUnit(); return u ? { bridge: u.bridge, apps: u.phone.apps } : null; },
    files: {
      send: (p, batch) => toPartner() && svc.fileSend.sendBatch([p], 'rezume', batch),
      expect: (batch, dir) => { if (toPartner()) svc.drop.expectBatch(batch, dir || '', true); },
    },
    peerName: () => { const pr = svc.rzSolo.link.peer(); return pr ? pr.name : 'the phone'; },
    shelf: { dock: dockShelf(), badge: path.join(__dirname, '..', 'assets', 'sidebar-icon@4x.png') },
    solo: { blocked: () => svc.rzSolo.blocked(), view: () => svc.rzSolo.view(), choose: (id) => svc.rzSolo.choose(id) },
  });
  // Camera tab: the selected computer's camera here and this Mac's there (the Camera plugin, shared/plugins/camera, over
  // peer: the selected device), a phone's through its own stack (phoneview.js openCamera), loaded
  // only while Camera is on. Camera › Virtual camera (shared/vcam.js, ../vcam.js): the running
  // camera's picture also goes to a camera apps can pick.
  const tellPhones = () => { for (const u of svc.phone.all || []) u.bridge._tellPhone(); }; // each phone's Camera page says so
  svc.loadVcam = () => {
    if (svc.vcam) return svc.vcam;
    const { VirtualCam } = require('../../shared/vcam.js');
    svc.vcam = new VirtualCam({
      driver: require('../vcam'),
      cfg: () => settings.camera,
      save: () => store.saveSettings(settings),
      onChange: pushState,
      onReady: tellPhones,
      ui: () => win,
    });
    for (const u of svc.phone.all || []) u.views.vcam = svc.vcam;
    svc.vcam.check();
    return svc.vcam;
  };
  // Camera's virtual camera, while Camera is on; sharing this Mac's camera (to every computer picked, and the one
  // picked at the top here) is the Camera plugin's (shared/plugins/camera), on the mesh served here.
  const cameraOn = () => cameraPlugin && settings.camera.on !== false; // Camera's switch, while the Camera plugin runs
  svc.loadCamera = () => { if (cameraOn()) svc.loadVcam(); };
  Hooks.serve('camera', {
    on: cameraOn,
    hub,
    // The Camera plugin turned on or off: Camera as if its switch were (its setting kept).
    running: (on) => {
      cameraPlugin = !!on;
      if (cameraOn()) svc.loadCamera();
      else for (const u of svc.phone.all || []) for (const v of u.views.list()) if (v.kind === 'camera') u.views.close(v.id);
      tellPhones();
      pushState();
    },
  });

  svc.cam = () => ({ vcam: svc.vcam || null });
  // Receive: whose camera shows here (Camera's picker at the top), whatever the sidebar selects.
  svc.setCameraFrom = (id) => {
    if (Hooks.call('cameraFrom', id)) return undefined; // the Camera plugin's sharing, while it runs
    settings.camera.from = typeof id === 'string' ? id.slice(0, 80) : '';
    store.saveSettings(settings);
    pushState();
  };
  // Camera's switch: on loads it; off, whatever runs stops (every phone's camera too) and nothing is shared.
  svc.setCamera = (on) => {
    settings.camera.on = !!on;
    store.saveSettings(settings);
    Hooks.emit('settings', 'camera'); // the Camera plugin's sharing loads, or stops what it runs
    if (on) svc.loadCamera();
    else {
      for (const u of svc.phone.all || []) for (const v of u.views.list()) if (v.kind === 'camera') u.views.close(v.id);
    }
    tellPhones();
    pushState();
  };
  svc.loadCamera();
  // A phone notification clicked here: its app in a window (on the phone it came from).
  svc.clipboard.on('popup', (kind, text) => hud && hud.show(kind, text)); // a picture from another device
  svc.notifs.on('click', (m) => {
    const u = svc.phone.unit(m.originId);
    if (u && u.link.current) u.views.openNotified(m.app, m.appName);
  });
  // The phone in Finder, through adb (the cable, else wireless debugging): only when Mount is clicked.
  svc.driveMaker = () => new (require('../phonedrive').PhoneDrive)({ adb, bridge: svc.phone.bridgeProxy, phone: svc.phone }); // made by the Mount plugin (shared/plugins/mount)
  svc.kvm.attachLocal(svc.phone);
  setupNet();
  setupHub();
  const blockEdge = svc.kvm.blockEdge;
  svc.kvm.blockEdge = (side) => blockEdge(side) || svc.phone.blocksEdge(side); // moving inside the phone window never crosses
  svc.apps.setSharing = (on, by) => actions.setSharing(on, by);
  hub.bus.on(P.T.SCREEN_CTL, (m, from) => onScreenCtl(m, from)); // from any device watching this Mac's screen
  hub.bus.on(P.T.SCREEN_PREVIEW_WANT, (m, from, ws) => onPreviewWant(m, from, ws)); // Displays & desktops stills, per device
  // Two-way switches shared with the other computer, per pair (pairsync.js).
  const SYNC_ACTIONS = {
    clipboard: (dir, on) => actions.setClipboard({ [dir === 'out' ? 'send' : 'receive']: on }),
    notifs: (dir, on) => actions.setNotifs({ [dir === 'out' ? 'send' : 'receive']: on }),
    apps: (dir, on) => (dir === 'out' ? actions.setApps({ offer: on }) : actions.setPcApps({ on })),
    audio: (dir, on) => actions.setAudio({ [dir === 'out' ? 'send' : 'receive']: on }),
    cursor: (dir, on) => actions.setKvm({ [dir === 'out' ? 'driveOther' : 'beDriven']: on }),
    terminal: (dir, on) => { actions.setTerminal({ [dir === 'out' ? 'allowPc' : 'connectPc']: on }); Hooks.emit('settings', 'terminal'); }, // already set: setTerminal sees no change, the Terminal plugin applies it
    files: (dir, on) => actions.setFiles({ acceptDrops: on }),
  };
  // Per pair (shared/pairsync-mesh.js): every device's pair on its own session; the settings hold the pair of
  // the device the pages show (no ReZume or Remote here).
  {
    const features = Object.fromEntries(Object.entries(PAIR_FEATURES).filter(([f]) => SYNC_ACTIONS[f]));
    const KVM_VALUES = ['gestures', 'keyboard', 'speed', 'reverseScroll', 'syncPads'];
    pairSync = require('../../shared/pairsync-mesh.js').pairSyncMesh({
      bus: hub.bus, hub, features, values: PAIR_VALUES, settings: () => settings, save: () => store.saveSettings(settings),
      setFeature: (f, dir, on) => SYNC_ACTIONS[f](dir, on),
      setValue: (k, v) => (KVM_VALUES.includes(k) ? actions.setKvm({ [k]: v }) : actions.setSharingOpts({ [k]: v })),
      peerRole: (pid) => { const x = hub.sessions.get(pid); return x ? x.role : null; },
      peerOs: (pid) => { const x = hub.sessions.get(pid); return x ? x.peerOs : null; },
      onPair: (pid) => consent.changed(pid),
      onAsk: () => pushState(), // a computer asks for a shell here: the Terminal page answers
    });
    // Nicknames (shared/term-names.js): what each computer goes by in `ssh twindesk-<name>`, the mesh's list.
    termNames = require('../../shared/term-names.js').termNames({
      bus: hub.bus, mesh, selfId: id.macId, settings: () => settings, save: () => store.saveSettings(settings),
      isPhone: (pid) => { const x = hub.sessions.get(pid); return !!x && P.isPhoneOs(x.peerOs); },
      names: () => Object.fromEntries([[id.macId, id.macName], ...hub.peers({ indirect: true }).filter((d) => !P.isPhoneOs(d.os)).map((d) => [d.id, d.name || ''])]),
      onChange: (ids) => { Hooks.emit('termNames', ids); pushState(); }, // the Terminal plugin: each one's alias again
    });
    // The mesh and the nicknames, for the plugins (Terminal: a shell on each computer from here, and here from each).
    Hooks.serve('terminal', { server: peer, hub, names: termNames, scopedPeer: () => new (require('./phones').ScopedPhonePeer)(hub, hub.server, null) });
  }
  // The whole mesh's two-way switches, every device telling the others (shared/mesh-edges.js): the
  // Multi-device tab's matrix. The features whose pair each device's features read (shared/consent.js).
  {
    const known = (pid) => hub.peers().find((x) => x.id === pid) || mesh.known().find((x) => x.id === pid) || {};
    meshLayoutApi = require('../../shared/mesh-layout-api.js').createMeshLayoutApi({
      layoutSync: () => layoutSync,
      consent: () => consent,
      hub,
      syncAction: (f, dir, on) => SYNC_ACTIONS[f] && SYNC_ACTIONS[f](dir, on),
      selfId: id.macId,
      knownIds: () => [id.macId, ...hub.peers().map((p) => p.id)],
    });
    if (localApi) localApi.actions.layout = meshLayoutApi;
    if (localApi) localApi.actions.control = require('../../shared/mesh-control-api.js').createMeshControlApi({
      hub, consent: () => consent, features: PAIR_FEATURES, settings: () => settings,
      syncAction: (f, dir, on) => SYNC_ACTIONS[f] && SYNC_ACTIONS[f](dir, on),
      setAudio: (partial) => actions.setAudio(partial), reapplyAudio: () => svc.audio && svc.audio.applySettings(),
      kvm: () => svc.kvm, selfId: id.macId, knownIds: () => [id.macId, ...hub.peers().map((p) => p.id)],
      running: (pid) => !plugins || plugins.running(pid), // a switch whose plugin is off: shown so, not changed
    });
    edges = require('../../shared/mesh-edges.js').meshEdges({
      bus: hub.bus, mesh, selfId: id.macId, consent,
      features: ['clipboard', 'notifs', 'audio', 'files', 'cursor', 'terminal', 'apps'].map((key) => ({ key, dirs: { out: !!PAIR_FEATURES[key].out, in: !!PAIR_FEATURES[key].in } })),
      names: (pid) => (pid === id.macId ? id.macName : known(pid).name || ''),
      os: (pid) => (pid === id.macId ? P.OS.MAC : known(pid).os || ''),
      connected: (pid) => { const x = hub.sessions.get(pid); return !!x && x.connected; },
    });
    // Plugins (docs/plugins.md): the features people add, each one with only what it asked for.
    plugins = require('../../shared/plugin-host.js').start({ system: 'mac', push: pushState, helper: () => svc && svc.helper, busy: () => (svc && svc.kvm && svc.kvm.mode && svc.kvm.mode !== 'home' ? 'Mouse and keyboard sharing is in use on this computer: not now' : ''), legacy: () => settings, settingsChange: (section, partial) => { if (partial) settings[section] = { ...settings[section], ...partial }; store.saveSettings(settings); pushState(); return true; }, language: () => i18n.locale, t, id: () => id.macId, name: () => id.macName, retry: () => links.poke(), hub, pairs: { get: (pid, f, dir) => consent.get(pid, f, dir), on: (fn) => { consent.on('change', fn); return () => consent.off('change', fn); } } }, () => win); // Keep the display awake, Lock together and Wake-on-LAN: the Power plugin (shared/plugins/power)
    // The mesh's computers for a phone, read only (shared/mesh-view.js): names, connected, a laptop's battery.
    meshView = require('../../shared/mesh-view.js').onHub({ hub, mesh, selfId: id.macId, name: () => id.macName, os: P.OS.MAC, devLocal: devctl.local, onChange: pushState });
    // Each computer's UDP input lane, for the plugins (Controller sharing); a Mac has no virtual controller driver.
    Hooks.serve('gamepad', { lane: (to) => { const s = hub.sessions && hub.sessions.get(to); return (s && s.lane && s.lane()) || null; } });
    // Mesh managers (shared/mesh-mgr.js): a Mac can be one (Touch ID unlocks the TwinDesk Professional computers that
    // accepted it) and can be managed for power; it is never unlocked by another.
    mgr = require('../../shared/mesh-mgr.js').onHub({
      hub, mesh, selfId: id.macId, name: () => id.macName, settings: () => settings, save: () => store.saveSettings(settings), devLocal: devctl.local, onChange: pushState,
      wake: (pid) => !!(plugins && plugins.deviceRun(pid, 'wake')), wakes: () => (plugins ? plugins.deviceIds('wake') : []), // the Power plugin's Wake
    });
    // Touch ID unlocks the computers that accepted this Mac as their manager for Biometric unlock (shared/unlock-client.js).
    unlocker = require('../../shared/unlock-client.js').unlockClient({
    plugin: () => unlockerPlugin, // while its plugin runs
      hub, signer: require('../../shared/unlock-client.js').macSigner(svc.helper), settings: () => settings, save: () => store.saveSettings(settings), push: pushState,
      name: (pid) => (pid ? ((hub.peers({ indirect: true }).find((x) => x.id === pid) || {}).name || '') : id.macName),
    });
  }
  // New releases on GitHub: a notification once per version, the menu bar item and About › Updates.
  updates = new Updates({
    current: app.getVersion(), platform: 'mac', getSettings: () => settings, getLanguage: () => i18n.locale,
    isBusy: () => !!(hub && hub.bus && hub.bus.connectedIds().length), // Install automatically waits until no device is connected
    save: () => store.saveSettings(settings), onChange: pushState,
    onShowModal: showUpdateWindow,
    notify: (title, body, onClick) => {
      if (!Notification.isSupported()) return;
      const n = new Notification({ title, body });
      n.on('click', onClick);
      n.show();
    },
  });
  updates.start();
  Look.applyTheme(nativeTheme, settings.ui.theme);
  nativeTheme.on('updated', () => pushState());
  // TwinDesk Web (the TwinDesk Web plugin, shared/plugins/web): made when the plugin turns on (setupWeb), shut down
  // when it turns off.
  Hooks.serve('web', { make: () => { if (!web) setupWeb(); return web; }, stop: stopWeb });
  actions = setupIpc({ sendScreenState: () => sendScreenState(), iosScreen: (pid) => { const k = mesh.known().find((x) => x.id === pid); svc.phoneViews.openCable(pid, (k && k.name) || (k && k.os === P.OS.ANDROID ? 'Phone' : 'iPhone')); }, dbg: () => dbg, applyLocalApi, devctl: () => devctl, chats: () => chats, consent: () => consent, edges: () => edges, pairSync: () => pairSync, termNames: () => termNames, mgr: () => mgr, unlocker: () => unlocker,
    syncAction: (f, dir, on) => SYNC_ACTIONS[f] && SYNC_ACTIONS[f](dir, on), // the matrix: the selected device's cell is the settings
    state, settings, pushState, onLanguage: changeLanguage, onLook: applyLook, t, server: peer, pairing, discovery, link: links, ...svc, hub, layoutSync, autoJoin, phoneHub: loadHub, showFileShelf, proximityLock, login, refreshPermissions, updates });
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'trayTemplate.png'))); // "Template": macOS tints it
  hud = new Hud(() => settings);
  for (const f of folderQueue.splice(0)) shareFolder(f); // Share this folder from Finder, before this was up
  if (app.isPackaged) require('../finder').install(); // Finder › Quick Actions › Share with phone
  svc.kvm.on('where', (mode) => {
    // The device the pointer is with (the input peer, docs/mesh-graph.md), not the selected one.
    const ps = svc.kvm.partner ? hub.sessions.get(svc.kvm.partner) : null;
    const name = ps ? ps.displayName() : peer.current ? peer.current.name : { key: 'the other computer' };
    if (mode === 'driving') hud.show('away', { key: settings.kvm.mouse ? 'Using {name}' : 'Typing on {name}', vars: { name } });
    else if (mode === 'driven') hud.show('driven', { key: '{name} is using {me}', vars: { name, me: id.macName } });
    else hud.show('home', { key: 'Back on {me}', vars: { me: id.macName } });
  });
  // Cursor lock: the popup goes where the pointer is (the other computer shows its own while we drive it).
  svc.kvm.on('lock', (on, mode) => {
    if (mode === 'driving' && !(svc.kvm.local && svc.kvm.local.drives(svc.kvm.partner))) return;
    const where = mode === 'driving' ? (peer.current ? peer.current.name : { key: 'the other computer' }) : id.macName;
    hud.show('lock', { key: on ? 'Cursor locked on {name}' : 'Cursor unlocked', vars: { name: where } });
  });
  // The lock key at home: a global shortcut, held while connected (pushState syncs it).
  lockKey = new CL.GlobalLockKey(globalShortcut, () => svc.kvm.toggleLock());
  jumpKeys = new (require('../../shared/jumpkeys.js').GlobalJumps)(globalShortcut, (id) => svc.kvm.jumpTo(id));

  svc.fileClip.on('popup', (kind, text) => hud.show(kind, text));
  svc.pcApps.on('popup', (kind, text) => hud.show(kind, text));
  if (app.isPackaged) app.setAsDefaultProtocolClient('macshare');
  for (const url of linkQueue.splice(0)) handleLink(url);
  // The hotkey's double-tap: the big card "Cursor sharing on/off" (also when the other side switched it).
  svc.kvm.on('linked', (on, here) => {
    const name = peer.current ? peer.current.name : '';
    const key = P.hotkeyName(settings.keys.hotkey);
    const sub = !here && name ? { key: on ? 'Turned on on {name}' : 'Turned off on {name}', vars: { name } }
      : on ? { key: name ? 'With {name}. Double-tap {key} to turn it off' : 'Double-tap {key} to turn it off', vars: { name, key } }
        : { key: 'Double-tap {key} to turn it on', vars: { key } };
    hud.show(on ? 'linkOn' : 'linkOff', { key: on ? 'Cursor sharing on' : 'Cursor sharing off' }, sub);
  });
  svc.filesRelay.notify = (key, vars) => hud.show('driven', { key: key.replace('file(s)', vars.count === 1 ? 'file' : 'files'), vars });
  svc.drop.on('batch', (b) => {
    if (b.kind === 'send' && svc.phonePhoto && svc.phonePhoto.arrived(b.placed)) return; // photo: copied; scan: the PDF stays in received files
    if (svc.filesRelay.done(b)) return; // a phone's batch for another device: passed on (shared/files-relay.js)
    if (Hooks.call('fileReceived', b)) return; // a plugin took it (ReZume's document: it opens)
    // The device it came from (dropset.js: b.from), not the selected one.
    const from = b.from ? hub.sessions.get(b.from) : null;
    if (b.kind === 'send') hud.show('driven', { key: b.files === 1 ? 'Received {count} file from {name}' : 'Received {count} files from {name}', vars: { count: b.files, name: from ? from.displayName() : peer.current ? peer.current.name : { key: 'the other computer' } } });
  });
  createWindow();
  refreshPermissions();
  if (process.env.MACSHARE_DEV_TEST) require('../dev/m2m')({ role: process.env.MACSHARE_DEV_TEST, svc, actions, link: links, pairing, peer });
  readDefaultIf();
  setInterval(() => {
    readDefaultIf();
    pushState();
  }, 5000); // addresses change when the network does
  // While Setup shows something missing, notice the grant without waiting for a window focus.
  setInterval(() => {
    const p = state.permissions;
    const missing = p.screen !== 'granted' || !p.accessibility || p.inputMonitoring === false;
    if (missing && win && !win.isDestroyed() && win.isVisible()) refreshPermissions();
  }, 3000);
});

// Not on one network: the session through Bluetooth (this Mac advertises; phones and PCs connect),
// and Wi-Fi for files and screens (netlink.js): this Mac joins the other side's Wi-Fi Direct group or
// access point for a while, or, for a phone's screen, its hotspot (the banner asks for it).
let bleOff = false; // General's Turn off Bluetooth on Wi-Fi connections, in effect (bleQuiet)
const bleQuiet = wifiQuiet();

// iPhones and iPads in a session (their Bluetooth link is held through quiet: BleHost hold).
const iosSessions = () => (hub ? hub.sessions.list().filter((s) => s.connected && s.peerOs === P.OS.IOS) : []);
const iosNow = () => iosSessions().length > 0;

// An iPhone or iPad linked over Bluetooth but not in a session (it links only to computers it's
// paired with): invited now and then, which wakes TwinDesk there to come back (its Ble.swift).
let iosInvitedAt = 0;
function inviteIos() {
  if (!svc.ble || bleOff || Date.now() - iosInvitedAt < 20000) return;
  const on = new Set(iosSessions().map((s) => s.id));
  for (const g of svc.ble.list()) {
    if (g.os !== P.OS.IOS || on.has(g.id)) continue;
    iosInvitedAt = Date.now();
    svc.ble.invite(g.id);
  }
}
function setupNet() {
  const { safeStorage } = require('electron');
  svc.ble = new BleHost({
    helper: svc.helper, server,
    info: () => ({ id: id.macId, name: id.macName.slice(0, 40), os: P.OS.MAC, port: server.port, fp: id.fp }),
    enabled: () => !bleOff && (settings.net.ble !== false || settings.net.blePc === true),
    accept: (g) => (P.isPhoneOs(g.os) ? settings.net.ble !== false : settings.net.blePc === true), // General's two Bluetooth switches
    // Quiet on Wi-Fi with an iPhone or iPad in the session or linked: its link stays (idle, slow, no
    // advertising: the helper's bleHold), as it's what wakes TwinDesk there when iOS suspends it and
    // what the session falls back to. Advertising comes back only if that link drops.
    hold: () => settings.net.ble !== false && (iosNow() || svc.ble.list().some((g) => g.os === P.OS.IOS)),
    // …but advertising until every iPhone or iPad in a session has linked (another device's link
    // kept it silent: an iPhone paired over Wi-Fi never found it, and fell back to nothing).
    holdAds: () => iosSessions().some((s) => !svc.ble.list().some((g) => g.id === s.id)),
  });
  svc.ble.on('change', pushState);
  // PCs nearby that aren't on this network (not paired yet: they haven't connected to say hello).
  // Looked for only while there's no session; Invite asks one to connect.
  svc.bleLook = new BleLook({ helper: svc.helper, self: () => ({ id: id.macId, name: id.macName.slice(0, 40), os: P.OS.MAC }) });
  svc.bleLook.on('change', pushState);
  setInterval(() => {
    // The session on the same Wi-Fi a while (General's Turn off Bluetooth on Wi-Fi connections,
    // blepolicy.js wifiQuiet): no advertising, its pipes and the session's Bluetooth fallback closed;
    // back as it was when the session ends.
    // Cursor › Mouse and keyboard over Bluetooth (#158, shared/bleinput.js): the sessions we host send the
    // pointer and keys on their Bluetooth socket beside the network one, which then stays up. (The Mac
    // dials over the network only, so a session it dialled has no Bluetooth to use.)
    server.bleInput = settings.net.bleInput === true ? require('../../shared/bleinput.js') : null;
    const off = bleQuiet({ on: settings.net.bleWifiOff !== false && settings.net.bleInput !== true, current: () => peer.current, onGroup: () => !!svc.net && svc.net.onGroup });
    if (off !== bleOff) {
      bleOff = off;
      console.log(`[ble] ${off ? 'off: the session is on the same Wi-Fi' : 'on again'}`);
      svc.ble.apply();
      pushState();
    }
    else if (off) svc.ble.apply(); // an iPhone linked or gone while quiet: held or stopped (hold)
    svc.bleLook.look(settings.net.blePc === true && !peer.current);
    inviteIos();
  }, 3000).unref();
  discovery.extra = {
    list: () => {
      const out = svc.ble.list();
      for (const d of svc.bleLook.list()) if (d.os !== P.OS.MAC && !out.some((x) => x.id === d.id)) out.push(d); // a Mac can't come through Bluetooth to a Mac
      return out;
    },
    invite: (devId) => svc.ble.invite(devId) || svc.bleLook.invite(devId),
  };
  const wifi = (cmd, args, ms) => svc.helper.request(cmd, args, ms);
  // The net hook's own peer (not the facade): the selected device's, kept while Wi-Fi is being set up or
  // used for it, so a crossing doesn't cut a transfer through the network it was moved onto (hub.netId).
  const netPeer = new (require('./phones').ScopedPhonePeer)(hub, server, null);
  hub.netId = null;
  // Each device's last net.caps (what it can do to leave Bluetooth): the hook gets it when it binds there.
  const netCaps = new Map();
  hub.bus.on(P.T.NET_CAPS, (m, from) => netCaps.set(from, m));
  hub.bus.onPeer('closed', (pid) => netCaps.delete(pid));
  svc.net = new NetLink({
    os: P.OS.MAC,
    send: (m) => netPeer.sendNow(m),
    current: () => {
      const c = netPeer.current;
      return c && { deviceId: c.deviceId, os: c.os, role: c.role, transport: c.transport === 'ble' ? 'ble' : 'ip', address: c.address };
    },
    host: null, // a Mac can't host a network others join while it stays on its own
    join: {
      can: () => true,
      start: async (ssid, password) => {
        await wifi('wifiLocation').catch(() => {}); // macOS shows scans only to apps with Location
        await wifi('wifiJoin', { ssid, password }, 90000);
      },
      stop: () => {
        if (svc.net.onGroup) proximityLock.reset(); // the still-live session is leaving its Wi-Fi group
        return wifi('wifiLeave', {}, 30000);
      },
    },
    // A phone's screen goes through adb: on the phone's hotspot the Mac keeps the internet.
    // 'user': Connect with Wi-Fi Direct; 'hotspot': Connect with hotspot.
    hotspot: (why, peerOs) => peerOs === P.OS.ANDROID && why !== 'files' && why !== 'user',
    cable: () => {
      const c = netPeer.current;
      return !!c && c.os === P.OS.ANDROID && !!svc.wired && svc.wired.toCable(c.deviceId);
    },
  });
  svc.net.on('change', () => {
    if (svc.net.state === 'hotspot') showWindow();
    pushState();
  });
  svc.net.on('dropped', () => settings.sharing.on && actions.setSharing(false)); // Bluetooth can't carry the screen
  hub.netHold = (m) => svc.net.holdOut(m, (x) => netPeer.sendNow(x)); // files wait for Wi-Fi, on any route to it
  hub.netTap = (m) => svc.net.onMessage(m); // every message of the net hook's device (net.*)
  netPeer.fx.active = () => svc.net.touch('files'); // fast files on a link made for them keep it up, as file.chunk does
  netPeer.on('client', () => svc.net.started());
  netPeer.on('closed', () => svc.net.ended());
  // Bound to a device: the selected one, unless it's busy with another (hosting, joining, asking).
  const netBusy = () => ['asking', 'hosting', 'joining', 'joined', 'hotspot'].includes(svc.net.state);
  const bindNet = (pid) => {
    if (netPeer.id === pid) return;
    netPeer.bind(pid); // 'closed' for the one it leaves, 'client' for the next
    hub.netId = pid;
    if (pid && netCaps.has(pid)) svc.net.onMessage(netCaps.get(pid));
  };
  hub.on('selected', (pid) => { if (!netBusy() || !netPeer.current) bindNet(pid || null); });
  svc.net.on('change', () => setImmediate(() => { if (!netBusy() && netPeer.id !== (hub.selectedId || null)) bindNet(hub.selectedId || null); })); // done: the selection's again
  hub.bus.onPeer('closed', (pid) => { if (pid === netPeer.id && hub.selectedId && hub.selectedId !== pid) bindNet(hub.selectedId); });
  bindNet(hub.selectedId || null);
  netPeer.on('transport', () => {
    pushState();
    if (!svc.smb.onBle) svc.smb.mountPc(); // on Wi-Fi now: the PC's folder too
  });
  svc.smb.wifi = (on) => (on ? svc.net.need('smb') : Promise.resolve(svc.net.release('smb')));
  // The phone's screen or an app window asked for while on Bluetooth: its hotspot, then the window.
  let pendingView = null;
  svc.phoneViews.onNoAdb = (v) => {
    const c = netPeer.current;
    if (!c || c.transport !== 'ble' || c.os !== P.OS.ANDROID) return false;
    pendingView = v;
    svc.net.need('phone').then((ok) => !ok && (pendingView = null));
    return true;
  };
  svc.phone.bridge.on('change', () => {
    if (!pendingView || !svc.phone.bridge.serial) return;
    const v = pendingView;
    pendingView = null;
    if (v.kind === 'app') svc.phoneViews.openApp(v.app, v.title);
    else svc.phoneViews.openScreen();
  });
  svc.phoneViews.on('change', () => {
    if (!svc.phoneViews.list().length && !pendingView) svc.net.release('phone');
  });
  svc.pcView.on('change', () => !svc.pcView.isOpen && svc.net.release('view'));
  const openPcApp = svc.pcApps.open.bind(svc.pcApps);
  svc.pcApps.open = (id) => svc.net.need('apps').then((ok) => ok && openPcApp(id));
  svc.pcApps.on('change', () => {
    const v = svc.pcApps.view;
    if (!(v.windows || []).length) svc.net.release('apps');
  });
  svc.netSecret = {
    seal: (s) => (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(s).toString('base64') : `plain:${s}`),
    open: (s) => {
      if (!s) return '';
      if (s.startsWith('plain:')) return s.slice(6);
      try { return safeStorage.decryptString(Buffer.from(s, 'base64')); } catch { return ''; }
    },
  };
}

// Calls, Messages, Photos and Files from a phone (shared/phonehub.js): loaded when a phone connects with
// one of them on, or the first time a page uses it. Before that none of it exists: no module, no
// listener, nothing sent to the phone. The calls and their window are the Calls plugin’s (shared/plugins/calls).
// The phones' side of Calls, Messages and Media (shared/phonehub.js): what any phone says (PhoneDir), and
// what's sent goes to the active phone (the Phone pages' one), as Windows' and Linux's phone-link.js do.
// On the selected device's peer, a phone that wasn't selected rang, texted and played unheard (#313).
const phonesLink = {
  on: (ev, fn) => { svc.phoneDir.on(ev, fn); return phonesLink; },
  get current() { const u = svc.phone && svc.phone.active; return (u && u.link.current) || null; },
  sendToClient: (m) => { const u = svc.phone && svc.phone.active; return !!(u && u.link.current) && u.link.sendToClient(m); },
};

function setupHub() {
  const anyOn = () => settings.hub.calls || settings.hub.messages || settings.hub.media || settings.hub.files;
  phonesLink.on('client', (ctx) => P.isPhoneOs(ctx.os) && !phoneHub && anyOn() && loadHub());
  // The phone's session as Calls and Messages have it, for the plugins (Phone internet, Photo backup, Phone folders, Calls).
  Hooks.serve('phoneLink', {
    // Mount (shared/plugins/mount): the phone's storage as a drive here, made on this computer's phone.
    mount: () => ({ make: () => (svc && svc.driveMaker ? svc.driveMaker() : null) }),
    // Phone apps (shared/plugins/phone-apps): Install Apps on this computer's phone (the one picked).
    apps: () => ({ bridge: () => (svc && svc.phone && svc.phone.bridge) || null }),
    // Phone Files (shared/plugins/phone-files): Upload's files to the phone, and picking them here.
    files: () => ({
      send: (paths, batch) => { // Files: into a folder on the phone (the one the page shows, not the selected device)
        const c = phonesLink.current;
        const f = svc.fileSend && c && svc.fileSend.unit(c.deviceId);
        return !!(f && f.sendBatch(paths, 'send', batch));
      },
      choose: () => dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, { properties: ['openFile', 'openDirectory', 'multiSelections'] })
        .then((r) => (r.canceled ? [] : r.filePaths)),
    }),
    // Photos (shared/plugins/photos): a Save asked for (its files come back as a Send, #239), and the system's Share.
    asked: (c) => { const h = loadHub(); if (h && h.emit) h.emit('asked', c); },
    photos: () => ({ shareSheet: (paths) => new (require('electron').ShareMenu)({ filePaths: paths }).popup(win && !win.isDestroyed() ? { browserWindow: win } : {}) }),
    // Calls (shared/plugins/calls): the window at a tab, where its call window goes, the language, what plays here.
    calls: () => ({ open: goTab, corner: 'top', language: () => i18n.locale, media: () => pcNowRef && pcNowRef.media }),
    link: () => hubLinkOf(),
    adb: () => svc && svc.phone.bridge.adb, // Internet over USB needs it
    cableSerial: (id) => svc && svc.wired && svc.wired.cableSerial(id),
    receiver: () => svc.drop, // Photo backup's files come through it, straight into their album's folder
    hubState: () => phoneHub && phoneHub.state, // what the phone said it can (hub.state), once the Phone hub is loaded
    policy: () => phoneHub && phoneHub.policy(), // Photo backup turned on or off: the phone told again (the hubBackup hook)
    unasked: () => phoneHub && phoneHub.emit('unasked'), // Calls' sound's Forget: a Save's exception goes, as the phone's Forget does
    // Phone folders' options (shared/plugins/phone-folders): what only this main has (USB debugging is adb() above).
    folders: () => ({
      mounter: require('../phonedrive').mounter, serialOf: (id) => svc && svc.wired && svc.wired.serialOf(id),
      chooseFolder: () => dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, { properties: ['openDirectory', 'createDirectory'] }).then((r) => (r.canceled ? '' : r.filePaths[0])),
      defaultFolder: path.join(require('os').homedir(), 'MacShare'),
      tls: () => server && server.tls, // served with the session's certificate, which the phone pinned
      wifi: (on) => (!svc.net ? Promise.resolve(false) : on ? svc.net.need('folder') : Promise.resolve(svc.net.release('folder'))), // through Bluetooth
    }),
    // Calls' sound (shared/plugins/calls/sound.js): this computer as the phone's hands-free over Bluetooth (callaudio.js), its
    // Bluetooth settings for pairing.
    callSound: () => ({
      make: (opts) => require('../callaudio.js').create({ helper: svc.helper, ...opts }),
    }),
  });
}

// Share this folder from Finder's Quick Action (shared/foldermenu.js, mac/finder.js): macshare://share-folder?h=….
function shareFolder(dir) {
  if (folders) folders.ask(dir); // the sheet: which devices (shared/folders-host.js)
}

function loadHub() {
  if (phoneHub) return phoneHub;
  const { PhoneHub } = require('../../shared/phonehub.js');
  const hubLink = hubLinkOf();
  const hub = new PhoneHub({
    server: hubLink, getSettings: () => settings, save: () => store.saveSettings(settings),
  });
  phoneHub = hub;
  require('../../shared/asked-send.js').wireAsked(hub, svc.drop); // Photos/Files › Save comes back as one Send (#239)
  hub.on('change', pushState);
  if (svc.phone) svc.phone.on('change', () => hubLink.refresh()); // another phone active
  if (hubLink.current) hub.started();
  return hub;
}

// The window on one page (the call window's name opens Calls).
// The Deck (shared/plugins/deck): its engine (shared/deck.js) made on this computer only when the plugin asks, and the
// sessions it joins: the phones' (now, and 'deckPhone' / 'phoneUnit' later) and TwinDesk Web's bus ('deckWeb').
let deckWebBus = null;
Hooks.serve('deck', {
  make: (onChange) => require('../../shared/deck.js').startDeck({ platform: 'mac', helper: () => svc && svc.helper, server: null, settings: () => settings, saveSettings: () => store.saveSettings(settings), readClipboard: () => require('electron').clipboard.readText(), onChange }),
  phones: () => (svc && svc.phone ? svc.phone.all.map((u) => u.link) : []),
  web: () => deckWebBus,
});

function goTab(tab) {
  if (TABS.includes(tab)) settings.ui.tab = tab; // a window made now opens there
  showWindow();
  if (win && !win.isDestroyed()) win.webContents.send('go', tab);
}

app.on('second-instance', showWindow);
// Finder's Share this folder (mac/finder.js); before the window and the services exist it waits.
let folderQueue = [];
// Finder › Send with TwinDesk (mac/finder.js): one URL per item; those that come together go together, and the
// window asks which devices (shared/ui-feed.js, UI.pickDevices).
let sendBatch = [];
let sendTimer = null;
function askSend() {
  sendTimer = null;
  const paths = sendBatch.splice(0);
  if (!paths.length || !win || win.isDestroyed()) return;
  showWindow();
  win.webContents.send('sendPick', paths);
}
app.on('open-url', (e, url) => {
  const item = FolderMenu.sendFromUrl(url);
  if (item !== null) {
    e.preventDefault();
    if (item) { sendBatch.push(item); clearTimeout(sendTimer); sendTimer = setTimeout(askSend, (!settings || !win) ? 3000 : 400); }
    return;
  }
  const folder = FolderMenu.fromUrl(url);
  if (folder === null) return;
  e.preventDefault();
  if (!folder) return;
  if (!settings || !hud) folderQueue.push(folder);
  else shareFolder(folder);
});
// TwinDesk Web in Multi-device: the same server, pairings and pages as the one-to-one app (one
// userData), with this Mac's screen mirrored (Extend stays the mesh's), its sound, input and the rest.
function setupWeb() {
  const { shell } = require('electron');
  const { startWeb } = require('../../shared/web/webwire.js');
  const { Input } = require('../input');
  const { PhoneRemote } = require('../../shared/phone-remote.js');
  const { DevLocal } = require('../../shared/devlocal.js');
  const apple = (c) => !!c && ['ios', 'ipados', 'mac'].includes(c.os);
  const save = () => store.saveSettings(settings);
  web = startWeb({
    dir: app.getPath('userData'), root: path.join(__dirname, '..', '..'), t,
    settings: () => settings, save, pushState,
    self: () => ({ id: id.macId, name: id.macName, os: 'mac', version: app.getVersion() }),
    receivedDir: () => settings.files.folder || app.getPath('downloads'),
    say: (title, body, onClick) => {
      if (!Notification.isSupported()) return;
      try {
        const n = new Notification({ title, body });
        if (onClick) n.on('click', onClick);
        n.show();
      } catch {}
    },
    reveal: (p) => shell.showItemInFolder(p),
    open: (p) => shell.openPath(p),
    capture: { audio: 'helper', hub: svc.hub, worklet: path.join(__dirname, '..', 'pcm-worklet.js') },
    extend: null,
    input: (bus, target) => new Input(bus, svc.helper, { target: () => target() }, {
      enabled: () => settings.web.control !== false && (!svc.kvm || svc.kvm.mode === 'home'),
      swapKeys: () => !apple(bus.current) && settings.keys.swapCtrlCmd !== false,
    }),
    remote: (bus, getSettings) => new PhoneRemote({ server: bus, helper: svc.helper, getSettings, atHome: () => !svc.kvm || svc.kvm.mode === 'home', onChange: pushState,
      padNote: 'Real gamepad isn’t on the Mac: the gamepad’s buttons work as keys' }),
    deck: (bus) => { deckWebBus = bus; Hooks.emit('deckWeb', bus); }, // the Deck plugin (shared/plugins/deck) joins TwinDesk Web's Deck bus
    notifs: svc.notifs,
    devLocal: (devctl && devctl.local) || new DevLocal(),
    smbInfo: () => {
      const c = settings.smb;
      const pw = c.sharing && svc.smb.password ? svc.smb.password() : '';
      if (!pw) return { on: false };
      const host = web ? web.hub.host : require('os').hostname();
      return { on: true, host, share: 'MacShare', user: 'macshare', password: pw, path: c.folder || path.join(require('os').homedir(), 'MacShare'), url: `smb://${host}/MacShare` };
    },
    share: {
      view: () => {
        const v = svc.smb.view;
        return { on: !!settings.smb.sharing, busy: v.shareBusy ? 'setup' : '', error: v.shareError || '', folder: settings.smb.folder || v.defaultFolder, name: 'MacShare', user: 'macshare' };
      },
      set: (on) => (on ? svc.smb.startSharing() : svc.smb.stopSharing()),
      async choose(folder) {
        if (settings.smb.sharing) await svc.smb.stopSharing();
        settings.smb.folder = folder;
        save();
        svc.smb.startSharing(folder);
      },
    },
    key: (code) => {
      svc.helper.send('inject', { ev: { t: P.T.K_KEY_DOWN, code } });
      svc.helper.send('inject', { ev: { t: P.T.K_KEY_UP, code } });
    },
    fileClip: svc.fileClip && svc.fileClip.offerLocal ? svc.fileClip : null,
  });
  webSmb = () => web && web.hub.running && web.hub._all(web.hub._mount());
  if (svc.smb.on) svc.smb.on('change', webSmb);
}

// TwinDesk Web turned off (the plugin): shut down, its listener on the shared folder off.
let webSmb = null;
function stopWeb() {
  if (webSmb && svc.smb.removeListener) svc.smb.removeListener('change', webSmb);
  webSmb = null;
  if (web) web.shutdown();
  web = null;
  deckWebBus = null;
  pushState();
}

app.on('activate', showWindow);
app.on('window-all-closed', () => {}); // keep running in the menu bar
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});
// A quit that doesn't finish (a window that cancels its close, something before-quit waits on): the
// restart's relauncher waited for hours with the old copy's ports closed (#429). It exits.
const FORCE_QUIT_MS = 15000;
let forceQuit = null;
app.on('before-quit', () => {
  if (!forceQuit) {
    forceQuit = setTimeout(() => { console.log(`[app] still running ${FORCE_QUIT_MS / 1000} s after quitting: exiting`); app.exit(0); }, FORCE_QUIT_MS);
    forceQuit.unref();
  }
  proximityLock?.shutdown();
  if (web) web.shutdown();
  if (svc && svc.mic) svc.mic.shutdown();
  fileShelf?.shutdown();
  quitting = true;
  if (svc && svc.phone) svc.phone.shutdown();
  if (svc && svc.wired) svc.wired.stop();
  if (svc) svc.shutdown(); // KVM home first, so the helper releases input
  if (discovery) discovery.stop();
  if (links) links.close();
  if (server) server.close();
});

// ReZume's offer as a Dock icon of its app (dockstub.js), for the ReZume plugin's shelf.
function dockShelf() {
  const { DockStub } = require('../dockstub');
  let stub = null;
  return {
    show(o, take, dismiss) {
      if (stub) stub.stop();
      stub = new DockStub({ id: 'rezume:' + (o.app || o.kind), name: (o.appName || 'ReZume') + ' (ReZume)', icon: o.icon }, (ev) => (ev === 'quit' ? dismiss() : take()));
      stub.menu([o.title || o.name || o.appName || '']);
    },
    hide() { if (stub) { stub.stop(); stub = null; } },
  };
}
