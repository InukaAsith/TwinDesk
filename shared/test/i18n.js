// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const I18n = require('../i18n.js');
const { normalize, apply } = require('../../windows/settings.js');
const mesh = require('../../windows/mesh/settings.js');

assert.strictEqual(I18n.resolveLanguage('', 'zh-CN'), 'zh-CN');
assert.strictEqual(I18n.resolveLanguage('', 'zh_Hans_SG'), 'zh-CN');
assert.strictEqual(I18n.resolveLanguage('', 'zh-SG'), 'zh-CN');
for (const system of ['zh-TW', 'zh_HK', 'zh-MO', 'zh-Hant', 'zh-Hant-TW', 'zh-Hant-HK', 'zh-Hant-MO', 'zh-Hant-CN', 'ZH_hant_US']) {
  assert.strictEqual(I18n.resolveLanguage('', system), 'zh-TW', `${system} selects Traditional Chinese`);
}
for (const system of ['zh', 'zh-CN', 'zh-SG', 'zh-Hans', 'zh-Hans-TW', 'zh-Hans-HK']) {
  assert.strictEqual(I18n.resolveLanguage('', system), 'zh-CN', `${system} keeps Simplified Chinese`);
}
for (const system of ['zh-MY', 'zh-US', 'zh-AU', 'zh-Hans-CN-u-co-pinyin', 'zh-SG-u-foo']) {
  assert.strictEqual(I18n.resolveLanguage('', system), 'zh-CN', `${system} selects Simplified Chinese`);
}
assert.strictEqual(I18n.resolveLanguage('', 'zhx'), 'en', 'zhx is not Chinese');
assert.strictEqual(I18n.resolveLanguage('en', 'zh-TW'), 'en');
assert.strictEqual(I18n.resolveLanguage('zh-CN', 'zh-Hant-HK'), 'zh-CN');
assert.strictEqual(I18n.resolveLanguage('zh-TW', 'zh-CN'), 'zh-TW');
assert.strictEqual(I18n.resolveLanguage('../zh-TW', 'zh-Hant-TW'), 'zh-TW');
assert.strictEqual(I18n.resolveLanguage('', 'nl-NL'), 'en');
assert.strictEqual(I18n.resolveLanguage('en', 'zh-CN'), 'en');
assert.strictEqual(I18n.resolveLanguage('zh-CN', 'en-US'), 'zh-CN');
assert.strictEqual(I18n.resolveLanguage('../evil', 'en-US'), 'en');
assert.strictEqual(I18n.resolveLanguage(null, null), 'en');
for (const system of ['pt-BR', 'pt_BR', 'pt', 'pt-PT']) assert.strictEqual(I18n.resolveLanguage('', system), 'pt-BR', `${system} selects Brazilian Portuguese`);
assert.strictEqual(I18n.resolveLanguage('pt-BR', 'en-US'), 'pt-BR');
assert.strictEqual(I18n.resolveLanguage('', 'ptx'), 'en');
assert.strictEqual(I18n.savedLanguage('pt-br'), '', 'saved preferences are exact');
for (const system of ['he', 'he-IL', 'he_IL', 'iw', 'iw-IL']) assert.strictEqual(I18n.resolveLanguage('', system), 'he', `${system} selects Hebrew`);
assert.strictEqual(I18n.resolveLanguage('he', 'en-US'), 'he');
assert.strictEqual(I18n.isRtl('he'), true);
for (const system of ['pl', 'pl-PL', 'pl_PL']) assert.strictEqual(I18n.resolveLanguage('', system), 'pl', `${system} selects Polish`);
assert.strictEqual(I18n.resolveLanguage('pl', 'en-US'), 'pl');
assert.strictEqual(I18n.resolveLanguage('', 'plx'), 'en');
assert.strictEqual(I18n.isRtl('pl'), false);
assert.strictEqual(I18n.isRtl('en'), false);
assert.strictEqual(I18n.create('he').dir, 'rtl');
for (const system of ['pa', 'pa-IN', 'pa-CA', 'pa_Guru_IN', 'pa-Guru', 'pa-Guru-PK']) assert.strictEqual(I18n.resolveLanguage('', system), 'pa', `${system} selects Punjabi`);
// Pakistani Punjabi reads Shahmukhi, not the catalog's Gurmukhi: English unless Punjabi is picked.
for (const system of ['pa-PK', 'pa-Arab', 'pa-Arab-PK', 'pa_Arab_PK', 'pa-Deva', 'pa-Deva-IN', 'pa-Latn', 'pap', 'pap-PK']) assert.strictEqual(I18n.resolveLanguage('', system), 'en', `${system} stays English`);
assert.strictEqual(I18n.resolveLanguage('pa', 'pa-PK'), 'pa', 'picked Punjabi still applies');
assert.strictEqual(I18n.resolveLanguage('pa', 'en-US'), 'pa');
assert.strictEqual(I18n.create('pa').dir, 'ltr');
for (const system of ['it', 'it-IT', 'it-CH', 'it_IT']) assert.strictEqual(I18n.resolveLanguage('', system), 'it', `${system} selects Italian`);
assert.strictEqual(I18n.create('it').t('Export portals'), 'Esporta portali');
for (const system of ['uk', 'uk-UA', 'uk_UA']) assert.strictEqual(I18n.resolveLanguage('', system), 'uk', `${system} selects Ukrainian`);
for (const system of ['id', 'id-ID', 'id_ID', 'in', 'in-ID']) assert.strictEqual(I18n.resolveLanguage('', system), 'id', `${system} selects Indonesian`);
for (const system of ['fr', 'fr-FR', 'fr-CA', 'fr_BE']) assert.strictEqual(I18n.resolveLanguage('', system), 'fr', `${system} selects French`);
assert.strictEqual(I18n.resolveLanguage('', 'frp'), 'en', 'frp is not French');
assert.strictEqual(I18n.resolveLanguage('fr', 'en-US'), 'fr');
for (const system of ['ar', 'ar-EG', 'ar-SA', 'ar_AE', 'ar-Arab-MA']) assert.strictEqual(I18n.resolveLanguage('', system), 'ar', `${system} selects Arabic`);
assert.strictEqual(I18n.resolveLanguage('', 'arn'), 'en', 'arn is not Arabic');
assert.strictEqual(I18n.resolveLanguage('ar', 'en-US'), 'ar');
assert.strictEqual(I18n.isRtl('ar'), true);
assert.strictEqual(I18n.create('ar').dir, 'rtl');
for (const system of ['fa', 'fa-IR', 'fa_IR', 'fa-AF']) assert.strictEqual(I18n.resolveLanguage('', system), 'fa', `${system} selects Persian`);
assert.strictEqual(I18n.resolveLanguage('', 'fan'), 'en', 'fan is not Persian');
assert.strictEqual(I18n.resolveLanguage('fa', 'en-US'), 'fa');
assert.strictEqual(I18n.isRtl('fa'), true);
assert.strictEqual(I18n.create('fa').dir, 'rtl');
for (const system of ['ko', 'ko-KR', 'ko_KR', 'ko-KP']) assert.strictEqual(I18n.resolveLanguage('', system), 'ko', `${system} selects Korean`);
assert.strictEqual(I18n.resolveLanguage('', 'kok'), 'en', 'kok (Konkani) is not Korean');
assert.strictEqual(I18n.resolveLanguage('ko', 'en-US'), 'ko');
assert.strictEqual(I18n.isRtl('ko'), false);
assert.strictEqual(I18n.create('en').dir, 'ltr');

const catalogs = { en: { hello: 'Hello {name}', missing: 'English fallback', empty: 'English empty' }, 'zh-CN': { hello: '你好，{name}', empty: '' } };
const zh = I18n.create('zh-CN', catalogs);
assert.strictEqual(zh.t('hello', { name: '电脑 A' }), '你好，电脑 A');
assert.strictEqual(zh.t('missing'), 'English fallback');
assert.strictEqual(zh.t('empty'), 'English empty');
assert.strictEqual(zh.t('Untranslated text'), 'Untranslated text');
assert.strictEqual(zh.t('hello'), '你好，{name}');
assert.strictEqual(zh.t('hello', { name: '$& {name} <script>' }), '你好，$& {name} <script>');
assert.strictEqual(zh.t('{value}', { value: 0 }), '0');
assert.strictEqual(zh.t('{constructor}'), '{constructor}');
assert.strictEqual(zh.t('toString'), 'toString');
assert.strictEqual(I18n.create('en', catalogs).t('hello', { name: 'PC' }), 'Hello PC');
assert.strictEqual(I18n.create('unknown', catalogs).locale, 'en');

for (const settings of [normalize({}), mesh.normalize({})]) {
  assert.strictEqual(settings.ui.language, '', 'a new profile follows the system language');
}
for (const model of [{ normalize, apply }, mesh]) {
  for (const language of ['zh-CN', 'zh-TW']) {
    const settings = model.normalize({ ui: { language } });
    assert.strictEqual(settings.ui.language, language);
    model.apply(settings, 'ui', { tab: 'general' });
    assert.strictEqual(settings.ui.language, language, 'unrelated UI changes preserve the preference');
  }
  assert.strictEqual(model.normalize({ ui: { language: 'xx' } }).ui.language, '');
  assert.strictEqual(model.normalize({ ui: { language: { toString: () => 'zh-CN' } } }).ui.language, '');
}

const en = require('../lang/en.js');
assert.ok(Object.keys(en).length > 50, 'the first pages have real translations');
const placeholders = (s) => (s.match(/\{\w+\}/g) || []).sort();
for (const locale of I18n.LANGUAGES.filter((l) => l !== 'en')) {
  const catalog = require(`../lang/${locale}.js`);
  const extraKeys = Object.keys(catalog).filter((key) => !Object.hasOwn(en, key));
  // These catalogs also translate existing UI strings not yet listed in en.js.
  if (!['zh-TW', 'pt-BR', 'he', 'fr', 'ar', 'fa', 'ko'].includes(locale)) assert.deepStrictEqual(extraKeys, [], `${locale} has no extra keys`);
  for (const [key, text] of Object.entries(en)) {
    assert.ok(typeof catalog[key] === 'string' && catalog[key].trim(), `${locale} translation for ${key}`);
    assert.deepStrictEqual(placeholders(catalog[key]), placeholders(text), `${locale} placeholders for ${key}`);
  }
  for (const key of extraKeys) {
    assert.ok(typeof catalog[key] === 'string' && catalog[key].trim(), `${locale} translation for ${key}`);
    assert.deepStrictEqual(placeholders(catalog[key]), placeholders(key), `${locale} placeholders for ${key}`);
  }
}

const browser = vm.createContext({});
for (const name of [...I18n.LANGUAGES.map((l) => `lang/${l}.js`), 'i18n.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', name), 'utf8'), browser);
}
for (const locale of I18n.LANGUAGES.filter((l) => l !== 'en')) {
  assert.strictEqual(browser.TwinDeskI18n.create(locale).t('Settings'), I18n.create(locale).t('Settings'), `${locale} loads in a browser`);
  assert.notStrictEqual(I18n.create(locale).t('Settings'), 'Settings', `${locale} translates Settings`);
}
assert.strictEqual(I18n.create('pt-BR').t('Connected to {name}', { name: 'PC {me} $&' }), 'Conectado a PC {me} $&');
assert.strictEqual(I18n.create('zh-TW').t('Connected to {name}', { name: 'PC {me} $&' }), '已連線到 PC {me} $&');
const ptBR = I18n.create('pt-BR');
assert.strictEqual(ptBR.t('Signed in'), 'Com sessão iniciada');
assert.strictEqual(ptBR.t('Remote unlock'), 'Desbloqueio remoto');
assert.strictEqual(ptBR.t('{computer} can unlock this computer', { computer: 'PC' }), 'PC pode desbloquear este computador');

// A translated sentence may already contain literal braces supplied by a device or clipboard.
const kitWindow = { MacShareProtocol: require('../protocol.js') };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../windows/ui-kit.js'), 'utf8'), {
  window: kitWindow, I18n: I18n.create('zh-CN'),
  document: { createElement: () => ({ dataset: {}, append() {}, setAttribute() {}, classList: { add() {} } }) },
});
kitWindow.UI.state = { device: { name: 'Local' }, peer: { name: 'Peer', os: 'win' } };
const literal = kitWindow.UI.row('Work {me}', 'literal {name}', [], { literal: true });
assert.strictEqual(literal.label.textContent, 'Work {me}');
assert.strictEqual(literal.hint.textContent, 'literal {name}');
assert.strictEqual(literal.label.dataset.peer, undefined);
literal.setHint('C:\\{me}\\Downloads');
assert.strictEqual(literal.hint.textContent, 'C:\\{me}\\Downloads');
const note = kitWindow.UI.note('warn', 'Work {me}', { literal: true });
assert.strictEqual(note.textContent, 'Work {me}');
note.set('Problem with {name} $&');
assert.strictEqual(note.textContent, 'Problem with {name} $&');
assert.strictEqual(kitWindow.UI.monitorLabel('Built-in screen, 1920 × 1080 (main)'), '内置屏幕, 1920 × 1080（主屏幕）');
assert.strictEqual(kitWindow.UI.monitorLabel('Monitor 2, 2560 × 1440'), '显示器 2, 2560 × 1440');
assert.strictEqual(kitWindow.UI.monitorLabel('Dell $& {name}, 1920 × 1080 (main)'), 'Dell $& {name}, 1920 × 1080（主屏幕）');
console.log(`i18n: language selection, fallback, interpolation, settings and ${Object.keys(en).length} catalog entries passed`);
