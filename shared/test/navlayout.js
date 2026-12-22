// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The sidebar's arrangement (shared/navlayout.js).
// Run with: node shared/test/navlayout.js
'use strict';
const assert = require('assert');
const L = require('../navlayout.js');

const g = (id, items, o = {}) => ({ k: 'group', id, name: 'Work', icon: 'folder', view: 'grid', items, ...o });

// ---- items: well-formed whatever they come from
assert.deepStrictEqual(L.cleanItems(['|', 'a', '|', '||', 'b', '|']), ['a', '||', 'b'], 'spaces only between, a separator wins');
assert.deepStrictEqual(L.cleanItems(['a', g('x-1', ['a', 'b']), 'b']), ['a', g('x-1', ['b'])], 'each page once');
assert.deepStrictEqual(L.cleanItems([g('evil"]', ['a']), 7, null, { k: 'group' }, '<b>', 'ok']), ['ok']);
assert.deepStrictEqual(L.cleanItems([{ k: 'zz', id: 'x-1', name: ' {name}\n ', icon: 'nope', view: 'no', items: 'no' }]), [g('x-1', [], { name: 'name' })]);
assert.deepStrictEqual(L.flat(['a', '|', g('x-1', ['b', 'c'])]), ['a', 'x-1', 'b', 'c']);
assert.ok(L.cleanItems([g(L.newId(), ['a'])]).length === 1, 'new ids are good ids');

// ---- every page placed; a new one after the page it follows, also when that one is in a group
const ids = ['overview', 'connection', 'cursor', 'keyboard', 'files'];
assert.deepStrictEqual(L.place([], ids), ids);
assert.deepStrictEqual(L.place(['files', '|', g('x-1', ['cursor', 'gone']), 'gone', '||', 'connection'], ids),
  ['overview', 'files', '|', g('x-1', ['cursor']), 'keyboard', '||', 'connection']);
assert.deepStrictEqual(L.place(['files', '|', 'gone'], ['files']), ['files'], 'no space left at the end');
console.log('navlayout: all passed');
