// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The question a plugin asks (ctx.confirm, docs/plugins.md). Deny has the focus, Escape and closing the window deny,
// and Enter never allows: whoever is typing when it comes up can't say yes by accident.
'use strict';

(async function () {
  const q = new URLSearchParams(location.search);
  const i18n = TwinDeskI18n.create(q.get('language') || 'en');
  const t = i18n.t;
  document.documentElement.lang = i18n.locale;
  document.documentElement.dir = i18n.dir;
  if (/^#[0-9a-f]{6}$/i.test(q.get('accent') || '')) document.documentElement.style.setProperty('--accent', q.get('accent'));
  const $ = (id) => document.getElementById(id);
  const a = await window.confirmer.ask();
  if (!a) return;
  // A capability that has to be allowed: TwinDesk's own words, with the plugin's reason told apart.
  if (a.cap === 'screen') {
    a.title = t('See this computer’s screen?');
    a.body = [t('It gets a picture of what is on the screen now.'), a.all ? t('The picture shows all your displays.') : '', a.why ? t('Its reason: {text}', { text: a.why }) : ''].filter(Boolean).join('\n');
  } else if (a.cap === 'input') {
    a.title = t('Use this computer’s mouse and keyboard?');
    a.body = [t('It can move the pointer, click and type in your apps, as if it were you.'), a.why ? t('Its reason: {text}', { text: a.why }) : ''].filter(Boolean).join('\n');
  }
  $('who').textContent = t('{name}, a plugin, asks:', { name: a.name });
  $('title').textContent = a.title || t('Allow this?');
  $('body').textContent = a.body;
  $('body').hidden = !a.body;
  $('detail').textContent = a.detail || '';
  $('detail').hidden = !a.detail;
  $('deny').textContent = a.deny || t('Deny');
  $('once').textContent = a.allow || t('Allow once');
  $('always').textContent = t('Always allow');
  $('always').hidden = !a.always;
  $('hour').textContent = t('For an hour');
  $('hour').hidden = !a.hour;
  for (const id of ['deny', 'once', 'hour', 'always']) {
    $(id).onclick = (e) => { if (e.isTrusted) window.confirmer.answer(id); };
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); window.confirmer.answer('deny'); }
    if (e.key === 'Enter') { e.preventDefault(); if (document.activeElement === $('deny')) window.confirmer.answer('deny'); }
  }, true);
  $('deny').focus();
})();
