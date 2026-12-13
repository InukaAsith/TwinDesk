// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Activity as a plugin (shared/plugins/activity: window scripts only; the page itself is tested in timeline.js):
//   positive  it fits each system; its window scripts are the data part, then the page; running, the page shows and
//             says where it lights up; its main holds nothing
//   negative  not running, the page goes; the module switched off in General › Modules keeps it off; no longer a
//             module; no window of the app's loads its scripts itself
// Run with: node shared/test/plugin-activity.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const M = require('../plugin-model.js');
const main = require('../plugins/activity/main.js');

const ROOT = path.join(__dirname, '..', '..');
const DIR = path.join(__dirname, '..', 'plugins', 'activity');

// Its page, run with a stand-in UI and TdPlugin: the tab it registers, and where it lights up.
function page(running) {
  let tab = null;
  const places = [];
  const window = { TdPlugin: (id) => ({ places: (ids) => places.push([id, ...ids]), running: () => running, state: () => null }) };
  const UI = { tab: (d) => { tab = d; } };
  vm.runInNewContext(fs.readFileSync(path.join(DIR, 'timeline.js'), 'utf8') + '\n' + fs.readFileSync(path.join(DIR, 'ui.js'), 'utf8'),
    { UI, I18n: { t: (s) => s }, window, navigator: { platform: 'Linux' }, localStorage: { getItem: () => null, setItem() {} } });
  return { tab, places };
}

const r = M.manifest(JSON.parse(fs.readFileSync(path.join(DIR, 'twindesk-plugin.json'), 'utf8')), { bundled: true });
assert.ok(r.ok, r.why);
for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
assert.deepStrictEqual(r.m.ui, ['timeline.js', 'ui.js'], 'the data part first, then the page');
assert.deepStrictEqual(r.m.needs, [], 'it asks for nothing');

// Positive: running, the page shows, and lights up as Activity.
const on = page(true);
assert.strictEqual(on.tab.id, 'activity');
assert.strictEqual(on.tab.hidden({}), false);
assert.deepStrictEqual(on.places, [['activity', 'activity']]);
// Negative: not running, the page goes.
assert.strictEqual(page(false).tab.hidden({}), true);

// Its main holds nothing: activate does nothing and returns nothing.
assert.strictEqual(main.activate({}), undefined);

// General › Modules: one that was off stays off; no longer a module.
assert.deepStrictEqual(main.migrate({ modules: { off: ['activity'] } }), { $enabled: false });
assert.deepStrictEqual(main.migrate({ modules: { off: ['clipboard'] } }), {});
assert.deepStrictEqual(main.migrate(undefined), {});
const Mods = require('../modules.js');
assert.ok(!Mods.LIST.some((x) => x.id === 'activity'));
assert.ok(Mods.MOVED.includes('activity'));
for (const html of ['mac/control.html', 'mac/mesh/control.html', 'windows/app.html', 'windows/mesh/app.html', 'linux/app.html', 'linux/mesh/app.html']) {
  assert.ok(!fs.readFileSync(path.join(ROOT, html), 'utf8').includes('timeline.js'), `${html}: the plugin's window scripts load through shared/plugin-ui.js`);
}
console.log('plugin-activity: ok');
