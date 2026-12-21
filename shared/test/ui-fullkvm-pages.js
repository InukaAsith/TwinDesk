// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Login & UAC is this computer's own page, shown whatever device is in session (upstream #466): it went away
// while a phone was connected, and Phone unlock's "Open Login & UAC" (shown only with a phone) landed on the
// phone's Overview. Loads shared/ui-kinds.js and shared/ui-fullkvm.js with a stand-in UI and checks which pages
// each kind of session shows. Run: node shared/test/ui-fullkvm-pages.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const tabs = [];
const UI = { tab(def) { tabs.push(def); return def; }, isPhone: (s) => s.kind === 'android' || s.kind === 'ios' || s.kind === 'tv', isIphone: (s) => s.kind === 'ios' };
const ctx = vm.createContext({
  UI, I18n: { t: (x) => x }, console,
  window: { tdFullKvm: {}, TdPlugin: () => ({ running: () => true }) }, // the build with Full KVM, its plugins on
  document: { querySelector: () => null }, navigator: { userAgent: 'Windows' },
  localStorage: { getItem: () => null, setItem() {} },
});
ctx.window.UI = UI;
for (const f of ['ui-kinds.js', 'ui-fullkvm.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx);

// The device in session, connected (with nothing connected a device's pages go: ui-kinds.js bare).
const state = (kind) => ({ kind, client: kind === 'computer' ? { id: 'pc1' } : null, phone: kind === 'tv' ? { info: { caps: ['tv'] }, connected: { id: 'tv1' } } : kind === 'computer' ? {} : { connected: { id: kind + '1' } } });
const shown = (id, kind) => { const d = tabs.find((x) => x.id === id); assert.ok(d, id); return !(d.hidden && d.hidden(state(kind))); };

for (const kind of ['computer', 'android', 'ios', 'tv']) assert.ok(shown('fullkvm', kind), `Login & UAC with ${kind} in session`);
assert.ok(shown('biounlock', 'android') && shown('biounlock', 'ios'), 'Phone unlock with a phone');
assert.ok(!shown('biounlock', 'computer'), 'Phone unlock: phones only');
// Phone unlock's "Open Login & UAC" goes to a page that is there whenever Phone unlock is.
for (const kind of ['android', 'ios']) assert.ok(!shown('biounlock', kind) || shown('fullkvm', kind), `Open Login & UAC from Phone unlock (${kind})`);
const src = fs.readFileSync(path.join(__dirname, '..', 'ui-fullkvm.js'), 'utf8');
assert.match(src, /UI\.go\('fullkvm'\)/, 'the button opens Login & UAC');
console.log('ui-fullkvm-pages: ok');
