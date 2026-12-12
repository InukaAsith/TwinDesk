// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notifications' window part (manifest ui, ./main.js). The Notifications page stays the app's (linux/, windows/ and
// mac/ui-notifs.js): its tab is there only while the plugin runs (its state), and it puts the battery alerts'
// switch (UI.batteryAlertsCard) above the sync's introduction, so it stays when notification sync is off.
// UI.batteryAlertsCard(title) → {el, update(state)}.
'use strict';

(function () {
const P = window.TdPlugin('notifications');
P.places(['notifications']); // turned on or off: Notifications lights up (its tab goes and comes back)

UI.batteryAlertsCard = (title = '') => {
  const t = (text, vars) => window.I18n ? window.I18n.t(text, vars) : text;
  const label = t('Phone battery alerts');
  const sw = UI.switch((v) => P.call('battery', { on: v }), { label });
  sw.el.classList.add('local-setting');
  const card = UI.card(title, [UI.row(label, t('When the phone’s battery falls to 15% or reaches 100% while charging'), [sw])], { cls: 'keep-on' });
  return {
    el: card,
    update(s) {
      const v = P.state(s); // the plugin off: none
      card.hidden = !v;
      if (v) sw.set(!!v.battery);
    },
  };
};
})();
