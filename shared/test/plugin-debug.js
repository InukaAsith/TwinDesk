// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Debug as a plugin (shared/plugins/debug): only the Debug page, as General › Modules' Debug was.
//   positive  it runs with nothing to hold; its page and General's Debug card are there while it runs
//   negative  turned off, the page and the card go; whether other devices may debug this one is not the plugin's
//             (nothing of meshdebug.js or the permission asks moves); the module's off keeps it off
//   manifest  it fits each system and lights up Debug and General (its card); no longer a module
// Run with: node shared/test/plugin-debug.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const M = require('../plugin-model.js');
const main = require('../plugins/debug/main.js');

const root = path.join(__dirname, '..', '..');
const dir = path.join(__dirname, '..', 'plugins', 'debug');
assert.strictEqual(main.activate({}), undefined, 'nothing to hold');
assert.deepStrictEqual(main.migrate({ modules: { off: ['debug'] } }), { $enabled: false });
assert.deepStrictEqual(main.migrate({ modules: { off: ['mirror'] } }), {});
assert.deepStrictEqual(main.migrate({}), {});
const r = M.manifest(JSON.parse(fs.readFileSync(path.join(dir, 'twindesk-plugin.json'), 'utf8')), { bundled: true });
assert.ok(r.ok, r.why);
for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
assert.deepStrictEqual(r.m.places, ['debug', 'general'], 'its page (opened from General, never in the sidebar) and General, where its card is');
assert.deepStrictEqual(r.m.needs, [], 'it asks for nothing of the app');
const Mods = require('../modules.js');
assert.ok(!Mods.LIST.some((x) => x.id === 'debug') && Mods.MOVED.includes('debug'), 'no longer a module');
assert.ok(Mods.scriptOn(['mirror'], '../shared/ui-debug.js'), 'its page script always loads');
assert.ok(/hidden: \(s\) => !!DebugPlugin\(\) && !DebugPlugin\(\)\.running\(s\)/.test(fs.readFileSync(path.join(root, 'shared', 'ui-debug.js'), 'utf8')), 'its tab goes while it’s off');
for (const sys of ['linux', 'windows', 'mac']) {
  assert.ok(/debugCard\.hidden = [^\n]*window\.TdPlugin\('debug'\)\.running\(s\)/.test(fs.readFileSync(path.join(root, sys, 'ui-general.js'), 'utf8')), `${sys}: General's Debug card goes with it`);
}
// The work stays the app's: nothing of it under the plugin.
assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['main.js', 'twindesk-plugin.json']);
console.log('plugin-debug: ok');
