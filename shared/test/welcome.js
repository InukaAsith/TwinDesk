// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The setup window (shared/welcome-host.js): every app installs it and lets its main window open it, the
// page loads only files that ship, its preload passes only the calls it needs, and the tour opens it.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

for (const [main, preload] of [['mac/main.js', 'mac/preload-control.js'], ['mac/mesh/main.js', 'mac/mesh/preload-control.js'],
  ['windows/main.js', 'windows/preload-app.js'], ['windows/mesh/main.js', 'windows/mesh/preload-app.js'],
  ['linux/main.js', 'linux/preload-app.js'], ['linux/mesh/main.js', 'linux/mesh/preload-app.js']]) {
  const m = read(main);
  assert.match(m, /welcome-host\.js'\)\.installWelcome\(\{ win: \(\) => \w+, icon: path\.join\(__dirname, '(\.\.\/)?assets\/sidebar-icon@4x\.png'\)/, `${main} installs the setup window`);
  const icon = m.match(/icon: path\.join\(__dirname, '([^']+)'\)/)[1];
  assert.ok(fs.existsSync(path.join(ROOT, path.dirname(main), icon)), `${main}: its icon ships`);
  assert.strictEqual(/multi: \(\) => true/.test(m), main.includes('/mesh/'), `${main}: Multi-device as it runs`);
  assert.match(read(preload), /welcome: call\('welcome'\)|api\.welcome = \(r\) => ipcRenderer\.invoke\('welcome', r\)/, `${preload} opens it`);
}

// The page: each script is a shared file (the installers copy shared/*.js), nothing inline (the CSP).
const html = read('shared/welcome.html');
for (const [, src] of html.matchAll(/<script src="([^"]+)"/g)) assert.ok(fs.existsSync(path.join(ROOT, 'shared', src)), `welcome.html: ${src}`);
assert.ok(!/<script>/.test(html), 'no inline script');
assert.ok(fs.existsSync(path.join(ROOT, 'shared', 'feature-art.css')) && fs.existsSync(path.join(ROOT, 'shared', 'lang', 'flags.woff2')));

// The preload: the state, the phone pairing code, and four of the main window's calls, no more.
const pre = read('shared/preload-welcome.js');
assert.match(pre, /const ACTS = \['setLanguage', 'setMulti', 'pairRespond', 'respondPair'\];/);
assert.ok(!/require\('(fs|child_process)'\)/.test(pre));

// The tour opens it on a first start (the setup) and after an update (the intro).
const tour = read('shared/ui-tour.js');
assert.match(tour, /api\.welcome\(\{ op: 'open', mode: 'setup' \}\)/);
assert.match(tour, /api\.welcome\(\{ op: 'open', mode: 'intro' \}\)/);

// Its words: no store names (the Android app is only on GitHub), and the page is plain about its features.
const page = read('shared/welcome-page.js');
assert.ok(!/Google Play|F-Droid|App Store/.test(page), 'no store names');
assert.match(page, /const DOWNLOAD = 'https:\/\/github\.com\/InukaAsith\/TwinDesk\/releases\/latest'/);

console.log('welcome: ok');
