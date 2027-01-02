// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Actions from the control window (and the menu bar): validate, save settings, apply.
'use strict';

const { ipcMain, shell, app, screen, dialog, clipboard, Menu, systemPreferences } = require('electron');
const P = require('../shared/protocol.js');
const CL = require('../shared/cursorlock.js');
const emergencyShortcut = require('./emergency-shortcut');
const Portals = require('../shared/cursor-portals.js');
const { LINKS } = require('../shared/about.js');
const store = require('./store');
const { dialPhone, parseTarget } = require('../shared/dialphone.js');
const { planConnect, settleConnect, sessionIsUp } = require('./connect-plan');

const SETTINGS_URLS = {
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  inputMonitoring: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent',
  localNetwork: 'x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork',
  fullDisk: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles',
  bluetooth: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Bluetooth',
  location: 'x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices',
  extensions: 'x-apple.systempreferences:com.apple.ExtensionsPreferences?Sharing',
  displays: 'x-apple.systempreferences:com.apple.Displays-Settings.extension',
};
const TABS = ['home', 'explore', 'drop', 'biounlock', 'fullkvm', 'meshmgr', 'phone', 'overview', 'connection', 'mirror', 'papps', 'calls', 'messages', 'media', 'pfiles', 'share', 'receive', 'cursor', 'keyboard', 'activity', 'clipboard', 'notifications', 'files', 'mount', 'terminal', 'audio', 'camera', 'controller', 'remote', 'gamepad', 'deck', 'apps', 'rezume', 'multi', 'web', 'airplay', 'iossign', 'general', 'about'];

const bool = (v) => !!v;
const Ports = require('../shared/ports.js');
const clamp = (lo, hi, dflt) => (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
};
const oneOf = (list, dflt) => (v) => (list.includes(v) ? v : dflt);
const devId = (v) => (typeof v === 'string' ? v.slice(0, 200) : ''); // an audio device's id (shared/mic.js)
// A global shortcut: at least Control, Option or Command, plus one key (Electron accelerator).
const KEY = /^(?:(?:Control|Alt|Shift|Command)\+){1,4}(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Tab|Backspace|Delete|Enter|Up|Down|Left|Right|[`\-=[\];',./\\])$/;
const accel = (dflt) => (v) => (typeof v === 'string' && KEY.test(v) && /Control|Alt|Command/.test(v) ? v : dflt);

// Allowed keys and their validators, per settings group.
const SCHEMA = {
  virtual: { enabled: bool, width: (v) => Math.round(clamp(640, 3840, 1920)(v)), height: (v) => Math.round(clamp(480, 2160, 1080)(v)), hiDPI: bool, hz: oneOf([30, 60], 60) },
  kvm: {
    pcSide: oneOf(P.SIDES, 'right'), mouse: bool, keyboard: bool, driveOther: bool, beDriven: bool,
    resistancePx: (v) => Math.round(clamp(0, 400, 120)(v)), crossingModifier: oneOf(['', 'Command', 'Control', 'Alt', 'Shift'], ''), stayFullscreen: bool, crossAnim: bool, speed: clamp(0.25, 4, 1), scrollSpeed: clamp(0.25, 4, 1), reverseScroll: bool, hotkeySwitch: bool, linked: bool, gestures: bool, ble: bool, syncPads: bool, shakeHome: bool, portalsOn: bool,
  },
  keys: { swapCtrlCmd: bool, hotkey: oneOf(P.HOTKEYS, 'AltRight'), lockKeys: (v) => CL.validKeys(v, CL.DEFAULT_KEYS.mac), emergencyKeys: emergencyShortcut.valid, modMap: v => require('../shared/modmap.js').clean(v, true), presets: require('../shared/key-presets').clean },
  app: { openAtLogin: bool, keepAwake: bool, keepAwakeAlways: bool, hud: bool, inputProtocol: oneOf(['udp', 'tcp'], 'udp'), tcpPort: (v) => Ports.clean(v, 'tcp'), udpPort: (v) => Ports.clean(v, 'udp'), onePort: bool, keepPinging: bool, localApi: bool, lockTogether: bool, hideFromShares: bool },
  updates: { auto: bool, remind: bool, skipped: (v) => (typeof v === 'string' ? v.slice(0, 40) : ''), install: bool },
  audio: { send: bool, receive: bool, muteLocal: bool, engine: oneOf(['helper', 'system'], 'helper'), volume: clamp(0, 1, 1), phoneMedia: bool, micSend: bool, micReceive: bool, micDevice: devId, micOut: devId, routes: (v) => require('../shared/sound-route.js').normRoutes(v), sync: bool, buffer: (v) => require('../shared/sound-route.js').normBuffer(v) }, // mic*: shared/mic.js; routes, sync: the mixer (shared/sound-route.js)
  terminal: { allowPc: bool, connectPc: bool },
  files: { flick: oneOf(['glow', 'none'], 'glow'), flickThrow: bool, flickOpen: bool, dragShow: bool, dragStyle: oneOf(['edge', 'glow'], 'edge'), shelf: bool, acceptDrops: bool, reveal: bool, dragEdge: bool, outboxHours: oneOf([0, 1, 24, 168], 24), clipReceived: bool, plain: bool, shortcuts: bool, copyKeys: accel('Control+Alt+C'), pasteKeys: accel('Control+Alt+V') },
  notifs: { send: bool, receive: bool, hideText: bool, batteryAlerts: bool, disconnectAlerts: bool },
  smb: { connectPc: bool },
  apps: { offer: bool, onVirtual: bool, moveWindows: bool, moveKey: oneOf(['ControlRight', 'ControlLeft', 'ShiftRight', 'ShiftLeft', 'AltRight', 'AltLeft', 'MetaRight', 'MetaLeft'], 'MetaRight'), hidden: require('../shared/apps-offer.js').normHidden }, // moveWindows: Apps › Move windows (movewin.js)
  receive: { on: bool, fullScreen: bool, input: bool, framegen: bool, bar: oneOf(['top', 'bottom', 'left', 'right', 'none'], 'top') },
  sharing: { remote: bool, pace: oneOf(['fast', 'smooth', 'steady'], 'fast'), codec: oneOf(['h264', 'h265'], 'h264'), fps: oneOf([0, 30, 60], 0) },
  papps: { on: bool },
  phone: { sound: bool, bitrateMbps: (v) => Math.round(clamp(2, 40, 8)(v)), maxSize: oneOf([0, 1920, 1600, 1280, 1024], 0), wallpaper: bool, adbHold: bool, input: oneOf(['adb', 'phone'], 'adb'), inputPicked: bool, mirror: oneOf(['auto', 'adb', 'native'], 'auto'), soundVia: oneOf(['auto', 'adb', 'native'], 'auto'), enterSends: bool, enterAll: bool, arrowSwipe: bool, hover: bool, hopWake: bool, fingerUnlock: bool, uhid: bool, direct: bool, lowLatency: bool, keepPanelOff: bool },
  mount: { on: bool },
  clipboard: {
    enabled: bool, send: bool, receive: bool, mode: oneOf(['switch', 'instant'], 'instant'),
    skipConcealed: bool, maxKB: oneOf([16, 64, 256], 256), historySize: (v) => Math.round(clamp(0, 100, 20)(v)), historyPaused: bool, historyToTop: bool, images: bool, queue: bool, queueLatest: bool,
  },
};

function setupIpc(ctx) {
  require('../shared/preset-input').registerRecorder(ipcMain, ctx.kvm);
  const { settings, pushState } = ctx;
  const t = ctx.t || ((text) => text);

  function save() {
    store.saveSettings(settings);
    pushState();
  }

  function setGroup(group, partial) {
    const schema = SCHEMA[group];
    for (const [k, v] of Object.entries(partial || {})) if (schema[k]) settings[group][k] = schema[k](v);
    save();
  }

  // "Connect by address" / Pair on a found device: a computer that dials us is invited,
  // a computer this Mac dials (a Mac, Windows or Linux host) is dialled.
  const connect = ctx.state.connect;
  const report = (message, error = false, pending = null, messageKey = '', messageVars = {}) => {
    Object.assign(connect, { busy: false, message, error, pending, messageKey, messageVars });
    pushState();
  };
  const up = (id) => sessionIsUp(id, {
    current: ctx.server && ctx.server.current,
    guest: ctx.link && ctx.link.ctx,
  });
  // The pending "Asked … / Connecting …" hint ends when that device's session is up.
  ctx.server.on('client', (client) => {
    const next = settleConnect(connect, client);
    if (!next) return;
    Object.assign(connect, next);
    pushState();
  });
  async function connectTo(dev, address) {
    const { link, discovery, pairing } = ctx;
    const plan = planConnect({
      dev,
      address,
      pairedIds: pairing.list().map((p) => p.id),
      hosts: link.hosts,
    });
    // Already on this socket: leave the live session alone (the hint was stuck on "Asked …").
    if (plan.id && up(plan.id)) return report('');
    if (plan.action === 'phone') {
      report('');
      return ctx.phone.connect(plan.id);
    }
    if (plan.action === 'invite') {
      if (plan.expect) pairing.expect(plan.id);
      discovery.invite(plan.address);
      if (plan.inviting) { // the popup says Pair has to be pressed on the phone, for a minute at most
        const inv = { id: plan.id, name: plan.name };
        connect.inviting = inv;
        setTimeout(() => connect.inviting === inv && discovery.invite(plan.address), 700); // UDP may drop one
        setTimeout(() => { if (connect.inviting === inv) { connect.inviting = null; pushState(); } }, 60 * 1000);
      }
      return report(plan.message, false, plan.pending, plan.messageKey, plan.messageVars);
    }
    if (plan.action === 'dial') {
      // Switching from a device connected to us: it goes first (this Mac stands by while it hosts).
      const prefer = { id: plan.id, address: plan.address, port: plan.port };
      if (ctx.server.server.current) {
        ctx.server.server.release();
        setTimeout(() => link.connect(true, prefer), 800);
      } else link.connect(true, prefer);
      return report(plan.message, false, plan.pending, plan.messageKey, plan.messageVars);
    }
    report('');
    link.startPairing({ address: plan.address, port: plan.port || P.PORT, name: plan.name });
  }

  // The phone listens, this Mac dials it and the connection goes to its own session server (shared/dialphone.js).
  async function dialPhoneAt(address, port, name = address) {
    if (ctx.server.current || ctx.server.phoneHolds?.()) return report('Disconnect first: this Mac has a session.', true);
    Object.assign(connect, { busy: true, message: `Connecting to ${name}…`, error: false, messageKey: 'Connecting to {name}…', messageVars: { name } });
    pushState();
    try {
      await dialPhone({ server: ctx.server.server, address, port, id: ctx.state.macId });
    } catch (e) {
      return report(`${name}: ${e.message}`, true);
    }
    report(connect.message, false, null, connect.messageKey, connect.messageVars);
  }

  const actions = {
    // Biometric unlock from this Mac (shared/unlock-client.js): Unlock other computers, and Unlock.
    unlocker(o) {
      const u = ctx.unlocker && ctx.unlocker();
      if (!u || !o || typeof o !== 'object') return;
      const { op, arg } = o;
      if (op === 'on') u.setOn(arg === true);
      else if (op === 'unlock') u.want(String(arg));
    },
    async connectAddress(text) {
      const typed = String(text || '').trim();
      // "ip:port" is a phone that lets computers connect: this Mac dials it (shared/dialphone.js).
      if (/:\d+$/.test(typed)) {
        const t = parseTarget(typed);
        return t ? dialPhoneAt(t.address, t.port) : report('Type an address like 192.168.1.20 or 192.168.1.20:47807.', true);
      }
      const address = typed;
      if (!/^(\d{1,3})(\.\d{1,3}){3}$/.test(address)) return report('Type an address like 192.168.1.20.', true);
      if (ctx.state.addresses.includes(address)) return report('That’s this Mac.', true);
      Object.assign(connect, { busy: true, message: `Looking at ${address}…`, error: false, messageKey: 'Looking at {address}…', messageVars: { address } });
      pushState();
      const dev = await ctx.discovery.ask(address);
      if (dev && dev.dialPort) return dialPhoneAt(address, dev.dialPort, dev.name);
      connectTo(dev, address); // no answer: try the WSS port directly (a Mac host answers there)
    },
    // Connect through Bluetooth: Find looks for tablets for a while; Connect opens a pipe to one and dials it.
    bleFind() {
      if (ctx.bleAndroid) ctx.bleAndroid.scan(20000);
    },
    async connectBle(deviceId) {
      const tablet = ctx.bleAndroid && ctx.bleAndroid.list().find((d) => d.id === String(deviceId || ''));
      if (!tablet) return report('That tablet isn’t near over Bluetooth. Press Find again.', true);
      let port;
      try {
        port = await ctx.bleAndroid.open(tablet.id);
      } catch (e) {
        return report(`${tablet.name}: ${e.message}`, true);
      }
      ctx.bleAndroid.stopScan();
      // The pipe's far end is the tablet's Let computers connect listener: dialed as over Wi-Fi.
      await dialPhoneAt('127.0.0.1', port, tablet.name);
    },
    connectPhone(deviceId) {
      ctx.proximityLock?.cancel();
      ctx.phone.connect(String(deviceId));
    },
    connectUsb(deviceId) {
      return ctx.phone.connectUsb(deviceId);
    },
    disconnectPhone() {
      ctx.proximityLock?.cancel();
      ctx.phone.disconnect();
    },
    // Disconnect the session (phone or computer); Connect again / Take over the Mac we're a guest of.
    disconnect() {
      ctx.proximityLock?.cancel();
      if (ctx.server.current && P.isPhoneOs(ctx.server.current.os)) return ctx.phone.disconnect();
      ctx.server.disconnect();
    },
    connectAgain() {
      ctx.link.connect(true);
    },
    setPhone(partial) {
      setGroup('phone', partial);
      if (partial && 'input' in partial) ctx.phone.bridge.tellVia();
      if (partial && ('input' in partial || 'mirror' in partial || 'soundVia' in partial || 'adbHold' in partial)) ctx.phone.bridge.modesChanged(); // ADB or Native (shared/phonemodes.js)
      if (partial && 'fingerUnlock' in partial && ctx.phone.bridge.finger) ctx.phone.bridge.finger.changed();
      if (partial && ('enterSends' in partial || 'arrowSwipe' in partial) && ctx.phoneViews) ctx.phoneViews.applyOpts(); // the open phone windows light their buttons
      if (partial && 'keepPanelOff' in partial) ctx.phoneViews?.panelPreferenceChanged();
    },
    phonePair(arg) {
      if (arg && typeof arg === 'object') ctx.phone.bridge.pair(arg.code, arg.where);
    },
    phoneScreen(open) {
      if (open === false) {
        for (const v of ctx.phoneViews.list()) if (v.kind === 'screen') ctx.phoneViews.close(v.id);
      } else ctx.phoneViews.openScreen();
    },
    phoneCamera(m) {
      const { open, opts } = m && typeof m === 'object' ? m : { open: m }; // preload-control: {open, opts}
      if (open === false) {
        for (const v of ctx.phoneViews.list()) if (v.kind === 'camera') ctx.phoneViews.close(v.id);
      } else ctx.phoneViews.openCamera(opts);
    },
    takePhoto() { // Camera › Take a photo with the phone (shared/phonephoto.js)
      return !!ctx.takePhoto && ctx.takePhoto();
    },
    scanDocument() { // Camera › Scan document: the phone builds a PDF (shared/phonephoto.js)
      return !!ctx.scanDocument && ctx.scanDocument();
    },
    phoneListCameras() {
      return ctx.phone && ctx.phone.bridge ? ctx.phone.bridge.listCameras() : [];
    },
    phoneOpenApp(arg) {
      if (arg && typeof arg.id === 'string') ctx.phoneViews.openApp(arg.id.slice(0, 200), String(arg.name || '').slice(0, 100));
    },
    phoneCloseView(id) {
      ctx.phoneViews.close(Number(id));
    },
    phoneScreenAct(key) {
      if (key === 'rotate' || key === 'screenPower') ctx.phoneViews.screenAct(key);
    },
    // Right-click on a phone app: open it, or keep it in the Dock (phoneview.js).
    phoneAppMenu(arg) {
      if (!arg || typeof arg.id !== 'string' || !/^[\w.]{1,200}(@\d{1,5})?$/.test(arg.id)) return;
      const name = String(arg.name || arg.id).slice(0, 100);
      Menu.buildFromTemplate([
        { label: t('Open in a Window'), click: () => ctx.phoneViews.openApp(arg.id, name) },
        { label: t('Add to Dock'), click: () => ctx.phoneViews.pin(arg.id, name) },
      ]).popup();
    },
    phoneInstallFull() {
      ctx.phone.bridge.installFull();
    },
    // Phone › Apps › Install Apps: .apk files picked here, installed over ADB (shared/apkinstall.js).
    phoneInstallApps() {
      if (ctx.phone) return require('../shared/apkinstall.js').choose(ctx.phone.bridge, t);
    },
    phoneRetry() {
      ctx.phone.bridge.retry(); // also Set Up, when nothing used wireless debugging
    },
    // The phone in Finder (phonedrive.js).
    phoneMount() {
      if (settings.mount.on) ctx.phoneDrive.mount();
    },
    // The Mount page's switch: off unmounts and stops everything (nothing runs until Mount anyway).
    setMount(partial) {
      setGroup('mount', partial);
      if (!settings.mount.on) ctx.phoneDrive.stop();
    },
    phoneUnmount() {
      ctx.phoneDrive.unmount();
    },
    pairWith(deviceId) {
      const dev = ctx.discovery.get(String(deviceId));
      if (dev) connectTo(dev);
    },
    confirmGuestCode() {
      ctx.link.confirmCode();
    },
    cancelGuestPair() {
      connect.inviting = null;
      pushState();
      ctx.link.cancelPair();
    },
    forgetHost(hostId) {
      ctx.link.forget(String(hostId));
    },
    refreshDiscovery() {
      ctx.discovery.refresh();
    },
    copyText(text) {
      if (typeof text === 'string' && text.length < 200) clipboard.writeText(text);
    },
    // Activity copies a notification or a call. Text only, capped, never a path and never a shell.
    copyLiteral(text) {
      if (typeof text !== 'string' || !text || text.length > 256 * 1024 || !clipboard) return;
      clipboard.writeText(text);
    },
    // Ask first (that puts TwinDesk in the System Settings list), then open the pane.
    async allowPermission(kind) {
      if (!SETTINGS_URLS[kind]) return;
      let granted = false;
      if (kind !== 'localNetwork' && ctx.helper.running) {
        try {
          granted = !!(await ctx.helper.request('requestAccess', { kind })).granted;
        } catch {}
      }
      if (!granted) shell.openExternal(SETTINGS_URLS[kind]);
      ctx.refreshPermissions();
    },
    skipSetup(missing) {
      settings.ui.setupSkipped = String(missing || '').slice(0, 200);
      settings.ui.setupDone = true;
      save();
    },
    // by: 'apps' when Mac apps on the PC turned it on/off by themselves; a person's switch ends that.
    setSharing(on, by) {
      if (by !== 'apps' && ctx.apps) ctx.apps.autoShare = false;
      settings.sharing.on = !!on;
      save();
      // Through Bluetooth the picture needs Wi-Fi first (netlink.js); it starts once the session is on it.
      if (on) ctx.net.need('share').then(() => settings.sharing.on && ctx.displays.applyVirtual().then(() => ctx.stream.restart('sharing on')));
      else {
        ctx.net.release('share');
        ctx.stream.stop('off');
        ctx.input.releaseAll();
        ctx.displays.applyVirtual(); // removes the virtual display
      }
    },
    // Who may start our sharing, and smoothness vs. sharpness.
    setSharingOpts(partial) {
      const was = { steady: settings.sharing.pace === 'steady', fps: settings.sharing.fps || 0 };
      setGroup('sharing', partial);
      ctx.pcView.applySettings(); // playback pace in the open viewer
      // Steady is set up per session (the viewer's answer, pcview-renderer.js), the frame rate too: a new one.
      if (ctx.stream && ctx.stream.active && (was.steady !== (settings.sharing.pace === 'steady') || was.fps !== (settings.sharing.fps || 0))) ctx.stream.restart('playback changed');
    },
    // Start/stop the other computer's sharing or switch its Extend/Mirror from here.
    remoteScreen(arg) {
      ctx.pcView.control(arg || {});
    },
    wakePeer(id) {
      ctx.wake.wake(String(id));
      setTimeout(() => ctx.link.poke(), 8000); // a Mac host: try again once it had time to wake
    },
    setWakeOnLan(on) {
      ctx.wake.setWomp(!!on);
    },
    setStreamInput(on) {
      settings.streamInput = !!on;
      save();
      if (!on) ctx.input.releaseAll();
      ctx.server.sendToClient({ t: P.T.STREAM_INPUT, on: !!on }); // Windows goes view-only when off
    },
    // null = the TwinDesk virtual display
    selectDisplay(displayId) {
      settings.sharing.displayId = displayId == null ? null : Number(displayId);
      save();
      if (typeof ctx.stream.noteViewIdentity === 'function') ctx.stream.noteViewIdentity();
      ctx.stream.restart('display selected');
    },
    // Extend: Monitor 2 is the TwinDesk virtual display. Mirror: it shows this Mac's main screen.
    setDisplayMode(mode) {
      if (mode === 'mirror') {
        const primary = ctx.displays.list().find((d) => d.primary && !d.virtual);
        // A placeholder or temporary virtual primary is not a physical mirror preference.
        if (primary) settings.sharing.displayId = primary.id;
        settings.virtual.enabled = false;
      } else {
        settings.sharing.displayId = null;
        settings.virtual.enabled = true;
      }
      save();
      if (typeof ctx.stream.noteViewIdentity === 'function') ctx.stream.noteViewIdentity();
      ctx.displays.applyVirtual().then(() => ctx.stream.restart(`mode ${mode}`));
    },
    setVirtual(partial) {
      setGroup('virtual', partial);
      ctx.displays.applyVirtual();
    },
    setStreamMaxHeight(h) {
      settings.streamMaxHeight = [0, 1080, 1440, 2160].includes(Number(h)) ? Number(h) : 1080;
      save();
      ctx.stream.restart('stream size changed');
    },
    setBitrate(mbps) {
      settings.bitrateMbps = clamp(2, 100, 20)(mbps);
      save();
      ctx.stream.restart('bitrate changed');
    },
    moveKvm(arg) {
      if (arg && typeof arg === 'object') ctx.kvm.moveTo(arg.side, Number(arg.along));
    },
    identifyDisplays() {
      ctx.kvm.map.identify();
    },
    setPortals(arg) { // [rules], or {rules, peer} as the shared editor sends it (the one peer here)
      const value = Array.isArray(arg) ? arg : arg && arg.rules;
      const peer = ctx.server.current;
      const rules = Portals.normalize(value);
      if (!peer || !rules || ctx.kvm.mode !== 'home') return;
      const previous = Portals.normalize((settings.kvm.portalsByPeer || {})[peer.deviceId]) || [];
      // Keep an unchanged missing-display rule while removing another; never add or edit an invalid one.
      if (rules.some((r) => (!Portals.usableSource(ctx.kvm.map.mine, r) || !Portals.usableTarget(ctx.kvm.map.theirs, r.target)) &&
        !previous.some((p) => JSON.stringify(p) === JSON.stringify(r)))) return;
      settings.kvm.portalsByPeer = { ...(settings.kvm.portalsByPeer || {}), [peer.deviceId]: Portals.named(ctx.kvm.map.mine, ctx.kvm.map.theirs, rules) };
      save();
      ctx.kvm.config();
    },
    setKvm(partial) {
      const prev = { ...settings.kvm };
      setGroup('kvm', partial);
      ctx.kvm.settingsChanged(prev);
      if (partial && typeof partial.shared === 'boolean') ctx.kvm.setShared(partial.shared); // the Cursor tab's switch (Over Bluetooth through it)
      if (partial && typeof partial.locked === 'boolean') ctx.kvm.setLocked(partial.locked); // cursor lock: not a setting
      if (partial && 'keyboard' in partial) (ctx.remote() ? ctx.remote().refresh() : ctx.loadRemote()); // voice typing follows Keyboard
    },
    setTerminal(partial) {
      const prev = settings.terminal.connectPc;
      setGroup('terminal', partial);
      ctx.terminal.applySettings();
      if (settings.terminal.connectPc !== prev) ctx.sshClient.applySettings();
    },
    openPcShell() {
      ctx.sshClient.openShell();
    },
    openSharingSettings() {
      shell.openExternal('x-apple.systempreferences:com.apple.Sharing-Settings.extension');
    },
    setFiles(partial) {
      setGroup('files', partial);
      if (partial && 'plain' in partial) ctx.server.setPlain(settings.files.plain === true); // Encrypt file transfers
      if (partial && ('shortcuts' in partial || 'copyKeys' in partial || 'pasteKeys' in partial)) ctx.fileClip.apply();
      ctx.fileSend.sendPolicy();
      ctx.kvm.config();
    },
    // File Sharing › TwinDesk Drive (shared/drive-host.js): loaded when turned on, and only then.
    setDrive(on) {
      const d = on ? ctx.loadDrive() : ctx.getDrive();
      if (d) d.setOn(!!on).then(ctx.pushState, ctx.pushState);
      else { settings.drive.on = false; save(); }
    },
    async pickDriveFolder() {
      const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], buttonLabel: t('Use This Folder') });
      if (r.canceled || !r.filePaths[0]) return;
      actions.setDriveFolder(r.filePaths[0]);
    },
    resetDriveFolder() {
      actions.setDriveFolder('');
    },
    setDriveFolder(f) {
      const d = ctx.getDrive();
      if (d) d.setFolder(f).then(ctx.pushState, ctx.pushState);
      else { settings.drive.folder = f; save(); }
    },
    openDriveFolder() {
      const d = ctx.getDrive();
      if (d) shell.openPath(d.folder());
    },
    // Send files (paths from the drop zone or the Choose… dialog).
    sendFiles(paths) {
      const list = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && p.startsWith('/')).slice(0, 1000);
      if (list.length) ctx.fileSend.send(list); // now, or when the device is back (shared/outbox.js)
    },
    pauseSend(batch) { if (typeof batch === 'string') ctx.fileSend.pause(batch); },
    resumeSend(id) { if (typeof id === 'string') ctx.fileSend.resume(id); },
    forgetSend(id) { if (typeof id === 'string') ctx.fileSend.forget(id); },
    transfer(m) { if (m && typeof m.op === 'string') ctx.fileQueue.act(m.op, m.id); }, // File Sharing › Transfers
    async chooseSendFiles() {
      const r = await dialog.showOpenDialog({ properties: ['openFile', 'openDirectory', 'multiSelections'], buttonLabel: t('Send') });
      if (!r.canceled) actions.sendFiles(r.filePaths);
    },
    // iPhone notifications/calls/now-playing/battery over Bluetooth (ANCS; shared/ancsmanager.js).
    setAncs(partial) {
      settings.ancs = require('../shared/ancsmanager.js').merge(settings.ancs, partial);
      save();
      if (ctx.ancs) ctx.ancs.applySettings();
    },
    ancsScan() { if (ctx.ancs) ctx.ancs.scan(); }, // this Mac's Bluetooth, and the iPhones paired with it
    ancsMedia(m) { if (ctx.ancs) ctx.ancs.mediaControl(String((m && m.a) || m || '')); },
    ancsCall(m) { if (ctx.ancs) ctx.ancs.callAction(m && m.uid, String((m && m.a) || '')); },
    setNotifs(partial) {
      setGroup('notifs', partial);
      Object.assign(settings.notifs, require('../shared/notifrules.js').clean(partial, settings.notifs)); // style, otpCopy, quiet, phoneApps
      save();
      ctx.notifs.applySettings();
      ctx.phoneState?.apply();
      if (ctx.batteryAlerts) ctx.batteryAlerts.setting(!!settings.notifs.batteryAlerts);
      if (ctx.disconnectAlerts && !settings.notifs.disconnectAlerts) ctx.disconnectAlerts.reset();
    },
    muteNotifApp(arg) {
      if (arg && typeof arg.app === 'string') ctx.notifs.setMuted(arg.app.slice(0, 200), !!arg.muted);
    },
    // Full Disk Access has no request API: open the pane and show TwinDesk in Finder to drag in.
    allowFullDisk() {
      shell.openExternal(SETTINGS_URLS.fullDisk);
      const bundle = process.execPath.replace(/\/Contents\/MacOS\/[^/]+$/, '');
      if (bundle.endsWith('.app')) shell.showItemInFolder(bundle);
    },
    async pickDropFolder() {
      const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], buttonLabel: t('Use This Folder') });
      if (r.canceled || !r.filePaths[0]) return;
      settings.files.folder = r.filePaths[0];
      save();
    },
    resetDropFolder() {
      settings.files.folder = '';
      save();
    },
    revealDrop(index) {
      ctx.drop.reveal(Number(index));
    },
    clearFiles() {
      ctx.drop.clearRecent();
      if (ctx.fileSend) ctx.fileSend.clearRecent();
    },
    flickPreview(arriving, drag) { return ctx.flick && ctx.flick() ? ctx.flick().preview(arriving === true, drag === true) : ''; }, // shared/flick.js
    showFileShelf(view) {
      ctx.showFileShelf({ view: view === 'shelf' ? 'shelf' : 'recent' });
    },
    cancelSend() {
      if (ctx.fileSend) ctx.fileSend.cancelSending();
    },
    setSmb(partial) {
      setGroup('smb', partial);
      if (settings.smb.connectPc) ctx.smb.mountPc();
      else ctx.smb.unmountPc();
    },
    // One switch: on = share the chosen folder (default ~/TwinDesk); off = stop sharing.
    setShareMac(on) {
      if (on) ctx.smb.startSharing();
      else ctx.smb.stopSharing();
    },
    async chooseShareFolder() {
      const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], buttonLabel: t('Share This Folder') });
      if (r.canceled || !r.filePaths[0]) return;
      if (settings.smb.sharing) await ctx.smb.stopSharing();
      settings.smb.folder = r.filePaths[0];
      save();
      ctx.smb.startSharing(r.filePaths[0]);
    },
    stopSharingFolder() {
      ctx.smb.stopSharing();
    },
    openPcShare() {
      ctx.smb.openPc();
    },
    setApps(partial) {
      setGroup('apps', partial);
      ctx.apps.applySettings();
      ctx.appSend.applySettings();
      if (ctx.pcApps) ctx.pcApps.applySettings(); // Move windows: it takes moved windows too
    },
    setReceive(partial) {
      setGroup('receive', partial);
      ctx.pcView.applySettings();
    },
    setPcApps(partial) {
      setGroup('papps', partial);
      ctx.pcApps.applySettings();
    },
    listPcApps() {
      ctx.pcApps.list();
    },
    openPcApp(id) {
      ctx.pcApps.open(String(id)); // Wi-Fi first through Bluetooth (main.js)
    },
    keepPcAppInDock(id) {
      ctx.pcApps.keepInDock(String(id));
    },
    showPcView() {
      ctx.net.need('view').then(() => ctx.pcView.show());
    },
    closePcView() {
      ctx.pcView.close();
      ctx.net.release('view');
    },
    // Bluetooth when not on one network (netlink.js, blepipe.js).
    setNet(partial) {
      if (partial?.ble === false && settings.net.ble !== false) ctx.proximityLock?.reset();
      if (typeof partial.ble === 'boolean') settings.net.ble = partial.ble;
      if (typeof partial.blePc === 'boolean') settings.net.blePc = partial.blePc;
      if (typeof partial.bleWifiOff === 'boolean') settings.net.bleWifiOff = partial.bleWifiOff; // blepolicy.js wifiQuiet
      if (typeof partial.autoPhone === 'boolean') { settings.net.autoPhone = partial.autoPhone; if (partial.autoPhone) setImmediate(() => require('../shared/autophone.js').kick()); }
      if (typeof partial.tailscale === 'boolean') settings.net.tailscale = partial.tailscale; // shared/tailnet.js
      if (typeof partial.bleInput === 'boolean') settings.net.bleInput = partial.bleInput; // shared/bleinput.js
      if (typeof partial.keepDevice === 'boolean') settings.net.keepDevice = partial.keepDevice; // Connection › Keep the connected device
      if (typeof partial.fallback === 'boolean') settings.net.fallback = partial.fallback; // Network fallback (shared/netlink.js)
      if (partial.relay !== undefined) settings.net.relay = require('../shared/relay.js').clean(partial.relay); // your own relay
      save();
      ctx.phoneState?.apply();
      if (partial.relay !== undefined && ctx.applyRelay) ctx.applyRelay();
      ctx.ble.apply();
      if (partial.blePc === false && ctx.bleLook) ctx.bleLook.look(false); // computers off: stop looking now, not at the next tick
      pushState();
    },
    // The banner: the phone's hotspot is on; join it (remembered for that phone).
    netJoinHotspot(arg) {
      const c = ctx.server.current;
      const ssid = String((arg && arg.ssid) || '').trim().slice(0, 32);
      let pass = String((arg && arg.pass) || '').slice(0, 63);
      const saved = c && settings.net.hotspots[c.deviceId];
      if (!pass && saved && saved.ssid === ssid) pass = ctx.netSecret.open(saved.pass);
      if (!ssid || !c) return;
      settings.net.hotspots[c.deviceId] = { ssid, pass: pass ? ctx.netSecret.seal(pass) : '' };
      save();
      ctx.net.joinHotspot(ssid, pass);
    },
    netCancel() {
      ctx.net.cancel();
    },
    // Connect with Wi-Fi Direct (a session on Bluetooth), or with the phone's hotspot (on =
    // 'hotspot'), or back to Bluetooth: the link ends whatever it was made for (the screen too:
    // Bluetooth can't carry it).
    netWifi(on) {
      if (on) return void ctx.net.need(on === 'hotspot' ? 'hotspot' : 'user');
      ctx.net.drop();
      if (settings.sharing.on) actions.setSharing(false);
    },
    setAudio(partial) {
      setGroup('audio', partial);
      ctx.audio.applySettings();
      const mic = ctx.loadMic && ctx.loadMic(); // Microphone: loaded when first on
      if (mic) mic.apply();
      if (partial && ('micReceive' in partial || 'micOut' in partial) && ctx.phone && ctx.phone.bridge && ctx.phone.bridge._sound) ctx.phone.bridge._sound(); // a phone's microphone, now
      // Loaded when first turned on; off, the loaded one stops.
      const np = partial && 'phoneMedia' in partial && ctx.loadNowPlaying ? ctx.loadNowPlaying() : null;
      if (np) np.apply();
    },
    // The phone's media controls on the Overview (shared/nowplaying.js).
    phoneMedia(m) {
      const np = ctx.loadNowPlaying ? ctx.loadNowPlaying() : null;
      if (m && ctx.ancs && ctx.ancs.mediaButton(np ? np.view : null, String(m.a || ''))) return;
      if (m && np) np.control(String(m.a || ''), m.pos);
    },
    phoneBtPick() {}, // no Bluetooth speaker mode on macOS
    // Camera tab: the other computer's camera here, this Mac's there (shared/camshare.js). macOS
    // asks for the camera when sharing is first turned on.
    // the Controller page (shared/pad-share.js): the states read in the window, and its settings.
    padState(st) { const p = ctx.padShare && ctx.padShare(); if (p) p.fromWindow(st); },
    setPads(o) { const p = ctx.padShare && ctx.padShare(); if (p && o && typeof o === 'object') p.set(o); },
    camera(m) {
      if (m && m.do === 'on') return ctx.setCamera(m.on === true); // Camera's switch: loads it, or stops it
      const { camShare: c, vcam } = ctx.cam();
      if (!c || !m || typeof m !== 'object') return;
      const allowed = async () => {
        const st = systemPreferences.getMediaAccessStatus('camera');
        return st === 'granted' || (st === 'not-determined' && systemPreferences.askForMediaAccess('camera'));
      };
      if (m.do === 'view') c.view(m.show === true); // show: its window too
      else if (m.do === 'close') c.closeView();
      else if (m.do === 'share') c.setShare(m.on === true, allowed);
      else if (m.do === 'device') c.setDevice(m.id);
      else if (m.do === 'stop') c.stopSending();
      else if (m.do === 'devices') c.listDevices();
      // Camera › Virtual camera (shared/vcam.js).
      else if (m.do === 'virtual' && vcam) vcam.setOn(m.on === true);
      else if (m.do === 'vcamRemove' && vcam) vcam.remove();
      else if (m.do === 'vcamTarget' && vcam) vcam.setTarget(m.target);
      else if (m.do === 'rotate' && vcam) vcam.turn();
      else if (m.do === 'mirror' && vcam) vcam.setMirror(m.on === true);
    },
    // ReZume tab (shared/rezume.js): loaded when it's first turned on.
    setRezume(m) {
      if (!m || typeof m !== 'object') return;
      settings.rezume = require('../shared/rezume.js').normalize({ ...settings.rezume, ...m });
      save();
      const r = ctx.rezume();
      if (r) r.apply();
      else ctx.loadRezume();
    },
    rezumeDo(m) {
      const r = ctx.rezume();
      if (!r || !m) return;
      if (m.a === 'take') r.take();
      else if (m.a === 'dismiss') r.dismiss();
      else if (m.a === 'push') r.push();
      // ReZume › Allowed apps: one app let through or not, or forgotten (no app: the whole list).
      else if (m.a === 'allow' && typeof m.app === 'string') r.allow(m.list, m.app, m.on === true);
      else if (m.a === 'forget') r.forget(m.list, typeof m.app === 'string' ? m.app : '');
    },
    // Remote tab: the phone's Remote page here (shared/phone-remote.js).
    setRemote(m) {
      if (!m || typeof m !== 'object') return;
      // Off at start: not loaded; turned on, it loads (and answers the phone).
      const r = ctx.remote();
      if ('allow' in m && !r && m.allow === true) { settings.remote.allow = true; ctx.loadRemote(); }
      else if ('allow' in m && r) r.setAllow(m.allow === true);
      save();
      ctx.pushState();
    },
    // "Share sound with the screen" (Display › Mac → PC).
    setScreenSound(on) {
      settings.sharing.audio = !!on;
      save();
      ctx.stream.restart('screen sound');
    },
    setApp(partial) {
      setGroup('app', partial);
      ctx.login.apply(settings.app.openAtLogin);
      ctx.updateAwake();
      if (partial && 'hideFromShares' in partial) require('../shared/hideshare.js').apply(require('electron'), settings.app.hideFromShares === true); // General › Privacy
      if (ctx.applyLocalApi) ctx.applyLocalApi();
    },
    setProximityLock(on) {
      if (on && typeof on === 'object' && typeof on.away === 'boolean') { // Lock when the phone moves away: {away}
        settings.app.proximityLockAway = on.away;
        if (!on.away) ctx.proximityLock?.cancel();
        save();
        ctx.phoneState?.apply();
        return;
      }
      if (typeof on !== 'boolean') return;
      settings.app.proximityLock = on;
      if (!on) ctx.proximityLock?.cancel();
      save();
    },
    setUpdates(partial) {
      setGroup('updates', partial);
      if (partial && typeof partial.install === 'boolean') ctx.updates.setInstall(partial.install);
      ctx.updates.start();
    },
    skipUpdate(version) {
      if (ctx.updates && ctx.updates.skip) ctx.updates.skip(version);
    },
    unskipUpdate() {
      if (ctx.updates && ctx.updates.unskip) ctx.updates.unskip();
    },
    checkUpdates() {
      ctx.updates.check(true);
    },
    openUpdate() {
      ctx.updates.open();
    },
    openLink(key) { // About page: only its own links, and the log folder
      if (key === 'logs') require('../shared/applog.js').open();
      else if (Object.hasOwn(LINKS, key)) shell.openExternal(LINKS[key]);
    },
    setKeys(partial) {
      setGroup('keys', partial);
      ctx.kvm.config(); // the hotkey lives in the helper
    },
    setClipboard(partial) {
      setGroup('clipboard', partial);
      ctx.clipboard.applySettings();
    },
    copyHistory(index) {
      ctx.clipboard.copyHistory(Number(index));
    },
    // Recent's Open / Email / Call (shared/clipact.js): from the app's own copy of the item.
    openClip(index) {
      const h = (ctx.clipboard.history || [])[Number(index)];
      const a = h && !h.image && require('../shared/clipact.js').of(h.text);
      if (a) shell.openExternal(a.url);
    },
    pinHistory(arg) {
      if (arg) ctx.clipboard.pinHistory(Number(arg.index), arg.on === true); // shared/cliprecent.js
    },
    clearHistory() {
      ctx.clipboard.clearHistory();
    },
    clearNotifHistory() {
      ctx.notifs.clearHistory();
    },
    // Keep history: {do: 'set', save, days} | {do: 'unlock', what} | {do: 'clear'} (shared/histkeeper.js).
    history(r) {
      if (ctx.history && r && typeof r === 'object') ctx.history.act(r);
    },
    // Calls, Messages and Photos (shared/phonehub.js, loaded the first time it's used).
    hub(r) {
      ctx.hub().act(r);
    },
    // TwinDesk iPhone (shared/iossign.js): one action, and Choose an IPA….
    iosSign(o) {
      require('../shared/iossign-host.js').act(ctx.iosSign, dialog, o);
    },
    iosSignIpa() {
      require('../shared/iossign-host.js').pickIpa(ctx.iosSign, dialog);
    },
    // Overview: the other device's controls (shared/devctl.js): ring, lock, quick settings…
    deviceDo(c) {
      if (c && typeof c === 'object' && ctx.devctl) ctx.devctl.do(c);
    },
    // Messages: WhatsApp, Telegram and Instagram there too.
    setChats(on) {
      settings.ui.chats = on === true;
      store.saveSettings(settings);
      if (ctx.chats) ctx.chats.sync();
      ctx.pushState();
    },
    // A phone chat's notification answered here (its own Reply).
    notifReply(r) {
      if (r && typeof r === 'object' && r.chat) return void (ctx.chats && ctx.chats.reply(String(r.chat), r.text, r.image, r.remove === true)); // a chat app's conversation (shared/chats.js)
      if (!r || typeof r !== 'object' || !ctx.notifs) return;
      if (r.dismiss) return void ctx.notifs.dismiss(String(r.id || '')); // Overview's × (shared/notifacts.js)
      if (Number.isInteger(r.act)) return void ctx.notifs.act(String(r.id || ''), r.act); // one of its buttons
      if (ctx.notifs.reply) ctx.notifs.reply(String(r.id || ''), r.text);
    },
    // Connection › Wireless debugging › Pair with a QR code: on while shown.
    adbQr(on) {
      if (ctx.adbQr) ctx.adbQr(on === true);
    },
    // General › Appearance: { style }, { theme }, { accent } ('' follows the system) and/or { themeAccent } (a theme's own); local only.
    setLook(o) {
      if (!o || typeof o !== 'object') return;
      const Look = require('../shared/look.js');
      if (typeof o.style === 'string') settings.ui.style = Look.style(o.style);
      if (typeof o.theme === 'string') settings.ui.theme = Look.theme(o.theme);
      if (typeof o.accent === 'string') settings.ui.accent = Look.accent(o.accent);
      if (typeof o.themeAccent === 'string') settings.ui.themeAccent = Look.themeAccent(o.themeAccent);
      if (typeof o.backdrop === 'string') settings.ui.backdrop = Look.backdrop(o.backdrop);
      if (typeof o.logo === 'string') settings.ui.logo = Look.logo(o.logo);
      if (typeof o.brand === 'string') settings.ui.brand = Look.brand(o.brand);
      store.saveSettings(settings);
      if (ctx.onLook) ctx.onLook();
      ctx.pushState();
    },
    setLanguage(language) {
      if (!require('../shared/i18n.js').savedLanguage(language) || settings.ui.language === language) return;
      settings.ui.language = language;
      save();
      if (ctx.onLanguage) ctx.onLanguage();
    },
    setTab(tab) {
      if (!TABS.includes(tab) && !/^p-[a-z0-9-]{1,62}$/.test(tab)) return; // or a plugin's page
      settings.ui.tab = tab;
      store.saveSettings(settings); // no state push needed; the window already shows it
    },
    pairRespond(allow) {
      ctx.pairing.respond(!!allow);
    },
    forget(deviceId) {
      if (ctx.batteryAlerts && deviceId != null && deviceId !== '') ctx.batteryAlerts.forget(String(deviceId));
      // The device can be a saved host or a paired client.
      ctx.proximityLock?.forget(String(deviceId));
      if (ctx.link.hosts.some((h) => h.id === String(deviceId))) return ctx.link.forget(String(deviceId));
      ctx.pairing.forget(String(deviceId));
      ctx.terminal.forget(String(deviceId));
    },
    openSettings(kind) {
      if (SETTINGS_URLS[kind]) shell.openExternal(SETTINGS_URLS[kind]);
    },
    relaunch() {
      app.relaunch();
      app.quit(); // not exit: before-quit sends the cursor home and lets the helper release input
    },
    setMulti(on) {
      require('./multi').set(on === true); // Multi-device: TwinDesk restarts
    },
    // The Deck page (shared/ui-deck.js): the layout, and Try (runs a button here).
    deckOn(v) { // the page's switch
      if (ctx.deck) ctx.deck.turn(v === true);
    },
    deckSave(layout) {
      if (ctx.deck && layout && typeof layout === 'object') ctx.deck.save(layout);
    },
    deckTry(action) {
      if (ctx.deck && action && typeof action === 'object') ctx.deck.exec(action).catch(() => {});
    },
    // General › Modules (shared/modules.js): {id, on, wasOn} a switch, {restored: id} its page is back on.
    setModules(m) {
      if (!m || typeof m !== 'object') return;
      const Mods = require('../shared/modules.js');
      settings.modules = typeof m.restored === 'string' ? Mods.restored(settings.modules, m.restored) : Mods.set(settings.modules, String(m.id), m.on === true, m.wasOn === true, m.gone === true);
      save();
    },
  };

  ipcMain.handle('getState', () => ctx.state);
  ipcMain.handle('deckApps', () => (ctx.deck ? ctx.deck.apps().catch(() => []) : [])); // the Deck page's app picker
  ipcMain.handle('deckPick', (_e, o) => (async () => { // the Deck page: a file, folder or script for a tile (its path stays here)
    const { dialog, BrowserWindow } = require('electron');
    const kind = o && o.kind;
    const r = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() || undefined, {
      properties: kind === 'folder' ? ['openDirectory'] : kind === 'any' ? ['openFile', 'openDirectory'] : ['openFile'],
      ...(kind === 'script' ? { title: 'Choose a script', buttonLabel: 'Choose' } : {}),
    });
    return r.canceled || !r.filePaths.length ? '' : r.filePaths[0];
  })(o));
  ipcMain.handle('deckRun', (_e, a) => (ctx.deck && a && typeof a === 'object' ? ctx.deck.exec(a).then(() => ({ ok: true }), (e) => ({ ok: false, why: e.message })) : { ok: false })); // Try
  // Audio › the mixer (shared/ui-sound-mix.js): a device's speakers for our sound (out) or ours for its (in);
  // this Mac's own speakers' volume (read with no level).
  ipcMain.handle('soundRoute', (_e, o) => { if (o && typeof o === 'object' && typeof o.id === 'string' && (Array.isArray(o.outs) || o.outs === null)) ctx.audio.setRoute(o.dir === 'in' ? 'in' : 'out', o.outs); pushState(); });
  ipcMain.handle('soundSpeakers', (_e, list) => { if (Array.isArray(list) && list.length <= 32 && ctx.audio && ctx.audio.setSpeakers) ctx.audio.setSpeakers(list); }); // this Mac's speakers, from the settings window
  ipcMain.handle('soundOwn', (_e, v) => { const o = ctx.ownSound; if (!o) return; if (Array.isArray(v) && v.length <= 8) o.set(v); else if (v && typeof v === 'object' && typeof v.mode === 'string') o.mode(v.mode); else if (v && typeof v === 'object' && typeof v.def === 'string') o.setDefault(v.def); }); // This Mac: System default or Choose devices (shared/own-sound.js)
  ipcMain.handle('soundVolume', (_e, level) => require('../shared/sound-local.js').volume('darwin', ctx.helper, level).catch(() => ({ volume: null })));
  // What plays on this Mac, asked only while the media card shows it (shared/ownmedia.js).
  let ownMedia = null;
  ipcMain.handle('pcMedia', (_e, m) => (ownMedia = ownMedia || require('../shared/ownmedia.js').ownMedia({ key: (code) => {
    const T = require('../shared/protocol.js').T;
    for (const t of [T.K_KEY_DOWN, T.K_KEY_UP]) ctx.helper.send('inject', { ev: { t, code } });
  } }))(m && typeof m === 'object' ? m : null));
  ipcMain.handle('deckState', (_e, obs) => (ctx.deck ? ctx.deck.state(obs === true, obs === 'mix').catch(() => ({})) : {})); // its sound, Bluetooth and display pickers (OBS's: obs)
  ipcMain.handle('deckGitHub', (_e, v) => (ctx.deck && ctx.deck.gitHub && (v === undefined || v === null || typeof v === 'string') ? ctx.deck.gitHub(v) : { hasToken: false })); // the Build widget's GitHub token: kept sealed, never sent back
  ipcMain.handle('deckObs', () => (ctx.deck ? ctx.deck.obsConfig() : null)); // OBS Studio's port, and whether a password is kept
  ipcMain.handle('deckSetObs', (_e, v) => (ctx.deck && v && typeof v === 'object' ? ctx.deck.setObs(v) : { on: false })); // → OBS's state with them
  ipcMain.handle('phoneAssets', () => ctx.phone.assetsView());
  ipcMain.handle('textBackup', () => ctx.hub().textBackup()); // Messages › Back up texts and calls (shared/textbackup.js)
  // Phone apps: the work profile's and cloned apps, and Manage (shared/phoneapps.js, loaded when first asked).
  let phoneApps = null;
  ipcMain.handle('ownApps', () => ctx.appSend.ownApps()); // Apps › Apps it can open (shared/ui-apps-share.js)
  ipcMain.handle('phoneApps', (_e, o) => (phoneApps ||= require('../shared/phoneapps.js').forBridge({
    bridge: () => ctx.phone && ctx.phone.bridge, views: () => ctx.phoneViews, settings: () => settings.phone,
    save: (partial) => { Object.assign(settings.phone, partial); save(); },
  })).act(o));
  // Connection › the phone's preinstalled apps (shared/sysapps.js): list, Remove, Restore, over wireless debugging.
  let sysApps = null;
  ipcMain.handle('sysApps', async (_e, o) => {
    if (!sysApps) {
      const { SysApps } = require('../shared/sysapps.js');
      sysApps = new SysApps({
        adb: () => ctx.phone && ctx.phone.bridge && ctx.phone.bridge.adb,
        serial: () => { const b = ctx.phone && ctx.phone.bridge; return b && b.state === 'ready' && b.serial ? b.serial : null; },
      });
    }
    const a = o && o.a;
    if (a === 'remove') return sysApps.remove(String(o.pkg || ''));
    if (a === 'restore') return sysApps.restore(String(o.pkg || ''));
    return sysApps.list();
  });
  ipcMain.handle('qrPair', () => (ctx.qrPair ? ctx.qrPair() : { url: '' })); // Connection: the phone pairing QR code's link
  for (const [name, fn] of Object.entries(actions)) ipcMain.on(name, (_e, arg) => fn(arg));
  ipcMain.on('dragReceived', (e, at) => require('../shared/received.js').dragOut(e.sender, ctx.drop.recent, at)); // Files › Recent: out of the window
  return actions;
}

module.exports = { setupIpc, TABS };
