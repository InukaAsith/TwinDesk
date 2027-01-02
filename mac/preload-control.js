// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Small API for the control window: getState/onState plus one call per action in ipc.js.
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const ACTIONS = [
  'setSharing', 'setStreamInput', 'selectDisplay', 'setDisplayMode', 'setVirtual', 'setStreamMaxHeight',
  'setBitrate', 'setKvm', 'setPortals', 'moveKvm', 'identifyDisplays', 'setApp', 'setAudio', 'camera', 'setPads', 'padState', 'phoneMedia', 'phoneBtPick', 'setTerminal', 'setRemote', 'setRezume', 'rezumeDo', 'openSharingSettings', 'setFiles', 'setDrive', 'pickDriveFolder', 'resetDriveFolder', 'openDriveFolder', 'folderShare', 'folderSheet', 'folderAdd', 'folderRemove', 'folderDevices', 'folderAccept', 'folderDecline', 'folderOpen', 'pickDropFolder', 'resetDropFolder', 'revealDrop', 'clearFiles', 'pauseSend', 'resumeSend', 'forgetSend', 'transfer', 'cancelSend', 'setSmb', 'setShareMac', 'chooseShareFolder', 'stopSharingFolder', 'openPcShare', 'setApps', 'setReceive', 'showPcView', 'closePcView', 'setPcApps', 'listPcApps', 'openPcApp', 'openPcShell', 'termMesh', 'setScreenSound', 'setKeys', 'setClipboard', 'copyHistory', 'clearHistory', 'clearNotifHistory', 'pinHistory', 'removeHistory', 'removeNotifs', 'history', 'setTab', 'setLanguage', 'setLook', 'setSharingOpts', 'remoteScreen', 'wakePeer', 'setWakeOnLan',
  'pairRespond', 'forget', 'openSettings', 'relaunch', 'setMulti', 'setModules', 'setProximityLock', 'deckOn', 'deckSave', 'deckTry',
  'keepPcAppInDock', 'sendFiles', 'chooseSendFiles', 'setNotifs', 'muteNotifApp', 'allowFullDisk',
  'setAncs', 'ancsScan', 'ancsMedia', 'ancsCall', // iPhone notifications/calls/now-playing/battery over Bluetooth

  'connectAddress', 'bleFind', 'connectBle', 'pairWith', 'confirmGuestCode', 'cancelGuestPair', 'forgetHost', 'refreshDiscovery', 'copyText', 'allowPermission', 'skipSetup',
  'connectPhone', 'connectUsb', 'disconnectPhone', 'disconnect', 'connectAgain', 'setPhone', 'phonePair', 'phoneScreen', 'phoneCamera', 'takePhoto', 'scanDocument', 'phoneListCameras', 'phoneOpenApp', 'phoneCloseView', 'phoneScreenAct', 'phoneRetry', 'phoneInstallFull', 'phoneInstallApps', 'phoneMount', 'phoneUnmount', 'setMount', 'phoneAppMenu',
  'deviceDo', 'setChats', 'notifReply', 'adbQr', // the redesign: Overview, General › Overview, Messages, QR codes
  'showFileShelf', 'flickPreview',
  'webSet', 'webNewCode', 'webAllow', 'webChooseFolder', 'webForget', 'webDisconnect', 'webRename', 'webSendText', 'webSendFiles', 'webChooseFiles', 'webDeleteItem', 'webClearChat', 'webStopScreen', 'webStopCam', 'webShowScr', 'webAudio', 'webRemotePad', 'webOpenItem', 'webSaveItem', 'webCopy', 'webShareSet', 'webShareFolder', // TwinDesk Web (shared/web/webwire.js)
  'copyLiteral',
  'iosSign', 'iosSignIpa', // TwinDesk iPhone (shared/iossign.js)
  'setUpdates', 'skipUpdate', 'unskipUpdate', 'checkUpdates', 'openUpdate', 'openLink', 'setNet', 'netJoinHotspot', 'netCancel', 'netWifi', 'hub',
];

const api = {
  recordPresetKey: on => ipcRenderer.invoke('recordPresetKey', !!on),
  getState: () => ipcRenderer.invoke('getState'),
  phoneAssets: () => ipcRenderer.invoke('phoneAssets'),
  sysApps: (o) => ipcRenderer.invoke('sysApps', o), // shared/sysapps.js
  ownApps: () => ipcRenderer.invoke('ownApps'), // shared/ui/ui-apps-share.js
  phoneApps: (o) => ipcRenderer.invoke('phoneApps', o), // shared/phoneapps.js
  textBackup: () => ipcRenderer.invoke('textBackup'), // shared/textbackup.js
  deckApps: () => ipcRenderer.invoke('deckApps'), // the Deck page's app picker
  pcMedia: (o) => ipcRenderer.invoke('pcMedia', o),
  soundRoute: (o) => ipcRenderer.invoke('soundRoute', o), soundSpeakers: (l) => ipcRenderer.invoke('soundSpeakers', l), soundOwn: (v) => ipcRenderer.invoke('soundOwn', v), soundVolume: (level) => ipcRenderer.invoke('soundVolume', level), // Audio › the mixer
  deckState: (obs) => ipcRenderer.invoke('deckState', obs === true || obs === 'mix' ? obs : false), // its sound, Bluetooth and display pickers (OBS's: obs)
  deckGitHub: (v) => ipcRenderer.invoke('deckGitHub', v), // the Build widget's GitHub token ('' / undefined: whether one is kept, null: remove)
  deckObs: () => ipcRenderer.invoke('deckObs'), // OBS Studio's port, and whether a password is kept
  deckSetObs: (v) => ipcRenderer.invoke('deckSetObs', v), // {port, pass} → OBS's state
  deckPick: (o) => ipcRenderer.invoke('deckPick', o), // a file, folder or script for a tile
  deckRun: (action) => ipcRenderer.invoke('deckRun', action), // Try: {ok, why}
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
api.qrPair = () => ipcRenderer.invoke('qrPair');
api.wallpaper = () => ipcRenderer.invoke('wallpaper'); // Home: this computer's desktop picture (shared/wallpaper.js)
api.qrShare = (r) => ipcRenderer.invoke('qrShare', r); // File Sharing: Share by QR code (shared/ui/ui-qrshare.js)
api.unlocker = (op, arg) => ipcRenderer.send('unlocker', { op, arg }); // Unlock other computers (shared/unlock-client.js)
api.drop = (o) => ipcRenderer.invoke('drop', o); // Drop (shared/drop-host.js) // Connection: pair a phone with a QR code (its link)
api.setReZume = api.setRezume; // the shared ReZume page (shared/ui/ui-rezume.js) says it the PC's way
// The one action with two arguments (Camera › Start and Window: {facing, show}): sent as one.
api.phoneCamera = (open, opts) => ipcRenderer.send('phoneCamera', { open, opts });

contextBridge.exposeInMainWorld('macshare', api);
