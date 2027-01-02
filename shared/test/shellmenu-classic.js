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

function loadShellMenu({ classic, scriptOut, mark, items, regFail }) {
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
        if (regFail && regFail()) return cb(new Error('reg failed'));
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
  const shown = []; // onClassic: whether the classic entry is the one to show
  const menu = new mod.exports.ShellMenu({ t: (s) => s, markFile, items, onClassic: (on) => shown.push(on) });
  assert.strictEqual(menu.on, true, 'the test rig is Windows 11 with the shell package present');
  return { menu, markFile, calls, execCalls, tmp, shown };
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
    assert.deepStrictEqual(s.shown, [false], 'the package is there: the classic entry goes, or Show more options has two');
  }

  // 5. The package can't be added: the classic entry is the one.
  {
    const s = loadShellMenu({ classic: false, scriptOut: '{"error":"0x80073CF0"}', mark: {} });
    await s.menu.start();
    assert.deepStrictEqual(s.shown, [true], 'no package: the classic entry shows');
  }

  // 6. The old full menu: the classic entry, also while the package is being taken away.
  {
    const s = loadShellMenu({ classic: true, scriptOut: '{"ok":true}', mark: {} });
    await s.menu.start();
    assert.deepStrictEqual(s.shown, [true]);
  }

  // 7. General › Right-click menu: what is switched off isn't written for the DLL.
  {
    const MenuItems = require('../menuitems.js');
    let m = MenuItems.clean();
    const s = loadShellMenu({ classic: false, scriptOut: '{"ok":true}', mark: {}, items: () => m });
    const last = (name) => s.execCalls.filter((a) => a[0] !== 'query' && a[a.indexOf('/v') + 1] === name).pop();
    const data = (name) => { const a = last(name); return a[0] === 'delete' ? null : a[a.indexOf('/d') + 1]; };
    s.menu.labels();
    s.menu.devices([{ id: 'mac1', name: 'Mac' }, { id: 'ph1', name: 'Pixel' }]);
    assert.strictEqual(data('Items'), 'import capture share');
    assert.strictEqual(data('Devices'), 'mac1\tMac\\0ph1\tPixel\\0qr\tShare by QR code');
    m = MenuItems.clean({ send: false, import: false });
    s.menu.apply();
    assert.strictEqual(data('Items'), 'capture share');
    assert.strictEqual(data('Devices'), 'qr\tShare by QR code');
    m = MenuItems.clean({ on: false });
    s.menu.apply();
    assert.strictEqual(data('Items'), '', 'off: nothing (the DLL hides TwinDesk)');
    assert.strictEqual(data('Devices'), null, 'off: no devices');
    assert.deepStrictEqual(MenuItems.names({ share: 'no', bogus: false }), MenuItems.ITEMS, 'only false switches an entry off');
  }

  // 8. The classic menu's keys (windows/explorer.js): only what is on, and all gone with it off.
  {
    const FILE2 = path.join(WIN, 'explorer.js');
    const regs = [];
    const local = createRequire(FILE2);
    const mod = { exports: {} };
    vm.runInNewContext(fs.readFileSync(FILE2, 'utf8'), {
      module: mod, exports: mod.exports, console, Buffer,
      process: { platform: 'win32', env: {}, pid: 1, argv: ['x'], execPath: 'C:\\TwinDesk\\TwinDesk.exe' },
      require: (n) => (n === 'electron' ? { app: { isPackaged: true } }
        : n === 'child_process' ? { execFile: (_f, a, _o, cb) => { regs.push(fs.readFileSync(a[1], 'utf16le')); cb(null); } }
          : n === './storepkg' ? { launcher: () => 'C:\\TwinDesk\\TwinDesk.exe' } : local(n)),
    }, { filename: FILE2 });
    let m = {};
    const e = new mod.exports.Explorer({ on() {}, items: () => m });
    const keys = (r) => r.split('\r\n').filter((l) => l.startsWith('[')).map((l) => l.replace(/HKEY_CURRENT_USER\\Software\\Classes\\/, ''));
    e.install(); await e.writing;
    assert.ok(keys(regs[0]).includes('[Directory\\shell\\TwinDesk\\shell\\2import\\command]'));
    m = { import: false, send: false };
    e.apply(); await e.writing;
    assert.ok(keys(regs[1]).includes('[-Directory\\shell\\TwinDesk]') && !regs[1].includes('2import'), 'the old keys go first');
    assert.ok(!keys(regs[1]).includes('[*\\shell\\TwinDesk]'), 'nothing left for files: no empty TwinDesk');
    e.install(false); await e.writing;
    assert.deepStrictEqual(keys(regs[2]), ['[-*\\shell\\TwinDesk]', '[-Directory\\shell\\TwinDesk]', '[-Directory\\Background\\shell\\TwinDesk]']);
    e.apply(); await e.writing;
    assert.strictEqual(regs.length, 3, 'a switch writes nothing while Windows 11’s menu has it');
  }

  // 9. A reg write that fails is not remembered as written: the next sync (devices are
  // pushed with every state change) writes it again instead of leaving the menu stale
  // for the whole run. The same for a failed delete.
  {
    let fail = true;
    const MenuItems = require('../menuitems.js');
    const s = loadShellMenu({ classic: false, scriptOut: '{"ok":true}', mark: {}, items: () => MenuItems.clean({ qr: false }), regFail: () => fail });
    const deviceCalls = () => s.execCalls.filter((a) => a[a.indexOf('/v') + 1] === 'Devices');
    s.menu.devices([{ id: 'mac1', name: 'Mac' }]); // reg add fails
    fail = false;
    s.menu.devices([{ id: 'mac1', name: 'Mac' }]); // same list again: written now
    assert.strictEqual(deviceCalls().length, 2, 'a failed reg add is retried on the next sync');
    assert.strictEqual(deviceCalls()[1][0], 'add');
    fail = true;
    s.menu.devices([]); // reg delete fails
    fail = false;
    s.menu.devices([]);
    assert.strictEqual(deviceCalls().length, 4, 'a failed reg delete is retried on the next sync');
    assert.strictEqual(deviceCalls()[3][0], 'delete');
    s.menu.devices([]); // written already: no more calls
    assert.strictEqual(deviceCalls().length, 4, 'a delete that worked is not repeated');
  }

  console.log('shellmenu classic-menu removal: ok, failed removal leaves no mark, already-removed skips, register path unchanged; one entry only, and only what General has on; a failed reg write is retried');
})();
