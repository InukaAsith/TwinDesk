// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// linux/vdd.js: Sway headless Extend paths (check fallback on stale SWAYSOCK, addMode in-place,
// _swayOn HEADLESS-* filter + pos + cleanup on failure, _swayOff mark handling, _swayLeftover
// session check, and setMode physical current_mode check).
'use strict';

const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'td-vdd-sway-'));
const origLoad = Module._load;
const origExec = cp.execFile;
const origWayland = process.env.XDG_SESSION_TYPE;
const origSock = process.env.SWAYSOCK;
const origDisplay = process.env.WAYLAND_DISPLAY;

let outputs = [];
let commands = [];
let failMode = false;
let failUnplug = false;
let failVersion = false;

cp.execFile = (cmd, args, opts, cb) => {
  if (typeof opts === 'function') { cb = opts; opts = {}; }
  if (cmd === 'swaymsg') {
    commands.push(args.join(' '));
    if (args[0] === '-t' && args[1] === 'get_version') {
      return failVersion ? cb(new Error('socket refused'), '', 'socket refused') : cb(null, '{}', '');
    }
    if (args[0] === '-t' && args[1] === 'get_outputs') {
      return cb(null, JSON.stringify(outputs), '');
    }
    if (args[0] === 'create_output') {
      // Simulate a physical monitor hotplugging right before HEADLESS-7 appears.
      outputs.push({ name: 'DP-1', active: true, rect: { x: 1920, y: 0, width: 1280, height: 720 }, current_mode: { width: 1280, height: 720 } });
      outputs.push({ name: 'HEADLESS-7', active: true, rect: { x: 0, y: 0, width: 800, height: 600 }, current_mode: { width: 800, height: 600 } });
      return cb(null, '', '');
    }
    if (/mode --custom/.test(args[0])) {
      if (failMode) return cb(new Error('bad mode'), '', 'bad mode');
      const m = args[0].match(/^output (\S+) mode --custom (\d+)x(\d+)$/);
      const o = outputs.find((x) => x.name === m[1]);
      if (o) {
        const w = Number(m[2]), h = Number(m[3]);
        o.current_mode = { width: w, height: h };
        o.rect = { ...o.rect, width: Math.round(w / 2), height: Math.round(h / 2) }; // scaled output
      }
      return cb(null, '', '');
    }
    if (/unplug$/.test(args[0])) {
      if (failUnplug) return cb(new Error('busy'), '', 'busy');
      const m = args[0].match(/^output (\S+) unplug$/);
      outputs = outputs.filter((x) => x.name !== m[1]);
      return cb(null, '', '');
    }
    return cb(null, '', '');
  }
  if (cmd === 'python3') return cb(null, JSON.stringify({ mutter: false, pipewiresrc: false }), '');
  return cb(null, '', '');
};

Module._load = function (req, parent, isMain) {
  if (req === 'electron') return { app: { getPath: () => userData, isPackaged: false } };
  return origLoad.call(this, req, parent, isMain);
};

process.env.XDG_SESSION_TYPE = 'wayland';
process.env.WAYLAND_DISPLAY = 'wayland-1';
process.env.SWAYSOCK = '/tmp/sway-ipc.sock';

const Vdd = require('../../linux/vdd.js');
const mark = path.join(userData, 'extend-sway.json');

(async () => {
  try {
    // 1. Stale SWAYSOCK falls through to Mutter check instead of reporting python3-gi crash.
    const vStale = new Vdd({ onChange: () => {} });
    failVersion = true;
    await vStale.check();
    assert.strictEqual(vStale.state.kind, 'mutter', 'falls through when swaymsg fails');
    assert.ok(/GNOME/.test(vStale.state.message), vStale.state.message);
    failVersion = false;

    // 2. Working Sway session detects kind === 'sway'.
    const v = new Vdd({ onChange: () => {} });
    outputs = [{ name: 'eDP-1', active: true, rect: { x: 0, y: 0, width: 1561, height: 877 }, current_mode: { width: 1366, height: 768 } }];
    await v.check();
    assert.strictEqual(v.state.kind, 'sway');
    assert.strictEqual(v.state.installed, true);

    // 3. _swayOn ignores non-HEADLESS output, sets pos right of active outputs, writes swaySock.
    v.size = [1024, 768];
    commands = [];
    const mon = await v._swayOn();
    assert.strictEqual(mon.name, 'HEADLESS-7', 'picks HEADLESS-*, not DP-1');
    assert.ok(commands.some((c) => c === 'output HEADLESS-7 pos 1561 0'), 'placed right of eDP-1');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(mark, 'utf8')), { output: 'HEADLESS-7', swaySock: '/tmp/sway-ipc.sock' });
    v.state.on = true;

    // 4. addMode returns false for Sway (resizes in place, no portal teardown).
    assert.strictEqual(v.addMode(1280, 720), false, 'addMode does not recreate Sway output');

    // 5. setMode compares physical current_mode (not scaled logical rect) and waits for update.
    commands = [];
    await v.setMode(mon, 1024, 768);
    assert.ok(!commands.some((c) => /mode --custom/.test(c)), 'no-op when current_mode already matches');
    await v.setMode(mon, 1280, 720);
    assert.ok(commands.some((c) => c === 'output HEADLESS-7 mode --custom 1280x720'), 'resizes when current_mode differs');

    // 6. _swayOff keeps mark file if unplug fails while output still exists.
    failUnplug = true;
    await v._swayOff();
    assert.ok(fs.existsSync(mark), 'mark kept when unplug fails and output still exists');
    failUnplug = false;
    v.output = 'HEADLESS-7';
    await v._swayOff();
    assert.ok(!fs.existsSync(mark), 'mark removed once output is unplugged');

    // 7. _swayOn cleans up on mode failure instead of leaving an orphan.
    v.state.on = false;
    outputs = [{ name: 'eDP-1', active: true, rect: { x: 0, y: 0, width: 1561, height: 877 }, current_mode: { width: 1366, height: 768 } }];
    failMode = true;
    await assert.rejects(() => v._swayOn(), /bad mode/);
    assert.strictEqual(v.output, '', 'output cleared after failure');
    assert.ok(!outputs.some((o) => o.name === 'HEADLESS-7'), 'orphan headless output unplugged');
    assert.ok(!fs.existsSync(mark), 'mark removed after rollback');
    failMode = false;

    // 8. _swayLeftover skips unplugging an output recorded by a different Sway session.
    outputs.push({ name: 'HEADLESS-1', active: true, rect: { x: 0, y: 0, width: 800, height: 600 }, current_mode: { width: 800, height: 600 } });
    fs.writeFileSync(mark, JSON.stringify({ output: 'HEADLESS-1', swaySock: '/tmp/other-sway.sock' }));
    commands = [];
    await v._swayLeftover();
    assert.ok(!commands.some((c) => /unplug/.test(c)), 'does not unplug output from another session');
    assert.ok(outputs.some((o) => o.name === 'HEADLESS-1'), 'other session output untouched');
    assert.ok(!fs.existsSync(mark), 'stale mark removed');

    console.log('linux-vdd-sway: ok');
  } finally {
    cp.execFile = origExec;
    Module._load = origLoad;
    if (origWayland === undefined) delete process.env.XDG_SESSION_TYPE; else process.env.XDG_SESSION_TYPE = origWayland;
    if (origSock === undefined) delete process.env.SWAYSOCK; else process.env.SWAYSOCK = origSock;
    if (origDisplay === undefined) delete process.env.WAYLAND_DISPLAY; else process.env.WAYLAND_DISPLAY = origDisplay;
    fs.rmSync(userData, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
