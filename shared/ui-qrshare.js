// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Sharing › Send & receive › Share by QR code (Mac, Windows, Linux): one row that opens its window
// (shared/qrshare.html, shared/qrshare-host.js), where files, a folder or a text are picked and the code
// is shown. While something is shared, the row says so and Show code brings the window back.
//   const qr = UI.qrShareCard(api); body.append(qr.card);   // null where the app has no api.qrShare
'use strict';

UI.qrShareCard = (api) => {
  if (!api || !api.qrShare) return null;
  const t = (s, v) => (window.I18n ? I18n.t(s, v) : s.replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? String(v[k]) : m)));
  const IDLE = t('With a phone or computer that doesn’t have TwinDesk, on this network. Also in the right-click Send menu.');
  const btn = UI.button(t('Share…'), () => api.qrShare({ op: 'window' }).then(paint), 'small');
  const row = UI.row(t('Share by QR code'), IDLE, [btn], { literal: true });
  const card = UI.card('', [row]);
  let timer = null;
  function paint(v) {
    const on = !!(v && v.on);
    btn.textContent = on ? t('Show code') : t('Share…');
    const mins = on ? Math.max(0, Math.ceil((v.until - Date.now()) / 60000)) : 0;
    row.setHint(on ? t('Sharing now · ends in {n} min', { n: mins }) : IDLE);
    if (on && !timer) timer = setInterval(() => { if (!document.hidden) api.qrShare({ op: 'view' }).then(paint, () => {}); }, 5000);
    if (!on && timer) { clearInterval(timer); timer = null; }
  }
  api.qrShare({ op: 'view' }).then(paint, () => {});
  return { card, update() {} };
};
