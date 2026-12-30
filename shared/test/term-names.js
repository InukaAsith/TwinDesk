// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/term-names.js: terminal nicknames. A list that arrives from another computer with one
// alias twice keeps the first nickname and drops the later one, so ssh twindesk-<name> never
// points at two computers.
// Run with: node shared/test/term-names.js
'use strict';

const assert = require('assert');
const { cleanList } = require('../term-names.js');

assert.deepStrictEqual(cleanList({ aaa: 'Ryzen', bbb: 'ryzen' }), { aaa: 'Ryzen' }, 'same alias, first wins');
assert.deepStrictEqual(cleanList({ aaa: 'My PC', bbb: 'my-pc' }), { aaa: 'My PC' }, 'names that slug to one alias');
assert.deepStrictEqual(cleanList({ aaa: 'Ryzen', bbb: 'MacBook' }), { aaa: 'Ryzen', bbb: 'MacBook' }, 'different aliases stay');
assert.deepStrictEqual(cleanList({ aaa: 'Ryzen', bbb: 'Ryzen', ccc: 'Ryzen' }), { aaa: 'Ryzen' }, 'three of a kind');
assert.deepStrictEqual(cleanList(null), {});
assert.deepStrictEqual(cleanList({ 'bad id!': 'Ryzen', aaa: '' }), {}, 'bad ids and empty names still go');

console.log('term-names: passed');
