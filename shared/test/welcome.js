// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The first start and the empty window (Mac, Windows, Linux; one-to-one and Multi-device): every main
// window loads Home, Explore, the intro and the setup after its pages; the tour starts the setup on a first
// start only; with nothing connected only the pages that work alone are in the sidebar.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

for (const h of ['mac/control.html', 'mac/mesh/control.html', 'windows/app.html', 'windows/mesh/app.html', 'linux/app.html', 'linux/mesh/app.html']) {
  const s = read(h);
  const at = (n) => s.indexOf(`<script src="../shared/ui/${n}"></script>`);
  for (const n of ['ui-homegrid.js', 'ui-home.js', 'ui-intro.js', 'ui-welcome.js', 'ui-explore.js']) assert.ok(at(n) > at('feature-art.js') && at('feature-art.js') > 0, `${h}: ${n} after the pages`);
  assert.ok(at('ui-explore.js') < at('ui-tour.js') || s.indexOf('ui-start.js') > at('ui-explore.js') || s.indexOf('app.js"') > at('ui-explore.js'), `${h}: before the shell`);
  assert.ok(fs.existsSync(path.join(ROOT, path.dirname(h).replace(/\/mesh$/, ''), 'assets', 'sidebar-icon@4x.png')), `${h}: the icon the intro shows`);
}
for (const f of ['mac/ui-start.js', 'windows/app.js', 'linux/app.js']) assert.match(read(f), /const home = \(s\) => \((?:UI\.ancsMode\(s\) \? 'ancs-home' : )?linked\(s\) \? 'overview' : views\.has\('home'\) \? 'home' : 'connection'\);/, `${f}: Home first`);
for (const f of ['mac/mesh/ui-start.js', 'windows/mesh/app.js', 'linux/mesh/app.js']) assert.match(read(f), /M\.sectionVisible\(id, kind\) && !\(UI\.state && views\.get\(id\)\.def\.hidden/, `${f}: no hidden page as a start`);

// The tour: the setup on a first start, never after an update; a restart half way goes on.
const tour = read('shared/ui/ui-tour.js');
assert.match(tour, /if \(setup && TwinWelcome\.resume\(\)\) return;/);
assert.match(tour, /if \(setup\) TwinWelcome\.start\(\); else start\(\);/);
assert.ok(!/mode: 'intro'/.test(tour), 'no intro after an update');
// TwinDesk 4's pages after an update: once for all of 4, and never again after a first start, which has them in the setup.
assert.match(tour, /\{ v: '4', pages: true \}/);
assert.match(tour, /if \(n && seen\.news !== version && !\(n\.pages && newsFor\(seen\.news\) === n\)\)/);
assert.match(tour, /if \(n\.pages\) \{ if \(window\.TwinWelcome\) TwinWelcome\.news\(\); return; \}/);

// The setup: the window's own calls, the real pairing code, no store names.
const w = read('shared/ui/ui-welcome.js');
assert.match(w, /UI\.api\.pairRespond \? UI\.api\.pairRespond\(yes === true\) : UI\.api\.respondPair\(yes === true\)/);
assert.match(w, /UI\.api\.qrPair\(\)/);
assert.ok(!/Google Play|F-Droid|App Store/.test(w), 'no store names');
const list = (re) => [...w.match(re)[1].matchAll(/'(\w+)'/g)].map((x) => x[1]);
const pages = w.match(/const PAGES = \{ ([^}]+) \}/)[1].split(', ');
for (const n of [...list(/const FOUR = \[([^\]]+)\]/), ...list(/const SETUP = \[([^\]]+)\]/)]) assert.ok(pages.includes(n), `a page for the step ${n}`);
// Their pictures are in every installer: small ones.
const pics = { 'flick-demo.webp': 280, 'plugin-notchie.webp': 8 };
for (const [f, kb] of Object.entries(pics)) assert.ok(w.includes(f) && fs.statSync(path.join(ROOT, 'shared', f)).size < kb * 1024, `${f} stays under ${kb} KB`);

// The intro stays light: no 3D, no filters, no blur.
const intro = read('shared/ui/ui-intro.js');
assert.ok(!/perspective|preserve-3d|filter:|backdrop-filter|blur\(/.test(intro), 'a flat, light intro');

// With nothing connected: Home, Connection, Explore and the pages that work alone (shared/ui/ui-kinds.js).
global.window = global;
global.localStorage = { getItem: () => null, setItem() {} };
const tabs = [];
global.UI = { tabs, tab: (d) => tabs.push(d), isPhone: (s) => !!(s && s.client && s.client.os === 'android'), isIphone: () => false };
require(path.join(ROOT, 'shared/ui/ui-kinds.js'));
for (const id of ['home', 'connection', 'explore', 'files', 'general', 'about', 'cursor', 'calls', 'share', 'audio']) UI.tab({ id, ...(id === 'calls' ? { for: ['android'] } : {}) });
const shown = (s) => tabs.filter((d) => !(d.hidden && d.hidden(s))).map((d) => d.id);
assert.deepStrictEqual(shown({}), ['home', 'connection', 'explore', 'files', 'general', 'about', 'audio']);
assert.deepStrictEqual(shown({ client: { os: 'mac' } }), ['home', 'connection', 'explore', 'files', 'general', 'about', 'cursor', 'share', 'audio']);
UI.preview = 'android';
assert.ok(shown({}).includes('calls') && shown({}).includes('cursor'), 'the preview shows the kind\'s pages');
assert.ok(!shown({ client: { os: 'mac' } }).includes('calls'), 'a connected computer ends the preview');

console.log('welcome: ok');
