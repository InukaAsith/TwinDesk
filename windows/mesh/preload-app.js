// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The small API the main window gets from the main process.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (name) => (...args) => ipcRenderer.invoke(name, ...args);

contextBridge.exposeInMainWorld('macshare', {
  getState: call('getState'),
  setMenu: call('setMenu'), // the right-click menu's entries
  setLanguage: call('setLanguage'),
  setLook: call('setLook'), // General › Appearance: theme and accent colour
  onState: (fn) => ipcRenderer.on('state', (_e, s) => fn(s)),
  onShowUpdate: (fn) => ipcRenderer.on('show-update', () => fn()),
  onGo: (fn) => ipcRenderer.on('go', (_e, tab) => fn(tab)),
  hub: call('hub'), // Calls, Messages and Photos (shared/phonehub.js)
  onHub: (fn) => ipcRenderer.on('hub', (_e, m) => fn(m)), // the phone's answers for them
  pair: call('pair'),
  connectAddress: call('connectAddress'),
  refreshFound: call('refreshFound'),
  copyText: call('copyText'),
  copyLiteral: call('copyLiteral'), // Activity: a notification or a call, text only
  deviceDo: call('deviceDo'), // Overview: the selected device's controls
  setChats: call('setChats'), // Messages: chat apps in one inbox
  history: call('history'), // Keep history (shared/histkeeper.js)
  qrPair: call('qrPair'), // Connection: pair a phone with a QR code
  wallpaper: call('wallpaper'), // Home: this computer's desktop picture (shared/wallpaper.js)
  qrShare: call('qrShare'), // File Sharing: Share by QR code (shared/ui/ui-qrshare.js)
  adbQr: call('adbQr'), // wireless debugging: pair with a QR code (on / off)
  notifReply: call('notifReply'), // answer a phone chat's notification
  importCancel: call('importCancel'), // Explorer's Import / Capture from phone: stop
  skipSetup: call('skipSetup'),
  confirmCode: call('confirmCode'),
  cancelPair: call('cancelPair'),
  forget: call('forget'),
  disconnect: call('disconnect'),
  connectAgain: call('connectAgain'),
  connectGuest: call('connectGuest'),
  respondPair: call('respondPair'),
  forgetGuest: call('forgetGuest'),
  setActivePeer: call('setActivePeer'), // the device the one-to-one features talk to (hub.select)
  iosScreen: call('iosScreen'), // an iPhone's screen through a USB cable of the mesh (shared/ios-mesh.js)
  forgetPeer: call('forgetPeer'), // a device by id: its link and its pairing (hub.forgetPeer)
  wakePeer: call('wakePeer'),
  setWake: call('setWake'),
  checkWake: call('checkWake'),
  openMonitor: call('openMonitor'),
  remoteScreen: call('remoteScreen'),
  setKvm: call('setKvm'),
  setPortals: call('setPortals'),
  setLinkedFor: call('setLinkedFor'),
  setLayoutCell: call('setLayoutCell'),
  moveOnMap: call('moveOnMap'),
  resetMap: call('resetMap'),
  setMapSkip: call('setMapSkip'),
  setMapWhole: call('setMapWhole'),
  removeFromLayout: call('removeFromLayout'),
  devHelperEvent: call('devHelperEvent'), // dev only: the main process has no handler without MACSHARE_DEV_PORT
  setKeys: call('setKeys'),
  recordPresetKey: call('recordPresetKey'),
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
  clearNotifHistory: call('clearNotifHistory'),
  pinHistory: call('pinHistory'),
  removeHistory: call('removeHistory'), // one of Recent: {index, at}
  removeNotifs: call('removeNotifs'), // … of the notifications: their ids
  setTab: call('setTab'),
  setMulti: call('setMulti'),
  setModules: call('setModules'), // General › Modules
  plugins: call('plugins'), // General › Plugins: its window (shared/plugins-app.js)
  onPluginsFeature: (fn) => ipcRenderer.on('plugins-feature', (_e, o) => fn(o)), // a feature switched there
  onPluginsUi: (fn) => ipcRenderer.on('plugins-ui', (_e, o) => fn(o)), // what plugins add here changed (shared/ui/ui-plugins.js)
  relaunch: call('relaunch'),
  setEncoder: call('setEncoder'),
  setAudio: call('setAudio'),
  camera: call('camera'),
  drop: call('drop'), // Drop (shared/drop-host.js)
  soundRoute: call('soundRoute'), soundSpeakers: call('soundSpeakers'), soundOwn: call('soundOwn'), soundVolume: call('soundVolume'), // Audio › the mixer
  deckOn: call('deckOn'), deckSave: call('deckSave'), deckTry: call('deckTry'), deckApps: call('deckApps'), deckState: call('deckState'), deckGitHub: call('deckGitHub'), deckObs: call('deckObs'), deckSetObs: call('deckSetObs'), deckRun: call('deckRun'), deckPick: call('deckPick'), // the Deck page
  iosSign: call('iosSign'), iosSignIpa: call('iosSignIpa'), // TwinDesk iPhone (shared/iossign.js)
  setRemote: call('setRemote'), // Remote tab (shared/phone-remote.js)
  setReZume: call('setReZume'), // ReZume tab (shared/rezume.js)
  rezumeDo: call('rezumeDo'), // … Open, Dismiss, Send to
  onCamPreview: (fn) => ipcRenderer.on('vcam:preview', (_e, buf) => fn(buf)), // Camera › the picture (a JPEG)
  phoneMedia: call('phoneMedia'), pcMedia: call('pcMedia'),
  phoneBtPick: call('phoneBtPick'),
  setTerminal: call('setTerminal'),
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
  openDrive: call('openDrive'),
  listApps: call('listApps'),
  launchApp: call('launchApp'),
  pinApp: call('pinApp'),
  setPcScreen: call('setPcScreen'),
  setPcScreenMode: call('setPcScreenMode'),
  setPcScreenTarget: call('setPcScreenTarget'),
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
  addVirtual: call('addVirtual'),
  removeVirtual: call('removeVirtual'),
  resizeVirtual: call('resizeVirtual'),
  removeVdd: call('removeVdd'),
  checkFirewall: call('checkFirewall'),
  fixFirewall: call('fixFirewall'),
  setStartup: call('setStartup'),
  setNet: call('setNet'),
  setMesh: call('setMesh'),
  setCell: call('setCell'), // Notifications › Across devices: any cell
  termMesh: call('termMesh'), // Terminal: a nickname, or Allow / Decline a computer asking for a shell here
  setConsent: call('setConsent'), // the matrix: one of this computer's own cells
  setMgr: call('setMgr'), // Mesh managers (shared/mesh-mgr.js)
  setPads: call('setPads'), padState: (st) => ipcRenderer.send('padState', st), // Controllers (shared/pad-share.js)
  unlocker: call('unlocker'), // Unlock other computers (shared/unlock-client.js)
  debugAsk: call('debugAsk'), // Debug: ask a device of the mesh (or 'self') — shared/debug-start.js
  setDebug: call('setDebug'), // Debug › This computer: who may debug it, Allow any command
  debugShow: call('debugShow'), // Debug: show a kept log or screenshot in its folder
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
  setAncs: call('setAncs'), // iPhone notifications/calls/now-playing/battery over Bluetooth
  ancsScan: call('ancsScan'),
  ancsBond: call('ancsBond'),
  ancsMedia: call('ancsMedia'),
  ancsCall: call('ancsCall'),
  ancsDo: call('ancsDo'),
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
