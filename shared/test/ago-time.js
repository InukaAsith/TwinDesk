// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
// Relative times ("2 min ago") round to the nearest unit, so the last half
// minute of an hour used to read "60 min ago" and the last half hour of a
// day "24 h ago" instead of moving up to the next unit (shared/ui/ui-focus.js
// already rounds this way).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const I18n = {
  locale: 'en',
  t: (text, vars) => text.replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m)),
};
const agoOf = (rel) => {
  const window = { MacShareProtocol: require('../protocol.js') };
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, rel), 'utf8'), { window, I18n });
  return window.UI.ago;
};

for (const rel of ['../../linux/ui-kit.js', '../../windows/ui-kit.js', '../../mac/control.js']) {
  const ago = agoOf(rel);
  const at = (seconds) => ago(Date.now() - seconds * 1000);
  assert.strictEqual(at(5), 'just now', rel);
  assert.strictEqual(at(30), '30 s ago', rel);
  assert.strictEqual(at(59 * 60), '59 min ago', rel);
  assert.strictEqual(at(59 * 60 + 30), '1 h ago', `${rel}: 59m30s rounds up to an hour, not 60 min`);
  assert.strictEqual(at(2 * 3600), '2 h ago', rel);
  assert.strictEqual(at(23 * 3600), '23 h ago', rel);
  assert.notStrictEqual(at(23 * 3600 + 1800), '24 h ago', `${rel}: 23h30m rounds up to the date, not 24 h`);
  assert.strictEqual(ago(0), 'never', rel);
}

// TwinDesk Web's copy of the same helper (web/app.js is a whole page, so its
// ago() is lifted out and run on its own).
const web = fs.readFileSync(path.resolve(__dirname, '../../web/app.js'), 'utf8');
const match = web.match(/const ago = \(t\) => \{[\s\S]*?\n  \};/);
assert.ok(match, 'web/app.js still has its ago()');
const webAgo = new Function(`${match[0]}; return ago;`)();
assert.strictEqual(webAgo(Date.now() - 59 * 60 * 1000), '59 min');
assert.notStrictEqual(webAgo(Date.now() - (59 * 60 + 30) * 1000), '60 min', 'web: 59m30s is not 60 min');

console.log('ago-time: relative times round up to the next unit instead of 60 min / 24 h');
