// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The device bar (shared/ui-devbar.js): every window loads it, its devices move to the top of the page as chips.
//   positive  each of the six windows loads its style and script, the script before the window's own (which then
//             finds its device lists in the bar); the Multi-device windows open their fold (every device shows, the
//             bar scrolls); This computer, ‹ › and Ctrl+1…9 are there; its labels are in every language
//   negative  the sidebar shows no device list once the bar is there; nothing in it scrolls the page itself
//             (no scrollIntoView); the arrows keep their place while it overflows (no shift as it scrolls)
// The scrolling itself was checked in the real window (the DevTools protocol): the arrows, the wheel, Ctrl+N and
// the selected device kept in sight. Run with: node shared/test/ui-devbar.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

const WINDOWS = [
  ['linux/app.html', 'app.js'], ['linux/mesh/app.html', 'mesh/app.js'], ['windows/app.html', 'app.js'],
  ['windows/mesh/app.html', 'mesh/app.js'], ['mac/control.html', 'ui-start.js'], ['mac/mesh/control.html', 'mesh/ui-start.js'],
];
for (const [f, start] of WINDOWS) {
  const html = read(f);
  assert.ok(html.includes('<link rel="stylesheet" href="../shared/ui-devbar.css">'), `${f}: its style`);
  const bar = html.indexOf('<script src="../shared/ui-devbar.js"></script>');
  const own = html.indexOf(`<script src="${start}"></script>`);
  assert.ok(bar > 0 && own > bar, `${f}: the bar before the window's own script`);
  assert.ok(html.indexOf('ui-kit.js') < bar, `${f}: after the kit (its icons)`);
  for (const id of ['phones', 'content']) assert.ok(html.includes(`id="${id}"`), `${f}: #${id}, which the bar takes`);
}
for (const f of ['linux/mesh/app.js', 'windows/mesh/app.js', 'mac/mesh/ui-start.js']) {
  assert.ok(/foldOpen = \(typeof document !== 'undefined' && !!document\.getElementById\('devbar'\)\) \|\|/.test(read(f)), `${f}: every device shows in the bar`);
}

const js = read('shared/ui-devbar.js');
const css = read('shared/ui-devbar.css');
for (const id of ['phones', 'pcs', 'webdevs']) assert.ok(js.includes(`'${id}'`), `the bar takes #${id}`);
assert.ok(/role: 'toolbar', 'aria-label': t\('Devices'\)/.test(js), 'a toolbar, named');
assert.ok(js.includes("t('This computer')") && js.includes("UI.go('general')"), 'This computer: General');
assert.ok(js.includes("t('Scroll left')") && js.includes("t('Scroll right')"), 'the arrows, named');
assert.ok(/\/\^\[1-9\]\$\/\.test\(e\.key\)/.test(js) && js.includes('[self, ...chips()]'), 'Ctrl+1: This computer, Ctrl+2…9: the devices');
assert.ok(!/scrollIntoView/.test(js), 'only the strip scrolls, never the page');
assert.ok(js.includes("if (document.getElementById('content')) mount();"), 'mounted before the window’s own script runs');
assert.ok(/\.has-devbar #sidebar #phones, \.has-devbar #sidebar #pcs, \.has-devbar #sidebar #webdevs \{ display: none; \}/.test(css), 'no device list left in the sidebar');
assert.ok(/#devbar \.devbar-arrow\.off \{ visibility: hidden; \}/.test(css), 'the arrows keep their place while it overflows');
assert.ok(/position: sticky; top: 0;/.test(css), 'the bar stays at the top as the page scrolls');
for (const lang of ['en', 'es', 'de', 'pt-BR', 'ru', 'tr', 'he', 'zh-CN']) {
  const cat = require(`../lang/${lang}.js`);
  for (const k of ['This computer', 'Devices', 'Scroll left', 'Scroll right']) assert.ok(typeof cat[k] === 'string' && cat[k], `${lang}: ${k}`);
}
console.log('ui-devbar: ok');
