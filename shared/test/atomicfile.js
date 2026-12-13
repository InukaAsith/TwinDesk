// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/atomicfile.js: a file is replaced whole; a write that fails leaves the old one and no temp file.
// Run: node shared/test/atomicfile.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const AtomicFile = require('../atomicfile.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-atomic-'));
const file = path.join(dir, 'state.json');
AtomicFile.write(file, '{"a":1}');
AtomicFile.write(file, '{"a":2}', { mode: 0o600 });
assert.strictEqual(fs.readFileSync(file, 'utf8'), '{"a":2}');
if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
// A write that can't finish (data of the wrong type): the old file stays, nothing left beside it.
assert.throws(() => AtomicFile.write(file, 12345));
assert.strictEqual(fs.readFileSync(file, 'utf8'), '{"a":2}');
assert.deepStrictEqual(fs.readdirSync(dir), ['state.json']);
fs.rmSync(dir, { recursive: true, force: true });
console.log('atomicfile: ok');
