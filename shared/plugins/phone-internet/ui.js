// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone internet's window part (manifest ui): the Overview's two cards, there only while the plugin runs and the
// phone can (its state through TdPlugin('phone-internet')); the Overview pages check UI.tetherCard and UI.phoneNetCard.
'use strict';

(function () {
const P = window.TdPlugin('phone-internet');
P.places(['overview', 'android-overview']); // turned on or off: these light up

// Internet over USB (#277, ./tether.js): the phone on the cable uses this computer's internet.
// Shown only for a phone that can (an older TwinDesk there never says so). On the Connection page.
// UI.tetherCard() → {el, update(state)}.
UI.tetherCard = () => {
  const t = (text, vars) => window.I18n ? window.I18n.t(text, vars) : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);
  const STATES = {
    on: ['good', t('Connected')], starting: ['muted', t('Starting…')], ask: ['muted', t('Allow on the phone')],
    cable: ['muted', t('Waiting for the cable')], error: ['bad', t('Problem')], off: ['muted', t('Off')],
  };
  const pill = UI.el('span', { class: 'pill muted' });
  const sw = UI.switch((v) => P.call('tether', { a: 'set', on: v }), { label: t('Internet over USB') });
  const row = UI.row(t('Internet over USB'), '', [pill, sw], { literal: true });
  const card = UI.card(t('Internet over USB'), [row]);
  const mb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);

  function update(s) {
    const v = (P.state(s) || {}).tether; // the plugin off: none
    const c = s.phone && s.phone.connected;
    card.hidden = !c || !v || !v.can;
    if (card.hidden) return;
    sw.set(!!v.on);
    const [cls, label] = STATES[v.state] || STATES.off;
    pill.className = 'pill ' + cls;
    pill.textContent = label;
    pill.hidden = !v.on;
    row.setHint(!v.on ? t('The phone uses this computer’s internet through the USB cable, as a VPN there. Needs USB debugging. It comes back by itself when the phone is plugged in again.')
      : v.state === 'on' ? t('{down} down, {up} up through this computer', { down: mb(v.down), up: mb(v.up) })
        : v.state === 'cable' ? t('Plug the phone into this computer with USB debugging on.')
          : v.state === 'ask' ? t('Tap Allow in TwinDesk’s notification on the phone, then confirm Android’s VPN request.')
            : v.state === 'error' ? t(v.why || 'It stopped.')
              : t('Starting on the phone…'));
  }
  return { el: card, update };
};

// The phone's internet on this computer (#361, ./phonenet.js): its mobile data, Wi-Fi or VPN,
// on the same Wi-Fi or its hotspot. Shown only for a phone that can. Next to Internet over USB.
// UI.phoneNetCard() → {el, update(state)}.
UI.phoneNetCard = () => {
  const t = (text, vars) => window.I18n ? window.I18n.t(text, vars) : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);
  const STATES = { on: ['good', t('Connected')], starting: ['muted', t('Starting…')], error: ['bad', t('Problem')], off: ['muted', t('Off')] };
  const pill = UI.el('span', { class: 'pill muted' });
  const sw = UI.switch((v) => P.call('phonenet', { a: 'set', on: v }), { label: t('Use the phone’s internet') });
  const row = UI.row(t('Use the phone’s internet'), '', [pill, sw], { literal: true });
  const card = UI.card(t('Phone’s internet'), [row]);
  const mb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);

  function update(s) {
    const v = (P.state(s) || {}).phoneNet;
    const c = s.phone && s.phone.connected;
    card.hidden = !c || !v || !v.can;
    if (card.hidden) return;
    sw.set(!!v.on);
    const [cls, label] = STATES[v.state] || STATES.off;
    pill.className = 'pill ' + cls;
    pill.textContent = label;
    pill.hidden = !v.on;
    const vpn = v.vpn ? ' ' + t('The phone’s VPN is on: this computer reaches what it reaches.') : '';
    row.setHint(!v.on ? t('Web browsers and most apps here go through the phone’s mobile data, Wi-Fi or VPN, on the same Wi-Fi or its hotspot. Your proxy setting comes back when it stops.')
      : v.state === 'on' ? (v.manual ? t('Set this computer’s proxy to 127.0.0.1 port {port} (HTTP or SOCKS5) to use it.', { port: v.port }) + ' ' : '')
        + t('{down} down, {up} up through the phone', { down: mb(v.down), up: mb(v.up) }) + vpn
        : v.state === 'error' ? t(v.why || 'It stopped.')
          : t('Starting on the phone…'));
  }
  return { el: card, update };
};
})();
