// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// English source messages are keys; untranslated pages and platforms keep their English text.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    // Only the language in use is read (each catalog is about 200 KB); English is the fallback.
    const cache = {};
    const FILES = { en: './lang/en.js', 'zh-CN': './lang/zh-CN.js', 'zh-TW': './lang/zh-TW.js', ru: './lang/ru.js', tr: './lang/tr.js', 'pt-BR': './lang/pt-BR.js', de: './lang/de.js', es: './lang/es.js', he: './lang/he.js', pl: './lang/pl.js', pa: './lang/pa.js', it: './lang/it.js', uk: './lang/uk.js', si: './lang/si.js', id: './lang/id.js', fr: './lang/fr.js', ar: './lang/ar.js', fa: './lang/fa.js', ko: './lang/ko.js' };
    module.exports = factory((locale) => cache[locale] || (FILES[locale] ? (cache[locale] = require(FILES[locale])) : null));
  } else {
    // A window loads English and the chosen language only (shared/lang/pick.js).
    root.TwinDeskI18n = factory((locale) => (root.TwinDeskLanguages || {})[locale] || null);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (load) {
  'use strict';
  const LANGUAGES = ['en', 'zh-CN', 'zh-TW', 'ru', 'tr', 'pt-BR', 'de', 'es', 'he', 'pl', 'pa', 'it', 'uk', 'si', 'id', 'fr', 'ar', 'fa', 'ko'];
  const RTL = new Set(['he', 'ar', 'fa']);
  const isRtl = (value) => RTL.has(value);
  const own = (obj, key) => obj && Object.prototype.hasOwnProperty.call(obj, key);
  const savedLanguage = (value) => LANGUAGES.includes(value) ? value : '';

  function resolveLanguage(preference, systemLanguage) {
    if (savedLanguage(preference)) return preference;
    const system = typeof systemLanguage === 'string' ? systemLanguage.replace(/_/g, '-').toLowerCase() : '';
    if (/^zh-(?:hant|tw|hk|mo)(?:-|$)/.test(system)) return 'zh-TW';
    // Every other Chinese locale (zh-MY, zh-US, zh-Hans-CN with an extension…) reads Simplified
    // better than English, as every Portuguese locale reads Brazilian below.
    if (/^zh(-|$)/.test(system)) return 'zh-CN';
    if (/^ru(-|$)/.test(system)) return 'ru';
    if (/^tr(-|$)/.test(system)) return 'tr';
    if (/^de(-|$)/.test(system)) return 'de';
    if (/^es(-|$)/.test(system)) return 'es';
    if (/^(?:he|iw)(-|$)/.test(system)) return 'he';
    if (/^pl(-|$)/.test(system)) return 'pl';
    // The Punjabi catalog is Gurmukhi: only pa with a Gurmukhi script, or no script outside Pakistan, picks it on its own; pa-Arab/pa-Deva/pa-PK stay English unless picked.
    if (/^pa(?:-guru(?:-|$)|-(?![a-z]{4}(?:-|$))(?!pk(?:-|$))[a-z0-9]+(?:-|$)|$)/.test(system)) return 'pa';
    if (/^it(-|$)/.test(system)) return 'it';
    if (/^uk(-|$)/.test(system)) return 'uk';
    if (/^si(-|$)/.test(system)) return 'si';
    if (/^(?:id|in)(-|$)/.test(system)) return 'id';
    if (/^fr(-|$)/.test(system)) return 'fr';
    if (/^ar(-|$)/.test(system)) return 'ar';
    if (/^fa(-|$)/.test(system)) return 'fa';
    if (/^ko(-|$)/.test(system)) return 'ko';
    // Every Portuguese locale (pt-BR, pt-PT, pt-AO…) reads Brazilian Portuguese better than English.
    if (/^pt(-|$)/.test(system)) return 'pt-BR';
    return 'en';
  }

  function create(language, catalogs) {
    const locale = savedLanguage(language) || 'en';
    const get = catalogs ? (l) => catalogs[l] : load;
    const messages = get(locale) || {};
    const english = get('en') || {};
    const textAt = (dict, key) => own(dict, key) && typeof dict[key] === 'string' && dict[key] ? dict[key] : '';
    return {
      locale,
      dir: isRtl(locale) ? 'rtl' : 'ltr',
      t(key, vars) {
        const text = textAt(messages, key) || textAt(english, key) || key;
        // A single pass preserves literal dollars, markup and braces in names or paths.
        return String(text).replace(/\{(\w+)\}/g, (match, name) => own(vars, name) ? String(vars[name]) : match);
      },
    };
  }

  return { LANGUAGES, savedLanguage, resolveLanguage, isRtl, create };
});
