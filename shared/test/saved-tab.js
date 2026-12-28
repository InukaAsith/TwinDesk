// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The page the window was left on is the page it reopens on: every sidebar page's own id (a kind's
// variant saves its family's id, shared/ui-kinds.js) survives settings on Mac, Windows and Linux,
// in both modes. A web device's pages save TwinDesk Web itself: which device was picked isn't kept.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
// Pages with no variant: Home and Explore (nothing connected), Drop, Phone unlock, Full KVM and
// the Mesh manager were missing from the saved-tab lists, so leaving on one reopened on Overview.
const PAGES = ['home', 'explore', 'drop', 'biounlock', 'fullkvm', 'meshmgr'];

for (const platform of ['windows', 'linux']) {
  const { normalize } = require(`../../${platform}/settings.js`);
  for (const tab of PAGES) assert.strictEqual(normalize({ ui: { tab } }).ui.tab, tab, `${platform} keeps ${tab}`);
  assert.strictEqual(normalize({ ui: { tab: 'nope' } }).ui.tab, 'overview', `${platform} still drops an unknown page`);
}
for (const file of ['mac/ipc.js', 'mac/mesh/ipc.js']) {
  const tabs = read(file).match(/const TABS = \[([^\]]+)\]/)[1];
  for (const tab of PAGES) assert.ok(tabs.includes(`'${tab}'`), `${file} keeps ${tab}`);
}
// The shells save the family's id, so an iPhone's Calls reopens on Calls (its own version again),
// not on the variant's id, which no list holds.
for (const file of ['windows/app.js', 'linux/app.js', 'mac/ui-start.js', 'windows/mesh/app.js', 'linux/mesh/app.js', 'mac/mesh/ui-start.js']) {
  assert.ok(read(file).includes("api.setTab(v.def.web ? 'web' : UI.baseOf(v.def))"), `${file} saves the page family`);
}
console.log('saved-tab: every sidebar page reopens where it was left, on each computer and in both modes');
