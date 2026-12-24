// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The mains hand Electron's modules on by name ({ data, shell, onChange }): each name handed on that way is
// one the file takes from require('electron') at its top. Without it, the start stops there with
// "ReferenceError: shell is not defined" (#645).
// Run with: node shared/test/electron-names.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const MAINS = ['linux', 'mac', 'windows'].flatMap((s) => [`${s}/main.js`, `${s}/mesh/main.js`]);
const NAMES = ['clipboard', 'dialog', 'globalShortcut', 'ipcMain', 'nativeImage', 'nativeTheme', 'Notification', 'powerMonitor', 'safeStorage', 'shell'];

function missing(src) {
  const own = new Set(); // what the file's top declares (a line that starts at the margin)
  for (const m of src.matchAll(/^(?:const|let|var) \{([^}]*)\} = /gm)) for (const n of m[1].split(',')) own.add(n.split(':').pop().trim());
  for (const m of src.matchAll(/^(?:const|let|var) (\w+)/gm)) own.add(m[1]);
  const code = src.split('\n').filter((l) => !/^\s*(\/\/|(const|let|var) \{)/.test(l)).join('\n');
  return NAMES.filter((n) => !own.has(n) && new RegExp(`\\(\\{[^\\n]*[{,] ${n}(,| \\})`).test(code));
}

assert.deepStrictEqual(missing("const { app } = require('electron');\nsetup({ data: 1, shell, on: 2 });"), ['shell'], 'a name nobody declared is found');
assert.deepStrictEqual(missing("const { app, shell } = require('electron');\nsetup({ data: 1, shell, on: 2 });"), [], 'a declared one is fine');

for (const f of MAINS) assert.deepStrictEqual(missing(fs.readFileSync(path.join(ROOT, f), 'utf8')), [], `${f} hands on names it never took from Electron`);
console.log('electron-names: ok');
