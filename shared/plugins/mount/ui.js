// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Mount tab, Windows' and Linux's (./ui-mac.js is the Mac's): the phone's storage as a drive in Explorer or the file
// manager (shared/phonedrive.js). The Mount plugin's window part (./main.js): there while it runs, its drive's state
// and actions through TdPlugin('mount'); its switch is the app's setting (settings.mount.on). Off, TwinDesk doesn't
// look for the phone or touch its files at all; on, only Mount does, and only while it's mounted.
'use strict';

(function () {
if (/^Mac/.test(navigator.platform)) return; // the Mac's: ./ui-mac.js
const P = window.TdPlugin('mount');
P.places(['mount']);
const WIN = /^Win/.test(navigator.platform);
const D = (s) => P.state(s); // {...the drive's view, on}, while the plugin runs

UI.tab({
  id: 'mount',
  for: ['android'], // its storage through ADB (shared/ui-kinds.js)
  wifiOnly: true, // over Bluetooth it can't work and doesn't move the session onto Wi-Fi: says so, with Connect with Wi-Fi Direct
  order: 55,
  title: I18n.t('Mount'),
  icon: 'drive',
  color: 'linear-gradient(#ffd60a, #ff9f0a)',
  desc: WIN ? I18n.t('The phone’s storage as a drive in Explorer, through ADB: the cable (USB debugging) or wireless debugging.')
    : I18n.t('The phone’s storage as a drive in the file manager, through ADB: the cable (USB debugging) or wireless debugging.'),
  hidden: (s) => !D(s), // the plugin off (Plugins): gone
  master: { get: (s) => !!(D(s) && D(s).on), set: (v) => P.call('set', { on: v }) },
  badge: (s) => (D(s) && D(s).mounted ? 'on' : ''),
  build(body) {
    const mountBtn = UI.button(I18n.t('Mount'), () => P.call('mount'), 'small primary');
    const showBtn = UI.button(I18n.t('Show'), () => P.call('mount'), 'small');
    const unmountBtn = UI.button(I18n.t('Unmount'), () => P.call('unmount'), 'small');
    const driveRow = UI.row(WIN ? I18n.t('Show the phone in Explorer') : I18n.t('Show the phone in the file manager'), '', [mountBtn, showBtn, unmountBtn]);
    driveRow.hint.setAttribute('role', 'status'); // mounting, mounted, couldn't: read out as it changes
    const offRow = UI.row(I18n.t('Off'), I18n.t('Switch it on to mount the phone'));
    // Mount is ADB: with the phone's debugging off it can't, and says so (Phone Files needs none).
    const adbText = UI.el('div', { class: 'hub-top-text' });
    const adbNote = UI.el('div', { class: 'note warn hub-top', hidden: true }, [UI.el('div', { class: 'hub-top-body' }, [adbText]),
      UI.el('div', { class: 'hub-top-actions' }, [UI.button(I18n.t('Wireless Debugging'), () => (UI.goSection ? UI.goSection('connection', 'adb') : UI.go('connection')), 'small'), UI.button(I18n.t('Phone Files'), () => UI.go('pfiles'), 'small primary')])]);
    body.append(adbNote);
    body.append(UI.card(I18n.t('Drive'), [offRow, driveRow]));

    return (s) => {
      const d = D(s) || {};
      const ph = s.phone || {};
      const adb = ph.adb || {};
      const adbOff = !!ph.connected && !ph.connected.usb && !d.mounted && (adb.wifi === false || (ph.bridge && ph.bridge.state === 'waitingWifi'));
      adbNote.hidden = !d.on || !adbOff;
      adbText.textContent = adb.devOptions === false
        ? I18n.t('Mount works through ADB, and Developer options are off on the phone. Switch on Developer options and Wireless debugging (Connection), or plug the phone in with USB debugging on. Phone Files works without it.')
        : I18n.t('Mount works through ADB, and wireless debugging is off on the phone. Switch it on (Connection), or plug the phone in with USB debugging on. Phone Files works without it.');
      offRow.hidden = !!d.on;
      driveRow.hidden = !d.on;
      mountBtn.hidden = !!d.mounted;
      mountBtn.textContent = d.busy === 'mounting' ? I18n.t('Mounting…') : I18n.t('Mount');
      mountBtn.disabled = !!d.busy;
      showBtn.hidden = unmountBtn.hidden = !d.mounted;
      unmountBtn.disabled = !!d.busy;
      const connection = d.via === 'usb' ? I18n.t('through the cable') : I18n.t('over wireless debugging');
      // Mounted: which phone it is (with several, the selected one may not be it).
      const whose = (text) => (d.mounted && d.name ? `${d.name}: ${text}` : text);
      driveRow.setHint(d.message ? I18n.t(d.message) : (d.mounted ? whose(WIN ? I18n.t('As a drive in This PC{drive}, {connection}.', { drive: /^[A-Z]:$/.test(d.mounted) ? ' (' + d.mounted + ')' : '', connection })
        : I18n.t('In the file manager’s sidebar, {connection}.', { connection }))
        : I18n.t('Plug the phone in with USB debugging on, or connect it with wireless debugging, then Mount.')));
    };
  },
});
})();
