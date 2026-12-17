// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Dead keys composed for a phone (KeyLayout.press): ' then e is é, ' then c is ç (US International).
// Run with: node --test shared/test/keylayout-dead.test.js
'use strict';

const assert = require('assert');
const { test } = require('node:test');
const { KeyLayout } = require('../keylayout.js');

function layout() {
  const k = new KeyLayout(() => Promise.resolve({}));
  k.set(
    { KeyE: 'e', KeyC: 'c', KeyA: 'a', Quote: '\'', Backquote: '`' },
    { KeyE: 'E', KeyC: 'C', KeyA: 'A', Quote: '"', Backquote: '~' },
    {
      Quote: { KeyE: 'é', KeyC: 'ç', 'Shift+KeyE': 'É', Space: '\'' },
      'Shift+Quote': { KeyE: 'ë', KeyA: 'ä' },
    },
  );
  return k;
}

test('a dead key waits, the next key carries the text', () => {
  const k = layout();
  assert.deepStrictEqual(k.press('Quote'), { swallow: true });
  assert.deepStrictEqual(k.press('KeyE'), { text: 'é' });
  assert.deepStrictEqual(k.press('KeyE'), { text: 'e' }); // back to plain
  k.press('Quote');
  assert.deepStrictEqual(k.press('KeyC'), { text: 'ç' });
});

test('Shift between them and on the second key', () => {
  const k = layout();
  k.press('Quote');
  k.shift.add('ShiftLeft');
  assert.deepStrictEqual(k.press('KeyE'), { text: 'É' });
  k.shift.clear();
  k.shift.add('ShiftLeft');
  assert.deepStrictEqual(k.press('Quote'), { swallow: true }); // Shift+' is its own dead key (")
  k.shift.clear();
  assert.deepStrictEqual(k.press('KeyA'), { text: 'ä' });
  k.shift.clear();
  k.press('Quote');
  assert.deepStrictEqual(k.press('KeyA'), { text: '\'a' }); // no such combination: both, as macOS types them
});

test('space gives the accent itself, a modifier keeps it waiting, other keys end it', () => {
  const k = layout();
  k.press('Quote');
  assert.deepStrictEqual(k.press('Space'), { text: '\'' });
  k.press('Quote');
  assert.deepStrictEqual(k.press('ShiftLeft'), { text: '' });
  assert.deepStrictEqual(k.press('KeyE'), { text: 'é' });
  k.press('Quote');
  assert.deepStrictEqual(k.press('Enter'), { text: '' });
  assert.deepStrictEqual(k.press('KeyE'), { text: 'e' });
});

test('no dead keys: as before', () => {
  const k = new KeyLayout(() => Promise.resolve({}));
  k.set({ KeyE: 'e' }, { KeyE: 'E' });
  assert.deepStrictEqual(k.press('KeyE'), { text: 'e' });
});
