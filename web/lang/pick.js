// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web's language, before web/app.js runs: the one chosen in General (kept in this browser),
// else the browser's own (including Simplified and Traditional Chinese), as
// the apps decide. Only that catalog is written in; English needs none.
(function () {
  'use strict';
  var KNOWN = ['zh-CN', 'zh-TW', 'ru', 'tr', 'pt-BR', 'de', 'es', 'he', 'pl', 'pa', 'it', 'uk', 'si', 'id', 'fr', 'ar', 'fa', 'ko'];
  var lang = '';
  try { lang = localStorage.getItem('twindesk.web.lang') || ''; } catch (_) {}
  if (lang !== 'en' && KNOWN.indexOf(lang) < 0) {
    var b = String((navigator.languages && navigator.languages[0]) || navigator.language || '').replace(/_/g, '-').toLowerCase();
    lang = /^zh/.test(b) ? (/^zh-(?:hant|tw|hk|mo)(?:-|$)/.test(b) ? 'zh-TW' : 'zh-CN') : /^ru/.test(b) ? 'ru' : /^tr/.test(b) ? 'tr' : /^pt/.test(b) ? 'pt-BR' : /^de/.test(b) ? 'de' : /^es/.test(b) ? 'es' : /^(?:he|iw)/.test(b) ? 'he' : /^pl/.test(b) ? 'pl' : /^pa(?:-guru(?:-|$)|-(?![a-z]{4}(?:-|$))(?!pk(?:-|$))[a-z0-9]+(?:-|$)|$)/.test(b) ? 'pa' : /^it/.test(b) ? 'it' : /^uk/.test(b) ? 'uk' : /^si(-|$)/.test(b) ? 'si' : /^(?:id|in)(-|$)/.test(b) ? 'id' : /^fr(-|$)/.test(b) ? 'fr' : /^ar(-|$)/.test(b) ? 'ar' : /^fa(-|$)/.test(b) ? 'fa' : /^ko(-|$)/.test(b) ? 'ko' : 'en';
  }
  if (KNOWN.indexOf(lang) < 0) return;
  document.write('<script src="/lang/' + lang + '.js"></' + 'script>');
})();
