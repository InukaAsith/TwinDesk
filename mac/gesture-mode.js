// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// How this Mac does a trackpad gesture from the other computer (kvm.js, mesh/kvm.js).
// macOS 27 drops the synthetic dock-swipe events from Gesture.swift without an error (#529),
// so from Darwin 27 system swipes go the keys way: Mission Control's own app and Mac shortcuts.
// Pinches stay native. MACSHARE_GESTURE_KEYS=1 picks the keys way for every gesture on any version.
'use strict';

const os = require('os');
const { execFile } = require('child_process');

function nativeDockSwipes(env = process.env, release = os.release()) {
  if (env.MACSHARE_GESTURE_KEYS) return false;
  return (parseInt(release, 10) || 0) < 27;
}

// Mission Control through LaunchServices. Running its binary directly is killed on macOS 27 (#529).
// No argument: Mission Control; '1': show the desktop; '2': the app's windows.
function missionControl(arg, run = execFile) {
  run('/usr/bin/open', ['-a', 'Mission Control', ...(arg ? ['--args', arg] : [])], () => {});
}

// On a Mac the desktops follow the fingers: a swipe to the left shows the desktop on the right.
// Capture.swift names the horizontal swipes the way a PC goes (its "sign swapped"), so a Mac turns
// them around.
const MAC_SPACE_KEY = { spaceLeft: 'ArrowRight', spaceRight: 'ArrowLeft' };

module.exports = { nativeDockSwipes, missionControl, MAC_SPACE_KEY };
