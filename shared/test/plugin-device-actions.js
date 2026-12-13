// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins' buttons on a device's row in Overview (shared/ui-plugins.js, TdPluginActions), with stand-ins
// for the window's UI and I18n: which show (online, offline), busy, the row's line while busy, translation
// for bundled plugins and {vars} for every plugin, and what a press calls. Run: node shared/test/plugin-device-actions.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'ui-plugins.js'), 'utf8');
const from = src.indexOf("  // A plugin's own words");
const to = src.indexOf('  // One control per setting');
assert.ok(from > 0 && to > from, 'the words and device actions part of ui-plugins.js');

const calls = [];
const UI = { button: (label, fn, cls) => ({ label, fn, cls, disabled: false }) };
const lang = { Wake: 'Despertar', 'Waking…': 'Despertando…', 'Waking {name}…': 'Despertando {name}…' };
const t = (text, vars = {}) => (lang[text] || text).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
const window = {};
// eslint-disable-next-line no-new-func
new Function('UI', 't', 'call', 'window', src.slice(from, to))(UI, t, (a) => calls.push(a), window);
const acts = window.TdPluginActions;

const s = { plugins: { devices: {
  mac: [{ plugin: 'power', bundled: true, op: 'wake', args: { id: 'mac' }, when: 'offline', label: 'Wake', busy: false, hint: '' }],
  pc: [
    { plugin: 'power', bundled: true, op: 'wake', args: { id: 'pc' }, when: 'offline', label: 'Waking…', busy: true, hint: 'Waking {name}…', vars: { name: 'Gaming PC' } },
    { plugin: 'mine', bundled: false, op: 'ping', args: {}, when: 'any', label: 'Ping {name}', busy: false, hint: '', vars: { name: 'Gaming PC' } },
  ],
} } };

// Offline: Wake, translated; pressing it calls the plugin's op.
let r = acts(s, 'mac', false);
assert.deepStrictEqual(r.buttons.map((b) => [b.label, b.disabled, b.cls]), [['Despertar', false, 'small']]);
assert.strictEqual(r.hint, '');
r.buttons[0].fn();
assert.deepStrictEqual(calls, [{ do: 'call', id: 'power', op: 'wake', args: { id: 'mac' } }]);
assert.strictEqual(r.buttons[0].disabled, true, 'pressed: not again until the state comes back');
// Online: not shown.
assert.deepStrictEqual(acts(s, 'mac', true).buttons, []);
// Busy: shown, not pressable, and the row says what's happening; another plugin's text isn't translated
// but its {vars} are filled.
r = acts(s, 'pc', false);
assert.deepStrictEqual(r.buttons.map((b) => [b.label, b.disabled]), [['Despertando…', true], ['Ping Gaming PC', false]]);
assert.strictEqual(r.hint, 'Despertando Gaming PC…');
assert.deepStrictEqual(acts(s, 'pc', true).buttons.map((b) => b.label), ['Ping Gaming PC'], "'any': online too");
// Nothing for it, or no plugins at all.
assert.deepStrictEqual(acts(s, 'nobody', false), { buttons: [], hint: '' });
assert.deepStrictEqual(acts({}, 'mac', false), { buttons: [], hint: '' });
assert.strictEqual(acts.key({}), '{}');
console.log('plugin-device-actions: ok');
