// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/layout-api.js and shared/layout.js setCells.
// Run with: node shared/test/layout-api.js
'use strict';

const assert = require('assert');
const L = require('../layout.js');
const LAPI = require('../layout-api.js');

const meId = 'me';
const a = 'aaa';
const b = 'bbb';
let layout = { rev: 1, by: meId, cells: { [meId]: { x: 0, y: 0 }, [a]: { x: 1, y: 0 } } };
const consent = {
  pairs: {},
  get(id, feature, dir) { return !!(this.pairs[id] && this.pairs[id][dir]); },
};
const layoutSync = {
  layout,
  view: () => L.view(layout, [meId, a]),
  setCells(map) {
    const r = L.setCells(this.view(), map, meId);
    if (!r.ok) return r;
    this.layout = layout = L.keepUnknown(r.layout, layout, [meId, a]);
    return { ok: true };
  },
};
const known = [meId, a];
let cursorLog = [];
const syncCursor = (id, on) => { cursorLog.push([id, on]); };

assert.deepStrictEqual(LAPI.cellsMapFromArray([{ id: a, x: 2, y: 0 }]), { [a]: { x: 2, y: 0 } });
assert.strictEqual(LAPI.cellsMapFromArray([{ id: a, x: 0, y: 0 }, { id: a, x: 1, y: 0 }]), null);

const before = LAPI.getLayoutResponse(layoutSync, consent);
assert.strictEqual(before.rev, 1);
assert.ok(before.cells.some((c) => c.id === a));

const bad = LAPI.postLayout({ cells: [{ id: 'unknown', x: 0, y: 0 }] }, { layoutSync, consent, syncCursor, knownIds: known, selfId: meId });
assert.strictEqual(bad.ok, false);
assert.strictEqual(bad.error, 'unknown device');

const badCell = LAPI.postLayout({ cells: [{ id: a, x: 1000, y: 0 }] }, { layoutSync, consent, syncCursor, knownIds: known, selfId: meId });
assert.strictEqual(badCell.ok, false);
assert.strictEqual(badCell.error, 'cell');

const ok = LAPI.postLayout({
  cells: [{ id: meId, x: 0, y: 0 }, { id: a, x: 1, y: 0 }],
  cursor: { [a]: false },
}, { layoutSync, consent, syncCursor, knownIds: known, selfId: meId });
assert.strictEqual(ok.ok, true);
assert.strictEqual(ok.body.rev, layoutSync.layout.rev);
assert.ok(ok.body.rev > before.rev, `rev ${ok.body.rev} vs before ${before.rev}`);
assert.deepStrictEqual(cursorLog, [[a, false]]);

console.log('layout-api: ok');