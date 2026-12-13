// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/login.js: Open at login is a LaunchAgent that starts TwinDesk with --hidden, the packaged app as
// well: the system login item (SMAppService since macOS 13) ignores args, so TwinDesk opened with its
// window up. Turning it on takes an older TwinDesk's login item away; a copy run from the disk image
// writes nothing; isOn is false for an agent that starts another copy (it's set again at start).
// Run with: node shared/test/mac-login.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-login-'));
process.env.HOME = home;
const item = { openAtLogin: true };
const app = {
  isPackaged: true,
  getAppPath: () => '/dev/checkout/mac',
  getLoginItemSettings: () => ({ ...item }),
  setLoginItemSettings: (s) => { item.openAtLogin = !!s.openAtLogin; },
};
const load = Module._load;
Module._load = function (req, ...rest) { return req === 'electron' ? { app } : load.call(this, req, ...rest); };
const exec = process.execPath;
const setExec = (p) => Object.defineProperty(process, 'execPath', { value: p, configurable: true });
const login = require('../../mac/login.js');
const PLIST = path.join(home, 'Library', 'LaunchAgents', 'org.macshare.mac.plist');

try {
  setExec('/Applications/TwinDesk.app/Contents/MacOS/TwinDesk');
  assert.strictEqual(login.isOn(), false, 'the old login item alone is not on: start sets the agent');
  login.apply(true);
  const text = fs.readFileSync(PLIST, 'utf8');
  assert.ok(text.includes('<string>/Applications/TwinDesk.app/Contents/MacOS/TwinDesk</string><string>--hidden</string>'));
  assert.ok(text.includes('<key>RunAtLoad</key><true/>'));
  assert.strictEqual(item.openAtLogin, false, 'the old login item is gone');
  assert.strictEqual(login.isOn(), true);

  setExec('/Users/x/Applications/TwinDesk.app/Contents/MacOS/TwinDesk'); // moved: set again
  assert.strictEqual(login.isOn(), false);

  setExec('/private/var/folders/ab/AppTranslocation/1234/d/TwinDesk.app/Contents/MacOS/TwinDesk');
  login.apply(true); // from a translocated copy: the agent is left as it was
  assert.ok(fs.readFileSync(PLIST, 'utf8').includes('/Applications/TwinDesk.app/'));

  login.apply(false);
  assert.strictEqual(fs.existsSync(PLIST), false);

  app.isPackaged = false; // a dev checkout: Electron with this folder
  setExec('/dev/electron');
  assert.deepStrictEqual(login.args(), ['/dev/electron', '/dev/checkout/mac', '--hidden']);
} finally {
  setExec(exec);
  fs.rmSync(home, { recursive: true, force: true });
}
console.log('mac-login: ok');
