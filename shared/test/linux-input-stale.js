// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// linux/system.js input access (#499): an update leaves Fix's setgid helper copy from another
// TwinDesk version (or an older Fix's, which any account could run) in
// /usr/local/libexec/twindesk. helperBin() then runs the bundled helper, which can't read
// /dev/input on Wayland, and the pointer silently stops crossing the edge.
//   - inputAccess().stale is set while such a copy exists
//   - inputMissing() flags 'input' even when /dev/uinput is still writable
//   - staleNote() is the Fix hint for the log, only on Wayland with a stale copy
// Run with: node shared/test/linux-input-stale.js
'use strict';

const assert = require('assert');
const fs = require('fs');

if (process.platform === 'win32') { // a Linux file: /dev/input, /usr/local/libexec/twindesk
  console.log('linux-input-stale: skipped on Windows');
  process.exit(0);
}

process.env.XDG_SESSION_TYPE = 'wayland';

// A copy from another version (or an older Fix's) in /usr/local/libexec/twindesk.
const STALE = '/usr/local/libexec/twindesk/macshare-linuxhelper';
const existsSync = fs.existsSync;
let staleCopy = true;
fs.existsSync = function (p) { return p === STALE ? staleCopy : existsSync(p); };

const system = require('../../linux/system.js');

assert.strictEqual(system.inputAccess().stale, true);
assert.strictEqual(system.inputMissing({ uinput: true, read: false, stale: true }), true);
assert.strictEqual(system.inputMissing({ uinput: true, read: true, stale: false }), false);
assert.strictEqual(system.inputMissing({ uinput: false }), true);
assert.ok(system.staleNote().includes('Fix'), system.staleNote());

staleCopy = false;
assert.strictEqual(system.staleNote(), '');

fs.existsSync = existsSync;
console.log('linux-input-stale: passed');
