// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone folders' window part (manifest ui): the Shared folders card in Phone Files › settings, there only while the
// plugin runs (its state through TdPlugin('phone-folders')); the Phone Files plugin's page (shared/plugins/phone-files/ui.js) checks UI.phoneFoldersCard.
// Over Bluetooth too: Open moves the session onto Wi-Fi Direct first. UI.phoneFoldersCard() → {el, update(state)}.
'use strict';

(function () {
const P = window.TdPlugin('phone-folders');
P.places(['pfiles']); // turned on or off: Phone Files lights up

UI.phoneFoldersCard = () => {
  const tr = (text, vars) => window.I18n ? window.I18n.t(text, vars) : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);
  const act = (r) => P.call('act', r);
  const fm = navigator.platform.startsWith('Mac') ? 'Finder' : navigator.platform.startsWith('Win') ? tr('Explorer') : tr('the file manager');
  const openBtn = UI.button(tr('Open'), () => act({ a: 'open' }), 'small primary');
  const ejectBtn = UI.button(tr('Eject'), () => act({ a: 'unmount' }), 'small');
  const autoSw = UI.switch((v) => act({ a: 'auto', on: v }), { label: tr('Open the phone’s shared folder when it shares one') });
  const phoneRow = UI.row(tr('The phone’s shared folder'), '', [openBtn, ejectBtn, autoSw], { literal: true });
  const chooseBtn = UI.button(tr('Choose…'), () => act({ a: 'choose' }), 'small');
  const defaultBtn = UI.button(tr('Default'), () => act({ a: 'default' }), 'small');
  const serveSw = UI.switch((v) => act({ a: 'serve', on: v }), { label: tr('Share a folder with the phone') });
  const mineRow = UI.row(tr('Share a folder with the phone'), '', [chooseBtn, defaultBtn, serveSw], { literal: true });
  const card = UI.card(tr('Shared folders'), [phoneRow, mineRow]);
  const tilde = (p) => String(p || '').replace(/^(\/Users\/[^/]+|\/home\/[^/]+|[A-Z]:\\Users\\[^\\]+)/, '~');

  function update(s) {
    const sh = P.state(s); // the plugin off: none
    card.hidden = !sh || !sh.phone;
    if (card.hidden) return;
    const ph = UI.phoneName(s);
    const p = sh.phone;
    phoneRow.label.textContent = tr('{phone}’s shared folder', { phone: ph });
    autoSw.set(p.auto);
    openBtn.hidden = !p.offered;
    openBtn.disabled = !!p.busy;
    openBtn.textContent = p.mounted ? tr('Show in {manager}', { manager: fm === tr('the file manager') ? tr('Files') : tr(fm) }) : tr('Open');
    ejectBtn.hidden = !p.mounted;
    phoneRow.setHint(tr(p.message || '') || (p.busy === 'mounting' ? tr('Opening…') : p.busy === 'wifi' ? tr('Connecting with Wi-Fi Direct…')
      : p.wifi ? tr('“{folder}”: Open connects with Wi-Fi Direct and shows it in {manager}', { folder: p.name, manager: tr(fm) })
      : !p.offered ? tr('None shared: on {phone}, TwinDesk › File access › Share a folder', { phone: ph })
        : p.mounted ? tr(fm === 'Finder' ? '“{folder}”, in {manager} under Locations' : '“{folder}”, in {manager}', { folder: p.name, manager: tr(fm) }) : tr('“{folder}”: Open shows it in {manager}', { folder: p.name, manager: tr(fm) })));
    phoneRow.hint.classList.toggle('bad', !!p.message);
    const m = sh.mine;
    mineRow.label.textContent = tr('Share a folder with {phone}', { phone: ph });
    serveSw.set(m.on);
    mineRow.setHint(m.error ? tr('Couldn’t share: {error}', { error: m.error }) : m.on ? tr(UI.onBle(s) ? '{folder}: in {phone}’s Files app and file pickers, over Wi-Fi Direct (Open on the phone connects it)' : '{folder}: in {phone}’s Files app and file pickers', { folder: tilde(m.folder), phone: ph }) : tilde(m.folder));
    mineRow.hint.classList.toggle('bad', !!m.error);
  }
  return { el: card, update };
};
})();
