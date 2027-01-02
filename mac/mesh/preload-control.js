// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Small API for the control window: getState/onState plus one call per action in ipc.js.
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const ACTIONS = [
  'setSharing', 'setStreamTarget', 'setStreamInput', 'selectDisplay', 'setDisplayMode', 'setVirtual', 'addVirtual', 'removeVirtual', 'setStreamMaxHeight',
  'setBitrate', 'setKvm', 'setPortals', 'setApp', 'setAudio', 'camera', 'setRemote', 'deckOn', 'deckSave', 'deckTry', 'iosSign', 'iosSignIpa', 'setRezume', 'rezumeDo', 'phoneMedia', 'phoneBtPick', 'setTerminal', 'openSharingSettings', 'setFiles', 'setDrive', 'pickDriveFolder', 'resetDriveFolder', 'openDriveFolder', 'folderShare', 'folderSheet', 'folderAdd', 'folderRemove', 'folderDevices', 'folderAccept', 'folderDecline', 'folderOpen', 'pickDropFolder', 'resetDropFolder', 'revealDrop', 'clearFiles', 'pauseSend', 'resumeSend', 'forgetSend', 'transfer', 'setSmb', 'setShareMac', 'chooseShareFolder', 'stopSharingFolder', 'openPcShare', 'openDrive', 'setApps', 'setReceive', 'showPcView', 'closePcView', 'setPcApps', 'listPcApps', 'openPcApp', 'openPcShell', 'setScreenSound', 'setKeys', 'setClipboard', 'copyHistory', 'openClip', 'clearHistory', 'clearNotifHistory', 'pinHistory', 'removeHistory', 'removeNotifs', 'history', 'setTab', 'setLanguage', 'setLook', 'setSharingOpts', 'remoteScreen', 'wakePeer', 'setWakeOnLan',
  'pairRespond', 'forget', 'openSettings', 'relaunch', 'setModules', 'setMulti', 'setProximityLock',
  'keepPcAppInDock', 'sendFiles', 'chooseSendFiles', 'setNotifs', 'muteNotifApp', 'allowFullDisk',
  'setAncs', 'ancsScan', 'ancsMedia', 'ancsCall', // iPhone notifications/calls/now-playing/battery over Bluetooth

  'connectAddress', 'pairWith', 'selectPeer', 'iosScreen', 'forgetPeer', 'confirmGuestCode', 'cancelGuestPair', 'forgetHost',
  'refreshDiscovery', 'copyText', 'allowPermission', 'skipSetup', 'connectPhone', 'connectUsb', 'disconnectPhone', 'setPhone',
  'phonePair', 'phonePick', 'phoneScreen', 'phoneCamera', 'takePhoto', 'scanDocument', 'phoneOpenApp', 'phoneCloseView', 'phoneScreenAct', 'phoneRetry', 'phoneInstallFull', 'phoneInstallApps', 'phoneMount',
  'phoneUnmount', 'setMount', 'phoneAppMenu', 'deviceDo', 'setChats', 'notifReply', 'adbQr', 'setUpdates', 'skipUpdate', 'unskipUpdate', 'checkUpdates', 'openUpdate',
  'showFileShelf', 'flickPreview',
  'openLink', 'setLayoutCell', 'moveOnMap', 'resetMap', 'setMapSkip', 'setMapWhole', 'removeFromLayout', 'disconnect', 'connectAgain', 'setNet', 'netJoinHotspot',
  'netCancel', 'netWifi', 'hub',
  // TwinDesk Web (shared/web/webwire.js)
  'webSet', 'webNewCode', 'webAllow', 'webChooseFolder', 'webForget', 'webDisconnect', 'webRename', 'webSendText', 'webSendFiles', 'webChooseFiles',
  'copyLiteral',
  'webDeleteItem', 'webClearChat', 'webStopScreen', 'webStopCam', 'webOpenItem', 'webSaveItem', 'webCopy', 'webShareSet', 'webShareFolder',
];

const api = {
  recordPresetKey: (on) => ipcRenderer.invoke('recordPresetKey', !!on),
  getState: () => ipcRenderer.invoke('getState'),
  phoneAssets: () => ipcRenderer.invoke('phoneAssets'),
  sysApps: (o) => ipcRenderer.invoke('sysApps', o), // shared/sysapps.js
  ownApps: () => ipcRenderer.invoke('ownApps'), // shared/ui/ui-apps-share.js
  phoneApps: (o) => ipcRenderer.invoke('phoneApps', o), // shared/phoneapps.js
  textBackup: () => ipcRenderer.invoke('textBackup'), // shared/textbackup.js
  onState: (fn) => ipcRenderer.on('state', (_e, s) => fn(s)),
  onShowUpdate: (fn) => ipcRenderer.on('show-update', () => fn()),
  dragReceived: (at) => ipcRenderer.send('dragReceived', at), // Files › Recent: a received file dragged out of the window
  onHub: (fn) => ipcRenderer.on('hub', (_e, m) => fn(m)), // the phone's answers for Calls, Messages and Photos
  onCamPreview: (fn) => ipcRenderer.on('vcam:preview', (_e, buf) => fn(buf)), // Camera › the picture (a JPEG)
  onGo: (fn) => ipcRenderer.on('go', (_e, tab) => fn(tab)), // show a page (the call window's Calls)
  pathsOf: (files) => [...files].map((f) => webUtils.getPathForFile(f)).filter(Boolean), // dropped files -> paths
};
api.plugins = (o) => ipcRenderer.invoke('plugins', o); // General › Plugins: its window (shared/plugins-app.js)
api.onPluginsFeature = (fn) => ipcRenderer.on('plugins-feature', (_e, o) => fn(o)); // a feature switched there
api.onPluginsUi = (fn) => ipcRenderer.on('plugins-ui', (_e, o) => fn(o)); // what plugins add here changed (shared/ui/ui-plugins.js)
for (const name of ACTIONS) api[name] = (arg) => ipcRenderer.send(name, arg);
api.flickPreview = (arriving, drag) => ipcRenderer.send('flickPreview', arriving, drag); // two values
api.setMapWhole = (id, on) => ipcRenderer.send('setMapWhole', id, on);
api.sendFiles = (paths, to) => ipcRenderer.send('sendFiles', to ? { paths, to } : paths); // to: the devices picked (Multi-device)
api.phoneCamera = (open, opts) => ipcRenderer.send('phoneCamera', { open, opts }); // Camera › Start and Window: {facing, show}, sent as one
api.setStreamTarget = (id, choice) => ipcRenderer.send('setStreamTarget', { id, choice }); // two values, sent as one (the loop above sends one)
api.resizeVirtual = (slot, size) => ipcRenderer.send('resizeVirtual', { slot, ...size }); // two values, sent as one
api.setReZume = api.setRezume; // the shared ReZume page (shared/ui/ui-rezume.js) says it the PC's way
api.setCell = (from, to, feature, on) => ipcRenderer.send('setCell', { from, to, feature, on }); // Notifications › Across devices: any cell
api.termMesh = (o) => ipcRenderer.invoke('termMesh', o); // Terminal: a nickname, or Allow / Decline a computer asking for a shell here
api.setConsent = (id, feature, dir, on) => ipcRenderer.send('setConsent', { id, feature, dir, on }); // the matrix: one of this Mac's own cells
api.setMgr = (o) => ipcRenderer.invoke('setMgr', o); // Mesh managers (shared/mesh-mgr.js)
api.setPads = (o) => ipcRenderer.invoke('setPads', o); // Controllers (shared/pad-share.js)
api.padState = (st) => ipcRenderer.send('padState', st);
api.onSendPick = (fn) => ipcRenderer.on('sendPick', (_e, paths) => fn(paths)); // Finder › Send with TwinDesk: which devices
api.unlocker = (op, arg) => ipcRenderer.send('unlocker', { op, arg }); // Unlock other computers (shared/unlock-client.js)
api.deckApps = () => ipcRenderer.invoke('deckApps'); // the Deck page's app picker
api.deckState = (o) => ipcRenderer.invoke('deckState', o);
api.deckObs = () => ipcRenderer.invoke('deckObs');
api.deckSetObs = (v) => ipcRenderer.invoke('deckSetObs', v);
api.deckGitHub = (v) => ipcRenderer.invoke('deckGitHub', v);
api.drop = (o) => ipcRenderer.invoke('drop', o); // Drop (shared/drop-host.js)
api.soundRoute = (o) => ipcRenderer.invoke('soundRoute', o); // Audio › the mixer
api.soundSpeakers = (l) => ipcRenderer.invoke('soundSpeakers', l); // this Mac's speakers, for every device's mixer
api.soundOwn = (v) => ipcRenderer.invoke('soundOwn', v); // This Mac: System default or Choose devices
api.pcMedia = (o) => ipcRenderer.invoke('pcMedia', o);
api.soundVolume = (level) => ipcRenderer.invoke('soundVolume', level); // its sound, Bluetooth and display pickers
api.deckPick = (o) => ipcRenderer.invoke('deckPick', o); // a file, folder or script for a tile
api.deckRun = (action) => ipcRenderer.invoke('deckRun', action); // Try: {ok, why}
api.debugAsk = (to, op, args) => ipcRenderer.invoke('debugAsk', to, op, args); // Debug: ask a device of the mesh (or 'self')
api.setDebug = (o) => ipcRenderer.invoke('setDebug', o); // Debug › This computer: who may debug it, Allow any command
api.debugShow = (p) => ipcRenderer.invoke('debugShow', p); // Debug: show a kept log or screenshot in its folder
api.qrPair = () => ipcRenderer.invoke('qrPair'); // Connection: pair a phone with a QR code (its link)
api.wallpaper = () => ipcRenderer.invoke('wallpaper'); // Home: this computer's desktop picture (shared/wallpaper.js)
api.qrShare = (r) => ipcRenderer.invoke('qrShare', r); // File Sharing: Share by QR code (shared/ui/ui-qrshare.js)
api.phoneListCameras = () => ipcRenderer.invoke('phoneListCameras');

contextBridge.exposeInMainWorld('macshare', api);
