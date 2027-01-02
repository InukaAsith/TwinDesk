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
  hub: call('hub'), // Calls, Messages and Photos (shared/phonehub.js)
  onHub: (fn) => ipcRenderer.on('hub', (_e, m) => fn(m)), // the phone's answers for them
  onCamPreview: (fn) => ipcRenderer.on('vcam:preview', (_e, buf) => fn(buf)), // Camera › the picture (a JPEG)
  pair: call('pair'),
  connectAddress: call('connectAddress'),
  refreshFound: call('refreshFound'),
  copyText: call('copyText'),
  copyLiteral: call('copyLiteral'), // Activity: a notification or a call, text only
  deviceDo: call('deviceDo'),
  iosSign: call('iosSign'), iosSignIpa: call('iosSignIpa'), // TwinDesk iPhone (shared/iossign.js)
  setChats: call('setChats'), // Messages: chat apps in one inbox // General › Overview: what it shows
  qrPair: call('qrPair'),
  wallpaper: call('wallpaper'), // Home: this computer's desktop picture (shared/wallpaper.js)
  qrShare: call('qrShare'), // File Sharing: Share by QR code (shared/ui/ui-qrshare.js)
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
  wakePeer: call('wakePeer'),
  setWake: call('setWake'),
  checkWake: call('checkWake'),
  openMonitor: call('openMonitor'),
  remoteScreen: call('remoteScreen'),
  setKvm: call('setKvm'),
  setPortals: call('setPortals'),
  setLayout: call('setLayout'),
  moveKvm: call('moveKvm'),
  identifyDisplays: call('identifyDisplays'),
  setKeys: call('setKeys'),
  recordPresetKey: call('recordPresetKey'),
  setApp: call('setApp'),
  setMenu: call('setMenu'),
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
  removeHistory: call('removeHistory'), // one of Recent: {index, at}
  removeNotifs: call('removeNotifs'), // … of the notifications: their ids
  history: call('history'),
  setTab: call('setTab'),
  setMulti: call('setMulti'),
  setModules: call('setModules'), // General › Modules
  plugins: call('plugins'), // General › Plugins: its window (shared/plugins-app.js)
  onPluginsFeature: (fn) => ipcRenderer.on('plugins-feature', (_e, o) => fn(o)), // a feature switched there
  onPluginsUi: (fn) => ipcRenderer.on('plugins-ui', (_e, o) => fn(o)), // what plugins add here changed (shared/ui/ui-plugins.js)
  drop: call('drop'), // Drop (shared/drop-host.js)
  unlocker: call('unlocker'), // Unlock other computers (shared/unlock-client.js)
  soundRoute: call('soundRoute'), soundSpeakers: call('soundSpeakers'), soundOwn: call('soundOwn'), soundVolume: call('soundVolume'), // Audio › the mixer
  deckOn: call('deckOn'), deckSave: call('deckSave'), deckTry: call('deckTry'), deckApps: call('deckApps'), deckState: call('deckState'), deckGitHub: call('deckGitHub'), deckObs: call('deckObs'), deckSetObs: call('deckSetObs'), deckRun: call('deckRun'), deckPick: call('deckPick'), // the Deck page
  relaunch: call('relaunch'),
  setEncoder: call('setEncoder'),
  setAudio: call('setAudio'),
  camera: call('camera'),
  setPads: call('setPads'), padState: (st) => ipcRenderer.send('padState', st), // Controller sharing (shared/pad-share.js)
  phoneMedia: call('phoneMedia'), pcMedia: call('pcMedia'),
  phoneBtPick: call('phoneBtPick'),
  setTerminal: call('setTerminal'),
  setRemote: call('setRemote'), // Remote tab (shared/phone-remote.js)
  setReZume: call('setReZume'), // ReZume tab (shared/rezume.js)
  rezumeDo: call('rezumeDo'), // … Open, Dismiss, Send to
  openTerminal: call('openTerminal'),
  termMesh: call('termMesh'), // Terminal: whether a phone may open one here (shared/ui/ui-term-mesh.js)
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
  transfer: call('transfer'), // {op, id}: File Sharing › Transfers (shared/transfers.js)
  clearFiles: call('clearFiles'),
  showFileShelf: call('showFileShelf'),
  flickPreview: call('flickPreview'), // shared/flick.js
  dragReceived: (at) => ipcRenderer.send('dragReceived', at), // Files › Recent: a received file dragged out of the window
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
  connectUsb: call('connectUsb'),
  disconnectPhone: call('disconnectPhone'),
  setPhone: call('setPhone'),
  setMount: call('setMount'),
  phoneMount: call('phoneMount'),
  phoneUnmount: call('phoneUnmount'),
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
  phoneInstallApps: call('phoneInstallApps'),
  phoneAssets: call('phoneAssets'),
  sysApps: call('sysApps'), // shared/sysapps.js
  phoneApps: call('phoneApps'), // shared/phoneapps.js
  textBackup: call('textBackup'), // shared/textbackup.js
  setPcApps: call('setPcApps'),
  ownApps: call('ownApps'),
  setMacApps: call('setMacApps'),
  installVdd: call('installVdd'),
  removeVdd: call('removeVdd'),
  checkFirewall: call('checkFirewall'),
  fixFirewall: call('fixFirewall'),
  setStartup: call('setStartup'),
  setNet: call('setNet'),
  setAncs: call('setAncs'), // iPhone notifications/calls/now-playing/battery over Bluetooth
  ancsScan: call('ancsScan'),
  ancsBond: call('ancsBond'),
  ancsMedia: call('ancsMedia'),
  ancsCall: call('ancsCall'),
  ancsDo: call('ancsDo'),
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
  // TwinDesk Web (shared/web/webwire.js)
  webSet: call('webSet'),
  webNewCode: call('webNewCode'),
  webAllow: call('webAllow'),
  webChooseFolder: call('webChooseFolder'),
  webForget: call('webForget'),
  webDisconnect: call('webDisconnect'),
  webRename: call('webRename'),
  webSendText: call('webSendText'),
  webSendFiles: call('webSendFiles'),
  webChooseFiles: call('webChooseFiles'),
  webDeleteItem: call('webDeleteItem'),
  webClearChat: call('webClearChat'),
  webStopScreen: call('webStopScreen'),
  webStopCam: call('webStopCam'),
  webShowScr: call('webShowScr'),
  webAudio: call('webAudio'),
  webRemotePad: call('webRemotePad'),
  webOpenItem: call('webOpenItem'),
  webSaveItem: call('webSaveItem'),
  webCopy: call('webCopy'),
  webShareSet: call('webShareSet'),
  webShareFolder: call('webShareFolder'),
  webAirplaySet: call('webAirplaySet'),
  webAirplayStop: call('webAirplayStop'),
  webAirplayOpt: call('webAirplayOpt'),
  webAirplayCtl: call('webAirplayCtl'),
  winMinimize: () => ipcRenderer.send('win:minimize'),
  winMaximize: () => ipcRenderer.send('win:maximize'),
  winClose: () => ipcRenderer.send('win:close'),
  winIsMaximized: () => ipcRenderer.invoke('win:isMaximized'),
  onWinMaximized: (fn) => { const h = (_e, v) => fn(v); ipcRenderer.on('win:maximized', h); return () => ipcRenderer.removeListener('win:maximized', h); },
});
