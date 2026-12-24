// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// macOS's Universal Control moves the pointer to another Mac or iPad at the same screen edges as
// TwinDesk. Between two Macs whichever takes the pointer first wins, and when macOS does, TwinDesk sees
// no crossing. This only reads whether it's allowed on this Mac, for the note on the Mouse page:
// System Settings › Displays › Advanced › "Allow your pointer and keyboard to move between any nearby
// Mac or iPad". Nothing is changed here.
'use strict';

const fs = require('fs');
const { execFile } = require('child_process');

const APP = '/System/Library/CoreServices/UniversalControl.app'; // not there: a macOS without it

// `defaults export` of its settings → true: allowed, false: turned off, null: can't tell.
// Off is Disable = true; nothing is written while it has never been turned off (allowed, the default).
function parse(xml) {
  if (!/<plist[\s>]/.test(String(xml || ''))) return null;
  const m = /<key>Disable<\/key>\s*<(?:(true|false)\s*\/|integer>\s*(-?\d+)\s*<\/integer)>/.exec(xml);
  if (!m) return !xml.includes('<key>Disable</key>') ? true : null;
  return m[1] ? m[1] === 'false' : Number(m[2]) === 0;
}

// done(true | false | null), as parse.
function read(done, { platform = process.platform, exists = fs.existsSync, run = execFile } = {}) {
  if (platform !== 'darwin' || !exists(APP)) return void done(null);
  run('/usr/bin/defaults', ['-currentHost', 'export', 'com.apple.universalcontrol', '-'], { timeout: 3000 },
    (err, out) => done(err ? null : parse(out)));
}

module.exports = { parse, read };
