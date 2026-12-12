// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Audio tab's phone card (Mac, PC and Linux): Phone sound goes through (Auto, Full (ADB) or Limited:
// shared/phonemodes.js), and the Phone media plugin's rows when it's on (UI.phoneMediaRows,
// shared/plugins/phone-media/ui.js: its sound here over Bluetooth, its media controls).
// UI.phoneAudioCard() → {el, update(state)}.
'use strict';

UI.phoneAudioCard = () => {
  const t = (...args) => typeof I18n === 'undefined' ? args[0] : I18n.t(...args);
  const { api } = UI;
  // Play phone sound here (Audio's switch): Auto, Full (ADB) or Limited (Native, shared/phonemodes.js).
  const soundVia = UI.segmented([{ value: 'auto', label: t('Auto') }, { value: 'adb', label: t('Full (ADB)') }, { value: 'native', label: t('Limited') }], (v) => api.setPhone({ soundVia: v }));
  const viaRow = UI.row(t('Phone sound goes through'), '', [soundVia.el]);
  const media = UI.phoneMediaRows ? UI.phoneMediaRows() : null; // the Phone media plugin's
  const card = UI.card('{name}', [viaRow, ...(media ? media.rows : [])]);
  return {
    el: card,
    update(s) {
      const br = (s.phone && s.phone.bridge) || {};
      viaRow.hidden = !br.soundMode; // a computer from before the choice
      card.hidden = !UI.isPhone(s) || (viaRow.hidden && !(media && media.shown(s)));
      if (card.hidden) return;
      const phone = (s.phone && s.phone.connected && s.phone.connected.name) || t('the phone');
      if (!viaRow.hidden) {
        soundVia.set(br.soundMode || br.soundVia || 'native');
        const ready = br.state === 'ready';
        viaRow.setHint(br.soundMode === 'auto' ? (ready ? t('Auto: Full (ADB), wireless debugging is ready') : t('Auto: Limited until wireless debugging is set up'))
          : br.soundVia === 'native' ? t('Limited: {phone} captures its own sound (Android 10 or later). It keeps playing there too, and some apps don’t allow it', { phone })
            : t('Full (ADB): through wireless debugging, which moves the sound off {phone}', { phone }) + (ready ? '' : t(' (not set up yet)')));
      }
      if (media) media.update(s);
    },
  };
};
