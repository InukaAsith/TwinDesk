// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Bluetooth setup guide (#768): the shared row beside the Bluetooth switches shows the steps
// and hides them again.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function load(platform) {
  const el = (tag, opts = {}, kids = []) => ({
    tag, className: opts.class || '', textContent: opts.text || '', style: {}, attrs: opts.attrs || {},
    children: kids, hidden: false,
    setAttribute(k, v) { this.attrs[k] = v; },
    querySelector() { return null; },
  });
  const UI = {
    el, tabs: [], state: {},
    button: (label, fn) => { const b = el('button', { text: label }); b.onclick = fn; return b; },
    row: (label, hint, controls) => {
      const r = el('div', { class: 'row' }, controls);
      r.hint = el('span', { class: 'hint', text: hint });
      r.setHint = (t) => { r.hint.textContent = t; r.hint.hidden = !t; };
      return r;
    },
    switch: () => el('button'), pictures: () => ({ el: el('div'), set() {} }),
    api: {}, anyConnected: () => false, tab: () => {}, go: () => {}, baseOf: (d) => d.id,
  };
  const ctx = vm.createContext({
    UI, I18n: { t: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]) }, navigator: { platform },
    localStorage: { getItem: () => null, setItem() {} },
    document: { querySelectorAll: () => [] }, window: {},
    setInterval: () => 0, setTimeout: () => 0,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui-home.js'), 'utf8'), ctx);
  return UI.bluetoothGuideRow();
}

for (const platform of ['MacIntel', 'Win32', 'Linux x86_64']) {
  const row = load(platform), closed = row.hint.textContent;
  assert.ok(!closed.includes('\n'));
  row.children[0].onclick(); // Show
  const text = row.hint.textContent;
  assert.strictEqual(text.split('\n').length, 6);
  assert.match(text, /“Bluetooth with phones” or “Bluetooth with computers”/);
  assert.match(text, /under “Nearby devices”/);
  assert.match(text, /same 6-digit code/);
  assert.strictEqual(row.children[0].attrs['aria-expanded'], 'true');
  row.children[0].onclick(); // Hide
  assert.strictEqual(row.hint.textContent, closed);
}
console.log('bluetooth-guide: ok');
