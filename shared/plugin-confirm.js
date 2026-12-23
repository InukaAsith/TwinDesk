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
  $('who').textContent = t('{name}, a plugin, asks:', { name: a.name });
  $('title').textContent = a.title || t('Allow this?');
  $('body').textContent = a.body;
  $('body').hidden = !a.body;
  $('detail').textContent = a.detail;
  $('detail').hidden = !a.detail;
  $('deny').textContent = a.deny || t('Deny');
  $('once').textContent = a.allow || t('Allow once');
  $('always').textContent = t('Always allow');
  $('always').hidden = !a.always;
  for (const id of ['deny', 'once', 'always']) {
    $(id).onclick = (e) => { if (e.isTrusted) window.confirmer.answer(id); };
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); window.confirmer.answer('deny'); }
    if (e.key === 'Enter') { e.preventDefault(); if (document.activeElement === $('deny')) window.confirmer.answer('deny'); }
  }, true);
  $('deny').focus();
})();
