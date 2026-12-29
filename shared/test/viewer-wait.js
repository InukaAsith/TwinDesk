// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Every screen window has the panel for no picture (shared/viewer-wait.js), its Close goes the way of the title
// bar's (never the page's own close, which would leave the other side sharing), and its rows on the Phone page
// aren't named as another page's round button is.
// Run with: node shared/test/viewer-wait.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');

const WINDOWS = { linux: [['monitor', 'monitor', ['screen']], ['appview', 'appview', ['peerapps']], ['phoneview', 'phoneview', ['phoneview']]] };
WINDOWS.windows = WINDOWS.linux;
WINDOWS.mac = [['pcview', 'pcview', ['pcview', 'pcapps']], ['phoneview', 'phoneview', ['phoneview']]];
for (const [os, list] of Object.entries(WINDOWS)) for (const [page, preload, mains] of list) {
  const html = read(`${os}/${page}.html`);
  assert.ok(html.indexOf('viewer-wait.js') > html.indexOf('player-i18n.js'), `${os}/${page}.html: after the languages`);
  assert.ok(/id="(overlay|status)"/.test(html), `${os}/${page}.html: its line`);
  assert.ok(read(`${os}/preload-${preload}.js`).includes("ipcRenderer.send('viewer-close')"), `${os}/preload-${preload}.js`);
  for (const m of mains) assert.ok(read(`${os}/${m}.js`).includes("require('../shared/viewer-close.js')"), `${os}/${m}.js`);
}
assert.ok(!/window\.close\(/.test(read('shared/viewer-wait.js')));
assert.ok(!/(^|[\s,])\.hub-more/m.test(read('shared/ui-device.css')), 'the round More button only: button.hub-more');
console.log('viewer wait: ok');
