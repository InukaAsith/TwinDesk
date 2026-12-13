// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Open at login: a LaunchAgent that starts TwinDesk with --hidden (no window, menu bar only); in a dev
// checkout this Electron with this folder. Not the system login item (setLoginItemSettings): since
// macOS 13 it's an SMAppService, which ignores args and openAsHidden, so TwinDesk opened at login with
// its window up. An older TwinDesk's login item is taken away (one start, not two).
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const LABEL = 'org.macshare.mac';
const PLIST = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// What the LaunchAgent starts: the app's own executable (Contents/MacOS/TwinDesk), or in a dev
// checkout Electron with this folder.
function args() {
  return app.isPackaged ? [process.execPath, '--hidden'] : [process.execPath, app.getAppPath(), '--hidden'];
}

function plist(list) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>${list.map((a) => `<string>${esc(a)}</string>`).join('')}</array>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Interactive</string>
</dict></plist>
`;
}

// The old system login item, which opened the window: off.
function dropLoginItem() {
  if (!app.isPackaged) return;
  try { if (app.getLoginItemSettings().openAtLogin) app.setLoginItemSettings({ openAtLogin: false }); } catch (_) {}
}

// A copy run from the disk image or translocated (a quarantined app not yet in Applications) would
// write a path that is gone next login: leave what's there.
const transient = () => app.isPackaged && /\/AppTranslocation\/|^\/Volumes\//.test(process.execPath);

function apply(on) {
  dropLoginItem();
  if (!on) {
    fs.rmSync(PLIST, { force: true });
    return;
  }
  if (transient()) return;
  fs.mkdirSync(path.dirname(PLIST), { recursive: true });
  fs.writeFileSync(PLIST, plist(args()));
}

// On only when the LaunchAgent starts this copy hidden: a missing one, one from before this change (the
// old login item) or one for a copy that moved is set again at start (main.js).
function isOn() {
  try { return fs.readFileSync(PLIST, 'utf8') === plist(args()) && !(app.isPackaged && app.getLoginItemSettings().openAtLogin); } catch (_) { return false; }
}

module.exports = { apply, isOn, plist, args };
