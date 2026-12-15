// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General › Modules (shared/modules.js): settings, pages, scripts, the tray, restart and restore.
// Run with: node shared/test/modules.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const M = require('../modules.js');
const tray = require('../traymenu.js');

assert.deepStrictEqual(M.normalize(undefined), { off: [], was: [] });
assert.deepStrictEqual(M.normalize({ off: ['terminal', 'nope', 'terminal', 'general'], was: 3 }), { off: ['terminal'], was: [] }, 'unknown, fixed and repeated ids dropped');
for (const id of M.FIXED) assert.strictEqual(M.ofPage(id), null, `${id} is never a module`);
assert.strictEqual(M.ofPage('pc-mac'), null, 'Share screen is a plugin');
assert.strictEqual(M.ofPage('mac-pc'), null, 'Receive screen is a plugin');
assert.strictEqual(M.ofPage('cursor'), 'cursor');
assert.strictEqual(M.ofPage('ios-mirror'), null, 'Phone screen is a plugin: its pages follow it');
assert.ok(M.pageOff(['cursor'], 'cursor'));
assert.ok(!M.pageOff(['cursor'], 'general'));
assert.ok(!M.pageOff(['airplay'], 'airplay'), 'AirPlay & SMB follows its plugins (TwinDesk Web with Files, the AirPlay receiver), not a module');
assert.ok(!M.pageOff(['web'], 'wd-overview'), 'TwinDesk Web is a plugin: its pages follow it, not a module');

// Scripts: a module's own is skipped, a shared one stays while any of its modules is on.
assert.ok(M.MOVED.includes('terminal') && !M.IDS.includes('terminal'), 'Terminal is a plugin everywhere');
for (const src of ['../shared/cursor-portals.js', 'ui-cursor-portals.js']) {
  assert.ok(!M.scriptOn(['cursor'], src), `${src} follows the cursor module`);
  assert.ok(M.scriptOn([], src), `${src} loads when the cursor module is enabled`);
}
assert.ok(M.scriptOn(['files'], '../shared/ui-drive.js'), 'Files is a plugin: its page scripts always load');
assert.ok(M.scriptOn(['debug'], '../shared/ui-debug.js'), 'Debug is a plugin: its page script always loads');
assert.ok(M.scriptOn(['cursor'], '../shared/mesh-intro.js'), 'Multi-device still needs it');
assert.ok(!M.scriptOn(['cursor', 'multi'], '../shared/mesh-intro.js'));
assert.ok(M.scriptOn(['mirror'], '../shared/ui-mirror.js'), 'Phone screen is a plugin: its page scripts always load');
assert.ok(M.MOVED.includes('papps') && !M.IDS.includes('papps'), 'Phone apps is a plugin');
assert.ok(M.scriptOn(['cursor'], '../shared/ui-web.js'), 'shared by core pages: always loaded');

// Off remembers whether its page was on; on again restores it after the restart.
let c = M.set({}, 'keyboard', false, true);
assert.deepStrictEqual(c, { off: ['keyboard'], was: ['keyboard'] });
assert.deepStrictEqual(M.view(c, []), { off: ['keyboard'], atStart: [], restart: true, restore: [] }, 'off: restart, nothing to restore yet');
assert.strictEqual(M.view(c, ['keyboard']).restart, false, 'restarted');
c = M.set(c, 'keyboard', true);
assert.deepStrictEqual(M.view(c, ['keyboard']).restore, [], 'switched back on, not yet restarted');
assert.deepStrictEqual(M.view(c, []).restore, ['keyboard'], 'after the restart: its page goes back on');
c = M.restored(c, 'keyboard');
assert.deepStrictEqual(c, { off: [], was: [] });
assert.deepStrictEqual(M.set({}, 'files', false, false).was, [], 'it was off: stays off');
assert.strictEqual(M.offQuery({ off: ['a', 'terminal', 'deck'] }), 'terminal,deck');

// Every module script named in SCRIPTS that a window lists goes through modload.js, and every module
// page script is listed somewhere.
// The Multi-device windows too, but for their own page (always there in them: the way back out).
for (const html of ['mac/control.html', 'windows/app.html', 'linux/app.html', 'mac/mesh/control.html', 'windows/mesh/app.html', 'linux/mesh/app.html']) {
  const s = fs.readFileSync(path.join(__dirname, '..', '..', html), 'utf8');
  for (const [, src] of s.matchAll(/<script src="([^"]+)"><\/script>/g)) {
    if (html.includes('/mesh/') && src === 'mesh/ui-multi.js') continue;
    assert.ok(!M.SCRIPTS[src.split('/').pop()], `${html}: ${src} is a module script, load it with modload.js`);
  }
  assert.ok(s.indexOf('shared/modules.js') < s.indexOf('modload.js'), `${html}: modules.js before the first module script`);
  assert.ok(s.indexOf('shared/ui-kinds.js') < s.indexOf('shared/modules.js'), `${html}: modules.js wraps ui-kinds' UI.tab`);
}

// The tray: menus of modules that are off aren't there.
const sw = () => ({ checked: false, set() {} });
const model = (off) => ({ off, connected: true, status: 'x', shared: sw(), keyboard: sw(), drive: { label: 'd', ...sw() }, popup: sw(), screen: [{ of: 'share', label: 's', ...sw() }, { sep: true }, { of: 'receive', label: 'r', ...sw() }],
  clipboard: sw(), sound: sw(), drag: sw(), shortcuts: { label: 'k', ...sw() }, found: [], byAddress() {}, lookAgain() {}, open() {}, quit() {} });
const labels = (tpl) => tpl.map((i) => i.label).filter(Boolean);
assert.deepStrictEqual(labels(tray.template(model([]))), ['x', 'Cursor Sharing', 'Mouse and Keyboard', 'Screen', 'Clipboard and Sound', 'Files', 'Connection', 'Open TwinDesk…', 'Quit TwinDesk']);
assert.deepStrictEqual(labels(tray.template(model(['cursor', 'keyboard', 'share', 'receive', 'files', 'clipboard', 'audio']))), ['x', 'Connection', 'Open TwinDesk…', 'Quit TwinDesk']);
const mk = tray.template(model(['cursor'])).find((i) => i.label === 'Mouse and Keyboard');
assert.deepStrictEqual(mk.submenu.map((i) => i.label), ['Share Keyboard']);
const sc = (off) => (tray.template(model(off)).find((i) => i.label === 'Screen') || { submenu: [] }).submenu.map((i) => i.label || '--');
assert.deepStrictEqual(sc([]), ['s', '--', 'r'], 'Screen: Share screen’s items and Receive screen’s');
assert.deepStrictEqual(sc(['share']), ['r'], 'Share screen off: its items go, and the separator');
assert.deepStrictEqual(sc(['receive']), ['s'], 'Receive screen off: its item goes');
const cs = tray.template(model(['audio'])).find((i) => i.label === 'Clipboard and Sound');
assert.deepStrictEqual(cs.submenu.map((i) => i.label), ['Share Clipboard']);

console.log('modules: ok');

// Modules that became plugins: kept as they were, so the plugin's migrate sees one that was off (and they're not listed).
assert.deepStrictEqual(M.normalize({ off: ['drop', 'rezume', 'iossign', 'gone'] }).off, ['drop', 'rezume', 'iossign']);
assert.ok(!M.LIST.some((m) => ['drop', 'rezume', 'iossign'].includes(m.id)));
console.log('modules: moved ones kept');
