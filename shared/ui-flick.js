// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Sharing › Settings › Flick (file drags) (Mac, Windows, Linux; shared/flick.js): files over the screen edge, and the
// animation where they leave and come in. Last in its tab: the Flick plugin's own card comes right under it.
//   const f = UI.flickCard(api, dragRow); cards: [..., f.card]; f.update(s.files);
'use strict';

{
// The animations as they look, one beside the other (made from the Flick plugin's own; only drawn when they're on the screen).
const SHEET = document.currentScript.src.replace(/[^/]*$/, 'flick-styles.webp');
const photo = (n) => {
  const e = UI.el('span', { class: 'px', attrs: { 'aria-hidden': 'true' } });
  Object.assign(e.style, { backgroundImage: `url("${SHEET}")`, backgroundSize: '1000% 100%', backgroundPosition: `${(n / 9) * 100}% 0` });
  return e;
};

UI.flickCard = (api, dragRow) => {
  const t = (k, v) => I18n.t(k, v);
  let has = false; // the Flick plugin is on: its card, with its animations, is under this one
  try { has = JSON.parse(new URLSearchParams(location.search).get('plug') || '[]').some((p) => p.id === 'flick'); } catch (_) { /* none */ }
  const theirs = has ? [] : [['ufo', t('UFO')], ['rocket', t('Rocket')], ['hole', t('Black hole')], ['portal', t('Portal')], ['comet', t('Comet')], ['plane', t('Paper plane')], ['wave', t('Wave')], ['storm', t('Thunderstorm')], ['bubble', t('Water bubble')]];
  // One of the plugin's: what it takes, and the way there.
  const need = UI.row('', t('Install it from the plugin store, then pick your animation here.'), [UI.button(t('Open in plugin store'), () => UI.openPlugins('flick'), 'small primary')]);
  need.hidden = true;
  const anim = UI.pictures([{ value: 'glow', label: t('Bend and glow'), image: photo(0) }, { value: 'none', label: t('None'), pic: 'none' }, ...theirs.map(([value, label], n) => ({ value, label, image: photo(n + 1) }))], (v) => {
    const one = theirs.find((x) => x[0] === v);
    need.hidden = !one;
    if (one) { need.label.textContent = t('{name} needs the Flick plugin', { name: one[1] }); need.scrollIntoView({ block: 'nearest' }); } else api.setFiles({ flick: v });
  }, t('Animation'));
  const throwSw = UI.switch((v) => api.setFiles({ flickThrow: v }), { label: t('Flick without a shared cursor') });
  const throwRow = UI.row(t('Flick without a shared cursor'), t('Dragging a file, pull it away from the edge, then throw it at the edge and let go. It goes to Downloads there'), [throwSw]);
  const animRow = UI.row(t('Animation'), t('Where files leave this computer, and where they come in. For this computer only'), [anim.el]);
  const see = async (arriving) => { const why = await api.flickPreview(arriving); tryRow.setHint(why ? t(why) : t('At the side of the screen nearest to the pointer')); };
  const tryRow = UI.row(t('Preview'), t('At the side of the screen nearest to the pointer'), [UI.button(t('Sending'), () => see(false), 'small'), UI.button(t('Receiving'), () => see(true), 'small')]);
  const phone = UI.row(t('From your phone'), t('In TwinDesk on the phone, open Files, hold a photo and flick it off any side of the screen. It comes in on the opposite side here.'), []);
  const card = UI.card(t('Flick (file drags)'), [dragRow, throwRow, animRow, need, tryRow, phone], { cls: 'keep-on' });
  return {
    card,
    update: (f) => {
      throwSw.set(f.flickThrow === true);
      const on = f.flick !== 'none';
      anim.set(on ? 'glow' : 'none');
      tryRow.hidden = !on;
    },
  };
};
}
