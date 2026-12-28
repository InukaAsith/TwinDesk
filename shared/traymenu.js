// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The menu bar / tray menu, laid out the same on every platform (each main.js gives the model).
// Connected: the status, the way home, Cursor Sharing, then the switches by kind (Mouse and
// Keyboard, Screen, Clipboard and Sound, Files, Connection) and the app. Not connected: only
// connecting, the window, Quit.
//   template(m) -> an Electron menu template
//   m: {status, connected, home?(), shared: {checked, set(on)}, lock?: {label, checked, set},
//       keyboard: {checked, set}, drive: {label, checked, set}, driven?: {label, checked, set},
//       popup: {checked, set}, screen: [{label, checked, set} | {sep: true}], clipboard: {checked, set},
//       sound: {checked, set}, drag: {checked, set}, shortcuts: {label, checked, set},
//       found: [{label, click}], byAddress(), lookAgain(), again?: {label, click},
//       disconnect?: {label, click}, update?: {label, click}, windowsBack?: {label, click}, fileShelf?(), open(), quit(),
//       rezume?: [{label, click}] (Continue …, Send … to: shared/rezume.js),
//       device?: {kind, items}, ancs?, extra? (shared/traydevice.js: a phone, TV or iPhone has only what works with it),
//       off?: [module ids] (General › Modules, shared/modules.js: their items aren't there)}
'use strict';

const check = (label, o) => ({ label, type: 'checkbox', checked: !!o.checked, click: (i) => o.set(i.checked) });
const sep = { type: 'separator' };

function connectTo(m, t) {
  return {
    label: t('Connect To'),
    submenu: [
      ...(m.found.length ? m.found : [{ label: t('Nobody nearby'), enabled: false }]),
      sep,
      { label: t('Connect by Address…'), click: m.byAddress },
      { label: t('Look Again'), click: m.lookAgain },
    ],
  };
}

// The menus by kind, the same in the tray and the Mac's own menu bar (appMenu).
// short: the Mac's menu bar, where the names sit side by side ("Mouse & Keyboard").
const on = (m, id) => !(m.off || []).includes(id); // General › Modules
const kindOf = (m) => (m.device && m.device.kind) || 'computer';
function kinds(m, t, short = false) {
  const kind = kindOf(m);
  const pc = kind === 'computer';
  const cursor = on(m, 'cursor') && kind !== 'ios'; // iOS takes no mouse or keyboard from an app
  const keyboard = on(m, 'keyboard') && kind !== 'ios';
  // Only a computer shows its screen by Receive Screen (after the line).
  const line = m.screen.findIndex((x) => x.sep);
  const screen = m.device && !pc && line >= 0 ? m.screen.slice(0, line) : m.screen;
  const clipSound = [...(on(m, 'clipboard') && kind !== 'tv' ? [check(t('Share Clipboard'), m.clipboard)] : []), ...(on(m, 'audio') ? [check(t('Send Sound'), m.sound)] : [])];
  return [
    ...(cursor || keyboard ? [{
      label: t(short ? 'Mouse & Keyboard' : 'Mouse and Keyboard'),
      submenu: [
        ...(keyboard ? [check(t('Share Keyboard'), m.keyboard)] : []),
        ...(cursor ? [
          ...(m.lock ? [check(m.lock.label, m.lock)] : []),
          ...(keyboard ? [sep] : []),
          check(m.drive.label, m.drive),
          ...(m.driven && (pc || !m.device) ? [check(m.driven.label, m.driven)] : []),
          sep,
          check(t('Show a Popup When Switching'), m.popup),
        ] : []),
      ],
    }] : []),
    ...(on(m, 'share') || on(m, 'receive') ? [{ label: t('Screen'), submenu: screen.map((x) => (x.sep ? sep : check(x.label, x))) }] : []),
    ...(clipSound.length ? [{ label: t(short ? 'Clipboard & Sound' : 'Clipboard and Sound'), submenu: clipSound }] : []),
    ...(on(m, 'files') && (pc || kind === 'android') ? [{ label: t('Files'), submenu: [check(t('Drag Files Across the Screen Edge'), m.drag), check(m.shortcuts.label, m.shortcuts)] }] : []),
    { label: t('Connection'), submenu: [...(m.disconnect ? [m.disconnect, sep] : []), connectTo(m, t)] },
  ];
}

// A device's own pages and actions, without those of modules that are off.
const items = (m, list) => (list || []).filter((x) => !x.module || on(m, x.module)).map(({ module, ...x }) => x);

function template(m) {
  const t = m.t || ((text) => text); // platforms opt in without changing their existing menus
  const status = { label: m.status, enabled: false };
  const shelf = m.fileShelf && on(m, 'files') && on(m, 'fileshelf') ? [{ label: t('File Shelf'), click: m.fileShelf }] : [];
  const extra = m.extra || [];
  if (!m.connected && m.ancs) { // only an iPhone's Bluetooth
    return [{ label: m.ancs.status, enabled: false }, ...items(m, m.ancs.items), sep, { label: t('Connection'), submenu: [...m.ancs.connection, sep, ...(m.again ? [m.again] : []), connectTo(m, t)] }, ...extra, sep,
      ...(m.update ? [m.update] : []), ...shelf, { label: t('Open TwinDesk…'), click: m.open }, { label: t('Quit TwinDesk'), click: m.quit }];
  }
  if (!m.connected) {
    return [status, ...(m.again ? [m.again] : []), ...extra, connectTo(m, t), sep, ...shelf, { label: t('Open TwinDesk…'), click: m.open }, { label: t('Quit TwinDesk'), click: m.quit }];
  }
  const own = items(m, m.device && m.device.items);
  return [
    status,
    ...(m.home ? [{ label: t('Bring Mouse and Keyboard Back'), click: m.home }] : []),
    ...(m.windowsBack ? [m.windowsBack] : []), // windows moved to the other computer (Apps › Move windows)
    ...(m.rezume && m.rezume.length && on(m, 'rezume') ? [...m.rezume, sep] : []),
    ...(on(m, 'cursor') && kindOf(m) !== 'ios' ? [check(t('Cursor Sharing'), m.shared)] : []),
    ...(own.length ? [sep, ...own] : []),
    sep,
    ...kinds(m, t),
    ...(m.ancs ? [{ label: m.ancs.status, submenu: [...items(m, m.ancs.items), sep, ...m.ancs.connection] }] : []), // beside another device
    ...extra,
    sep,
    ...(m.update ? [m.update] : []),
    ...shelf,
    { label: t('Open TwinDesk…'), click: m.open },
    { label: t('Quit TwinDesk'), click: m.quit },
  ];
}

// The Mac's menu bar while TwinDesk's window is in front: the app menu, the tray's menus by kind
// with short names (only Connection while nothing is connected) and Window. No Edit menu: its
// shortcuts (copy, paste, undo, select all…) are hidden items of the app menu, which still work.
function appMenu(m) {
  const t = m.t || ((text) => text);
  const app = {
    label: 'TwinDesk',
    submenu: [
      { label: m.status, enabled: false },
      ...(m.again ? [m.again] : []),
      ...(m.home ? [{ label: t('Bring Mouse and Keyboard Back'), click: m.home }] : []),
      ...(m.connected && on(m, 'cursor') ? [check(t('Cursor Sharing'), m.shared)] : []),
      sep,
      ...(m.update ? [m.update] : []),
      { label: t('Settings…'), accelerator: 'CmdOrCtrl+,', click: m.open },
      sep,
      { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
      sep,
      { label: t('Quit TwinDesk'), accelerator: 'CmdOrCtrl+Q', click: m.quit },
      ...['undo', 'redo', 'cut', 'copy', 'paste', 'pasteAndMatchStyle', 'delete', 'selectAll'].map((role) => ({ role, visible: false, acceleratorWorksWhenHidden: true })),
    ],
  };
  const menus = m.connected ? kinds(m, t, true) : [{ label: t('Connection'), submenu: [connectTo(m, t)] }];
  const rezume = m.connected && m.rezume && m.rezume.length && on(m, 'rezume') ? [{ label: 'ReZume', submenu: m.rezume }] : [];
  return [app, ...menus, ...rezume, { role: 'windowMenu' }];
}

module.exports = { template, appMenu };
