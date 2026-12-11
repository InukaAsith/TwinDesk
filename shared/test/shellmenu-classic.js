// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// windows/shellmenu.js: with Windows 11's old full menu on, the sparse package is taken away
// and {classic:true} is written to the mark file — but only when the removal actually worked.
// A failed removal (the script prints {error}) must leave the mark alone, so the next start
// tries again instead of believing the package is gone while the duplicate entry stays (#457).
// Run with: node shared/test/shellmenu-classic.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');

const ROOT = path.resolve(__dirname, '../..');
const WIN = path.join(ROOT, 'windows');
const FILE = path.join(WIN, 'shellmenu.js');
const CODE = fs.readFileSync(FILE, 'utf8');

function loadShellMenu({ classic, scriptOut, mark }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-shellmenu-'));
  const markFile = path.join(tmp, 'shellmenu.json');
  if (mark !== undefined) fs.writeFileSync(markFile, JSON.stringify(mark));
  const calls = [];
  const execCalls = [];
  const fakeProcess = { platform: 'win32', arch: 'x64', argv: ['electron', 'app'], execPath: 'C:\\TwinDesk\\TwinDesk.exe' };
  const fakeFs = {
    ...fs,
    existsSync: (p) => String(p).endsWith('twindesk-shell-x64.msix') || String(p).endsWith('twindesk-shell-x64.dll') || fs.existsSync(p),
  };
  const local = createRequire(FILE);
  const fakeRequire = (name) => {
    if (name === 'electron') return { app: { isPackaged: false } };
    if (name === 'child_process') return {
      execFile: (file, args, opts, cb) => {
        execCalls.push(args);
        if (typeof opts === 'function') { cb = opts; }
        if (args[0] === 'query') return cb(classic ? null : new Error('not found')); // the old menu's key
        return cb(null); // reg add/delete: the labels and values
      },
    };
    if (name === 'fs') return fakeFs;
    if (name === 'os') return { release: () => '10.0.22621' };
    if (name === 'path') return path;
    if (name === './storepkg') return { launcher: () => 'C:\\TwinDesk\\TwinDesk.exe', STORE: false };
    if (name === './portable') return { ON: false };
    if (name === './ps') return {
      script: (scriptName, args) => { calls.push({ scriptName, args }); return Promise.resolve(scriptOut); },
    };
    return local(name);
  };
  const mod = { exports: {} };
  vm.runInNewContext(CODE, {
    require: fakeRequire, module: mod, exports: mod.exports, console,
    process: fakeProcess, __dirname: WIN, __filename: FILE,
  }, { filename: FILE });
  const menu = new mod.exports.ShellMenu({ t: (s) => s, markFile });
  assert.strictEqual(menu.on, true, 'the test rig is Windows 11 with the shell package present');
  return { menu, markFile, calls, execCalls, tmp };
}

function readMark(markFile) {
  try { return JSON.parse(fs.readFileSync(markFile, 'utf8')); } catch { return undefined; }
}

async function waitFor(fn, label) {
  const until = Date.now() + 1000;
  for (;;) {
    const v = fn();
    if (v !== undefined) return v;
    if (Date.now() > until) throw new Error('timed out waiting for ' + label);
    await new Promise((r) => setTimeout(r, 10));
  }
}

(async () => {
  // 1. Old menu on, removal works: the package is taken away and the mark says so.
  {
    const s = loadShellMenu({ classic: true, scriptOut: '{"ok":true}', mark: {} });
    s.menu.start();
    await waitFor(() => (s.calls.length ? true : undefined), 'the removal call');
    const mark = await waitFor(() => readMark(s.markFile), 'the mark file');
    assert.strictEqual(s.calls.length, 1, 'one registration call');
    assert.strictEqual(s.calls[0].scriptName, 'calls-register');
    assert.strictEqual(s.calls[0].args.Remove, true, 'the call removes the package');
    assert.strictEqual(s.calls[0].args.Name, 'TwinDesk.Shell');
    assert.deepStrictEqual(mark, { classic: true }, 'removal worked, so the mark says taken away');
  }

  // 2. Old menu on, removal fails: no mark, so the next start tries again (#457).
  {
    const s = loadShellMenu({ classic: true, scriptOut: '{"error":"the package is in use"}', mark: {} });
    s.menu.start();
    await waitFor(() => (s.calls.length ? true : undefined), 'the removal call');
    await new Promise((r) => setTimeout(r, 50)); // let the .then run
    assert.strictEqual(s.calls.length, 1, 'one registration call');
    assert.deepStrictEqual(readMark(s.markFile), {}, 'a failed removal writes no mark');
  }

  // 3. Already taken away: the script is not called again.
  {
    const s = loadShellMenu({ classic: true, scriptOut: '{"ok":true}', mark: { classic: true } });
    s.menu.start();
    await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(s.calls.length, 0, 'taken away already, nothing to remove');
    assert.deepStrictEqual(readMark(s.markFile), { classic: true }, 'the mark is untouched');
  }

  // 4. Old menu off: the package is (re-)registered as before, mark with version and place.
  {
    const s = loadShellMenu({ classic: false, scriptOut: '{"ok":true}', mark: {} });
    s.menu.start();
    await waitFor(() => (s.calls.length ? true : undefined), 'the registration call');
    const mark = await waitFor(() => readMark(s.markFile), 'the mark file');
    assert.strictEqual(s.calls[0].args.Remove, undefined, 'no removal without the old menu');
    assert.strictEqual(mark.version, '1.0.0.0');
    assert.strictEqual(mark.root, ROOT, 'the mark notes where the package points');
    assert.strictEqual(mark.arch, 'x64');
  }

  console.log('shellmenu classic-menu removal: ok, failed removal leaves no mark, already-removed skips, register path unchanged');
})();
