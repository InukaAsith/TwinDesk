// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Full KVM: the monitors the login screen announces (shared/fullkvm/electron-stub.js) are this computer's
// now, not the ones it had when System-wide was turned on. A computer set up at 150% and later at 100%
// showed up on the others' map as 1280 × 720, too small to touch its neighbour, so the pointer couldn't
// cross to its login screen. The app keeps fullkvm-displays.json current (windows/fullkvm/manager.js) and
// the service copies it with the pairings at each sign-out (Service.cs, Machine.Refresh).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fkdisp-'));
let monitors = [{ label: 'P27', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }];
const screen = Object.assign(new EventEmitter(), { getAllDisplays: () => monitors });
const electron = { app: { getPath: () => dir }, ipcMain: { handle() {} }, session: {}, screen };

const load = Module._load;
Module._load = function (id, ...a) { return id === 'electron' ? electron : load.call(this, id, ...a); };
let manager;
try { manager = require('../../windows/fullkvm/manager.js'); } finally { Module._load = load; }

const file = path.join(dir, 'fullkvm-displays.json');
// The login screen's stub reads the machine folder's copy (here, the app's folder itself), as on Windows:
// Linux's asks the kernel first.
const stubNow = () => {
  process.env.TWINDESK_MACHINE_DIR = dir;
  delete require.cache[require.resolve('../fullkvm/electron-stub.js')];
  const stub = require('../fullkvm/electron-stub.js');
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: 'win32' });
  try { return stub.displays().map((d) => ({ ...d.bounds, scale: d.scaleFactor })); } finally { Object.defineProperty(process, 'platform', platform); }
};

// Positive: written, read back as they are, rewritten only when they change.
assert.strictEqual(manager.keepDisplays(), true, 'the monitors are written');
assert.deepStrictEqual(stubNow(), [{ x: 0, y: 0, width: 1920, height: 1080, scale: 1 }], 'the login screen announces them');
assert.strictEqual(manager.keepDisplays(), false, 'the same monitors: nothing written');
monitors = [{ label: 'P27', bounds: { x: 0, y: 0, width: 1280, height: 720 }, scaleFactor: 1.5 }, { label: 'V233H', bounds: { x: 1280, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }];
assert.strictEqual(manager.keepDisplays(), true, 'scaled and a monitor added: written again');
assert.deepStrictEqual(stubNow(), [{ x: 0, y: 0, width: 1280, height: 720, scale: 1.5 }, { x: 1280, y: 0, width: 1920, height: 1080, scale: 1 }]);
assert.ok(!fs.existsSync(file + '.tmp'), 'no half-written file left');

// Negative: a folder it can't write to is logged, not thrown; the last good copy stays.
const warn = console.warn;
const warned = [];
console.warn = (...a) => warned.push(a.join(' '));
try {
  assert.strictEqual(manager.keepDisplays(path.join(dir, 'missing', 'deeper')), false);
} finally { console.warn = warn; }
assert.ok(warned.some((w) => /login screen/.test(w)), 'the failure is logged');
assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).length, 2, 'the last good copy stays');
// No copy at all: the login screen falls back to one usual screen rather than failing.
fs.rmSync(file);
assert.deepStrictEqual(stubNow(), [{ x: 0, y: 0, width: 1920, height: 1080, scale: 1 }]);

// The service copies it at each sign-out, and keeps the machine's copy when an older TwinDesk wrote none.
const cs = fs.readFileSync(path.join(__dirname, '../../windows/fullkvm/service/Service.cs'), 'utf8');
const machine = cs.slice(cs.indexOf('static class Machine'));
const list = (name) => (new RegExp(`string\\[\\] ${name} = \\{([^}]*)\\}`).exec(machine) || [])[1] || '';
assert.ok(list('Files').includes('"fullkvm-displays.json"'), 'Machine.Refresh copies the monitors');
assert.ok(list('Kept').includes('"fullkvm-displays.json"'), 'a missing one keeps the machine copy');
assert.ok(/foreach \(string f in Files\)/.test(machine), 'Refresh goes through Files');

fs.rmSync(dir, { recursive: true, force: true });
console.log('fullkvm-displays: the login screen announces the monitors the app has now');
