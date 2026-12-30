// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for shared/plugin-readme.js: a plugin README's lists keep their numbering.
// Run with: node shared/test/plugin-readme.js
'use strict';

const assert = require('assert');

class El {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.className = ''; }
  append(...kids) { this.children.push(...kids); }
}
global.window = {};
global.document = { createElement: (tag) => new El(tag) };
require('../plugin-readme.js');

// A numbered list that does not start at 1 keeps its start number.
const [list] = window.PluginReadme('3. three\n4. four');
assert.strictEqual(list.tagName, 'OL');
assert.strictEqual(list.start, 3);
assert.deepStrictEqual(list.children.map((li) => li.children), [['three'], ['four']]);

// One from 1, and a bulleted list, are as before.
const [one] = window.PluginReadme('1. one\n2. two');
assert.strictEqual(one.tagName, 'OL');
assert.strictEqual(one.start, 1);
const [bullets] = window.PluginReadme('- a\n- b');
assert.strictEqual(bullets.tagName, 'UL');
assert.strictEqual(bullets.start, undefined);

console.log('plugin-readme: ok');
