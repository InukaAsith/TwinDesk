// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The small API the main window gets from the main process.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (name) => (...args) => ipcRenderer.invoke(name, ...args);

contextBridge.exposeInMainWorld('macshare', {
  getState: call('getState'),
  setLanguage: call('setLanguage'),
  setLook: call('setLook'), // General › Appearance: theme and accent colour
  onState: (fn) => ipcRenderer.on('state', (_e, s) => fn(s)),
  onShowUpdate: (fn) => ipcRenderer.on('show-update', () => fn()),
  onGo: (fn) => ipcRenderer.on('go', (_e, tab) => fn(tab)),
  hub: call('hub'), // the Phone hub's switches and Allow (shared/phonehub.js)
  onCamPreview: (fn) => ipcRenderer.on('vcam:preview', (_e, buf) => fn(buf)), // Camera › the picture (a JPEG)
  pair: call('pair'),
  connectAddress: call('connectAddress'),
  refreshFound: call('refreshFound'),
  copyText: call('copyText'),
  copyLiteral: call('copyLiteral'), // Activity: a notification or a call, text only
  deviceDo: call('deviceDo'),
  setOverview: call('setOverview'),
  setChats: call('setChats'), // Messages: chat apps in one inbox // General › Overview: what it shows
  qrPair: call('qrPair'),
  notifReply: call('notifReply'), // answer a phone chat's notification
  adbQr: call('adbQr'), // wireless debugging: pair with a QR code (on / off) // Connection: pair a phone with a QR code
  importCancel: call('importCancel'), // Explorer's Import / Capture from phone: stop // Overview: the other device's controls
  skipSetup: call('skipSetup'),
  confirmCode: call('confirmCode'),
  cancelPair: call('cancelPair'),
  forget: call('forget'),
  disconnect: call('disconnect'),
  connectAgain: call('connectAgain'),
  setRoute: call('setRoute'), // the network to the paired computer ('' automatic)
  connectGuest: call('connectGuest'),
  respondPair: call('respondPair'),
  forgetGuest: call('forgetGuest'),
  openMonitor: call('openMonitor'),
  remoteScreen: call('remoteScreen'),
  setKvm: call('setKvm'),
  setPortals: call('setPortals'),
  setLayout: call('setLayout'),
  moveKvm: call('moveKvm'),
  identifyDisplays: call('identifyDisplays'),
  setKeys: call('setKeys'),
  setApp: call('setApp'),
  setProximityLock: call('setProximityLock'),
  setUpdates: call('setUpdates'),
  skipUpdate: call('skipUpdate'),
  unskipUpdate: call('unskipUpdate'),
  checkUpdates: call('checkUpdates'),
  openUpdate: call('openUpdate'),
  openLink: call('openLink'),
  setMonitor: call('setMonitor'),
  setClipboard: call('setClipboard'),
  copyHistory: call('copyHistory'),
  openClip: call('openClip'),
  clearHistory: call('clearHistory'),
  pinHistory: call('pinHistory'),
  history: call('history'),
  setTab: call('setTab'),
  setMulti: call('setMulti'),
  setModules: call('setModules'), // General › Modules
  plugin: call('plugin'), // Plugins (shared/plugin-host.js)
  onPlugin: (fn) => ipcRenderer.on('plugin-event', (_e, x) => fn(x)), // a bundled plugin's messages to its window scripts (ctx.toWindow)
  unlocker: call('unlocker'), // Unlock other computers (shared/unlock-client.js)
  soundRoute: call('soundRoute'), soundSpeakers: call('soundSpeakers'), soundOwn: call('soundOwn'), soundVolume: call('soundVolume'), // Audio › the mixer
  relaunch: call('relaunch'),
  setEncoder: call('setEncoder'),
  setAudio: call('setAudio'),
  camera: call('camera'),
  setTerminal: call('setTerminal'),
  setRemote: call('setRemote'), // Remote tab (shared/phone-remote.js)
  openTerminal: call('openTerminal'),
  setupSshd: call('setupSshd'),
  setFiles: call('setFiles'),
  setDrive: call('setDrive'), // File Sharing › TwinDesk Drive
  pickDriveFolder: call('pickDriveFolder'),
  resetDriveFolder: call('resetDriveFolder'),
  openDriveFolder: call('openDriveFolder'),
  folderShare: call('folderShare'), folderSheet: call('folderSheet'), folderAdd: call('folderAdd'), folderRemove: call('folderRemove'), // Shared folders (shared/folders-host.js)
  folderDevices: call('folderDevices'), folderAccept: call('folderAccept'), folderDecline: call('folderDecline'), folderOpen: call('folderOpen'),
  cancelDrop: call('cancelDrop'),
  pauseSend: call('pauseSend'),
  resumeSend: call('resumeSend'),
  forgetSend: call('forgetSend'),
  clearFiles: call('clearFiles'),
  showFileShelf: call('showFileShelf'),
  revealDrop: call('revealDrop'), // Activity: show a received file by its index
  setShareOn: call('setShareOn'),
  chooseReceivedFolder: call('chooseReceivedFolder'),
  resetReceivedFolder: call('resetReceivedFolder'),
  openReceivedFolder: call('openReceivedFolder'),
  chooseShareFolder: call('chooseShareFolder'),
  removeShare: call('removeShare'),
  openMacDrive: call('openMacDrive'),
  listApps: call('listApps'),
  launchApp: call('launchApp'),
  pinApp: call('pinApp'),
  setPcScreen: call('setPcScreen'),
  setPcScreenMode: call('setPcScreenMode'),
  connectPhone: call('connectPhone'),
  disconnectPhone: call('disconnectPhone'),
  setPhone: call('setPhone'),
  phonePair: call('phonePair'),
  phoneScreen: call('phoneScreen'),
  phoneCamera: call('phoneCamera'),
  takePhoto: call('takePhoto'),
  scanDocument: call('scanDocument'),
  phoneListCameras: call('phoneListCameras'),
  phoneOpenApp: call('phoneOpenApp'),
  phoneCloseView: call('phoneCloseView'),
  phoneRetry: call('phoneRetry'),
  phoneScreenAct: call('phoneScreenAct'),
  phoneAppMenu: call('phoneAppMenu'),
  phoneInstallFull: call('phoneInstallFull'),
  phoneAssets: call('phoneAssets'),
  sysApps: call('sysApps'), // shared/sysapps.js
  setPcApps: call('setPcApps'),
  setMacApps: call('setMacApps'),
  installVdd: call('installVdd'),
  removeVdd: call('removeVdd'),
  checkFirewall: call('checkFirewall'),
  fixFirewall: call('fixFirewall'),
  setStartup: call('setStartup'),
  setNet: call('setNet'),
  netCancel: call('netCancel'),
  netLocation: call('netLocation'),
  openBluetoothSettings: call('openBluetoothSettings'),
  netWifi: call('netWifi'),
  netJoinHotspot: call('netJoinHotspot'),
  sendFiles: call('sendFiles'),
  chooseSendFiles: call('chooseSendFiles'),
  pathsOf: (files) => [...files].map((f) => webUtils.getPathForFile(f)).filter(Boolean), // dropped files → paths
  setNotifs: call('setNotifs'),
  muteNotifApp: call('muteNotifApp'),
  clearNotifHistory: call('clearNotifHistory'),
  openNotifiedApp: call('openNotifiedApp'),
});
