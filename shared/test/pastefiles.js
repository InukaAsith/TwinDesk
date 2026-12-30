// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/pastefiles.js: a folder of its own for each paste into an app (Mac and Linux), as
// Windows' own paste folder already does. Two pastes in the same millisecond must not share
// one folder, or the second paste's files land on the first one's.
// Run with: node shared/test/pastefiles.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pasteDir } = require('../pastefiles.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pastefiles-test-'));
const wasTmp = process.env.TMPDIR;
const now = Date.now;
process.env.TMPDIR = tmp;
Date.now = () => 100000000; // both pastes in the same millisecond
try {
  const a = pasteDir();
  const b = pasteDir();
  assert.ok(a && b, 'both pastes get a folder');
  assert.notStrictEqual(a, b, 'same-millisecond pastes get separate folders');
  assert.ok(fs.statSync(a).isDirectory() && fs.statSync(b).isDirectory(), 'both folders are there');
} finally {
  Date.now = now;
  if (wasTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = wasTmp;
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log('pastefiles: ok');
