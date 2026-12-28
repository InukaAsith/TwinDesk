// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/received.js names for what arrives: a link whose target is gone is taken (a received file
// neither replaces it nor is written where it points); names that clean up the same inside one
// received folder are numbered; a finished file never goes over something already there.
// Run: node shared/test/received-names.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const R = require('../received.js');

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-recvnames-')));
const outside = path.join(dir, 'outside.txt');

// A broken link is taken: the next name is used, and nothing is written through it.
fs.symlinkSync(outside, path.join(dir, 'a.txt'));
assert.strictEqual(fs.existsSync(path.join(dir, 'a.txt')), false, 'existsSync says free…');
assert.strictEqual(R.taken(path.join(dir, 'a.txt')), true, '…taken() does not');
const dest = R.uniquePath(dir, 'a.txt', new Set(), false);
assert.strictEqual(dest, path.join(dir, 'a 2.txt'));
const tmp = path.join(dir, 'x.part');
fs.writeFileSync(tmp, 'data');
R.placeFile(tmp, dest);
assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'data');
assert.strictEqual(fs.existsSync(outside), false, 'nothing written where the link pointed');

// placeFile refuses a taken name (the link itself).
fs.writeFileSync(tmp, 'again');
assert.throws(() => R.placeFile(tmp, path.join(dir, 'a.txt')), /already there/);
assert.ok(fs.lstatSync(path.join(dir, 'a.txt')).isSymbolicLink(), 'the link is left as it was');

// Inside one received folder: the same name twice gets a number; case counts only when folded.
const seen = new Set();
const sub = path.join(dir, 'Folder');
assert.strictEqual(R.batchPath(sub, ['in', 'a_.txt'], seen, false), path.join(sub, 'in', 'a_.txt'));
assert.strictEqual(R.batchPath(sub, ['in', 'a_.txt'], seen, false), path.join(sub, 'in', 'a_ 2.txt'));
assert.strictEqual(R.batchPath(sub, ['in', 'A_.txt'], seen, false), path.join(sub, 'in', 'A_.txt'));
const folded = new Set();
assert.strictEqual(R.batchPath(sub, ['b.txt'], folded, true), path.join(sub, 'b.txt'));
assert.strictEqual(R.batchPath(sub, ['B.txt'], folded, true), path.join(sub, 'B 2.txt'));

// Half-received files left from before: by when last written; TwinDesk's own suffixes only.
const sw = path.join(dir, 'sweep');
fs.mkdirSync(sw);
const old = Date.now() / 1000 - 2 * 86400;
for (const n of ['a.jpg.macshare-part', 'b.part', 'firefox.part', 'fresh.macshare-part', 'keep.txt']) fs.writeFileSync(path.join(sw, n), 'x');
for (const n of ['a.jpg.macshare-part', 'b.part', 'firefox.part', 'keep.txt']) fs.utimesSync(path.join(sw, n), old, old);
fs.mkdirSync(path.join(sw, 'dir.macshare-part'));
assert.strictEqual(R.sweepParts(sw), 1, 'in a folder of the person: only *.macshare-part');
assert.deepStrictEqual(fs.readdirSync(sw).sort(), ['b.part', 'dir.macshare-part', 'firefox.part', 'fresh.macshare-part', 'keep.txt']);
assert.strictEqual(R.sweepParts(sw, { plainPart: true }), 2, 'TwinDesk’s own incoming folder: *.part too');
assert.ok(fs.existsSync(path.join(sw, 'fresh.macshare-part')), 'written lately: being resumed');
assert.strictEqual(R.sweepParts(path.join(dir, 'nope')), 0);

// capName: a name capped in bytes, its extension kept, no character cut in half, and the cut
// leaves no trailing dot or space.
{
  const emoji = R.capName('\u{1F600}'.repeat(100) + '.png', 200);
  assert.ok(Buffer.byteLength(emoji) <= 200 && emoji.endsWith('.png'), emoji);
  assert.strictEqual([...emoji].join(''), emoji, 'no lone surrogate');
  assert.strictEqual(R.capName('a'.repeat(300) + '.jpeg', 200).length, 200);
  assert.strictEqual(R.capName('short.txt', 200), 'short.txt');
  assert.strictEqual(R.capName('Vol .2', 200), 'Vol .2', 'one that fits stays as it was');
  assert.ok(!/[. ]$/.test(R.capName('a'.repeat(199) + '. ' + 'b'.repeat(50), 200)), 'no trailing dot or space after the cut');
  assert.ok(Buffer.byteLength(R.capName('\u6f22'.repeat(100), 200)) <= 200, 'CJK capped in bytes too');
}

fs.rmSync(dir, { recursive: true, force: true });
console.log('received-names: ok');
