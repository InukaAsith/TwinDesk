// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A drag from a Linux computer can hold two names that differ only by case (or by how an
// accent is written): Docs/Readme.txt and Docs/README.txt. On this Mac's disk those are one
// file, so the second overwrote the first in the temp tree and only one arrived. The drag
// is refused up front instead, before anything is sent. A file item with no entry of its
// own in the list is refused the same way: its drop reported success with nothing written.
// Run with: node --test mac/test/dragin-case.test.js
'use strict';

const assert = require('assert');
const { test } = require('node:test');
const { EventEmitter } = require('events');
const { DragIn } = require('../dragin.js');

function drag(m) {
  const server = new EventEmitter();
  server.current = {};
  const sent = [];
  server.sendToClient = (x) => sent.push(x);
  const helper = new EventEmitter();
  const reqs = [];
  helper.request = (name) => { reqs.push(name); return Promise.resolve({}); };
  helper.send = () => {};
  const d = new DragIn({
    server, helper,
    getSettings: () => ({ files: { dragEdge: true, acceptDrops: true } }),
    remember: () => {},
  });
  d.isDriven = () => true;
  d._start({ drag: 'd1', ...m });
  const accepted = !!d.cur;
  const arrived = d.cur ? d.cur.items.map((x) => x.name) : [];
  if (d.cur) d._end('cancelled');
  return { accepted, sent, reqs, items: arrived };
}

test('two files in a folder differing only by case: refused', () => {
  const r = drag({
    items: [{ name: 'Docs', dir: true }],
    dirs: ['Docs'],
    list: [{ rel: 'Docs/Readme.txt', size: 3 }, { rel: 'Docs/README.txt', size: 5 }],
  });
  assert.strictEqual(r.accepted, false);
  assert.deepStrictEqual(r.reqs, []); // no drag session started
  assert.strictEqual(r.sent[0].result, 'failed');
});

test('two top items differing only by case: refused', () => {
  const r = drag({
    items: [{ name: 'Readme.txt' }, { name: 'README.txt' }],
    dirs: [],
    list: [{ rel: 'Readme.txt', size: 3 }, { rel: 'README.txt', size: 5 }],
  });
  assert.strictEqual(r.accepted, false);
});

test('a folder name written with the accent the other way: refused', () => {
  const nfc = 'Café'; // é as one code point
  const nfd = 'Café'; // e + combining accent
  const r = drag({
    items: [{ name: nfc, dir: true }, { name: nfd, dir: true }],
    dirs: [nfc, nfd],
    list: [{ rel: `${nfc}/a.txt`, size: 1 }, { rel: `${nfd}/b.txt`, size: 1 }],
  });
  assert.strictEqual(r.accepted, false);
});

test('an ordinary folder drag is still accepted', () => {
  const r = drag({
    items: [{ name: 'Docs', dir: true }],
    dirs: ['Docs', 'Docs/Sub'],
    list: [{ rel: 'Docs/Readme.txt', size: 3 }, { rel: 'Docs/Sub/notes.txt', size: 5 }],
  });
  assert.strictEqual(r.accepted, true);
  assert.deepStrictEqual(r.reqs, ['dragStart']);
});

test('a file item with an empty list: refused, no session', () => {
  const r = drag({
    items: [{ name: 'ghost.txt' }],
    dirs: [],
    list: [],
  });
  assert.strictEqual(r.accepted, false);
  assert.deepStrictEqual(r.reqs, []); // no drag session started
  assert.strictEqual(r.sent[0].result, 'failed');
});

test('a file item with only a nested list entry: refused, no session', () => {
  const r = drag({
    items: [{ name: 'ghost.txt' }],
    dirs: [],
    list: [{ rel: 'ghost.txt/inner.txt', size: 3 }],
  });
  assert.strictEqual(r.accepted, false);
  assert.deepStrictEqual(r.reqs, []);
  assert.strictEqual(r.sent[0].result, 'failed');
});

test('an empty folder beside an ordinary file is still accepted', () => {
  const r = drag({
    items: [{ name: 'Empty', dir: true }, { name: 'notes.txt' }],
    dirs: ['Empty'],
    list: [{ rel: 'notes.txt', size: 3 }],
  });
  assert.strictEqual(r.accepted, true);
  assert.deepStrictEqual(r.reqs, ['dragStart']);
});

test('a link among files (left out by the other computer): the rest arrives', () => {
  const r = drag({
    items: [{ name: 'link' }, { name: 'notes.txt' }],
    dirs: [],
    list: [{ rel: 'notes.txt', size: 3 }],
  });
  assert.strictEqual(r.accepted, true);
  assert.deepStrictEqual(r.items, ['notes.txt']);
});
