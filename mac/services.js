// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Creates the helper-backed services and wires them together: display, stream, Monitor 2 input,
// clipboard, shared cursor/keyboard. Restarts the helper if it dies and keeps the display
// awake while a PC is connected.
'use strict';

const { Helper } = require('./helper');
const { Displays } = require('./displays');
const { Stream } = require('./stream');
const { Input } = require('./input');
const { SpaceSwitch, SpaceLook, DesktopRefresh } = require('./space-switch');
const P = require('../shared/protocol.js');
const Spaces = require('../shared/mac-spaces.js');
const { Clipboard } = require('./clipboard');
const { Kvm } = require('./kvm');
const { Drop } = require('./drop');
const { Smb } = require('./smb');
const { Apps } = require('./apps');
const { AudioHub } = require('./audiohub');
const { Audio } = require('./audio');
const { FileSend } = require('./filesend');
const { PcView } = require('./pcview');
const { PcApps } = require('./pcapps');
const { Notifs } = require('./notifs');
const { FileClip } = require('./fclip');
const { AppSend } = require('./appsend');
const store = require('./store');

function startServices({ server, getSettings, pushState, onHelperReady, clipboardPair }) {
  const s = getSettings;
  server.setMaxListeners(50); // one 'client'/'closed' listener per feature
  const helper = new Helper();
  require('../shared/usbadb.js').watch(helper); // a phone on the USB cable: IOKit tells (no ioreg every 2 s)
  const displays = new Displays(helper, s);
  const hub = new AudioHub(helper, s);
  const stream = new Stream(server, displays, s, hub);
  let kvm = null;
  // Stream input only when "Receive input" is on and shared input is home.
  const input = new Input(server, helper, displays, {
    enabled: () => s().streamInput !== false && (!kvm || kvm.mode === 'home'),
    swapKeys: () => server.keySwap(s()), // never between two Macs
  });
  // Previous/next desktop on the display this viewer is being shown. Same gate as stream input.
  const spaces = new SpaceSwitch({
    listen: (fn) => server.on(`t:${P.T.SCREEN_SPACE}`, fn),
    helper,
    enabled: () => s().streamInput !== false && (!kvm || kvm.mode === 'home'),
    authorize: (ctx) => Spaces.streamInputGate(ctx, () => server.current),
    targetFor: () => stream.viewedDisplay(),
    reply: (ctx, msg) => server.send(ctx, msg),
    names: () => Spaces.catalogOffer(displays.list(), { remote: s().sharing.remote !== false, held: displays.holds.has('apps-open') }).named,
    offerDisplays: () => Spaces.catalogOffer(displays.list(), { remote: s().sharing.remote !== false, held: displays.holds.has('apps-open') }).offerDisplays,
  });
  const spaceLook = new SpaceLook(helper, pushState);
  const desktopRefresh = new DesktopRefresh({
    listen: (fn) => server.on(`t:${P.T.SCREEN_DESKTOPS}`, fn),
    authorize: (ctx) => Spaces.streamInputGate(ctx, () => server.current),
    viewFor: () => stream.viewedDisplay(),
    spaceLook,
    reply: (ctx, msg) => server.send(ctx, msg),
  });

  const clipboard = new Clipboard(server, helper, s, clipboardPair);
  clipboard.switchedOff = true; // until the Clipboard plugin turns it on (Hooks 'clipboard')
  const drop = new Drop({ server, helper, displays, getSettings: s });
  const fileSend = new FileSend(server, s, { outboxFile: require('path').join(require('electron').app.getPath('userData'), 'outbox.json') });
  kvm = new Kvm({ server, helper, getSettings: s, clipboard, input, drop, fileSend });
  require('../shared/applog.js').linkStats(() => kvm.linkSample()); // the link's line in the log every 30 s
  const smb = new Smb({ server, helper, getSettings: s, saveSettings: () => store.saveSettings(s()) });

  // The settings as the Apps engines read them: while the Apps plugin is off (appsOff, set through appsRunning),
  // offering this Mac's apps, Move windows and the PC's apps here read off (shared/feature-off.js; the settings kept).
  let appsOff = true;
  const appsView = require('../shared/feature-off.js').gatedSettings(s, () => appsOff, { apps: { offer: false, moveWindows: false }, papps: { on: false } });
  const sApps = () => appsView;
  const apps = new Apps({ server, helper, displays, stream, getSettings: sApps });
  const audio = new Audio({ server, hub, stream, getSettings: s, saveSettings: () => store.saveSettings(s()) }); // save: the mixer's routes
  audio.switchedOff = true; // until the Audio plugin turns it on (Hooks 'audio')
  // This Mac's sound on more of its own speakers (Audio › This device › Choose devices), from the helper's capture,
  // which leaves TwinDesk out: nothing played here is heard again.
  const ownSound = new (require('../shared/own-sound.js').OwnSound)({ settings: s, save: () => store.saveSettings(s()), onChange: () => audio.emit('change'), capture: hub, dir: __dirname, unsupported: 'The Mac’s sound capture isn’t running (Screen Recording for TwinDesk?), so nothing plays on more speakers' });
  ownSound.switchedOff = true; // until the Audio plugin turns it on (Hooks 'audio')
  ownSound.apply();
  const pcView = new PcView({ server, getSettings: s, saveSettings: () => store.saveSettings(s()) });
  const pcApps = new PcApps({ server, getSettings: sApps });
  const notifs = new Notifs({ server, helper, getSettings: s, saveSettings: () => store.saveSettings(s()) });
  notifs.switchedOff = true; // until the Notifications plugin turns it on (Hooks 'notifs')
  // History › Keep history: the clipboard's and notifications' history kept, encrypted (shared/histkeeper.js).
  const history = new (require('../shared/histkeeper.js').HistoryKeeper)({ dir: require('electron').app.getPath('userData'), clip: clipboard, notifs, changed: pushState });
  const fileClip = new FileClip({ server, helper, fileSend, drop, getSettings: s });
  kvm.fileClip = fileClip;
  fileClip.kvm = kvm; // the shortcut while the pointer is over there (keyboard not shared)
  const appSend = new AppSend({ server, helper, displays, getSettings: sApps }); // This Mac's apps on another computer
  kvm.blockEdge = () => pcView.focused || pcApps.focused; // moving inside the PC window never crosses to the PC

  for (const x of [stream, clipboard, kvm, drop, fileSend, smb, apps, audio, pcView, pcApps, notifs, fileClip, appSend]) x.on('change', pushState);
  displays.on('change', () => {
    input.releaseAll(); // the shared display moved or changed size mid-press
    pushState();
  });

  // Helper lifecycle: (re)create the virtual display and restart the stream after every start.
  helper.on('ready', () => {
    displays.applyVirtual().then(() => stream.restart('helper started'));
    onHelperReady();
    pushState();
  });
  const exits = [];
  helper.on('exit', () => {
    pushState();
    if (helper.stopping) return;
    const now = Date.now();
    exits.push(now);
    while (exits.length && now - exits[0] > 30000) exits.shift();
    const delay = exits.length <= 2 ? 1000 : exits.length <= 5 ? 3000 : 10000;
    console.log(`[services] helper exited — restarting in ${delay / 1000} s`);
    setTimeout(() => helper.start(), delay);
  });

  helper.start();

  return {
    ownSound,
    appsView, // what the Apps engines read (Move windows: main.js)
    // The Apps plugin (shared/plugins/apps) on or off: its engines' switches read off while it's off.
    appsRunning(on) {
      appsOff = !on;
      apps.applySettings();
      appSend.applySettings();
      pcApps.applySettings();
    },
    helper, displays, stream, input, spaces, spaceLook, desktopRefresh, clipboard, kvm, drop, smb, apps, audio, pcView, pcApps, hub, fileSend, notifs, history, fileClip, appSend,
    shutdown() {
      pcView.shutdown();
      pcApps.shutdown();
      appSend.shutdown();
      kvm.shutdown();
      hub.shutdown(); // unmute this Mac if we muted it while sending
      stream.stop('off');
      helper.stop(); // closes stdin: the helper exits and the virtual display goes away
    },
  };
}

module.exports = { startServices };
