// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// vCard 3.0 (shared/vcard.js): fields, escaping, folding, UTF-8.
// Run with: node shared/test/vcard.js
'use strict';
const assert = require('assert');
const { card, fold, esc, birthday } = require('../vcard.js');

// What an importer reads: unfolded lines.
const unfold = (v) => v.replace(/\r\n /g, '').split('\r\n').filter(Boolean);

const full = {
  name: 'Dr. Ana María Peña, Jr.', n: { prefix: 'Dr.', given: 'Ana', middle: 'María', family: 'Peña', suffix: 'Jr.' }, nick: 'Anita',
  nums: [{ v: '+34 600 111 222', types: ['cell'] }, { v: '91 555', types: ['work', 'fax'] }, { v: '123', types: [], label: 'Beach; house' }],
  emails: [{ v: 'ana@example.com', types: ['home'] }],
  addrs: [{ v: 'x', types: ['work'], street: 'Calle Mayor 1\n2º B', city: 'Madrid', region: 'MD', zip: '28013', country: 'España', pobox: '7' }, { v: 'Somewhere, 5', types: [] }],
  org: { company: 'Peña, Sons; Co', dept: 'R&D', title: 'Boss' },
  bday: '1980-02-29', note: 'Likes: a\\b, c; d\r\nsecond line', urls: [{ v: 'https://example.com/a,b;c' }], photo: 'A'.repeat(400),
};
const text = card(full);
const lines = unfold(text);
assert.strictEqual(lines[0], 'BEGIN:VCARD');
assert.strictEqual(lines[1], 'VERSION:3.0');
assert.strictEqual(lines[lines.length - 1], 'END:VCARD');
const has = (l) => assert.ok(lines.includes(l), `${l}\n--\n${lines.join('\n')}`);
has('N:Peña;Ana;María;Dr.;Jr.');
has('FN:Dr. Ana María Peña\\, Jr.');
has('NICKNAME:Anita');
has('TEL;TYPE=CELL:+34 600 111 222');
has('TEL;TYPE=WORK,FAX:91 555');
has('item1.TEL:123');
has('item1.X-ABLabel:Beach\\; house');
has('EMAIL;TYPE=INTERNET,HOME:ana@example.com');
has('ADR;TYPE=WORK:7;;Calle Mayor 1\\n2º B;Madrid;MD;28013;España');
has('ADR:;;Somewhere\\, 5;;;;');
has('ORG:Peña\\, Sons\\; Co;R&D');
has('TITLE:Boss');
has('BDAY:1980-02-29');
has('NOTE:Likes: a\\\\b\\, c\\; d\\nsecond line');
has('URL:https://example.com/a,b;c');
has(`PHOTO;ENCODING=b;TYPE=JPEG:${'A'.repeat(400)}`);

// Every line 75 bytes at most, CRLF only, and no character cut in two.
for (const l of card({ name: 'Ж'.repeat(120), note: `${'👩‍👩‍👧 '.repeat(40)}é${'漢字'.repeat(60)}`, photo: 'B'.repeat(1001) }).split('\r\n')) {
  assert.ok(Buffer.byteLength(l) <= 75, `${Buffer.byteLength(l)}: ${l}`);
  assert.ok(!/[\r\n]/.test(l));
  assert.strictEqual(Buffer.from(l).toString(), l, 'whole characters');
}
assert.ok(unfold(card({ name: 'Ж'.repeat(120) })).includes(`FN:${'Ж'.repeat(120)}`), 'unfolds to what it was');
assert.strictEqual(fold('a'.repeat(75)), `${'a'.repeat(75)}\r\n`);
assert.strictEqual(fold('a'.repeat(76)), `${'a'.repeat(75)}\r\n a\r\n`);

// N and FN are always there.
assert.ok(unfold(card({})).includes('FN:Unknown'));
assert.ok(unfold(card({ name: 'Pizza' })).includes('N:;Pizza;;;'));
assert.ok(unfold(card({ nums: [{ v: '555' }] })).includes('FN:555'));
assert.ok(unfold(card({ org: { company: 'ACME' } })).includes('FN:ACME'));

// Birthdays: a date, one without a year; anything else is kept in the note.
assert.strictEqual(birthday('19900412'), '1990-04-12');
assert.strictEqual(birthday('1990-04-12T00:00:00.000Z'), '1990-04-12');
assert.strictEqual(birthday('--04-12'), '--04-12');
assert.ok(unfold(card({ name: 'x', bday: 'April 12' })).includes('NOTE:Birthday: April 12'));

// A date-shaped value that isn't a real day is no BDAY either; it is kept in the note, not lost.
for (const bad of ['1990-13-45', '1990-02-30', '2023-02-29', '1900-02-29', '1990-04-31', '1990-00-10', '1990-04-00', '0000-01-01', '--02-30', '--13-01']) {
  assert.strictEqual(birthday(bad), '', bad);
  const kept = unfold(card({ name: 'x', bday: bad }));
  assert.ok(!kept.some((l) => l.startsWith('BDAY:')), bad);
  assert.ok(kept.includes(`NOTE:Birthday: ${bad}`), bad);
}
assert.strictEqual(birthday('2000-02-29'), '2000-02-29', 'a leap year divisible by 400');
assert.strictEqual(birthday('--02-29'), '--02-29', 'a leap-day birthday without a year');

// Nothing in a field starts a line of its own, and odd input doesn't throw.
assert.ok(!unfold(card({ name: 'a\r\nEND:VCARD', urls: [{ v: 'http://x\nTEL:1' }], photo: 'x\r\nTEL:1' })).some((l, i, a) => (l === 'END:VCARD' && i !== a.length - 1) || l.startsWith('TEL')));
const injected = unfold(card({ name: 'x', urls: [{ v: 'https://example.com/a\r\nTEL:123' }, { v: 'https://example.com/b\nNOTE:hi' }] }));
assert.ok(injected.includes('URL:https://example.com/aTEL:123'));
assert.ok(injected.includes('URL:https://example.com/bNOTE:hi'));
assert.ok(!injected.some((l) => l.startsWith('TEL:') || l.startsWith('NOTE:')));
assert.strictEqual(esc(5), '');
card({ nums: [null, 5, {}], emails: 'x', addrs: [{}], org: 'x', n: 7, urls: [null] });
console.log('vcard ok');
