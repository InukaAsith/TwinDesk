// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Bluetooth setup guide (#768): the shared row beside the Bluetooth switches shows the steps and
// this computer's live radio state, on Mac, Windows and Linux alike.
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
    UI, I18n: { t: (s) => s }, navigator: { platform },
    localStorage: { getItem: () => null, setItem() {} },
    document: { querySelectorAll: () => [] }, window: {},
    setInterval: () => 0, setTimeout: () => 0,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui-home.js'), 'utf8'), ctx);
  return UI.bluetoothGuideRow();
}

for (const [platform, where] of [['MacIntel', 'System Settings'], ['Win32', 'Bluetooth & devices'], ['Linux x86_64', 'BlueZ']]) {
  const row = load(platform);
  assert.strictEqual(row.hint.textContent, '', platform + ': closed and no state yet');
  row.update({ net: { radio: 'off' } });
  assert.match(row.hint.textContent, /Bluetooth is off/, platform + ': off state shown');
  row.children[0].onclick(); // Show
  const text = row.hint.textContent;
  assert.ok(text.includes(where), platform + ': platform settings named');
  assert.match(text, /same 6-digit code/, platform + ': pairing code step');
  assert.match(text, /do not pair in the system Bluetooth settings/, platform + ': no system pairing');
  assert.match(text, /Connected over Bluetooth/, platform + ': success feedback');
  assert.match(text, /five failed pairings lock/, platform + ': failure guidance');
  row.update({ net: { radio: 'denied' } });
  assert.match(row.hint.textContent, /no Bluetooth permission/, platform + ': permission state');
  row.children[0].onclick(); // Hide
  assert.ok(!row.hint.textContent.includes('6-digit'), platform + ': steps hide again');
}
console.log('bluetooth-guide: ok');
