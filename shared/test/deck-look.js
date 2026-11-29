// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Deck's look, ready-made pages and files to share (#362, shared/deck-model.js).
// Run with: node shared/test/deck-look.js
'use strict';
const assert = require('assert');
const M = require('../deck-model.js');

// A layout without a look gets the Deck as it always looked; out-of-range values are brought in.
assert.deepStrictEqual(M.normalize(M.starter()).look, M.LOOK);
assert.deepStrictEqual(M.look({ style: 'neon', text: 9, gap: -3, radius: 99, bg: 'red' }), { style: 'solid', text: 1.5, gap: 0, radius: 28, bg: '' });
assert.strictEqual(M.look({ bg: '#AABBCC' }).bg, '#aabbcc');
for (const v of Object.values(M.LOOKS)) assert.deepStrictEqual(M.look(v), v);

// Every ready-made page keeps all its tiles, held either way, with fresh ids.
for (const n of M.TEMPLATES) {
  const a = M.template(n), b = M.template(n, 'portrait'), c = M.template(n);
  assert.strictEqual(a.tiles.length, b.tiles.length, n);
  assert.ok(a.tiles.length >= 12, n);
  assert.deepStrictEqual([a.cols, a.rows], [7, 4]);
  assert.deepStrictEqual([b.cols, b.rows], [4, 7]);
  assert.ok(a.tiles.every((t) => t.action.k !== 'none'), n);
  assert.notStrictEqual(a.tiles[0].id, c.tiles[0].id);
}

// A page as a file: no paths of this computer's; it comes back as a new page of the space.
const l = M.normalize(M.starter());
l.spaces[0].pages[0].tiles.push({ id: 'o', x: 3, y: 1, w: 1, h: 1, label: 'Notes', icon: '', color: '#2c2c2e', action: { k: 'open', path: '/home/me/secret.txt' } });
const L = M.normalize(l);
const f = JSON.parse(JSON.stringify(M.pageFile(L, 'deck', 'main')));
assert.ok(!JSON.stringify(f).includes('secret'));
const r = M.fromFile(f, L, 'deck');
assert.strictEqual(r.layout.spaces[0].pages.length, 3);
const added = r.layout.spaces[0].pages.find((p) => p.id === r.pageId);
assert.ok(added && added.tiles.length === L.spaces[0].pages[0].tiles.length);
const ids = new Set();
for (const s of r.layout.spaces) for (const p of s.pages || []) for (const t of p.tiles) { assert.ok(!ids.has(t.id), 'ids stay unique'); ids.add(t.id); }

// The whole Deck: its look comes with it, this computer's window space stays.
const d = M.deckFile({ ...L, look: M.LOOKS.glass });
assert.ok(d.layout.spaces.every((s) => s.kind === 'tiles'));
const back = M.fromFile(d, L);
assert.deepStrictEqual(back.layout.look, M.LOOKS.glass);
assert.ok(back.layout.spaces.some((s) => s.kind === 'windows'));
assert.throws(() => M.fromFile({ hello: 1 }, L), /Not a TwinDesk Deck file/);
console.log('deck-look: ok');
