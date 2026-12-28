// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// linux/desktopapps.js: the app list from the .desktop entries. An entry whose TryExec is
// gone (the app was removed, its .desktop left behind) is not listed, as in the app menu:
// a bare name is looked up in $PATH, an absolute path as it is, and the file must be
// executable. No TryExec: listed as before, whatever its Exec says.
// Run with: node shared/test/linux-desktopapps.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

if (process.platform === 'win32') { // a Linux file: its paths and $PATH lookup
  console.log('linux-desktopapps: skipped on Windows');
  process.exit(0);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-desktopapps-'));
const bin = path.join(dir, 'bin');
const apps = path.join(dir, 'share', 'applications');
fs.mkdirSync(bin, { recursive: true });
fs.mkdirSync(apps, { recursive: true });
fs.writeFileSync(path.join(bin, 'here-app'), '#!/bin/sh\n', { mode: 0o755 });
fs.writeFileSync(path.join(bin, 'not-runnable'), 'text\n', { mode: 0o644 });

const entry = (file, name, exec, tryExec) => fs.writeFileSync(path.join(apps, file),
  '[Desktop Entry]\nType=Application\nName=' + name + '\nExec=' + exec + '\n' + (tryExec ? 'TryExec=' + tryExec + '\n' : ''));
entry('here.desktop', 'Here App', 'here-app', 'here-app'); // in $PATH, executable
entry('gone.desktop', 'Gone App', 'gone-app-xyz', 'gone-app-xyz'); // removed, entry left behind
entry('abs-here.desktop', 'Abs Here', path.join(bin, 'here-app'), path.join(bin, 'here-app'));
entry('abs-gone.desktop', 'Abs Gone', '/no/such/bin', '/no/such/bin');
entry('not-runnable.desktop', 'Not Runnable', 'not-runnable', 'not-runnable'); // there, not executable
entry('no-tryexec.desktop', 'No TryExec', 'gone-app-xyz'); // no TryExec: listed as before

process.env.XDG_DATA_HOME = path.join(dir, 'share');
process.env.XDG_DATA_DIRS = path.join(dir, 'share');
process.env.PATH = bin + ':/usr/bin:/bin';

// desktopapps.js asks electron for icons; stub it so it loads under plain node.
const load = Module._load;
Module._load = function (id, ...args) {
  return id === 'electron' ? { BrowserWindow: class {}, nativeImage: {} } : load.call(this, id, ...args);
};
const desktopApps = require('../../linux/desktopapps.js');
Module._load = load;

const names = desktopApps.list().map((a) => a.name);
for (const name of ['Here App', 'Abs Here', 'No TryExec']) assert.ok(names.includes(name), name + ' listed: ' + names);
for (const name of ['Gone App', 'Abs Gone', 'Not Runnable']) assert.ok(!names.includes(name), name + ' not listed: ' + names);

// Installed since the last list: it counts on the next one.
fs.writeFileSync(path.join(bin, 'gone-app-xyz'), '#!/bin/sh\n', { mode: 0o755 });
assert.ok(desktopApps.list().some((a) => a.name === 'Gone App'), 'newly installed app listed');

console.log('linux-desktopapps: passed');
