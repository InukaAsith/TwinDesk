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
assert.strictEqual(I18n.resolveLanguage('en', 'zh-TW'), 'en');
assert.strictEqual(I18n.resolveLanguage('zh-CN', 'zh-Hant-HK'), 'zh-CN');
assert.strictEqual(I18n.resolveLanguage('zh-TW', 'zh-CN'), 'zh-TW');
assert.strictEqual(I18n.resolveLanguage('../zh-TW', 'zh-Hant-TW'), 'zh-TW');
assert.strictEqual(I18n.resolveLanguage('', 'fr-FR'), 'en');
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
assert.strictEqual(I18n.isRtl('en'), false);
assert.strictEqual(I18n.create('he').dir, 'rtl');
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
  // en.js lists every text: one another language translates but en.js lacks is English in all the others.
  assert.deepStrictEqual(extraKeys, [], `${locale} has no keys missing from en.js`);
  for (const [key, text] of Object.entries(en)) {
    assert.ok(typeof catalog[key] === 'string' && catalog[key].trim(), `${locale} translation for ${key}`);
    assert.deepStrictEqual(placeholders(catalog[key]), placeholders(text), `${locale} placeholders for ${key}`);
  }
  for (const key of extraKeys) {
    assert.ok(typeof catalog[key] === 'string' && catalog[key].trim(), `${locale} translation for ${key}`);
    assert.deepStrictEqual(placeholders(catalog[key]), placeholders(key), `${locale} placeholders for ${key}`);
  }
}

// Every text the desktop apps pass to t('…'), and every bundled plugin's name, description and capability, is in
// en.js (and so, by the loop above, in every language): a text in no catalog shows in English everywhere.
{
  const ROOT = path.join(__dirname, '../..');
  const skip = /(^|[\\/])(lang|test|node_modules|plugin-skills|vendor|dist|docker|installer)([\\/]|$)/;
  const files = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      if (skip.test(path.relative(ROOT, p))) continue;
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (/\.(js|html)$/.test(name)) files.push(p);
    }
  };
  for (const dir of ['shared', 'windows', 'linux', 'mac']) walk(path.join(ROOT, dir));
  const missing = [];
  for (const file of files) {
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/\bt\(\s*'((?:[^'\\\n]|\\.)*)'/g)) {
      const key = m[1].replace(/\\(.)/g, '$1');
      if (!Object.hasOwn(en, key)) missing.push(`${path.relative(ROOT, file)}: ${key}`);
    }
  }
  const plugins = path.join(ROOT, 'shared/plugins');
  for (const id of fs.readdirSync(plugins)) {
    const file = path.join(plugins, id, 'twindesk-plugin.json');
    if (!fs.existsSync(file)) continue;
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const field of ['name', 'description']) {
      if (manifest[field] && !Object.hasOwn(en, manifest[field])) missing.push(`${id}'s ${field}: ${manifest[field]}`);
    }
  }
  for (const [cap, info] of Object.entries(require('../plugin-model.js').CAPS)) {
    if (info.label && !Object.hasOwn(en, info.label)) missing.push(`capability ${cap}: ${info.label}`);
  }
  assert.deepStrictEqual(missing, [], 'every text the apps show is in en.js');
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
