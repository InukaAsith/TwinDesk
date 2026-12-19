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

// One action per system swipe. When TwinDesk swallows a swipe on the Mac it comes from, macOS 27
// reports its end again and again, up to six times within four seconds (#529). Mission Control's
// app toggles, so a repeat would close it again. A repeat of the same meaning within 2 s of the
// last one is dropped; each repeat restarts the 2 s.
const DOCK_REPEAT_MS = 2000;
function dockOnce(state, mean, now = Date.now()) {
  const repeat = state.mean === mean && now - (state.at || 0) < DOCK_REPEAT_MS;
  state.mean = mean;
  state.at = now;
  return !repeat;
}

// On a Mac the desktops follow the fingers: a swipe to the left shows the desktop on the right.
// Capture.swift names the horizontal swipes the way a PC goes (its "sign swapped"), so a Mac turns
// them around.
const MAC_SPACE_KEY = { spaceLeft: 'ArrowRight', spaceRight: 'ArrowLeft' };

module.exports = { nativeDockSwipes, missionControl, dockOnce, MAC_SPACE_KEY };
