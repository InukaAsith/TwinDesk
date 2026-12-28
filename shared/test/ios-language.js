// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The iPhone picks its language by the whole first subtag, as Android (I18n.kt, Locale.language)
// and the desktop (shared/i18n.js) do: a language whose code merely starts with a catalog's code
// is not that language. Arpitan (frp) isn't French, Ingush (inh) isn't Indonesian and Zhuang
// (zha) isn't Chinese, so those phones stay English until a language is picked in General.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const swift = fs.readFileSync(path.join(__dirname, '../../ios/TwinDesk/Core/I18n.swift'), 'utf8');
const resolve = swift.slice(swift.indexOf('static func resolve'), swift.indexOf('private func use'));
assert.ok(resolve.length > 200, 'found resolve() in I18n.swift');
// No prefix matching on the language tag: "frp".hasPrefix("fr") was French, "inh" Indonesian.
assert.ok(!/\.hasPrefix\(/.test(resolve), 'resolve() matches the whole language subtag, not a prefix');
// The desktop rule these follow (shared/test/i18n.js pins the same cases there).
const I18n = require('../i18n.js');
for (const system of ['frp', 'frp-FR', 'inh', 'zha', 'arn', 'fan', 'pap', 'plx']) {
  assert.strictEqual(I18n.resolveLanguage('', system), 'en', `${system} stays English on the desktop`);
}
console.log('ios-language: the iPhone matches the whole language subtag, as Android and the desktop do');
