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
    // The browser's list in order: the first language with a catalog wins (an unsupported
    // first choice must not hide a supported second one); English stops the walk too.
    var tags = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || '']);
    lang = 'en';
    for (var i = 0; i < tags.length; i++) {
      var b = String(tags[i] || '').replace(/_/g, '-').toLowerCase();
      if (/^en(-|$)/.test(b)) break;
      lang = /^zh/.test(b) ? (/^zh-(?:hant|tw|hk|mo)(?:-|$)/.test(b) ? 'zh-TW' : 'zh-CN') : /^ru/.test(b) ? 'ru' : /^tr/.test(b) ? 'tr' : /^pt/.test(b) ? 'pt-BR' : /^de/.test(b) ? 'de' : /^es/.test(b) ? 'es' : /^(?:he|iw)/.test(b) ? 'he' : /^pl/.test(b) ? 'pl' : /^pa(?:-guru(?:-|$)|-(?![a-z]{4}(?:-|$))(?!pk(?:-|$))[a-z0-9]+(?:-|$)|$)/.test(b) ? 'pa' : /^it/.test(b) ? 'it' : /^uk/.test(b) ? 'uk' : /^si(-|$)/.test(b) ? 'si' : /^(?:id|in)(-|$)/.test(b) ? 'id' : /^fr(-|$)/.test(b) ? 'fr' : /^ar(-|$)/.test(b) ? 'ar' : /^fa(-|$)/.test(b) ? 'fa' : /^ko(-|$)/.test(b) ? 'ko' : 'en';
      if (lang !== 'en') break;
    }
  }
  if (KNOWN.indexOf(lang) < 0) return;
  document.write('<script src="/lang/' + lang + '.js"></' + 'script>');
})();
