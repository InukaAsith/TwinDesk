// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Login & UAC is in the sidebar with a computer or nothing connected, not with a phone, tablet or TV. Phone unlock's
// "Open Login & UAC" (shown only with a phone) still opens it, and doesn't land on the phone's Overview (#466). Loads shared/ui/ui-kinds.js and shared/ui/ui-fullkvm.js with a stand-in UI and checks which pages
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
  document: { querySelector: () => null, getElementById: () => null }, navigator: { userAgent: 'Windows' },
  localStorage: { getItem: () => null, setItem() {} },
});
ctx.window.UI = UI;
for (const f of ['ui-kinds.js', 'ui-fullkvm.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx);

// The device in session, connected (with nothing connected a device's pages go: ui-kinds.js bare).
const state = (kind) => ({ kind, client: kind === 'computer' ? { id: 'pc1' } : null, phone: kind === 'tv' ? { info: { caps: ['tv'] }, connected: { id: 'tv1' } } : kind === 'computer' ? {} : { connected: { id: kind + '1' } } });
const shown = (id, kind) => { const d = tabs.find((x) => x.id === id); assert.ok(d, id); return !(d.hidden && d.hidden(state(kind))); };

assert.ok(shown('fullkvm', 'computer'), 'Login & UAC with a computer');
assert.ok(!tabs.find((x) => x.id === 'fullkvm').hidden({ phone: {} }), 'Login & UAC with nothing connected');
for (const kind of ['android', 'ios', 'tv']) assert.ok(!shown('fullkvm', kind), `no Login & UAC with ${kind} in session`);
assert.ok(shown('biounlock', 'android') && shown('biounlock', 'ios'), 'Phone unlock with a phone');
assert.ok(!shown('biounlock', 'computer'), 'Phone unlock: phones only');
// Phone unlock's "Open Login & UAC": the hidden page is let through first.
UI.tabs = tabs;
UI.state = state('android');
UI.peek('fullkvm');
assert.strictEqual(UI.tourPeek, 'fullkvm');
const src = fs.readFileSync(path.join(__dirname, '..', 'ui-fullkvm.js'), 'utf8');
assert.match(src, /UI\.peek\('fullkvm'\); UI\.go\('fullkvm'\)/, 'the button opens Login & UAC');

// Exercise the Linux page with a mock service. Updating the existing mode must
// use the dedicated action, including same-version builds and legacy installs.
async function checkUpdate() {
  const rows = new Map();
  const controls = () => ({ el: { setAttribute() {} }, set() {}, disable() {} });
  const kit = {
    tab(def) { if (def.id === 'fullkvm') this.page = def; },
    row(label, hint, buttons) {
      const row = { label: {}, buttons, setHint(value) { this.hint = value; } };
      rows.set(label, row);
      return row;
    },
    el: () => ({}), card: () => ({}), note: controls, select: controls, switch: controls, pictures: controls,
    button: (label, onClick) => ({ textContent: label, onClick }),
  };
  let count = 0;
  const st = { mode: 'system', active: true, update: { installed: '3.3.5', current: '3.5.1', canUpdate: true } };
  const api = {
    state: async () => st,
    update: async () => {
      count++;
      st.update.installed = st.update.current;
      return st;
    },
  };
  const mock = { UI: kit, window: { tdFullKvm: api }, navigator: { userAgent: 'Linux' },
    document: { querySelector: () => null }, I18n: { t: (k, a) => a && a.version || k } };
  vm.runInNewContext(src, mock);
  kit.page.build({ append() {} });
  await new Promise(setImmediate);
  const row = rows.get('Version');
  const [button] = row.buttons;
  assert.strictEqual(row.hidden, false);
  assert.strictEqual(row.label.textContent, '3.3.5 → 3.5.1');
  assert.strictEqual(button.textContent, 'Update');
  const pending = button.onClick();
  assert.ok(button.disabled);
  await button.onClick();
  await pending;
  assert.strictEqual(count, 1);
  assert.strictEqual(row.label.textContent, '3.5.1');
  assert.strictEqual(button.textContent, 'Reinstall');
  assert.ok(!button.disabled);
  st.update = null;
  kit.page.build({ append() {} });
  await new Promise(setImmediate);
  assert.ok(rows.get('Version').hidden);
}
checkUpdate().then(() => console.log('ui-fullkvm-pages: ok')).catch((err) => { console.error(err); process.exitCode = 1; });
