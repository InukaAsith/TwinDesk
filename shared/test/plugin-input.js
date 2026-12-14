// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The plugins' input (shared/plugin-input.js) on a fake helper: typing in pieces, line breaks as Enter, key
// names, and nothing while someone uses this computer's own mouse or keyboard. Run with: node shared/test/plugin-input.js
'use strict';
const assert = require('assert');
const { helperInput, codesOf } = require('../plugin-input.js');
(async () => {
  const sent = [];
  let idle = 5;
  const I = helperInput({ helper: () => ({ send: (c, a) => sent.push([c, a]) }), busy: () => '', idle: () => idle, platform: 'win32', log: () => {} });
  await I.type('Hello from nitro!\nLine 2');
  const typed = sent.filter((x) => x[0] === 'type').map((x) => x[1].text);
  assert.ok(typed.every((t) => Array.from(t).length === 1), 'one character at a time');
  assert.strictEqual(typed.join(''), 'Hello from nitro!Line 2');
  assert.ok(sent.some((x) => x[0] === 'inject' && x[1].ev.code === 'Enter'));
  // someone moved the mouse a moment ago, long after our last input
  await new Promise((r) => setTimeout(r, 1600));
  idle = 0;
  await assert.rejects(I.type('x'), /Someone is using this computer/);
  assert.match(I.can().why, /someone is using/);
  idle = 3;
  await I.type('x');
  assert.deepStrictEqual(codesOf('Ctrl+Shift+S'), ['ControlLeft', 'ShiftLeft', 'KeyS']);
  assert.deepStrictEqual(codesOf('alt+F4'), ['AltLeft', 'F4']);
  assert.strictEqual(codesOf('Ctrl+Banana'), null);
  console.log('plugin-input: ok');
})().catch((e) => { console.error(e); process.exit(1); });
